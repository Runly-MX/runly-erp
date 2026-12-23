// Public file links: GET /public/files/:token (no auth). Each request counts
// as one use, returns short-lived signed URLs and, in "view" mode, no download
// URL. Path-scoped only; never add a root use('*') (see the load-bearing note
// next to the chat/calls routers in index.js).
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
// Public upload links: same per-file cap as a normal upload (files-service MAX_FILE_SIZE_BYTES).
const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
const isMediaUpload = (file) => /^(image|video)\//i.test(file?.type ?? "") || needsDisplayCopy({ mimeType: file?.type, originalName: file?.name });

const clientIp = (c) => sharedClientIp(c)

export function createFilesPublicRouter({
  prisma,
  supabaseAdmin,
  resolveLogoUrl = async () => null,
  filesService = null,
  limiter = createTokenBucketLimiter({ capacity: 30, refillPerSecond: 0.5 }),
  // One request per file: a sender drops dozens of photos at once.
  uploadLimiter = createTokenBucketLimiter({ capacity: 60, refillPerSecond: 1 }),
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
      return c.json({ data: { name: target.name, mode: link.mode, label: link.label, expiresAt: link.expiresAt, remaining: link.maxUses == null ? null : Math.max(0, link.maxUses - link.useCount), maxBytes: UPLOAD_MAX_BYTES, company: await companyInfo(link.companyId) } });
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

  // Public upload: POST /public/folders/:token/upload (multipart file + optional sender name). One file per request,
  // one use per stored file, reserved before storing and returned if storing fails.
  app.post("/public/folders/:token/upload", async (c) => {
    const token = c.req.param("token");
    const rate = uploadLimiter.consume(`${clientIp(c)}:${token}`);
    if (!rate.allowed) {
      c.header("Retry-After", String(rate.retryAfter));
      return c.json({ error: "Demasiados archivos seguidos. Espera un momento e intenta de nuevo." }, 429);
    }
    if (!filesService || typeof token !== "string" || token.length < 20 || token.length > 100) return unavailable(c);
    if (Number(c.req.header("content-length") ?? 0) > UPLOAD_MAX_BYTES + 64 * 1024) return c.json({ error: "El archivo supera el límite de 10 MB." }, 413);
    const link = await prisma.modulePublicLink.findUnique({ where: { token } });
    if (!link || link.moduleKey !== FILES_LINK_MODULE || link.resourceKey !== FOLDER_LINK_RESOURCE || !link.recordId || !FOLDER_UPLOAD_MODES.includes(link.mode)) return unavailable(c);
    const status = linkStatus(link);
    if (status !== "activo") return unavailable(c, 410, status);
    if (!(await uploadFolder(link))) return unavailable(c, 410, "no_disponible");

    let body;
    try {
      body = await c.req.parseBody();
    } catch {
      return c.json({ error: "Solicitud inválida." }, 400);
    }
    const file = body.file;
    if (!file || typeof file === "string" || !file.size) return c.json({ error: "Selecciona un archivo." }, 400);
    if (file.size > UPLOAD_MAX_BYTES) return c.json({ error: "El archivo supera el límite de 10 MB." }, 413);
    if (link.mode === "upload_images" && !isMediaUpload(file)) return c.json({ error: "Este enlace solo acepta fotos y videos." }, 415);
    const senderName = typeof body.name === "string" ? body.name.trim().slice(0, 80) || null : null;

    const reserved = await prisma.$queryRaw`
      UPDATE module_public_link SET use_count = use_count + 1, last_used_at = now(), updated_at = now()
       WHERE id = ${link.id}::uuid AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now()) AND (max_uses IS NULL OR use_count < max_uses)
      RETURNING use_count, max_uses`;
    if (!reserved.length) return unavailable(c, 410, "agotado");
    try {
      const asset = await filesService.storePublicUpload({ link, file, senderName });
      const { use_count: used, max_uses: max } = reserved[0];
      return c.json({ data: { name: asset.originalName, sizeBytes: asset.sizeBytes, remaining: max == null ? null : Math.max(0, max - used) } }, 201);
    } catch (error) {
      await prisma.$executeRaw`UPDATE module_public_link SET use_count = GREATEST(use_count - 1, 0) WHERE id = ${link.id}::uuid`.catch(() => {});
      if (error?.status && error.status < 500) return c.json({ error: error.message }, error.status);
      console.error("[runly.files] public upload failed", error?.message);
      return c.json({ error: "No se pudo subir el archivo. Intenta de nuevo." }, 500);
    }
  });

  return app;
}
