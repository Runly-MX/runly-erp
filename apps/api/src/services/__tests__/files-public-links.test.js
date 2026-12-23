import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createFilePublicLinksService } from "../files/public-links.js";
import { createFilesPublicRouter } from "../../routes/files-public.js";

const COMPANY = "01900000-0000-7000-8000-000000000001";
const OWNER = "01900000-0000-7000-8000-0000000000a1";
const OTHER = "01900000-0000-7000-8000-0000000000b2";
const FILE = { id: "01900000-0000-7000-8000-0000000000f1", enabled: true, uploadedById: OWNER, bucket: "runly-files", objectKey: "k", originalName: "plano.pdf", mimeType: "application/pdf", sizeBytes: 10, entityId: COMPANY };

function setup({ profileId = OWNER, admin = false } = {}) {
  const links = [];
  const audits = [];
  const prisma = {
    modulePublicLink: {
      count: async () => links.filter((l) => !l.revokedAt).length,
      create: async ({ data }) => { const link = { id: `l${links.length + 1}`, useCount: 0, ...data }; links.push(link); return link; },
      findMany: async () => links,
      findFirst: async ({ where }) => links.find((l) => l.id === where.id) ?? null,
      findUnique: async ({ where }) => links.find((l) => l.token === where.token) ?? null,
      update: async ({ where, data }) => Object.assign(links.find((l) => l.id === where.id), data),
    },
    auditLog: { create: async ({ data }) => audits.push(data) },
    fileAsset: { findFirst: async () => FILE },
    company: { findUnique: async () => ({ name: "Acme", brandingConfig: null }) },
    $queryRaw: async () => [{ id: "counted" }],
  };
  const filesService = {
    getUserCompanyContext: async () => ({ profileId, companyId: COMPANY, admin, permissions: new Set() }),
    getById: async () => FILE,
  };
  const args = { authUserId: "auth", activeContext: {}, fileId: FILE.id };
  return { links, audits, prisma, args, service: createFilePublicLinksService({ prisma, filesService }) };
}

const storage = {
  from: () => ({
    createSignedUrl: async (key, seconds, options) => ({ data: { signedUrl: options?.download ? "https://dl" : "https://view" } }),
    getPublicUrl: () => ({ data: { publicUrl: "https://public" } }),
  }),
};

describe("file public links", () => {
  it("owner creates and revokes links with audit entries", async () => {
    const { service, args, audits } = setup();
    const link = await service.create({ ...args, input: { mode: "download", maxUses: 3 } });
    assert.equal(link.mode, "download");
    assert.equal(link.status, "activo");
    const revoked = await service.revoke({ ...args, linkId: link.id });
    assert.equal(revoked.status, "revocado");
    assert.deepEqual(audits.map((a) => a.action), ["files.link.create", "files.link.revoke"]);
  });

  it("rejects non-owners but allows admins", async () => {
    await assert.rejects(setup({ profileId: OTHER }).service.create({ ...setup().args, input: {} }), { status: 403 });
    const admin = setup({ profileId: OTHER, admin: true });
    assert.equal((await admin.service.create({ ...admin.args, input: {} })).mode, "view");
  });

  it("rejects past expiry and unknown modes", async () => {
    const { service, args } = setup();
    await assert.rejects(service.create({ ...args, input: { expiresAt: Date.now() - 1000 } }), { status: 400 });
    await assert.rejects(service.create({ ...args, input: { mode: "edit" } }), { status: 400 });
  });

  it("view links return a preview but no download URL; revoked links answer 410", async () => {
    const { service, args, prisma } = setup();
    const view = await service.create({ ...args, input: { mode: "view" } });
    const app = createFilesPublicRouter({ prisma, supabaseAdmin: { storage } });
    const res = await app.request(`/public/files/${view.token}`);
    assert.equal(res.status, 200);
    const { data } = await res.json();
    assert.equal(data.previewUrl, "https://view");
    assert.equal(data.downloadUrl, null);

    const download = await service.create({ ...args, input: { mode: "download" } });
    const dl = await (await app.request(`/public/files/${download.token}`)).json();
    assert.equal(dl.data.downloadUrl, "https://dl");

    await service.revoke({ ...args, linkId: view.id });
    const gone = await app.request(`/public/files/${view.token}`);
    assert.equal(gone.status, 410);
  });

  it("download folder links stream the subtree as one ZIP; view links refuse it", async () => {
    const root = "01900000-0000-7000-8000-0000000000d1";
    const sub = "01900000-0000-7000-8000-0000000000d2";
    const link = (mode) => ({ id: mode, token: `${mode}-token-0123456789abcdef`, mode, companyId: COMPANY, moduleKey: "runly.files", resourceKey: "folder.share", recordId: root });
    const links = [link("download"), link("view")];
    const prisma = {
      modulePublicLink: { findUnique: async ({ where }) => links.find((l) => l.token === where.token) ?? null },
      fileFolder: { findMany: async () => [{ id: root, parentId: null, name: "Obra" }, { id: sub, parentId: root, name: "Fotos" }] },
      fileAsset: {
        findMany: async ({ where }) => {
          assert.deepEqual(where.folderId.in.sort(), [root, sub].sort());
          return [{ bucket: "b", objectKey: "1", originalName: "plano.pdf", folderId: root, sizeBytes: 3 }, { bucket: "b", objectKey: "2", originalName: "IMG.heic", folderId: sub, sizeBytes: 3 }];
        },
      },
    };
    const supabaseAdmin = { storage: { from: () => ({ download: async (key) => ({ data: new Blob([`f${key}`]) }) }) } };
    const app = createFilesPublicRouter({ prisma, supabaseAdmin });
    const res = await app.request(`/public/folders/${links[0].token}/zip`);
    assert.equal(res.status, 200);
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(Buffer.from(await res.arrayBuffer()));
    assert.deepEqual(Object.keys(zip.files).filter((name) => !zip.files[name].dir).sort(), ["Fotos/IMG.heic", "plano.pdf"]);
    assert.equal((await app.request(`/public/folders/${links[1].token}/zip`)).status, 403);
  });
});
