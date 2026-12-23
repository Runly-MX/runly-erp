// Papelera of runly.files (spec 2026-12-23-files-trash-design): bulk move to trash, restore, permanent delete and empty.
// A trashed file is enabled=false; files that went with a folder carry trashFolderId and follow that folder.
import { FilesServiceError, trashOwnerWhere } from "../files-service.js";

const MAX_ITEMS = 2000;

export function createFilesTrash({ prisma, filesService, folders }) {
  const ids = (list) => {
    const out = [...new Set(Array.isArray(list) ? list : [])];
    if (out.length > MAX_ITEMS) throw new FilesServiceError(`Máximo ${MAX_ITEMS} elementos por operación.`, 400);
    return out;
  };
  const base = (args) => ({ authUserId: args.authUserId, activeContext: args.activeContext });

  // Individually trashed files the caller may restore or purge (whoever deleted them; admins all).
  async function trashedFiles(context, where = {}) {
    const files = await prisma.fileAsset.findMany({
      where: { entityId: context.companyId, enabled: false, trashFolderId: null, ...where, ...(context.admin ? {} : trashOwnerWhere(context)) },
    });
    for (const file of files) if (file.accessScope === "RESTRICTED") await filesService.access.assertAccess(file, context, "manage");
    return files;
  }

  // Each file goes through files-service (access, Office lock, events); only active ones, so this never purges.
  async function trash(args) {
    const fileIds = ids(args.fileIds);
    const folderIds = ids(args.folderIds);
    const context = await filesService.getUserCompanyContext(args.authUserId, args.activeContext);
    const active = await prisma.fileAsset.findMany({ where: { id: { in: fileIds }, entityId: context.companyId, enabled: true }, select: { id: true } });
    const failed = [];
    for (const { id } of active) {
      try { await filesService.delete({ ...base(args), id }); } catch (error) { failed.push({ id, error: error.message }); }
    }
    let folderFiles = 0;
    for (const id of folderIds) {
      try { folderFiles += (await folders.remove({ ...base(args), id })).files; } catch (error) { failed.push({ id, error: error.message }); }
    }
    return { files: active.length - failed.filter((f) => fileIds.includes(f.id)).length, folders: folderIds.length - failed.filter((f) => folderIds.includes(f.id)).length, folderFiles, failed };
  }

  // A file whose folder is gone or in the trash comes back at the root.
  async function restore(args) {
    const fileIds = ids(args.fileIds);
    const folderIds = ids(args.folderIds);
    const context = await filesService.getUserCompanyContext(args.authUserId, args.activeContext);
    const files = fileIds.length ? await trashedFiles(context, { id: { in: fileIds } }) : [];
    if (files.length) {
      const all = await prisma.fileFolder.findMany({ where: { companyId: context.companyId }, select: { id: true, parentId: true, trashedAt: true } });
      const hidden = new Set(all.filter((f) => f.trashedAt).flatMap((f) => folders.descendantIds(all, f.id)));
      const live = new Set(all.filter((f) => !hidden.has(f.id)).map((f) => f.id));
      const homeless = files.filter((f) => f.folderId && !live.has(f.folderId)).map((f) => f.id);
      await prisma.$transaction([
        prisma.fileAsset.updateMany({ where: { id: { in: files.map((f) => f.id) }, enabled: false }, data: { enabled: true, trashFolderId: null, trashedById: null } }),
        prisma.fileAsset.updateMany({ where: { id: { in: homeless } }, data: { folderId: null } }),
      ]);
    }
    const failed = [];
    for (const id of folderIds) {
      try { await folders.restore({ ...base(args), id }); } catch (error) { failed.push({ id, error: error.message }); }
    }
    return { files: files.length, folders: folderIds.length - failed.length, failed };
  }

  async function purge(args) {
    const fileIds = ids(args.fileIds);
    const folderIds = ids(args.folderIds);
    const context = await filesService.getUserCompanyContext(args.authUserId, args.activeContext);
    const { purged, kept } = fileIds.length ? await filesService.purgeAssets(await trashedFiles(context, { id: { in: fileIds } })) : { purged: [], kept: [] };
    const failed = [];
    for (const id of folderIds) {
      try { await folders.purge({ ...base(args), id }); } catch (error) { failed.push({ id, error: error.message }); }
    }
    return { files: purged.length, kept: kept.length, folders: folderIds.length - failed.length, failed };
  }

  // Everything in the caller's trash (the company's for admins), in batches.
  async function empty(args) {
    const context = await filesService.getUserCompanyContext(args.authUserId, args.activeContext);
    let files = 0;
    const kept = new Set();
    for (;;) {
      const batch = await trashedFiles(context, { id: { notIn: [...kept] } }).then((rows) => rows.slice(0, 500));
      if (!batch.length) break;
      const result = await filesService.purgeAssets(batch);
      files += result.purged.length;
      result.kept.forEach((f) => kept.add(f.id));
      if (!result.purged.length) break;
    }
    const failed = [];
    let folderCount = 0;
    for (const folder of await folders.listTrash(base(args))) {
      try { await folders.purge({ ...base(args), id: folder.id }); folderCount++; } catch (error) { failed.push({ id: folder.id, error: error.message }); }
    }
    return { files, kept: kept.size, folders: folderCount, failed };
  }

  return { trash, restore, purge, empty };
}
