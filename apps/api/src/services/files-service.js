import { createFileAccess } from "./files/access.js";
import { createFileVisibility, describeFile, folderVisibleWhere, isFilesOrigin, FILES_ORIGIN_MODULES } from "./files/visibility.js";
import { recordFilesWhere } from "./files/record-folders.js";
import { createHash, randomBytes } from 'node:crypto';
import { ZIP_MAX_BYTES } from "../lib/zip-stream.js";
import { publishDomainEvent } from "./domain-events/events.js";
import { fileKindWhere } from "./files/query.js";
import { toLocalIso, getOfficeFormat, OFFICE_FORMATS } from "@runly/core";
import { IMAGE_VARIANTS, imageTransformsEnabled, signedUrlWithVariant, publicUrlWithVariant } from "../lib/image-variants.js";
import { needsDisplayCopy, signDisplayCopies } from "../lib/display-copy.js";
import { escapeLike, normalizeSearchText, splitSearchTerms } from '../lib/search-tokens.js';
import { createFilePreviews } from './files/previews.js';
import { createPurchaseFilesService, PURCHASE_FILE_KINDS } from './purchase-files-service.js';
import { createCompanyModuleService } from './company-module-service.js';
import { canReadModule } from './intelligence/module-access.js';

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
const SIGNED_URL_SECONDS = 3600;
const BULK_DOWNLOAD_MAX_FILE_IDS = 50;
const BULK_DOWNLOAD_MAX_TOTAL_BYTES = 250 * 1024 * 1024;
const BULK_ZIP_MAX_FILES = 2000;
const ZIP_TICKET_SECONDS = 15 * 60;
const STORAGE_BUCKET_NAME = "runly-files";
const WEBSITE_BUCKET_NAME = "runly-website";
const ALLOWED_FILE_ENTITY_TYPES = [
  "AtlasFile",
  "BrandingConfig",
  "Company",
  "HrEmployee",
  "Contact",
  "FleetVehicle",
  "FleetDriver",
  "FleetMaintenance",
  "FleetReport",
  "Task",
  "InvItem",
  // runly.inventory custody records (signatures, generated document) and templates.
  "InvCustody",
  "InvDocumentTemplate",
  "GrowthLead",
  "GeneratedDocument",
  "PfmReceipt",
  "UserProfile",
  // Saved user signature (profile): private to its owner.
  "UserSignature",
  // runly.purchases attachments (AttachmentsPanel; invoice PDF/XML use metadata label pdf/xml)
  "purchase_order",
  "purchase_invoice",
  "purchase_receipt",
  "purchase_quote",
  "purchase_request",
  // runly.canvas: hotspot attachments and images/PDF pages placed on boards.
  "CanvasHotspot",
  "CanvasBoard",
  // runly.canvas: SVG icons uploaded into a library for reuse across Boards.
  "CanvasLibrary",
  // runly.canvas: generated Board covers. Signable like any Canvas file, but
  // derived data: never listed in Files (see LISTED_FILE_ENTITY_TYPES).
  "CanvasThumbnail",
  // runly.ticketing: the cover of an event (shown signed on its public page).
  "TicketEvent",
];
// Entity types shown in the Files listing (generated Canvas covers are not).
const LISTED_FILE_ENTITY_TYPES = ALLOWED_FILE_ENTITY_TYPES.filter((type) => type !== "CanvasThumbnail");
// Covers uploaded before they had their own entity type.
const LEGACY_CANVAS_COVER = { moduleKey: "runly.canvas", entityType: "CanvasBoard", originalName: "miniatura.png" };
const ALLOWED_EXACT_MIME_TYPES = new Set([
  ...Object.values(OFFICE_FORMATS).map(format => format.mimeType),
  "application/pdf",
  "application/json",
  "text/csv",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  // Fiscal documents (CFDI XML) and the archives they are often bundled in.
  "application/xml",
  "application/zip",
  "application/x-zip-compressed",
  "application/vnd.rar",
  "application/x-rar-compressed",
  "application/x-7z-compressed",
  // AutoCAD drawings (Canvas keeps the original next to the converted plan).
  "application/acad",
  "application/x-acad",
  "application/x-dwg",
  "application/dwg",
]);

// Browsers often report .rar/.7z/.xml as octet-stream or leave the type
// empty; accept those only when the extension is one of these. iOS "Files" hands HEIC/HEIF photos over the same way: the
// original bytes are stored untouched and Content Intelligence identifies the real format from them.
const EXTENSION_FALLBACK_TYPES = new Set(["xml", "zip", "rar", "7z", "dwg", "heic", "heif", "avif"]);

const ALLOWED_MIME_PREFIXES = ["image/", "text/"];
// Website sites (and the templates installed into them) may also carry audio/video, processed upstream by the
// Developer Hub; every other module keeps the 10 MB image/document policy.
const WEBSITE_MEDIA_MODULE = "runly.website";
const WEBSITE_AV_MIME_TYPES = new Set(["video/mp4", "video/webm", "audio/mp4", "audio/mpeg", "audio/ogg", "audio/wav"]);
const WEBSITE_AV_MAX_BYTES = 64 * 1024 * 1024;
const isWebsiteAudiovisual = (mimeType, moduleKey) => moduleKey === WEBSITE_MEDIA_MODULE && WEBSITE_AV_MIME_TYPES.has(mimeType);

class FilesServiceError extends Error {
  constructor(message, status = 500) {
    super(message);
    this.name = "FilesServiceError";
    this.status = status;
  }
}

// Payload of every files.file.* event. Keep in sync with FILE_FIELDS in
// packages/module-engine/src/event-catalog.js.
export function fileEventPayload(asset) {
  return { id: asset.id, name: asset.originalName ?? null, mimeType: asset.mimeType ?? null, sizeBytes: asset.sizeBytes ?? null };
}

