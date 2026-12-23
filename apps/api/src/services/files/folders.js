// Folders of the runly.files explorer: a company-scoped tree of containers for
// files-origin documents. Module attachments are not filed into folders; the
// explorer shows them as virtual per-module folders (groupBy moduleKey).
// Folder visibility: admins see everything, others see COMPANY folders, their
// own PRIVATE ones and folders shared with them by name (file_folder_member,
// inherited by subfolders). A folder's public link (module_public_link,
// resourceKey folder.share) exposes the enabled files of its whole subtree.
import crypto from "node:crypto";
import { linkStatus } from "../module-public-links-service.js";
import { FilesServiceError } from "../files-service.js";
import { FILES_LINK_MODULE, FOLDER_LINK_MODES, FOLDER_UPLOAD_MODES, UPLOAD_LINK_DEFAULT_FILES, UPLOAD_LINK_MAX_DAYS, UPLOAD_LINK_MAX_FILES, serializeFileLink } from "./public-links.js";
import { FILES_ORIGIN_MODULES, folderVisibleWhere } from "./visibility.js";
import { recordGroups, visibleProjectsWhere } from "./record-folders.js";
import { createNotificationService } from "../notification-service.js";

export const FOLDER_LINK_RESOURCE = "folder.share";
export const FOLDER_SCOPES = ["PRIVATE", "COMPANY"];
export const FOLDER_SHARED_EVENT = "files.folder.shared";
const MAX_DEPTH = 8;
const MAX_FOLDERS_PER_COMPANY = 2000;
const MAX_LINKS_PER_FOLDER = 20;
const MOVE_MAX_FILES = 200;
const MAX_MEMBERS_PER_FOLDER = 200;

function cleanName(value) {
  const name = String(value ?? "").trim();
  if (!name || name.length > 120 || /[\x00-\x1f\\/]/.test(name)) {
    throw new FilesServiceError("El nombre de la carpeta no es válido (1 a 120 caracteres, sin barras).", 400);
  }
  return name;
}

