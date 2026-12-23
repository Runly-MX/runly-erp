import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createFilesFolders } from "../files/folders.js";
import { createFilesTrash } from "../files/trash.js";

const COMPANY = "c1";
const ME = "p1";

// Tiny in-memory stand-in for the Prisma calls the Papelera makes.
const matches = (row, where = {}) => Object.entries(where).every(([key, cond]) => {
  if (key === "OR") return cond.some((w) => matches(row, w));
  if (key === "NOT") return !matches(row, cond);
  const value = row[key] ?? null;
  if (cond === null || typeof cond !== "object") return value === cond;
  if ("in" in cond) return cond.in.includes(value);
  if ("notIn" in cond) return !cond.notIn.includes(value);
  if ("not" in cond) return cond.not === null ? value !== null : value !== cond.not;
  if ("equals" in cond) return String(value).toLowerCase() === String(cond.equals).toLowerCase();
  return true;
});
function table(rows) {
  return {
    rows,
    findFirst: async ({ where }) => rows.find((r) => matches(r, where)) ?? null,
    findMany: async ({ where } = {}) => rows.filter((r) => matches(r, where)),
    update: async ({ where, data }) => Object.assign(rows.find((r) => r.id === where.id), data),
    updateMany: async ({ where, data }) => { const hit = rows.filter((r) => matches(r, where)); hit.forEach((r) => Object.assign(r, data)); return { count: hit.length }; },
    deleteMany: async ({ where }) => { const keep = rows.filter((r) => !matches(r, where)); const count = rows.length - keep.length; rows.splice(0, rows.length, ...keep); return { count }; },
    delete: async ({ where }) => rows.splice(rows.findIndex((r) => r.id === where.id), 1)[0],
    groupBy: async () => [],
  };
}

function setup() {
  const folders = table([
    { id: "f1", companyId: COMPANY, parentId: null, name: "CCTV", scope: "COMPANY", createdById: ME, trashedAt: null },
    { id: "f2", companyId: COMPANY, parentId: "f1", name: "Enero", scope: "COMPANY", createdById: ME, trashedAt: null },
  ]);
  const files = table([
    { id: "a", entityId: COMPANY, folderId: "f1", enabled: true, trashFolderId: null, uploadedById: ME, accessScope: "COMPANY" },
    { id: "b", entityId: COMPANY, folderId: "f2", enabled: true, trashFolderId: null, uploadedById: ME, accessScope: "COMPANY" },
    { id: "old", entityId: COMPANY, folderId: "f2", enabled: false, trashFolderId: null, uploadedById: ME, accessScope: "COMPANY" },
  ]);
  const prisma = {
    fileFolder: folders, fileAsset: files, modulePublicLink: table([]), auditLog: { create: async () => ({}) },
    $transaction: async (ops) => Promise.all(ops),
  };
  const purgedIds = [];
  const filesService = {
    getUserCompanyContext: async () => ({ companyId: COMPANY, profileId: ME, admin: true, permissions: new Set() }),
    purgeAssets: async (list) => { purgedIds.push(...list.map((f) => f.id)); await files.deleteMany({ where: { id: { in: list.map((f) => f.id) } } }); return { purged: list, kept: [] }; },
    access: { assertAccess: async () => {} },
  };
  const service = createFilesFolders({ prisma, filesService, people: null, notifications: { publish: async () => {} } });
  return { service, trash: createFilesTrash({ prisma, filesService, folders: service }), folders, files, purgedIds };
}
const args = { authUserId: "auth" };

describe("files papelera", () => {
  it("trashes a folder with its subtree and restores exactly the files that went with it", async () => {
    const { service, files, folders } = setup();
    assert.equal((await service.remove({ ...args, id: "f1" })).files, 2);
    assert.deepEqual(files.rows.filter((f) => f.enabled).map((f) => f.id), []);
    await assert.rejects(service.update({ ...args, id: "f2", name: "x" }), /no encontrada/);
    await service.restore({ ...args, id: "f1" });
    assert.deepEqual(files.rows.filter((f) => f.enabled).map((f) => f.id).sort(), ["a", "b"]);
    assert.equal(folders.rows.find((f) => f.id === "f1").trashedAt, null);
  });

  it("purging a trashed folder deletes its files and folders, not unrelated disabled files", async () => {
    const { service, trash, folders, purgedIds } = setup();
    await service.remove({ ...args, id: "f1" });
    await trash.purge({ ...args, folderIds: ["f1"] });
    assert.deepEqual(purgedIds.sort(), ["a", "b"]);
    assert.equal(folders.rows.length, 0);
  });

  it("a restored file whose folder is in the trash comes back at the root", async () => {
    const { service, trash, files } = setup();
    await service.remove({ ...args, id: "f2" });
    await trash.restore({ ...args, fileIds: ["old"] });
    const old = files.rows.find((f) => f.id === "old");
    assert.equal(old.enabled, true);
    assert.equal(old.folderId, null);
  });
});