function sanitizeSegment(value, fallback = "file") {
  return (
    String(value ?? fallback)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "") || fallback
  );
}

function getExtension(fileName = "", mimeType = "") {
  const fromName = String(fileName).split(".").pop();
  if (fromName && fromName !== fileName)
    return sanitizeSegment(fromName, "bin");
  if (mimeType.startsWith("image/")) return mimeType.split("/")[1];
  if (mimeType === "application/pdf") return "pdf";
  if (mimeType.startsWith("text/")) return "txt";
  return "bin";
}

function buildModuleObjectKey({
  moduleKey,
  entityType,
  entityId,
  fileName,
  mimeType,
}) {
  const moduleSegment = sanitizeSegment(moduleKey, "runly-files");
  const entityTypeSegment = sanitizeSegment(entityType, "atlasfile");
  const entityIdSegment = sanitizeSegment(entityId, "company");
  const ext = getExtension(fileName, mimeType);
  const random = Math.random().toString(36).slice(2, 10);
  return `modules/${moduleSegment}/${entityTypeSegment}/${entityIdSegment}/${Date.now()}-${random}.${ext}`;
}

function normalizePagination({ page, pageSize }) {
  const safePage = Math.max(1, Math.min(100000, Number.parseInt(String(page ?? "1"), 10) || 1));
  const safePageSize = Math.min(
    100,
    Math.max(1, Number.parseInt(String(pageSize ?? "20"), 10) || 20),
  );

  return {
    page: safePage,
    pageSize: safePageSize,
    skip: (safePage - 1) * safePageSize,
    take: safePageSize,
  };
}

function parseEnabled(value) {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value === "boolean") return value;

  const normalized = String(value).trim().toLowerCase();
  if (["true", "1", "yes", "si"].includes(normalized)) return true;
  if (["false", "0", "no"].includes(normalized)) return false;

  return undefined;
}

function parseMetadata(raw) {
  if (!raw) return {};
  if (typeof raw === "object") return raw;

  try {
    return JSON.parse(String(raw));
  } catch {
    return {};
  }
}

function isAllowedSort(sortBy) {
  return ["createdAt", "updatedAt", "sizeBytes", "originalName", "mimeType"].includes(sortBy);
}

function isAllowedMimeType(mimeType, fileName = "") {
  const ext = String(fileName).toLowerCase().split(".").pop();
  if ((!mimeType || mimeType === "application/octet-stream") && EXTENSION_FALLBACK_TYPES.has(ext)) return true;
  if (!mimeType) return false;
  if (ALLOWED_EXACT_MIME_TYPES.has(mimeType)) return true;
  return ALLOWED_MIME_PREFIXES.some((prefix) => mimeType.startsWith(prefix));
}

// Whose trash a file is in: who deleted it; files disabled before the Papelera existed belong to their uploader.
export function trashOwnerWhere(context) {
  return { OR: [{ trashedById: context.profileId }, { trashedById: null, uploadedById: context.profileId }] };
}

function emptyListResponse(page, pageSize) {
  return {
    data: [],
    pagination: {
      page,
      pageSize,
      total: 0,
      totalPages: 1,
    },
  };
}

