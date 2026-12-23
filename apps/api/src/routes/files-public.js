// Public file links: GET /public/files/:token (no auth). Each request counts
// as one use, returns short-lived signed URLs and, in "view" mode, no download
// URL. Path-scoped only; never add a root use('*') (see the load-bearing note
// next to the chat/calls routers in index.js).
import { randomBytes } from "node:crypto";
import { Hono } from "hono";
import { createTokenBucketLimiter } from "../lib/token-bucket-limiter.js";
import { linkStatus } from "../services/module-public-links-service.js";
import { FILES_LINK_MODULE, FILE_LINK_RESOURCE, FOLDER_UPLOAD_MODES } from "../services/files/public-links.js";
import { needsDisplayCopy } from "../lib/display-copy.js";
import { FOLDER_LINK_RESOURCE } from "../services/files/folders.js";
import { clientIp as sharedClientIp } from "../lib/client-ip.js";
import { storageZipResponse, ZIP_MAX_BYTES } from "../lib/zip-stream.js";

const PUBLIC_URL_SECONDS = 300;
const WEBSITE_BUCKET_NAME = "runly-website";
const FOLDER_PAGE_FILES = 200;
const FOLDER_ZIP_MAX_FILES = 2000;
// Public upload links send bytes straight to Storage: the cap is FILES_PUBLIC_UPLOAD_MAX_MB, which must not exceed the
// storage service's FILE_SIZE_LIMIT (50 MB in a default self-hosted install) nor the proxy body limit in front of it.
const DEFAULT_UPLOAD_MAX_MB = 50;
const isMediaUpload = (file) => /^(image|video)\//i.test(file?.type ?? "") || needsDisplayCopy({ mimeType: file?.type, originalName: file?.name });

const clientIp = (c) => sharedClientIp(c)

