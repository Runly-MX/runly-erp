import { folderVisibleWhere } from '../files/visibility.js';
import { createCompanyModuleService } from '../company-module-service.js';
import { canReadModule } from './module-access.js';

const fail = (message = 'Carpeta no disponible.', status = 404) => { throw Object.assign(new Error(message), { status, code: status === 409 ? 'ambiguous_path' : status === 404 ? 'not_found' : 'invalid_scope' }); };
const safeMetadata = f => ({ id: f.id, name: f.originalName, mimeType: f.mimeType, sizeBytes: Number(f.sizeBytes),
  folderId: f.folderId, revision: f.contentRevision, createdAt: f.createdAt, updatedAt: f.updatedAt,
  tags: Array.isArray(f.metadata?.tags) ? f.metadata.tags.filter(t => typeof t === 'string').slice(0, 50) : [],
  link: `/app/m/runly.files?fileId=${f.id}` });

export function createFileDiscovery({ prisma, files }) {
  const fileContext = ctx => files.getUserCompanyContext(ctx.args.authUserId, ctx.args.activeContext);
  async function folders(ctx) {
    const fc = await fileContext(ctx);
    const rows = await prisma.fileFolder.findMany({ where: await folderVisibleWhere(prisma, fc),
      select: { id: true, parentId: true, name: true, scope: true, createdById: true }, orderBy: { id: 'asc' }, take: 10001 });
    if (rows.length > 10000) fail('Hay demasiadas carpetas para resolver esta ruta de forma segura.', 422);
    const visible = new Set(rows.map(f => f.id));
    return rows.map(f => ({ ...f, parentId: visible.has(f.parentId) ? f.parentId : null }));
  }
  function rootMatches(folder, root, ctx) {
    return root === 'mine' ? folder.scope === 'PRIVATE' && folder.createdById === ctx.a.actorProfileId
      : root === 'company' ? folder.scope === 'COMPANY' : folder.scope === 'PRIVATE' && folder.createdById !== ctx.a.actorProfileId;
  }
  async function resolve(ctx, path) {
    const segments = path.split('/').filter(Boolean);
    const root = { 'Mis carpetas': 'mine', 'Carpetas empresariales': 'company', 'Carpetas compartidas': 'shared' }[segments.shift()];
    if (!root || !segments.length || segments.some(s => ['.', '..'].includes(s))) fail('Usa una raíz y segmentos de carpeta visibles.', 422);
    const tree = await folders(ctx);
    let parentId = null, found;
    for (const segment of segments) {
      const candidates = tree.filter(f => f.parentId === parentId && f.name === segment && (parentId !== null || rootMatches(f, root, ctx)));
      if (candidates.length > 1) fail('La ruta es ambigua. Selecciona el ID de la carpeta visible.', 409);
      if (!candidates.length) fail();
      found = candidates[0]; parentId = found.id;
    }
    return { folder: found, path, root };
  }
  async function folderIds(ctx, folderId, recursive = false) {
    const tree = await folders(ctx);
    if (!tree.some(f => f.id === folderId)) fail();
    const ids = new Set([folderId]);
    if (recursive) for (let changed = true; changed;) {
      changed = false;
      for (const f of tree) if (ids.has(f.parentId) && !ids.has(f.id)) { ids.add(f.id); changed = true; }
    }
    return [...ids];
  }
  async function where(ctx, input) {
    if (input.fromDate && input.toDate && new Date(input.fromDate) > new Date(input.toDate)) fail('Rango de fechas no válido.', 422);
    const fc = await fileContext(ctx);
    // Scopes narrow the existing Files ACL; they never grant record access.
    const moduleRows = ctx.access ? await ctx.access.modules(ctx.a) : await prisma.runlyModule.findMany({ where: { enabled: true, status: 'INSTALLED' }, select: { id: true, key: true, manifest: true } });
    const disabled = ctx.access ? new Set() : await createCompanyModuleService({ prisma }).listDisabledModuleIds(ctx.scope.companyId);
    const allowed = moduleRows.filter(m => !disabled.has(m.id) && ctx.auth.scopes.includes(`${m.key.replace(/^atlas\./, 'runly.').slice(6)}:read`) && typeof m.manifest?.acl?.module === 'string' && ctx.a.can(m.manifest.acl.module)).map(m => m.key);
    const custom = ctx.auth.scopes.includes('core:read') ? moduleRows.filter(m => m.key.startsWith('custom.') && !disabled.has(m.id) && canReadModule(m, ctx.a.can)).map(m => ({ moduleKey: m.key, entityType: { in: (m.manifest.permissions ?? []).filter(p => typeof p.key === 'string' && p.key.endsWith('.read') && ctx.a.can(p.key)).map(p => p.key.slice(0, -5)) } })) : [];
    const constraints = [await files.visibility.listWhere(fc), { OR: [{ moduleKey: null }, { moduleKey: { in: [...new Set(['runly.files', 'atlas.files', ...allowed])] } }, ...custom] }];
    if (input.folderId) constraints.push({ folderId: { in: await folderIds(ctx, input.folderId, input.recursive) } });
    if (input.mimePrefix) constraints.push({ mimeType: { startsWith: input.mimePrefix } });
    if (input.evidenceClass === 'image') constraints.push({ mimeType: { startsWith: 'image/' } }, { mimeType: { not: 'image/svg+xml' } });
    if (input.evidenceClass === 'document') constraints.push({ NOT: { mimeType: { startsWith: 'image/' } } });
    if (input.moduleKey) constraints.push({ moduleKey: input.moduleKey });
    if (input.fromDate || input.toDate) constraints.push({ createdAt: { ...(input.fromDate ? { gte: new Date(input.fromDate) } : {}), ...(input.toDate ? { lte: new Date(input.toDate) } : {}) } });
    for (const p of input.properties ?? []) constraints.push({ metadata: { path: ['properties', p.key], equals: p.value } });
    return { entityId: ctx.scope.companyId, enabled: true, entityType: { not: 'CanvasThumbnail' }, AND: constraints };
  }
  async function items(ctx, input) {
    const filter = await where(ctx, input);
    const rows = await prisma.fileAsset.findMany({ where: { ...filter, ...(input.after ? { id: { gt: input.after } } : {}) }, orderBy: { id: 'asc' }, take: input.limit + 1 });
    const count = await prisma.fileAsset.count({ where: filter });
    const visible = rows.slice(0, input.limit);
    return { items: visible.map(safeMetadata), total: count, nextAfter: rows.length > input.limit ? visible.at(-1).id : null,
      consistency: 'live-keyset', untrusted: true };
  }
  async function list(ctx, input) {
    let rows = await folders(ctx);
    rows = rows.filter(f => input.parentId ? f.parentId === input.parentId : f.parentId === null && rootMatches(f, input.root, ctx));
    return { folders: rows.slice(input.offset, input.offset + input.limit), total: rows.length,
      nextOffset: rows.length > input.offset + input.limit ? input.offset + input.limit : null };
  }
  async function details(ctx, file) {
    const versions = await prisma.fileAssetVersion.findMany({ where: { fileId: file.id }, select: { revision: true, originalName: true, mimeType: true, sizeBytes: true, checksum: true, createdAt: true }, orderBy: { revision: 'desc' }, take: 50 });
    return { ...safeMetadata(file), properties: file.metadata?.properties ?? {},
      relations: [], relationsNotice: 'Consulta files_record_attachments con un destino autorizado; no se exponen destinos sin revalidar.',
      versions: versions.map(v => ({ ...v, sizeBytes: Number(v.sizeBytes) })), versionsLimited: versions.length === 50,
      currentVersion: file.contentRevision };
  }
  return { folders, resolve, folderIds, where, items, list, details, safeMetadata };
}
