import { createFilesService } from '../files-service.js';
import { createFileDiscovery } from './file-discovery.js';
import { createContentIntelligence } from '../content-intelligence/service.js';
import { createFileSearch } from './file-search.js';
import { requireIntelligence as check } from './canonical.js';

export function createInventoryEvidence({ prisma, supabaseAdmin, originModules = ['runly.inventory', 'atlas.inventory'], allowCustomModules = false }) {
  const files = createFilesService({ prisma, supabaseAdmin }), discovery = createFileDiscovery({ prisma, files });
  const content = createContentIntelligence({ prisma, filesService: files, supabaseAdmin });
  const searcher = createFileSearch({ prisma, discovery, content });
  function args(ctx) {
    check(ctx.can('files.assets.read') && ctx.readScopes?.includes('files:read'), 'permission_denied', 'Se requiere consentimiento y permiso de Files.', 403);
    return { authUserId: ctx.actorAuthUserId, activeContext: { companyId: ctx.companyId, profileId: ctx.actorProfileId, isAdmin: ctx.isAdmin, permissionSet: ctx.permissionSet } };
  }
  const fileContext = ctx => ({ a: ctx, scope: { companyId: ctx.companyId }, args: args(ctx), auth: { scopes: ctx.readScopes } });
  const where = async ctx => { await ctx.assertModule?.('runly.files'); return discovery.where(fileContext(ctx), {}); };
  async function file(ctx, id) {
    await ctx.assertModule?.('runly.files');
    const row = await files.getById({ ...args(ctx), id });
    const custom = allowCustomModules && row.moduleKey?.startsWith('custom.');
    check(row.enabled && (!row.moduleKey || custom || ['runly.files', 'atlas.files', ...originModules].includes(row.moduleKey)), 'file_unavailable', 'Archivo no disponible para esta capacidad.', 404);
    if (row.moduleKey && !['runly.files', 'atlas.files'].includes(row.moduleKey)) { const key = row.moduleKey.replace(/^atlas\./, 'runly.'); check(custom ? ctx.readScopes.includes('core:read') && ctx.can(`${row.entityType}.read`) : ctx.readScopes.includes(`${key.slice(6)}:read`), 'permission_denied', 'Se requiere consentimiento del módulo de origen.', 403); await ctx.assertModule?.(key); }
    return row;
  }
  async function search(ctx, { terms, folderId, approximate = false, after = null, evidenceClass = 'image' }) {
    await ctx.assertModule?.('runly.files');
    check(terms.length > 0 && terms.length <= 1000, 'query_budget', 'Consulta de 1 a 1,000 series por lote.');
    return searcher.search(fileContext(ctx), { scope: { ...(folderId ? { folderId, recursive: true } : {}), evidenceClass }, match: 'exact', approximate, rules: {}, searchIn: 'content', contentSources: ['ocr', 'digital', 'codes'], combine: 'OR', order: 'input' }, terms, after);
  }
  async function ocrWhere(ctx, term) {
    const found = await search(ctx, { terms: [term] });
    return { where: { files: { some: { fileAssetId: { in: found.rows[0].matches.filter(m => m.matchType === 'exact').map(m => m.fileId) } } } }, coverage: found.coverage };
  }
  async function list(ctx, { itemId, unlinked = false, folderId, offset = 0, limit = 25 }, itemWhere) {
    await ctx.assertModule?.('runly.files');
    if (itemId) check(await prisma.invItem.findFirst({ where: { AND: [itemWhere, { id: itemId }] }, select: { id: true } }), 'not_found', 'Activo no disponible.', 404);
    const filter = { AND: [await discovery.where(fileContext(ctx), folderId ? { folderId, recursive: true } : {}),
      ...(itemId ? [{ invItemFiles: { some: { itemId } } }] : []), ...(unlinked ? [{ invItemFiles: { none: {} } }, { mimeType: { startsWith: 'image/' } }] : [])] };
    const [rows, total] = await Promise.all([prisma.fileAsset.findMany({ where: filter, orderBy: { id: 'asc' }, skip: offset, take: limit }), prisma.fileAsset.count({ where: filter })]);
    const groups = new Map(); for (const r of rows) if (r.checksum) { if (!groups.has(r.checksum)) groups.set(r.checksum, []); groups.get(r.checksum).push(r.id); }
    return { total, items: rows.map(f => ({ id: f.id, name: f.originalName, mimeType: f.mimeType, revision: f.contentRevision, sha256: f.checksum, folderId: f.folderId, link: `/app/m/runly.files?fileId=${f.id}` })), nextOffset: offset + rows.length < total ? offset + rows.length : null,
      duplicatesOnPage: [...groups].filter(([, ids]) => ids.length > 1).map(([sha256, fileIds]) => ({ sha256, fileIds })), physicalVerification: false };
  }
  async function read(ctx, { fileId, unit = 1, textOffset = 0 }) {
    const original = await file(ctx, fileId), result = await content.result({ ...args(ctx), id: fileId }, { unit, includeGeometry: false });
    return { fileId, revision: original.contentRevision, state: result.state, warnings: result.warnings ?? [], page: result.pages?.find(p => p.unit === unit) ? { unit, source: result.pages.find(p => p.unit === unit).source, text: result.pages.find(p => p.unit === unit).text.slice(textOffset, textOffset + 16000) } : null, physicalVerification: false };
  }
  async function versions(ctx, { fileId }) {
    const original = await file(ctx, fileId), detail = await discovery.details(fileContext(ctx), original);
    return { fileId, currentVersion: detail.currentVersion, versions: detail.versions, versionsLimited: detail.versionsLimited };
  }
  return { where, file, search, ocrWhere, list, read, versions, revalidate: async (ctx, snapshot) => { await ctx.assertModule?.('runly.files'); return searcher.revalidate(fileContext(ctx), snapshot); } };
}