export function createFilesService({ prisma, supabaseAdmin }) {
  async function customOrigins(context) {
    if (typeof prisma.runlyModule?.findMany !== 'function') return [];
    const modules = (await prisma.runlyModule.findMany({ where: { key: { startsWith: 'custom.' }, enabled: true, status: 'INSTALLED' } })).filter(m => m.key?.startsWith('custom.'));
    if (!modules.length) return [];
    const disabled = await createCompanyModuleService({ prisma }).listDisabledModuleIds(context.companyId, { installedModules: modules });
    const can = key => context.admin || context.permissions.has(key);
    return modules.filter(m => !disabled.has(m.id) && canReadModule(m, can)).map(m => ({ moduleKey: m.key, entityType: { in: (m.manifest?.permissions ?? []).filter(p => p.key?.endsWith('.read') && can(p.key)).map(p => p.key.slice(0, -5)) } }));
  }
  // shortcut: ZIP tickets live in this process (one API container per instance); move them to the DB if the API is replicated.
  const zipTickets = new Map();
  const previews = createFilePreviews({ supabaseAdmin });
  const access = createFileAccess({ prisma });
  const visibility = createFileVisibility({ prisma });
  async function mutateUnlockedFile(id, data) {
    return prisma.$transaction(async db => {
      await db.$queryRaw`SELECT id FROM file_asset WHERE id = ${id}::uuid FOR UPDATE`;
      const current = await db.fileAsset.findUnique({ where: { id } });
      if (current?.officeLock && new Date(current.officeLockExpiresAt).getTime() > Date.now()) {
        throw new FilesServiceError("El documento está abierto en Office. Cierra el editor antes de modificarlo.", 409);
      }
      return db.fileAsset.update({ where: { id }, data });
    });
  }

  // Permanent delete of trashed files (already authorized by the caller): Storage objects first, then the rows. Office or
  // versioned files keep their recovery history and stay in the trash (`kept`); a failed object removal keeps the row.
  async function purgeAssets(files) {
    const kept = files.filter((file) => getOfficeFormat(file) || file.contentRevision > 1);
    const purged = [];
    for (const [bucket, group] of Map.groupBy(files.filter((file) => !kept.includes(file) && !file.enabled), (file) => file.bucket)) {
      for (let i = 0; i < group.length; i += 500) {
        const chunk = group.slice(i, i + 500);
        const { error } = await supabaseAdmin.storage.from(bucket).remove(chunk.map((file) => file.objectKey));
        if (error && !purged.length) throw new FilesServiceError("No se pudo eliminar el original. Intenta de nuevo.", 503);
        if (error) return { purged, kept };
        await prisma.fileAsset.deleteMany({ where: { id: { in: chunk.map((file) => file.id) }, enabled: false } });
        purged.push(...chunk);
      }
    }
    return { purged, kept };
  }

  async function getCompanyAssets({ authUserId, activeContext, fileIds }) {
    const context = await getUserCompanyContext(authUserId, activeContext);
      const { companyId } = context;
    return prisma.fileAsset.findMany({ where: { id: { in: fileIds }, entityId: companyId, enabled: true, entityType: { in: ALLOWED_FILE_ENTITY_TYPES }, AND: [await visibility.listWhere(context)] }, select: { id: true, entityId: true, bucket: true, objectKey: true, mimeType: true, originalName: true, sizeBytes: true, contentRevision: true, checksum: true } });
  }
  // activeContext: { profileId, companyId, isAdmin, permissionSet } already
  // resolved by the API's tenant middleware (c.get("userId") /
  // c.get("companyId") / c.get("tenantContext"), see
  // docs/superpowers/specs/2026-09-10-multi-tenant-architecture-design.md
  // §5) and threaded down from each route handler. When provided, this is
  // used directly — no extra DB round-trip, and critically, no re-deriving
  // (and potentially mis-deriving, for a multi-company user) which company
  // or which admin/permission set applies. Falls back to the old
  // self-derived behavior only for a caller that doesn't pass one yet.
  async function getUserCompanyContext(authUserId, activeContext) {
    if (activeContext?.companyId && activeContext?.profileId) {
      return {
        profileId: activeContext.profileId,
        companyId: activeContext.companyId,
        admin: Boolean(activeContext.isAdmin),
        permissions:
          activeContext.permissionSet instanceof Set
            ? activeContext.permissionSet
            : new Set(activeContext.permissionSet ?? []),
      };
    }

    const profile = await prisma.userProfile.findUnique({
      where: { authUserId },
      select: { id: true, enabled: true },
    });

    if (!profile?.enabled) {
      throw new FilesServiceError("Perfil de usuario no encontrado.", 404);
    }

    const membership = await prisma.membership.findFirst({
      where: { userId: profile.id, enabled: true },
      orderBy: { createdAt: "desc" },
      include: { role: { include: { permissions: { include: { permission: true } } } }, company: true },
    });

    if (!membership?.companyId || !membership.company.enabled || !membership.role?.enabled) {
      throw new FilesServiceError(
        "No tienes una empresa activa para gestionar archivos.",
        403,
      );
    }

    return {
      profileId: profile.id,
      companyId: membership.companyId,
      admin: ["runly.admin", "system.admin"].includes(membership.role.key),
      permissions: new Set(membership.role.permissions.filter(p => p.permission.active).map(p => p.permission.key)),
    };
  }

  async function ensureFileBelongsToCompany({
    fileId,
    companyId,
    includeDisabled = true,
    context,
    operation = "read",
  }) {
    const where = {
      id: fileId,
      entityId: companyId,
    };

    if (!includeDisabled) {
      where.enabled = true;
    }

    const file = await prisma.fileAsset.findFirst({ where });
    if (!file) {
      throw new FilesServiceError("Archivo no encontrado.", 404);
    }

    if (!context) throw new FilesServiceError("No tienes acceso al archivo.", 403);
    if (!ALLOWED_FILE_ENTITY_TYPES.includes(file.entityType)) {
      const origins = await customOrigins(context);
      if (!origins.some(o => o.moduleKey === file.moduleKey && o.entityType.in.includes(file.entityType))) throw new FilesServiceError('Archivo no encontrado.', 404);
    }
    // Unreadable files answer 404 so their existence is not revealed.
    if (!(await visibility.canRead(file, context))) {
      throw new FilesServiceError("Archivo no encontrado.", 404);
    }
    if (operation !== "read") await access.assertAccess(file, context, operation);
    return file;
  }

  async function batchEnrichFileAssets(fileAssets, storage) {
    if (!Array.isArray(fileAssets) || fileAssets.length === 0) return fileAssets;
    const previewable = fileAssets.filter(
      (fa) =>
        String(fa.mimeType ?? "").startsWith("image/") ||
        fa.mimeType === "application/pdf",
    );
    if (previewable.length === 0) return fileAssets;

    const byBucket = new Map();
    for (const fa of previewable) {
      const bucket = fa.bucket ?? STORAGE_BUCKET_NAME;
      if (!byBucket.has(bucket)) byBucket.set(bucket, []);
      byBucket.get(bucket).push(fa);
    }

    const urlMap = new Map();
    await Promise.all(
      [...byBucket.entries()].map(async ([bucket, assets]) => {
        if (bucket === WEBSITE_BUCKET_NAME) {
          for (const fa of assets) {
            const { data } = storage.from(bucket).getPublicUrl(fa.objectKey);
            urlMap.set(fa.id, { signedUrl: data?.publicUrl ?? null, expiresAt: null });
          }
          return;
        }
        const paths = assets.map((fa) => fa.objectKey);
        const { data: signedList } = await storage
          .from(bucket)
          .createSignedUrls(paths, SIGNED_URL_SECONDS);
        if (Array.isArray(signedList)) {
          const expiresAt = new Date(Date.now() + SIGNED_URL_SECONDS * 1000).toISOString();
          // Match by path to avoid positional mismatch if Supabase returns a short list
          for (const item of signedList) {
            const fa = assets.find((a) => a.objectKey === item.path);
            if (fa) {
              urlMap.set(fa.id, {
                signedUrl: item.signedUrl ?? null,
                expiresAt: item.signedUrl ? expiresAt : null,
              });
            }
          }
        }
      }),
    );

    return fileAssets.map((fa) => {
      const entry = urlMap.get(fa.id);
      return entry
        ? { ...fa, signedUrl: entry.signedUrl, signedUrlExpiresAt: entry.expiresAt }
        : fa;
    });
  }

  async function enrichModuleAssets(fileAssets) {
    // Module attachment routes have no document-sharing context. Never issue
    // capabilities for restricted workspace files through these legacy paths.
    if (!fileAssets?.length) return fileAssets;
    const restricted = await prisma.fileAsset.findMany({ where: { id: { in: fileAssets.map(f => f.id) }, accessScope: 'RESTRICTED' }, select: { id: true } });
    const blocked = new Set(restricted.map(f => f.id));
    return batchEnrichFileAssets(fileAssets.filter(f => !blocked.has(f.id)), supabaseAdmin.storage);
  }

  async function storeAsset(context, file, fields = {}, staging) {
    if (!(file instanceof File) || file.size <= 0) {
      throw new FilesServiceError("Selecciona un archivo válido.", 400);
    }

    const websiteAudiovisual = isWebsiteAudiovisual(file.type, String(fields.moduleKey ?? "").trim());
    if (file.size > (websiteAudiovisual ? WEBSITE_AV_MAX_BYTES : MAX_FILE_SIZE_BYTES)) {
      throw new FilesServiceError(
        websiteAudiovisual ? "El audio o video supera el límite de 64 MB." : "El archivo supera el límite de 10 MB.",
        400,
      );
    }

    if (!websiteAudiovisual && !isAllowedMimeType(file.type, file.name)) {
      throw new FilesServiceError(
        "Tipo de archivo no permitido. Usa imagen, PDF, texto u oficina.",
        400,
      );
    }

    const moduleKey =
      String(fields.moduleKey ?? "runly.files").trim() || "runly.files";
    const entityType =
      String(fields.entityType ?? "AtlasFile").trim() || "AtlasFile";
    const entityId = context.companyId;
    const sourceEntityId = String(fields.entityId ?? "").trim() || null;
    const visibility = String(fields.visibility ?? "PRIVATE")
      .trim()
      .toUpperCase();
    const metadata = parseMetadata(fields.metadata);
    // Files uploaded in runly.files are private unless the uploader shares
    // them with the company; module attachments keep their module's access.
    const filesOrigin = isFilesOrigin({ entityType, moduleKey });
    const shareWithCompany = ["true", "1", true].includes(fields.shareWithCompany);
    let accessScope = filesOrigin && !shareWithCompany ? "RESTRICTED" : "COMPANY";

    // Files-explorer uploads can target a folder; uploading into a shared
    // folder shares the file with the company like moving one there does.
    let folderId = null;
    const requestedFolderId = String(fields.folderId ?? "").trim();
    if (requestedFolderId && filesOrigin) {
      const folder = await prisma.fileFolder.findFirst({
        where: { id: requestedFolderId, ...(await folderVisibleWhere(prisma, context)) },
        select: { id: true, scope: true },
      });
      if (!folder) throw new FilesServiceError("Carpeta no encontrada.", 404);
      folderId = folder.id;
      if (folder.scope === "COMPANY") accessScope = "COMPANY";
    }

    const objectKey = buildModuleObjectKey({
      moduleKey,
      entityType,
      entityId,
      fileName: file.name,
      mimeType: file.type || "application/octet-stream",
    });

    const targetBucket = visibility === "PUBLIC" ? WEBSITE_BUCKET_NAME : STORAGE_BUCKET_NAME;
    const arrayBuffer = await file.arrayBuffer();
    // Internal saga hook: journal the exact private key before Storage I/O.
    if (staging) {
      if (visibility !== "PRIVATE" || typeof staging.beforeStorage !== "function") throw new FilesServiceError("Staging inválido.", 400);
      await staging.beforeStorage({ bucket: targetBucket, objectKey });
    }
    const { error: uploadError } = await supabaseAdmin.storage
      .from(targetBucket)
      .upload(objectKey, arrayBuffer, {
        contentType: file.type || "application/octet-stream",
        upsert: false,
      });

    if (uploadError) {
      throw new FilesServiceError("No se pudo subir el archivo.", 500);
    }

    const assetData = {
        bucket: targetBucket,
        objectKey,
        originalName: file.name,
        mimeType: file.type || "application/octet-stream",
        sizeBytes: file.size,
        checksum: createHash('sha256').update(Buffer.from(arrayBuffer)).digest('hex'),
        visibility: ["PUBLIC", "INTERNAL", "PRIVATE"].includes(visibility)
          ? visibility
          : "PRIVATE",
        moduleKey,
        entityType,
        entityId,
        accessScope,
        folderId,
        uploadedById: context.profileId,
        metadata: {
          ...metadata,
          companyId: context.companyId,
          sourceEntityId,
        },
    };
    // No FileAsset is exposed until the caller commits its target and journal.
    if (staging) return { staged: assetData };
    const asset = await prisma.fileAsset.create({ data: assetData });

    // Files-explorer uploads only: module attachments belong to their record.
    if (filesOrigin) {
      await publishDomainEvent(prisma, { companyId: context.companyId, event: "files.file.created", payload: fileEventPayload(asset) });
    }

    return asset;
  }

  return {
    resolvePreview: previews.resolve,
    async upload({ authUserId, activeContext, file, fields = {}, staging }) {
      const context = await getUserCompanyContext(authUserId, activeContext);
      return storeAsset(context, file, fields, staging);
    },

    // Same storage path for a file the platform itself produces (company
    // automations): no user, so the file belongs to the company with no uploader.
    async uploadForCompany({ companyId, file, fields = {} }) {
      return storeAsset({ profileId: null, companyId, admin: false, permissions: new Set() }, file, fields);
    },

    // A file sent through a public upload link (spec 2026-12-23-files-folder-upload-links-design): same storage path,
    // into the link's folder, owned by whoever created the link. The caller has already validated the link and folder.
    // The browser sends the bytes straight to Storage through a signed upload URL (no API memory, so the limit is the
    // storage service's own); registerPublicUpload then checks the stored object and creates the FileAsset.
    async preparePublicUpload({ link, name, type }) {
      // Upload links also take video and audio (phone clips): they go straight to Storage, not through API memory.
      if (!isAllowedMimeType(type, name) && !/^(video|audio)\//i.test(type ?? "")) throw new FilesServiceError("Tipo de archivo no permitido.", 415);
      const objectKey = buildModuleObjectKey({ moduleKey: "runly.files", entityType: "AtlasFile", entityId: link.companyId, fileName: name, mimeType: type || "application/octet-stream" });
      const { data, error } = await supabaseAdmin.storage.from(STORAGE_BUCKET_NAME).createSignedUploadUrl(objectKey);
      if (error || !data?.signedUrl) throw new FilesServiceError("No se pudo preparar la subida.", 502);
      return { bucket: STORAGE_BUCKET_NAME, objectKey, uploadUrl: data.signedUrl };
    },

    async registerPublicUpload({ link, bucket, objectKey, name, type, size, senderName = null }) {
      const slash = objectKey.lastIndexOf("/");
      const { data: found } = await supabaseAdmin.storage.from(bucket).list(objectKey.slice(0, slash), { search: objectKey.slice(slash + 1), limit: 5 });
      const object = (found ?? []).find((item) => item.name === objectKey.slice(slash + 1));
      if (!object) throw new FilesServiceError("El archivo no terminó de subirse.", 409);
      const storedSize = Number(object.metadata?.size ?? size);
      if (storedSize !== Number(size)) {
        await supabaseAdmin.storage.from(bucket).remove([objectKey]).catch(() => {});
        throw new FilesServiceError("El archivo llegó incompleto. Intenta de nuevo.", 409);
      }
      const folder = await prisma.fileFolder.findFirst({ where: { id: link.recordId, companyId: link.companyId }, select: { id: true, scope: true } });
      if (!folder) throw new FilesServiceError("Carpeta no encontrada.", 404);
      const asset = await prisma.fileAsset.create({
        data: {
          bucket, objectKey, originalName: name, mimeType: type || "application/octet-stream", sizeBytes: storedSize, checksum: null,
          visibility: "PRIVATE", moduleKey: "runly.files", entityType: "AtlasFile", entityId: link.companyId,
          accessScope: folder.scope === "COMPANY" ? "COMPANY" : "RESTRICTED", folderId: folder.id, uploadedById: link.createdByUserId,
          metadata: { companyId: link.companyId, sourceEntityId: null, publicUpload: { linkId: link.id, senderName } },
        },
      });
      await publishDomainEvent(prisma, { companyId: link.companyId, event: "files.file.created", payload: fileEventPayload(asset) });
      return asset;
    },

    // Drops an object a public sender never finished (expired or abandoned ticket).
    async discardPublicUpload({ bucket, objectKey }) {
      await supabaseAdmin.storage.from(bucket).remove([objectKey]).catch(() => {});
    },

    // Bytes of one of the company's files, for platform-produced mail.
    async readForCompany({ companyId, id }) {
      const asset = await prisma.fileAsset.findFirst({
        where: { id, entityId: companyId, enabled: true },
        select: { bucket: true, objectKey: true, originalName: true, mimeType: true, sizeBytes: true },
      });
      if (!asset) throw new FilesServiceError("El archivo no existe en esta empresa.", 404);
      const { data, error } = await supabaseAdmin.storage.from(asset.bucket).download(asset.objectKey);
      if (error || !data) throw new FilesServiceError("No se pudo leer el archivo.", 500);
      return { name: asset.originalName, mimeType: asset.mimeType, content: Buffer.from(await data.arrayBuffer()) };
    },

    async list({ authUserId, activeContext, query = {}, includeSignedUrls = true, mimeTypes }) {
      const context = await getUserCompanyContext(authUserId, activeContext);
      const { companyId } = context;
      const { page, pageSize, skip, take } = normalizePagination(query);

      const q = String(query.q ?? "").trim();
      const moduleKey = String(query.moduleKey ?? "").trim();
      const entityType = String(query.entityType ?? "").trim();
      const requestedEntityId = String(query.entityId ?? "").trim();
      const sourceEntityId = String(query.sourceEntityId ?? "").trim();
      const mime = String(query.mime ?? "")
        .trim()
        .toLowerCase();
      const enabled = parseEnabled(query.enabled);
      const sortBy = isAllowedSort(query.sortBy) ? query.sortBy : "createdAt";
      const sortDir =
        String(query.sortDir ?? "desc").toLowerCase() === "asc"
          ? "asc"
          : "desc";

      // If a plain entityId is given and it doesn't match the company, bail early
      // unless caller is using sourceEntityId (metadata-based filter).
      if (
        requestedEntityId &&
        requestedEntityId !== companyId &&
        !sourceEntityId
      ) {
        return emptyListResponse(page, pageSize);
      }

      const where = {
        entityId: companyId,
      };

      where.AND = [{ OR: [{ entityType: { in: LISTED_FILE_ENTITY_TYPES } }, ...await customOrigins(context)] }, await visibility.listWhere(context), { NOT: LEGACY_CANVAS_COVER }];
      // Internal consumers can narrow formats before pagination without changing visibility.
      if (mimeTypes) where.AND.push({ mimeType: { in: mimeTypes } });
      const workspace = String(query.workspace ?? "");
      const filesOriginWhere = { entityType: "AtlasFile", OR: [{ moduleKey: null }, { moduleKey: { in: FILES_ORIGIN_MODULES } }] };
      if (workspace === "mine") where.AND.push({ uploadedById: context.profileId });
      if (workspace === "documents") where.AND.push(filesOriginWhere);
      if (workspace === "modules" || workspace === "attachments") where.AND.push({ NOT: filesOriginWhere });
      if (workspace === "shared") where.AND.push({ shares: { some: { userId: context.profileId, status: "ACCEPTED" } } });
      // Folder browsing: "root" = files-origin documents not filed in a folder.
      const folderId = String(query.folderId ?? "").trim();
      if (folderId === "root") where.AND.push(filesOriginWhere, { folderId: null });
      else if (folderId) where.AND.push({ folderId });
      // Per-record folder inside a module ("Project:<id>", "HrEmployee:<id>").
      if (query.record) where.AND.push(await recordFilesWhere(prisma, companyId, String(query.record)));
      if (query.kind) where.AND.push(fileKindWhere(query.kind));
      // Papelera: a disabled file is in the trash. Lists hide it unless asked (`enabled=false`, or `all` for both);
      // the trash view shows what was deleted one by one (files that went with a folder show under that folder).
      if (workspace === "trash") {
        where.enabled = false;
        where.AND.push({ trashFolderId: null }, ...(context.admin ? [] : [trashOwnerWhere(context)]));
      } else if (String(query.enabled ?? "").toLowerCase() !== "all") where.enabled = enabled ?? true;
      if (moduleKey) where.moduleKey = moduleKey;
      if (entityType) where.entityType = entityType;
      if (mime) {
        where.mimeType = { startsWith: mime };
      }
      // PUBLIC files live in the public bucket with permanent URLs (website
      // and storefront images); the other levels are always signed.
      const visibilityFilter = String(query.visibility ?? "").trim().toUpperCase();
      if (["PUBLIC", "INTERNAL", "PRIVATE"].includes(visibilityFilter)) where.visibility = visibilityFilter;
      // Filter by the originating entity stored in metadata (e.g. HrEmployee ID)
      if (sourceEntityId) {
        where.metadata = {
          path: ["sourceEntityId"],
          equals: sourceEntityId,
        };
      }

      if (['runly.purchases', 'atlas.purchases'].includes(moduleKey) && sourceEntityId && PURCHASE_FILE_KINDS[entityType]) {
        const ids = await createPurchaseFilesService({ prisma }).existingIds({ companyId, entityType, recordId: sourceEntityId, can: key => context.admin || context.permissions.has(key) });
        // Company, ACL, workspace and format filters remain outside the origin
        // union; linking never moves or shares the original file.
        const origin = { moduleKey: where.moduleKey, entityType: where.entityType, metadata: where.metadata };
        delete where.moduleKey; delete where.metadata; where.entityType = { in: LISTED_FILE_ENTITY_TYPES };
        where.AND.push({ OR: [origin, { id: { in: ids } }] });
      }

      if (q) {
        // One company-scoped lookup avoids four searches per read and the
        // generic accent extension's 5,000-match truncation. ACL stays below.
        const patterns = splitSearchTerms(q).map((t) => `%${escapeLike(normalizeSearchText(t))}%`);
        const matches = await prisma.$queryRaw`
          SELECT id FROM file_asset WHERE entity_id = ${companyId}::uuid AND (
            atlas_unaccent(lower(coalesce(original_name, ''))) LIKE ANY (${patterns}::text[]) OR
            atlas_unaccent(lower(coalesce(object_key, ''))) LIKE ANY (${patterns}::text[]) OR
            atlas_unaccent(lower(coalesce(module_key, ''))) LIKE ANY (${patterns}::text[]) OR
            atlas_unaccent(lower(coalesce(entity_type, ''))) LIKE ANY (${patterns}::text[])
          )`;
        where.AND.push({ id: { in: matches.map(row => row.id) } });
      }

      const [total, rows] = await prisma.$transaction([
        prisma.fileAsset.count({ where }),
        prisma.fileAsset.findMany({
          where,
          // A record's own files keep the order the person gave them.
          orderBy: [...(sourceEntityId && !query.sortBy ? [{ sortOrder: "asc" }] : []), { [sortBy]: sortDir }, { id: sortDir }],
          skip,
          take,
        }),
      ]);

      const enrichedRows = includeSignedUrls ? await batchEnrichFileAssets(rows, supabaseAdmin.storage) : rows;
      return {
        data: enrichedRows.map((row) => ({ ...row, ...describeFile(row) })),
        pagination: {
          page,
          pageSize,
          total,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
        },
      };
    },

    async getById({ authUserId, activeContext, id }) {
      const context = await getUserCompanyContext(authUserId, activeContext);
      const { companyId } = context;
      const file = await ensureFileBelongsToCompany({ fileId: id, companyId, context });
      return { ...file, ...describeFile(file) };
    },

    async rename({ authUserId, activeContext, id, originalName }) {
      const context = await getUserCompanyContext(authUserId, activeContext);
      const { companyId } = context;
      const file = await ensureFileBelongsToCompany({ fileId: id, companyId, context });
      if (file.accessScope === "RESTRICTED") await access.assertAccess(file, context, "manage");
      return mutateUnlockedFile(id, { originalName: String(originalName).trim() });
    },

    async bulkDownload({ authUserId, activeContext, fileIds, mode }) {
      if (!Array.isArray(fileIds) || fileIds.length === 0) {
        throw new FilesServiceError(
          "Solicitud de descarga masiva invalida.",
          400,
        );
      }
      if (fileIds.length > (mode === "zip" ? BULK_ZIP_MAX_FILES : BULK_DOWNLOAD_MAX_FILE_IDS)) {
        throw new FilesServiceError(
          mode === "zip"
            ? `No puedes incluir mas de ${BULK_ZIP_MAX_FILES} archivos en un ZIP.`
            : "No puedes descargar mas de 50 archivos sueltos a la vez. Usa la descarga en ZIP.",
          400,
        );
      }
      if (!["direct", "zip"].includes(mode)) {
        throw new FilesServiceError(
          "Solicitud de descarga masiva invalida.",
          400,
        );
      }

      const requestedFileIds = fileIds.map((fileId) =>
        String(fileId ?? "").trim(),
      );
      if (requestedFileIds.some((fileId) => !fileId)) {
        throw new FilesServiceError(
          "Solicitud de descarga masiva invalida.",
          400,
        );
      }

      const context = await getUserCompanyContext(authUserId, activeContext);
      const { companyId } = context;
      const uniqueRequestedFileIds = [...new Set(requestedFileIds)];

      const files = await prisma.fileAsset.findMany({
        where: {
          id: { in: uniqueRequestedFileIds },
          AND: [await visibility.listWhere(context)],
          entityId: companyId,
          enabled: true,
          entityType: { in: ALLOWED_FILE_ENTITY_TYPES },
        },
      });

      if (files.length !== uniqueRequestedFileIds.length) {
        throw new FilesServiceError(
          "Uno o mas archivos no existen, no pertenecen a tu empresa o estan deshabilitados.",
          403,
        );
      }

      const totalBytes = files.reduce(
        (sum, file) => sum + Math.max(0, Number(file.sizeBytes ?? 0)),
        0,
      );
      if (mode === "zip" ? totalBytes > ZIP_MAX_BYTES : totalBytes > BULK_DOWNLOAD_MAX_TOTAL_BYTES) {
        throw new FilesServiceError(
          mode === "zip" ? "El ZIP supera el limite de 4 GB. Divide la seleccion." : "La descarga supera el limite de 250 MB por solicitud.",
          400,
        );
      }

      const fileById = new Map(files.map((file) => [file.id, file]));

      if (mode === "direct") {
        const directFiles = await Promise.all(
          requestedFileIds.map(async (fileId) => {
            const file = fileById.get(fileId);
            const { data, error } = await supabaseAdmin.storage
              .from(file.bucket)
              .createSignedUrl(file.objectKey, SIGNED_URL_SECONDS);

            if (error || !data?.signedUrl) {
              throw new FilesServiceError(
                "No se pudo generar el enlace de descarga.",
                500,
              );
            }

            return {
              id: file.id,
              originalName: file.originalName,
              mimeType: file.mimeType,
              sizeBytes: file.sizeBytes,
              signedUrl: data.signedUrl,
              expiresIn: SIGNED_URL_SECONDS,
            };
          }),
        );

        return {
          mode: "direct",
          expiresIn: SIGNED_URL_SECONDS,
          files: directFiles,
        };
      }

      // The ZIP is streamed by GET /files/zip/:ticket (a plain browser download, no auth header): the ticket carries the
      // selection already authorized here. Nothing is buffered in the API nor uploaded back to Storage.
      const zipFileName = `runly-archivos-${toLocalIso()}.zip`;
      const now = Date.now();
      for (const [key, value] of zipTickets) if (value.expiresAt < now) zipTickets.delete(key);
      const ticket = randomBytes(24).toString("base64url");
      zipTickets.set(ticket, {
        expiresAt: now + ZIP_TICKET_SECONDS * 1000,
        fileName: zipFileName,
        files: [...new Set(requestedFileIds)].map((fileId) => {
          const { bucket, objectKey, originalName } = fileById.get(fileId);
          return { bucket, objectKey, originalName };
        }),
      });

      return {
        mode: "zip",
        path: `/files/zip/${ticket}`,
        expiresIn: ZIP_TICKET_SECONDS,
        fileName: zipFileName,
        fileCount: uniqueRequestedFileIds.length,
      };
    },

    openZipTicket(ticket) {
      const entry = zipTickets.get(String(ticket ?? ""));
      return entry && entry.expiresAt > Date.now() ? entry : null;
    },

    async getSignedUrl({ authUserId, activeContext, id, variant = "full" }) {
      const context = await getUserCompanyContext(authUserId, activeContext);
      const { companyId } = context;
      const file = await ensureFileBelongsToCompany({
        fileId: id,
        companyId,
        context,
        includeDisabled: false,
      });

      // Display variants of HEIC/HEIF/TIFF are their WebP display copy ("full" stays the original, for downloads).
      if (variant !== "full" && needsDisplayCopy(file)) {
        const copy = (await signDisplayCopies({ prisma, supabaseAdmin, assets: [file], seconds: SIGNED_URL_SECONDS }))[file.id];
        if (copy) return { signedUrl: copy, expiresIn: SIGNED_URL_SECONDS, displayCopy: true };
      }

      if (!imageTransformsEnabled() && IMAGE_VARIANTS[variant] && file.mimeType.startsWith('image/')) {
        return { signedUrl: await previews.resolve(file, variant, context.profileId), expiresIn: SIGNED_URL_SECONDS };
      }

      if (file.visibility === "PUBLIC" || file.bucket === WEBSITE_BUCKET_NAME) {
        const publicUrl = publicUrlWithVariant(supabaseAdmin, file.bucket, file.objectKey, variant)
        return { signedUrl: publicUrl, expiresIn: null, permanent: true }
      }

      const signedUrl = await signedUrlWithVariant(
        supabaseAdmin,
        file.bucket,
        file.objectKey,
        variant,
        SIGNED_URL_SECONDS,
      );

      if (!signedUrl) {
        throw new FilesServiceError(
          "No se pudo generar el enlace de descarga.",
          500,
        );
      }

      return {
        signedUrl,
        expiresIn: SIGNED_URL_SECONDS,
      };
    },

    async setEnabled({ authUserId, activeContext, id, enabled }) {
      const context = await getUserCompanyContext(authUserId, activeContext);
      const { companyId } = context;
      const file = await ensureFileBelongsToCompany({ fileId: id, companyId, context });
      if (file.accessScope === "RESTRICTED") await access.assertAccess(file, context, "manage");
      return mutateUnlockedFile(id, { enabled: Boolean(enabled) });
    },

    async delete({ authUserId, activeContext, id }) {
      const context = await getUserCompanyContext(authUserId, activeContext);
      const { companyId } = context;
      const file = await ensureFileBelongsToCompany({
        fileId: id,
        companyId,
        context,
        includeDisabled: true,
      });

      if (file.accessScope === "RESTRICTED") await access.assertAccess(file, context, "manage");
      // Papelera: an active file goes to the trash (enabled=false, serialized with WOPI); deleting it again from the
      // trash removes it for good.
      if (!file.enabled) {
        const { kept } = await purgeAssets([file]);
        if (kept.length) throw new FilesServiceError("Los documentos de Office conservan su historial de versiones y no se pueden eliminar definitivamente.", 409);
        return { ok: true, purged: true };
      }
      await mutateUnlockedFile(id, { enabled: false, trashFolderId: null, trashedById: context.profileId });
      if (isFilesOrigin(file)) await publishDomainEvent(prisma, { companyId, event: "files.file.deleted", payload: fileEventPayload(file) });

      // Audit log for HR employee file deletions
      if (["runly.hr", "atlas.hr"].includes(file.moduleKey) && file.entityType === "HrEmployee") {
        const sourceEntityId = file.metadata?.sourceEntityId ?? null;
        if (sourceEntityId) {
          const actor = await prisma.userProfile.findUnique({
            where: { authUserId },
            select: { id: true },
          });
          if (actor?.id) {
            await prisma.auditLog.create({
              data: {
                actorId: actor.id,
                moduleKey: "runly.hr",
                entityType: "HrEmployee",
                entityId: String(sourceEntityId),
                action: "hr.employee.file.delete",
                metadata: {
                  fileId: file.id,
                  originalName: file.originalName,
                  mimeType: file.mimeType,
                },
              },
            });
          }
        }
      }

      return { ok: true, trashed: true };
    },

    purgeAssets,
    access,

    async setFileCover({ authUserId, activeContext, id }) {
      const context = await getUserCompanyContext(authUserId, activeContext);
      const { companyId } = context;
      const file = await ensureFileBelongsToCompany({
        fileId: id,
        companyId,
        context,
        includeDisabled: false,
      });
      const sourceEntityId = file.metadata?.sourceEntityId ?? null;
      if (!file.moduleKey || !file.entityType || !sourceEntityId) {
        throw new FilesServiceError(
          "Este archivo no pertenece a un grupo con portada.",
          400,
        );
      }
      await prisma.fileAsset.updateMany({
        where: {
          entityId: companyId,
          moduleKey: file.moduleKey,
          entityType: file.entityType,
          metadata: { path: ["sourceEntityId"], equals: sourceEntityId },
          // Only the current cover: each row write fires the per-row company lifecycle trigger.
          isCover: true,
          id: { not: file.id },
        },
        data: { isCover: false },
      });
      return prisma.fileAsset.update({
        where: { id: file.id },
        data: { isCover: true },
      });
    },

    // Mirrors useAttachmentsController.js's reorderItems/AttachmentsPanel's
    // handleMoveImage exactly: the client sends a small set of {id,
    // sortOrder} pairs to swap (not a full ordered list), the same shape
    // Inventory's reorderItemFiles already accepts. Each id is verified via
    // ensureFileBelongsToCompany (real access control, not just an
    // entityId === companyId filter) before its sortOrder is written.
    async reorderFiles({ authUserId, activeContext, items }) {
      const context = await getUserCompanyContext(authUserId, activeContext);
      const { companyId } = context;
      if (!Array.isArray(items) || items.length === 0) return { ok: true };
      const validated = [];
      for (const entry of items) {
        if (!entry || typeof entry.id !== "string") continue;
        const file = await ensureFileBelongsToCompany({
          fileId: entry.id,
          companyId,
          context,
          includeDisabled: false,
        });
        validated.push({ id: file.id, sortOrder: Number(entry.sortOrder) || 0 });
      }
      await prisma.$transaction(
        validated.map(({ id, sortOrder }) =>
          prisma.fileAsset.update({ where: { id }, data: { sortOrder } }),
        ),
      );
      return { ok: true };
    },

    async enrichFileAssets(fileAssets) {
      return enrichModuleAssets(fileAssets);
    },
    getCompanyAssets,
    getUserCompanyContext,
    visibility,
    canReadFile: (file, context) => visibility.canRead(file, context),

    async enrichFilesWithSignedUrls(associations) {
      if (!Array.isArray(associations) || associations.length === 0) return associations;
      const fileAssets = associations
        .map((a) => a.file_asset)
        .filter((fa) => fa?.id);
      if (fileAssets.length === 0) return associations;

      const enrichedAssets = await enrichModuleAssets(fileAssets);
      const enrichedMap = new Map(enrichedAssets.map((fa) => [fa.id, fa]));
      return associations.map((assoc) => ({
        ...assoc,
        file_asset: assoc.file_asset
          ? (enrichedMap.get(assoc.file_asset.id) ?? null)
          : null,
      }));
    },
  };
}

export { FilesServiceError };
// Upload rules reused by direct uploaders that have no user session (inventory supplier portal).
export { MAX_FILE_SIZE_BYTES, STORAGE_BUCKET_NAME, WEBSITE_AV_MAX_BYTES, buildModuleObjectKey, isAllowedMimeType, isWebsiteAudiovisual };