export function createFilesPublicRouter({
  prisma,
  supabaseAdmin,
  resolveLogoUrl = async () => null,
  filesService = null,
  limiter = createTokenBucketLimiter({ capacity: 30, refillPerSecond: 0.5 }),
  // One request per file: a sender drops dozens of photos at once.
  uploadLimiter = createTokenBucketLimiter({ capacity: 120, refillPerSecond: 2 }),
  uploadMaxBytes = (Number(process.env.FILES_PUBLIC_UPLOAD_MAX_MB) || DEFAULT_UPLOAD_MAX_MB) * 1024 * 1024,
}) {
  const app = new Hono();
  const unavailable = (c, status = 404, reason = null) => c.json({ error: "Enlace no disponible", ...(reason ? { reason } : {}) }, status);

  async function sign(file, download) {
    const storage = supabaseAdmin.storage.from(file.bucket);
    if (file.bucket === WEBSITE_BUCKET_NAME && !download) return storage.getPublicUrl(file.objectKey)?.data?.publicUrl ?? null;
    const { data } = await storage.createSignedUrl(file.objectKey, PUBLIC_URL_SECONDS, download ? { download: file.originalName } : undefined);
    return data?.signedUrl ?? null;
  }

  async function companyInfo(companyId) {
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { name: true, brandingConfig: { select: { logoFileId: true } } } });
    return { name: company?.name ?? "", logoUrl: await resolveLogoUrl(company?.brandingConfig?.logoFileId ?? null).catch(() => null) };
  }

  // The folder an upload link writes into, or null when it is gone, in the trash or under a trashed folder.
  async function uploadFolder(link) {
    const all = await prisma.fileFolder.findMany({ where: { companyId: link.companyId }, select: { id: true, parentId: true, name: true, trashedAt: true } });
    const byId = new Map(all.map((f) => [f.id, f]));
    const target = byId.get(link.recordId);
    for (let cursor = target, depth = 0; cursor && depth < 14; cursor = byId.get(cursor.parentId), depth++) if (cursor.trashedAt) return null;
    return target ?? null;
  }

  app.get("/public/files/:token", async (c) => {
    const token = c.req.param("token");
    const rate = limiter.consume(`${clientIp(c)}:${token}`);
    if (!rate.allowed) {
      c.header("Retry-After", String(rate.retryAfter));
      return c.json({ error: "Demasiadas solicitudes. Intenta más tarde." }, 429);
    }
    if (typeof token !== "string" || token.length < 20 || token.length > 100) return unavailable(c);
    const link = await prisma.modulePublicLink.findUnique({ where: { token } });
    if (!link || link.moduleKey !== FILES_LINK_MODULE || link.resourceKey !== FILE_LINK_RESOURCE || !link.recordId) return unavailable(c);
    const status = linkStatus(link);
    if (status !== "activo") return unavailable(c, 410, status);
    const file = await prisma.fileAsset.findFirst({ where: { id: link.recordId, entityId: link.companyId, enabled: true } });
    if (!file) return unavailable(c, 410, "no_disponible");
    const counted = await prisma.$queryRaw`
      UPDATE module_public_link SET use_count = use_count + 1, last_used_at = now(), updated_at = now()
       WHERE id = ${link.id}::uuid AND revoked_at IS NULL AND (max_uses IS NULL OR use_count < max_uses)
      RETURNING id`;
    if (!counted.length) return unavailable(c, 410, "agotado");
    const canDownload = link.mode === "download";
    const [previewUrl, downloadUrl, company] = await Promise.all([
      sign(file, false),
      canDownload ? sign(file, true) : null,
      prisma.company.findUnique({ where: { id: link.companyId }, select: { name: true, brandingConfig: { select: { logoFileId: true } } } }),
    ]);
    return c.json({
      data: {
        name: file.originalName, mimeType: file.mimeType, sizeBytes: file.sizeBytes, mode: link.mode,
        previewUrl, downloadUrl, expiresAt: link.expiresAt,
        company: { name: company?.name ?? "", logoUrl: await resolveLogoUrl(company?.brandingConfig?.logoFileId ?? null).catch(() => null) },
      },
    });
  });

  // Public folder: GET /public/folders/:token[?folder=<subfolderId>]. Opening
  // the link (no `folder`) counts as one use; navigating inside it does not.
  // The link exposes the enabled files of the folder's whole subtree.
  app.get("/public/folders/:token", async (c) => {
    const token = c.req.param("token");
    const rate = limiter.consume(`${clientIp(c)}:${token}`);
    if (!rate.allowed) {
      c.header("Retry-After", String(rate.retryAfter));
      return c.json({ error: "Demasiadas solicitudes. Intenta más tarde." }, 429);
    }
    if (typeof token !== "string" || token.length < 20 || token.length > 100) return unavailable(c);
    const link = await prisma.modulePublicLink.findUnique({ where: { token } });
    if (!link || link.moduleKey !== FILES_LINK_MODULE || link.resourceKey !== FOLDER_LINK_RESOURCE || !link.recordId) return unavailable(c);
    const status = linkStatus(link);
    if (status !== "activo") return unavailable(c, 410, status);
    // Upload links show where files go, never what the folder holds; opening one counts no use (each file does).
    if (FOLDER_UPLOAD_MODES.includes(link.mode)) {
      const target = await uploadFolder(link);
      if (!target) return unavailable(c, 410, "no_disponible");
      return c.json({ data: { name: target.name, mode: link.mode, label: link.label, expiresAt: link.expiresAt, remaining: link.maxUses == null ? null : Math.max(0, link.maxUses - link.useCount), maxBytes: uploadMaxBytes, company: await companyInfo(link.companyId) } });
    }

    // Folders in the trash are not part of the link (their subtree drops out because its chain breaks).
    const all = await prisma.fileFolder.findMany({ where: { companyId: link.companyId, trashedAt: null }, select: { id: true, parentId: true, name: true } });
    const byId = new Map(all.map((f) => [f.id, f]));
    const root = byId.get(link.recordId);
    if (!root) return unavailable(c, 410, "no_disponible");

    const requested = c.req.query("folder") || null;
    let current = root;
    if (requested && requested !== root.id) {
      const target = byId.get(requested);
      // The requested folder must sit inside the shared one.
      const trail = [];
      for (let cursor = target; cursor && trail.length < 12; cursor = cursor.parentId ? byId.get(cursor.parentId) : null) trail.push(cursor.id);
      if (!target || !trail.includes(root.id)) return unavailable(c, 404);
      current = target;
    }
    if (!requested) {
      const counted = await prisma.$queryRaw`
        UPDATE module_public_link SET use_count = use_count + 1, last_used_at = now(), updated_at = now()
         WHERE id = ${link.id}::uuid AND revoked_at IS NULL AND (max_uses IS NULL OR use_count < max_uses)
        RETURNING id`;
      if (!counted.length) return unavailable(c, 410, "agotado");
    }

    const breadcrumbs = [];
    for (let cursor = current; cursor && breadcrumbs.length < 12; cursor = cursor.id === root.id ? null : byId.get(cursor.parentId)) {
      breadcrumbs.unshift({ id: cursor.id, name: cursor.name, isRoot: cursor.id === root.id });
    }
    const files = await prisma.fileAsset.findMany({
      where: { folderId: current.id, entityId: link.companyId, enabled: true },
      orderBy: { originalName: "asc" },
      take: FOLDER_PAGE_FILES,
    });
    const canDownload = link.mode === "download";
    const signed = await Promise.all(files.map(async (file) => ({
      id: file.id, name: file.originalName, mimeType: file.mimeType, sizeBytes: file.sizeBytes, updatedAt: file.updatedAt,
      previewUrl: await sign(file, false).catch(() => null),
      downloadUrl: canDownload ? await sign(file, true).catch(() => null) : null,
    })));
    const company = await prisma.company.findUnique({ where: { id: link.companyId }, select: { name: true, brandingConfig: { select: { logoFileId: true } } } });
    return c.json({
      data: {
        name: current.name, mode: link.mode, expiresAt: link.expiresAt, breadcrumbs,
        folders: all.filter((f) => f.parentId === current.id).sort((a, b) => a.name.localeCompare(b.name)).map((f) => ({ id: f.id, name: f.name })),
        files: signed,
        company: { name: company?.name ?? "", logoUrl: await resolveLogoUrl(company?.brandingConfig?.logoFileId ?? null).catch(() => null) },
      },
    });
  });

  // Public folder as one ZIP: GET /public/folders/:token/zip[?folder=<subfolderId>]. Download-mode links only; the
  // archive mirrors the subfolder tree. Not counted as a use (like navigating inside the link).
  app.get("/public/folders/:token/zip", async (c) => {
    const token = c.req.param("token");
    const rate = limiter.consume(`${clientIp(c)}:${token}`);
    if (!rate.allowed) {
      c.header("Retry-After", String(rate.retryAfter));
      return c.json({ error: "Demasiadas solicitudes. Intenta más tarde." }, 429);
    }
    if (typeof token !== "string" || token.length < 20 || token.length > 100) return unavailable(c);
    const link = await prisma.modulePublicLink.findUnique({ where: { token } });
    if (!link || link.moduleKey !== FILES_LINK_MODULE || link.resourceKey !== FOLDER_LINK_RESOURCE || !link.recordId) return unavailable(c);
    const status = linkStatus(link);
    if (status !== "activo") return unavailable(c, 410, status);
    if (link.mode !== "download") return unavailable(c, 403, "solo_vista");

    const all = await prisma.fileFolder.findMany({ where: { companyId: link.companyId, trashedAt: null }, select: { id: true, parentId: true, name: true } });
    const byId = new Map(all.map((f) => [f.id, f]));
    const root = byId.get(link.recordId);
    if (!root) return unavailable(c, 410, "no_disponible");
    const start = byId.get(c.req.query("folder") || root.id);
    const inside = (folder) => {
      for (let cursor = folder, depth = 0; cursor && depth < 12; cursor = byId.get(cursor.parentId), depth++) if (cursor.id === root.id) return true;
      return false;
    };
    if (!start || !inside(start)) return unavailable(c, 404);

    // Relative path of every folder of the subtree, breadth-first, depth-capped like the page.
    const paths = new Map([[start.id, ""]]);
    for (let level = [start.id], depth = 0; level.length && depth < 12; depth++) {
      level = all.filter((f) => level.includes(f.parentId) && !paths.has(f.id)).map((f) => {
        paths.set(f.id, `${paths.get(f.parentId)}${f.name.replace(/[/\\]/g, "_")}/`);
        return f.id;
      });
    }
    const files = await prisma.fileAsset.findMany({
      where: { folderId: { in: [...paths.keys()] }, entityId: link.companyId, enabled: true },
      select: { bucket: true, objectKey: true, originalName: true, folderId: true, sizeBytes: true },
      orderBy: { originalName: "asc" },
      take: FOLDER_ZIP_MAX_FILES + 1,
    });
    const totalBytes = files.reduce((sum, file) => sum + Number(file.sizeBytes ?? 0), 0);
    if (!files.length) return unavailable(c, 404, "vacia");
    if (files.length > FOLDER_ZIP_MAX_FILES || totalBytes > ZIP_MAX_BYTES) return unavailable(c, 413, "demasiado_grande");
    return storageZipResponse({
      supabaseAdmin,
      fileName: `${start.name}.zip`,
      files: files.map((file) => ({ ...file, zipName: `${paths.get(file.folderId)}${file.originalName}` })),
    });
  });

  // Public upload in two steps (bytes never pass through the API, so the limit is the storage service's):
  //   POST /public/folders/:token/upload/start    { name, type, size, senderName } -> { ticket, uploadUrl }
  //   (browser PUTs the file to uploadUrl)
  //   POST /public/folders/:token/upload/complete { ticket } -> the file is checked and added to the folder.
  // One use is reserved at start and given back if the upload is never completed.
  // shortcut: tickets live in this API process (single API container per instance); move them to the DB if the API scales out.
  const tickets = new Map();
  const TICKET_MS = 2 * 60 * 60 * 1000;
  const releaseUse = (linkId) => prisma.$executeRaw`UPDATE module_public_link SET use_count = GREATEST(use_count - 1, 0) WHERE id = ${linkId}::uuid`.catch(() => {});
  function sweepTickets() {
    const now = Date.now();
    for (const [id, ticket] of tickets) {
      if (ticket.expiresAt > now) continue;
      tickets.delete(id);
      releaseUse(ticket.linkId);
      filesService?.discardPublicUpload(ticket).catch?.(() => {});
    }
  }

  async function uploadLink(c) {
    const token = c.req.param("token");
    const rate = uploadLimiter.consume(`${clientIp(c)}:${token}`);
    if (!rate.allowed) {
      c.header("Retry-After", String(rate.retryAfter));
      return { response: c.json({ error: "Demasiados archivos seguidos. Espera un momento e intenta de nuevo." }, 429) };
    }
    if (!filesService || typeof token !== "string" || token.length < 20 || token.length > 100) return { response: unavailable(c) };
    const link = await prisma.modulePublicLink.findUnique({ where: { token } });
    if (!link || link.moduleKey !== FILES_LINK_MODULE || link.resourceKey !== FOLDER_LINK_RESOURCE || !link.recordId || !FOLDER_UPLOAD_MODES.includes(link.mode)) return { response: unavailable(c) };
    if (link.revokedAt) return { response: unavailable(c, 410, "revocado") };
    if (!(await uploadFolder(link))) return { response: unavailable(c, 410, "no_disponible") };
    return { link };
  }
  const readJson = (c) => c.req.json().catch(() => ({}));

  app.post("/public/folders/:token/upload/start", async (c) => {
    const { link, response } = await uploadLink(c);
    if (response) return response;
    const status = linkStatus(link);
    if (status !== "activo") return unavailable(c, 410, status);
    const body = await readJson(c);
    const name = String(body.name ?? "").trim().slice(0, 255);
    const type = String(body.type ?? "").trim().slice(0, 200) || "application/octet-stream";
    const size = Number(body.size);
    if (!name || !Number.isSafeInteger(size) || size <= 0) return c.json({ error: "Selecciona un archivo." }, 400);
    if (size > uploadMaxBytes) return c.json({ error: `El archivo supera el límite de ${Math.round(uploadMaxBytes / 1048576)} MB.` }, 413);
    if (link.mode === "upload_images" && !isMediaUpload({ type, name })) return c.json({ error: "Este enlace solo acepta fotos y videos." }, 415);
    sweepTickets();
    const reserved = await prisma.$queryRaw`
      UPDATE module_public_link SET use_count = use_count + 1, last_used_at = now(), updated_at = now()
       WHERE id = ${link.id}::uuid AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now()) AND (max_uses IS NULL OR use_count < max_uses)
      RETURNING use_count, max_uses`;
    if (!reserved.length) return unavailable(c, 410, "agotado");
    try {
      const prepared = await filesService.preparePublicUpload({ link, name, type });
      const ticket = randomBytes(24).toString("base64url");
      const senderName = typeof body.senderName === "string" ? body.senderName.trim().slice(0, 80) || null : null;
      tickets.set(ticket, { ...prepared, linkId: link.id, token: link.token, name, type, size, senderName, expiresAt: Date.now() + TICKET_MS });
      const { use_count: used, max_uses: max } = reserved[0];
      return c.json({ data: { ticket, uploadUrl: prepared.uploadUrl, remaining: max == null ? null : Math.max(0, max - used) } }, 201);
    } catch (error) {
      await releaseUse(link.id);
      if (error?.status && error.status < 500) return c.json({ error: error.message }, error.status);
      console.error("[runly.files] public upload start failed", error?.message);
      return c.json({ error: "No se pudo preparar la subida. Intenta de nuevo." }, 502);
    }
  });

  app.post("/public/folders/:token/upload/complete", async (c) => {
    const { link, response } = await uploadLink(c);
    if (response) return response;
    const { ticket: id } = await readJson(c);
    const ticket = typeof id === "string" ? tickets.get(id) : null;
    if (!ticket || ticket.token !== link.token || ticket.expiresAt <= Date.now()) return c.json({ error: "La subida expiró. Vuelve a enviar el archivo." }, 410);
    try {
      const asset = await filesService.registerPublicUpload({ link, ...ticket });
      tickets.delete(id);
      return c.json({ data: { name: asset.originalName, sizeBytes: asset.sizeBytes } }, 201);
    } catch (error) {
      // Not uploaded yet (409 "no terminó"): the ticket stays so the sender can retry; anything else gives the use back.
      if (error?.status !== 409 || /incompleto/.test(error.message)) {
        tickets.delete(id);
        await releaseUse(link.id);
      }
      if (error?.status && error.status < 500) return c.json({ error: error.message }, error.status);
      console.error("[runly.files] public upload complete failed", error?.message);
      return c.json({ error: "No se pudo registrar el archivo. Intenta de nuevo." }, 500);
    }
  });

  return app;
}