export function createFilesFolders({ prisma, filesService, people, notifications = createNotificationService({ prisma }) }) {
  const can = (context, key) => context.admin || context.permissions?.has(key);
  const need = (context, key) => {
    if (!can(context, key)) throw new FilesServiceError("No tienes permiso para realizar esta acción.", 403);
  };

  async function contextFor(authUserId, activeContext) {
    const context = await filesService.getUserCompanyContext(authUserId, activeContext);
    need(context, "files.assets.read");
    return context;
  }

  const visibleWhere = (context) => folderVisibleWhere(prisma, context);

  // Folders in the trash: the trashed roots and everything under them.
  function trashedIds(all) {
    const roots = all.filter((f) => f.trashedAt);
    return new Set(roots.flatMap((f) => descendantIds(all, f.id)));
  }

  async function visibleFolder(context, id) {
    const folder = id ? await prisma.fileFolder.findFirst({ where: { id, ...(await visibleWhere(context)) } }) : null;
    if (!folder || trashedIds((await chain(context.companyId, folder.id)).all).has(folder.id)) {
      throw new FilesServiceError("Carpeta no encontrada.", 404);
    }
    return folder;
  }

  async function manageableFolder(context, id) {
    const folder = await visibleFolder(context, id);
    if (!context.admin && folder.createdById !== context.profileId) {
      throw new FilesServiceError("Solo quien creó la carpeta o un administrador puede modificarla.", 403);
    }
    return folder;
  }

  // Ancestor chain (root first) of a folder, bounded to survive bad data.
  async function chain(companyId, folderId) {
    const all = await prisma.fileFolder.findMany({ where: { companyId }, select: { id: true, parentId: true, name: true, scope: true, trashedAt: true } });
    const byId = new Map(all.map((f) => [f.id, f]));
    const path = [];
    let cursor = byId.get(folderId);
    while (cursor && path.length <= MAX_DEPTH + 1) {
      path.unshift(cursor);
      cursor = cursor.parentId ? byId.get(cursor.parentId) : null;
    }
    return { path, byId, all };
  }

  function descendantIds(all, rootId) {
    const children = new Map();
    for (const f of all) children.set(f.parentId, [...(children.get(f.parentId) ?? []), f.id]);
    const out = [];
    const stack = [rootId];
    while (stack.length) {
      const id = stack.pop();
      out.push(id);
      for (const child of children.get(id) ?? []) stack.push(child);
    }
    return out;
  }

  async function assertNameFree(companyId, parentId, name, exceptId = null) {
    const clash = await prisma.fileFolder.findFirst({
      where: { companyId, parentId: parentId ?? null, trashedAt: null, name: { equals: name, mode: "insensitive" }, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
      select: { id: true },
    });
    if (clash) throw new FilesServiceError("Ya existe una carpeta con ese nombre aquí.", 409);
  }

  async function audit(context, folderId, action, metadata = {}) {
    await prisma.auditLog.create({
      data: { companyId: context.companyId, actorId: context.profileId, moduleKey: FILES_LINK_MODULE, entityType: "FileFolder", entityId: folderId, action, metadata },
    });
  }

  const serialize = (f) => ({ id: f.id, parentId: f.parentId, name: f.name, scope: f.scope, createdById: f.createdById, createdAt: f.createdAt, updatedAt: f.updatedAt });

  // Tree for the sidebar: every visible folder plus how many files-origin
  // files each holds, and the per-module virtual folders with their counts.
  async function tree({ authUserId, activeContext }) {
    const context = await contextFor(authUserId, activeContext);
    const hidden = trashedIds((await chain(context.companyId, null)).all);
    const folders = (await prisma.fileFolder.findMany({ where: await visibleWhere(context), orderBy: { name: "asc" }, include: { _count: { select: { members: true } } } }))
      .filter((f) => !hidden.has(f.id));
    const visibleIds = new Set(folders.map((f) => f.id));
    const filesOrigin = { entityType: "AtlasFile", OR: [{ moduleKey: null }, { moduleKey: { in: FILES_ORIGIN_MODULES } }] };
    const readable = await filesService.visibility.listWhere(context);
    const [perFolder, perModule] = await Promise.all([
      prisma.fileAsset.groupBy({ by: ["folderId"], where: { entityId: context.companyId, enabled: true, folderId: { not: null }, AND: [readable] }, _count: { _all: true } }),
      prisma.fileAsset.groupBy({
        by: ["moduleKey"],
        where: { entityId: context.companyId, enabled: true, entityType: { not: "CanvasThumbnail" }, AND: [readable, { NOT: filesOrigin }] },
        _count: { _all: true },
      }),
    ]);
    const counts = new Map(perFolder.map((r) => [r.folderId, r._count._all]));
    const modules = perModule.filter((r) => r.moduleKey).map((r) => ({ moduleKey: r.moduleKey, count: r._count._all }));
    // Projects get a folder each from the moment they exist, files or not.
    if (!modules.some((m) => m.moduleKey === "runly.projects") && (await prisma.project.count({ where: visibleProjectsWhere(context) }))) {
      modules.push({ moduleKey: "runly.projects", count: 0 });
    }
    return {
      folders: folders.map((f) => ({
        ...serialize(f),
        // A folder shared by name whose parent the caller cannot see shows at the top.
        parentId: f.parentId && visibleIds.has(f.parentId) ? f.parentId : null,
        memberCount: f._count.members,
        fileCount: counts.get(f.id) ?? 0,
      })),
      modules,
    };
  }

  // Per-record folders of one module folder (one per project, employee...).
  async function records({ authUserId, activeContext, moduleKey }) {
    const context = await contextFor(authUserId, activeContext);
    return recordGroups(prisma, context, moduleKey, await filesService.visibility.listWhere(context));
  }

  // ---- people a folder is shared with (owner or admin) -------------------
  async function listMembers({ authUserId, activeContext, folderId }) {
    const context = await contextFor(authUserId, activeContext);
    const folder = await manageableFolder(context, folderId);
    const rows = await prisma.fileFolderMember.findMany({ where: { folderId: folder.id }, orderBy: { createdAt: "asc" } });
    const users = await people.attachAvatarUrls(
      await prisma.userProfile.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, displayName: true, email: true, avatarFileId: true } }),
      context.companyId,
    );
    return rows.map((r) => ({ userId: r.userId, createdAt: r.createdAt, user: users.find((u) => u.id === r.userId) ?? null }));
  }

  async function memberCandidates({ authUserId, activeContext, folderId, q = "" }) {
    const context = await contextFor(authUserId, activeContext);
    const folder = await manageableFolder(context, folderId);
    const taken = new Set((await prisma.fileFolderMember.findMany({ where: { folderId: folder.id }, select: { userId: true } })).map((r) => r.userId));
    taken.add(folder.createdById);
    return (await people.searchPeople(context, String(q ?? ""))).filter((u) => !taken.has(u.id));
  }

  async function addMembers({ authUserId, activeContext, folderId, userIds }) {
    const context = await contextFor(authUserId, activeContext);
    const folder = await manageableFolder(context, folderId);
    const wanted = [...new Set(userIds)].filter((id) => id !== folder.createdById);
    // Only active people of this company can be added.
    const valid = await prisma.membership.findMany({
      where: { companyId: context.companyId, enabled: true, userId: { in: wanted }, user: { enabled: true, isBot: false } },
      select: { userId: true },
    });
    if (valid.length !== wanted.length) throw new FilesServiceError("Algunas personas no pertenecen a la empresa.", 400);
    const existing = new Set((await prisma.fileFolderMember.findMany({ where: { folderId: folder.id }, select: { userId: true } })).map((r) => r.userId));
    const added = wanted.filter((id) => !existing.has(id) && id !== context.profileId);
    if (existing.size + wanted.length > MAX_MEMBERS_PER_FOLDER) throw new FilesServiceError("Esta carpeta alcanzó el máximo de personas.", 409);
    await prisma.fileFolderMember.createMany({
      data: wanted.map((userId) => ({ folderId: folder.id, userId, invitedById: context.profileId })),
      skipDuplicates: true,
    });
    await audit(context, folder.id, "files.folder.member.add", { userIds: wanted });
    if (added.length) {
      // A failed notification never undoes the share.
      try {
        await notifications.publish({
          companyId: context.companyId,
          actorId: context.profileId,
          input: {
            eventType: FOLDER_SHARED_EVENT,
            title: "Compartieron una carpeta contigo",
            body: `Ahora puedes ver «${folder.name}» y los archivos que contiene.`,
            link: `/app/m/runly.files?workspace=folders&folder=${folder.id}`,
            recipients: { userIds: added },
            channels: ["in_app", "email", "web_push"],
            sourceType: "FileFolder",
            sourceId: folder.id,
            metadata: { folderId: folder.id },
          },
        });
      } catch (error) {
        console.error(`[${FOLDER_SHARED_EVENT}]`, error?.message ?? error);
      }
    }
    return listMembers({ authUserId, activeContext, folderId: folder.id });
  }

  async function removeMember({ authUserId, activeContext, folderId, userId }) {
    const context = await contextFor(authUserId, activeContext);
    const folder = await manageableFolder(context, folderId);
    await prisma.fileFolderMember.deleteMany({ where: { folderId: folder.id, userId } });
    await audit(context, folder.id, "files.folder.member.remove", { userId });
    return { userId };
  }

  async function create({ authUserId, activeContext, name, parentId = null, scope = "PRIVATE" }) {
    const context = await contextFor(authUserId, activeContext);
    need(context, "files.assets.create");
    if (!FOLDER_SCOPES.includes(scope)) throw new FilesServiceError("Alcance no válido.", 400);
    const clean = cleanName(name);
    let depth = 1;
    let effectiveScope = scope;
    if (parentId) {
      const parent = await visibleFolder(context, parentId);
      depth = (await chain(context.companyId, parent.id)).path.length + 1;
      // A subfolder of a shared folder is shared too: it lives inside it.
      if (parent.scope === "COMPANY") effectiveScope = "COMPANY";
    }
    if (depth > MAX_DEPTH) throw new FilesServiceError(`Máximo ${MAX_DEPTH} niveles de carpetas.`, 400);
    if ((await prisma.fileFolder.count({ where: { companyId: context.companyId } })) >= MAX_FOLDERS_PER_COMPANY) {
      throw new FilesServiceError("Alcanzaste el máximo de carpetas.", 409);
    }
    await assertNameFree(context.companyId, parentId, clean);
    const folder = await prisma.fileFolder.create({
      data: { companyId: context.companyId, parentId, name: clean, scope: effectiveScope, createdById: context.profileId },
    });
    await audit(context, folder.id, "files.folder.create", { name: clean, parentId });
    return { ...serialize(folder), fileCount: 0 };
  }

  async function update({ authUserId, activeContext, id, name, scope, parentId }) {
    const context = await contextFor(authUserId, activeContext);
    need(context, "files.assets.update");
    const folder = await manageableFolder(context, id);
    const data = {};
    if (name !== undefined) {
      data.name = cleanName(name);
    }
    if (scope !== undefined) {
      if (!FOLDER_SCOPES.includes(scope)) throw new FilesServiceError("Alcance no válido.", 400);
      data.scope = scope;
    }
    if (parentId !== undefined && parentId !== folder.parentId) {
      const { all } = await chain(context.companyId, folder.id);
      if (parentId) {
        if (descendantIds(all, folder.id).includes(parentId)) throw new FilesServiceError("No puedes mover una carpeta dentro de sí misma.", 400);
        const target = await visibleFolder(context, parentId);
        const depth = (await chain(context.companyId, target.id)).path.length + 1;
        if (depth > MAX_DEPTH) throw new FilesServiceError(`Máximo ${MAX_DEPTH} niveles de carpetas.`, 400);
      }
      data.parentId = parentId;
    }
    if (!Object.keys(data).length) return serialize(folder);
    await assertNameFree(context.companyId, data.parentId !== undefined ? data.parentId : folder.parentId, data.name ?? folder.name, folder.id);
    const updated = await prisma.$transaction(async (db) => {
      const row = await db.fileFolder.update({ where: { id: folder.id }, data });
      // Sharing a folder with the company shares the folders inside it; its
      // files keep their own access.
      if (data.scope === "COMPANY") {
        const { all } = await chain(context.companyId, folder.id);
        await db.fileFolder.updateMany({ where: { id: { in: descendantIds(all, folder.id) } }, data: { scope: "COMPANY" } });
      }
      return row;
    });
    await audit(context, folder.id, "files.folder.update", data);
    return serialize(updated);
  }

  // Papelera: deleting a folder sends it to the trash with its whole subtree. Its active files are disabled and remember
  // the folder (trashFolderId), so restoring it brings back exactly them. Public links of the subtree are revoked.
  async function remove({ authUserId, activeContext, id }) {
    const context = await contextFor(authUserId, activeContext);
    need(context, "files.assets.delete");
    const folder = await manageableFolder(context, id);
    const subtree = descendantIds((await chain(context.companyId, folder.id)).all, folder.id);
    // Batch (not interactive) transaction: a 744-file folder outlived the 5 s interactive timeout in production.
    const [, files] = await prisma.$transaction([
      prisma.fileFolder.update({ where: { id: folder.id }, data: { trashedAt: new Date(), trashedById: context.profileId } }),
      prisma.fileAsset.updateMany({ where: { entityId: context.companyId, folderId: { in: subtree }, enabled: true }, data: { enabled: false, trashFolderId: folder.id, trashedById: context.profileId } }),
      prisma.modulePublicLink.updateMany({
        where: { companyId: context.companyId, moduleKey: FILES_LINK_MODULE, resourceKey: FOLDER_LINK_RESOURCE, recordId: { in: subtree }, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    await audit(context, folder.id, "files.folder.trash", { name: folder.name, files: files.count });
    return { id: folder.id, trashed: true, files: files.count };
  }

  // A trashed folder the caller may restore or purge: admins, whoever deleted it and its creator.
  async function trashedFolder(context, id) {
    const folder = id ? await prisma.fileFolder.findFirst({ where: { id, companyId: context.companyId, trashedAt: { not: null } } }) : null;
    if (!folder || (!context.admin && ![folder.trashedById, folder.createdById].includes(context.profileId))) {
      throw new FilesServiceError("La carpeta no está en tu papelera.", 404);
    }
    return folder;
  }

  async function listTrash({ authUserId, activeContext }) {
    const context = await contextFor(authUserId, activeContext);
    const rows = await prisma.fileFolder.findMany({
      where: { companyId: context.companyId, trashedAt: { not: null }, ...(context.admin ? {} : { OR: [{ trashedById: context.profileId }, { createdById: context.profileId }] }) },
      orderBy: { trashedAt: "desc" },
    });
    const counts = rows.length ? await prisma.fileAsset.groupBy({ by: ["trashFolderId"], where: { trashFolderId: { in: rows.map((f) => f.id) } }, _count: { _all: true } }) : [];
    return rows.map((f) => ({ ...serialize(f), trashedAt: f.trashedAt, trashedById: f.trashedById, fileCount: counts.find((c) => c.trashFolderId === f.id)?._count._all ?? 0 }));
  }

  // Restores a folder and the files that went with it. Its parent gone or in the trash: it comes back at the root;
  // a name already taken there gets " (restaurada)".
  async function restore({ authUserId, activeContext, id }) {
    const context = await contextFor(authUserId, activeContext);
    need(context, "files.assets.delete");
    const folder = await trashedFolder(context, id);
    const { all } = await chain(context.companyId, folder.id);
    const parentOk = folder.parentId && all.some((f) => f.id === folder.parentId) && !trashedIds(all).has(folder.parentId);
    const parentId = parentOk ? folder.parentId : null;
    const taken = await prisma.fileFolder.findFirst({ where: { companyId: context.companyId, parentId, trashedAt: null, name: { equals: folder.name, mode: "insensitive" } }, select: { id: true } });
    const [, files] = await prisma.$transaction([
      prisma.fileFolder.update({ where: { id: folder.id }, data: { trashedAt: null, trashedById: null, parentId, ...(taken ? { name: `${folder.name} (restaurada)`.slice(0, 120) } : {}) } }),
      prisma.fileAsset.updateMany({ where: { trashFolderId: folder.id, enabled: false }, data: { enabled: true, trashFolderId: null, trashedById: null } }),
    ]);
    await audit(context, folder.id, "files.folder.restore", { name: folder.name, files: files.count });
    return { id: folder.id, restored: true, files: files.count };
  }

  // Permanent delete of a trashed folder: the files that went with it, then the folders (children first: the parent FK
  // restricts). Office/versioned files keep their history and stay in the trash on their own.
  async function purgeById(companyId, folderId) {
    const { all } = await chain(companyId, folderId);
    const subtree = descendantIds(all, folderId);
    const files = await prisma.fileAsset.findMany({ where: { entityId: companyId, trashFolderId: { in: subtree }, enabled: false } });
    const { purged, kept } = await filesService.purgeAssets(files);
    if (purged.length + kept.length < files.length) throw new FilesServiceError("No se pudieron eliminar todos los archivos. Intenta de nuevo.", 503);
    if (kept.length) await prisma.fileAsset.updateMany({ where: { id: { in: kept.map((f) => f.id) } }, data: { trashFolderId: null, folderId: null } });
    for (const id of [...subtree].reverse()) await prisma.fileFolder.delete({ where: { id } });
    return { id: folderId, purged: purged.length, kept: kept.length };
  }

  async function purge({ authUserId, activeContext, id }) {
    const context = await contextFor(authUserId, activeContext);
    need(context, "files.assets.delete");
    const folder = await trashedFolder(context, id);
    const result = await purgeById(context.companyId, folder.id);
    await audit(context, folder.id, "files.folder.purge", { name: folder.name, files: result.purged });
    return result;
  }

  // Files-origin documents the caller owns (or any, for admins) go into a
  // folder (null = root). Moving into a shared folder shares the file with the
  // company so the folder is not full of files its members cannot open.
  async function moveFiles({ authUserId, activeContext, fileIds, folderId = null }) {
    const context = await contextFor(authUserId, activeContext);
    need(context, "files.assets.update");
    if (!Array.isArray(fileIds) || !fileIds.length || fileIds.length > MOVE_MAX_FILES) throw new FilesServiceError("Selección de archivos no válida.", 400);
    const folder = folderId ? await visibleFolder(context, folderId) : null;
    const files = await prisma.fileAsset.findMany({
      where: { id: { in: fileIds }, entityId: context.companyId, entityType: "AtlasFile", OR: [{ moduleKey: null }, { moduleKey: { in: FILES_ORIGIN_MODULES } }] },
      select: { id: true, uploadedById: true, officeLock: true, officeLockExpiresAt: true },
    });
    if (files.length !== new Set(fileIds).size) throw new FilesServiceError("Algunos archivos no se pueden mover (pertenecen a otro módulo).", 400);
    for (const file of files) {
      if (!context.admin && file.uploadedById !== context.profileId) throw new FilesServiceError("Solo puedes mover tus propios archivos.", 403);
      if (file.officeLock && new Date(file.officeLockExpiresAt).getTime() > Date.now()) {
        throw new FilesServiceError("Un documento está abierto en Office. Ciérralo antes de moverlo.", 409);
      }
    }
    await prisma.fileAsset.updateMany({
      where: { id: { in: files.map((f) => f.id) } },
      data: { folderId: folder?.id ?? null, ...(folder?.scope === "COMPANY" ? { accessScope: "COMPANY" } : {}) },
    });
    await audit(context, folder?.id ?? context.companyId, "files.folder.move_files", { fileIds: files.map((f) => f.id), folderId: folder?.id ?? null });
    return { moved: files.length };
  }

  // ---- public links (owner or admin) ------------------------------------
  const linkScope = (companyId, folderId) => ({ companyId, moduleKey: FILES_LINK_MODULE, resourceKey: FOLDER_LINK_RESOURCE, recordId: folderId });

  async function listLinks({ authUserId, activeContext, folderId }) {
    const context = await contextFor(authUserId, activeContext);
    const folder = await manageableFolder(context, folderId);
    const rows = await prisma.modulePublicLink.findMany({ where: linkScope(context.companyId, folder.id), orderBy: { createdAt: "desc" }, take: MAX_LINKS_PER_FOLDER });
    return rows.map(serializeFileLink);
  }

  async function createLink({ authUserId, activeContext, folderId, input = {} }) {
    const context = await contextFor(authUserId, activeContext);
    const folder = await manageableFolder(context, folderId);
    const mode = input.mode ?? "view";
    if (!FOLDER_LINK_MODES.includes(mode)) throw new FilesServiceError("El modo del enlace no es válido.", 400);
    const upload = FOLDER_UPLOAD_MODES.includes(mode);
    if (upload) need(context, "files.assets.create");
    // Upload links always expire (default 7 days, at most 30) and accept a bounded number of files (maxUses).
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : upload ? new Date(Date.now() + 7 * 86_400_000) : null;
    if (expiresAt && (Number.isNaN(expiresAt.getTime()) || expiresAt <= new Date())) throw new FilesServiceError("La fecha de vencimiento debe ser futura.", 400);
    if (upload && expiresAt > new Date(Date.now() + (UPLOAD_LINK_MAX_DAYS + 1) * 86_400_000)) throw new FilesServiceError(`Un enlace para subir archivos dura como máximo ${UPLOAD_LINK_MAX_DAYS} días.`, 400);
    const maxUses = input.maxUses == null || input.maxUses === "" ? (upload ? UPLOAD_LINK_DEFAULT_FILES : null) : Number(input.maxUses);
    if (maxUses != null && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > (upload ? UPLOAD_LINK_MAX_FILES : 1_000_000))) {
      throw new FilesServiceError(upload ? `Un enlace para subir archivos acepta de 1 a ${UPLOAD_LINK_MAX_FILES} archivos.` : "El máximo de usos no es válido.", 400);
    }
    const active = await prisma.modulePublicLink.count({ where: { ...linkScope(context.companyId, folder.id), revokedAt: null } });
    if (active >= MAX_LINKS_PER_FOLDER) throw new FilesServiceError("Esta carpeta alcanzó el máximo de enlaces activos.", 409);
    const link = await prisma.modulePublicLink.create({
      data: {
        ...linkScope(context.companyId, folder.id), token: crypto.randomBytes(32).toString("base64url"), mode,
        label: input.label ? String(input.label).trim().slice(0, 120) || null : null, expiresAt, maxUses, createdByUserId: context.profileId,
      },
    });
    await audit(context, folder.id, "files.folder.link.create", { linkId: link.id, mode, expiresAt, maxUses });
    return serializeFileLink(link);
  }

  async function revokeLink({ authUserId, activeContext, folderId, linkId }) {
    const context = await contextFor(authUserId, activeContext);
    const folder = await manageableFolder(context, folderId);
    const link = await prisma.modulePublicLink.findFirst({ where: { ...linkScope(context.companyId, folder.id), id: linkId } });
    if (!link) throw new FilesServiceError("Enlace no encontrado.", 404);
    if (link.revokedAt) return serializeFileLink(link);
    const updated = await prisma.modulePublicLink.update({ where: { id: link.id }, data: { revokedAt: new Date() } });
    await audit(context, folder.id, "files.folder.link.revoke", { linkId: link.id });
    return serializeFileLink(updated);
  }

  return {
    tree, records, create, update, remove, moveFiles, listLinks, createLink, revokeLink,
    listMembers, memberCandidates, addMembers, removeMember, descendantIds, linkStatus,
    listTrash, restore, purge, purgeById,
  };
}
