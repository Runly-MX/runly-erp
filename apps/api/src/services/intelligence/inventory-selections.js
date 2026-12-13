import { createIntelligenceStore } from './store.js';
import { contentFingerprint as hash, requireIntelligence as check } from './canonical.js';

export const INVENTORY_REVISION_INCLUDE = { customValues: { orderBy: { fieldId: 'asc' } }, conditions: { orderBy: { conditionId: 'asc' } } };
export const inventoryRevision = row => hash(row);
export function inventoryBinding(ctx) {
  check(ctx.selectionBinding?.ownerId && ctx.selectionBinding?.grantId && ctx.selectionBinding.companyId === ctx.companyId, 'missing_session', 'Se requiere una sesión de selección autorizada.', 403);
  return ctx.selectionBinding;
}
export function createInventorySelections({ prisma, query, metadata, sourceReader }) {
  const store = createIntelligenceStore(prisma);
  async function boundedRows(ctx, where) {
    const ids = (await prisma.invItem.findMany({ where, select: { id: true }, orderBy: { id: 'asc' }, take: 10001 })).map(r => r.id);
    check(ids.length <= 10000, 'selection_budget', 'El conjunto supera 10,000 registros. Divide por filtros explícitos.');
    if (!ids.length) return [];
    // Measure in PostgreSQL before transferring potentially large custom values
    // to Node. A row count alone does not bound memory with custom properties.
    const [size] = await prisma.$queryRaw`SELECT coalesce(sum(octet_length(row_to_json(i)::text)
      +(SELECT coalesce(sum(octet_length(coalesce(v.value,''))+128),0) FROM inv_custom_field_value v WHERE v.item_id=i.id)
      +(SELECT count(*)*128 FROM inv_item_condition c WHERE c.item_id=i.id)),0)::text AS bytes
      FROM inv_item i WHERE i.company_id=${ctx.companyId}::uuid AND i.id=ANY(${ids}::uuid[])`;
    check(Number(size.bytes) <= 33554432, 'selection_data_budget', 'Los registros exceden 32 MiB de datos. Divide la selección por filtros explícitos.');
    return prisma.invItem.findMany({ where: { AND: [(await query.base(ctx)).where, { id: { in: ids } }] }, include: INVENTORY_REVISION_INCLUDE, orderBy: { id: 'asc' } });
  }
  async function access(ctx) {
    const { scope, where } = await query.base(ctx);
    const signature = hash({ scope: scope.all ? 'all' : { roles: [...scope.roles.entries()].sort(), own: scope.own }, schema: (await metadata.schema(ctx)).fingerprint });
    return { where, signature };
  }
  async function rows(ctx, ids) {
    if (!ids.length) return [];
    return boundedRows(ctx, { AND: [(await query.base(ctx)).where, { id: { in: ids } }] });
  }
  async function validate(ctx, records) {
    const found = new Map((await rows(ctx, records.map(r => r.id))).map(r => [r.id, r]));
    for (const r of records) check(found.has(r.id) && inventoryRevision(found.get(r.id)) === r.revision, 'selection_stale', 'La selección cambió o dejó de estar autorizada. Revisa otra selección.', 409);
    return found;
  }
  async function save(ctx, records, { origin = 'explicit', dependencies = [], lineage = [], interpretedTime = null, schemaFingerprint, accessFingerprint } = {}) {
    check(records.length > 0 && records.length <= 10000 && new Set(records.map(r => r.id)).size === records.length, 'selection_budget', 'Selecciona de 1 a 10,000 registros distintos. Divide por filtros si supera el presupuesto.');
    const current = await access(ctx);
    const configured = Number((await prisma.instanceConfig.findUnique({ where: { key: `intelligence.inventory.selectionTtlSeconds:${ctx.companyId}` } }))?.value ?? 900);
    const seconds = Number.isFinite(configured) ? Math.min(3600, Math.max(300, Math.floor(configured))) : 900;
    const selectionHash = hash(records), selectionId = await store.put(inventoryBinding(ctx), { kind: 'inventory-selection', origin, records, dependencies, lineage, selectionHash, schemaFingerprint: schemaFingerprint ?? (await metadata.schema(ctx)).fingerprint, accessFingerprint: accessFingerprint ?? current.signature, interpretedTime,
      capturedAt: new Date().toISOString(), renewableUntil: new Date(Date.now() + 3600000).toISOString() }, seconds);
    return { selectionId, selectionHash, capturedCount: records.length, origin, expiresIn: seconds, maxBatch: 200, batches: Math.ceil(records.length / 200), interpretedTime };
  }
  async function capture(ctx, { query: input, ids, origin = 'explicit' }) {
    check(Boolean(input) !== Boolean(ids), 'invalid_selection', 'Usa consulta o IDs explícitos.');
    const compiled = input ? await query.compile(ctx, input) : null;
    check(!compiled || compiled.coverage.exhaustive, 'incomplete_selection', 'La búsqueda incompleta no puede presentarse como selección exhaustiva.');
    const where = compiled?.where ?? { AND: [(await query.base(ctx)).where, { id: { in: ids } }] };
    const found = await boundedRows(ctx, where);
    check(!ids || found.length === new Set(ids).size, 'selection_unavailable', 'Un registro no está disponible.', 404);
    return save(ctx, found.map(r => ({ id: r.id, revision: inventoryRevision(r) })), { origin: input ? 'snapshot' : origin, dependencies: compiled?.dependencies ?? [], interpretedTime: compiled?.interpretedTime });
  }
  async function get(ctx, selectionId) {
    const row = await store.get(inventoryBinding(ctx), selectionId), s = row.payload;
    check(s.kind === 'inventory-selection', 'selection_unavailable', 'Selección no disponible.', 404);
    check((await access(ctx)).signature === s.accessFingerprint, 'selection_stale', 'Cambiaron los permisos, el scope o el esquema de la selección.', 409);
    for (const id of s.dependencies) await sourceReader(ctx, id);
    return row;
  }
  async function batch(ctx, selectionId, offset = 0, limit = 50) {
    check(Number.isInteger(offset) && offset >= 0 && offset <= 10000 && Number.isInteger(limit) && limit > 0 && limit <= 10000, 'selection_budget', 'Página fuera del presupuesto de la selección.');
    const row = await get(ctx, selectionId), records = row.payload.records.slice(offset, offset + limit);
    const found = await validate(ctx, records);
    return { row, records, found, nextOffset: offset + records.length < row.payload.records.length ? offset + records.length : null };
  }
  async function read(ctx, { selectionId, offset = 0, limit = 50 }) {
    const b = await batch(ctx, selectionId, offset, Math.min(limit, 50));
    return { selectionId, selectionHash: b.row.payload.selectionHash, capturedCount: b.row.payload.records.length, items: b.records.map(r => ({ id: r.id, revision: r.revision, link: `/app/m/runly.inventory/inventory/${r.id}` })), nextOffset: b.nextOffset, expiresAt: b.row.expiresAt, capturedAt: b.row.payload.capturedAt };
  }
  async function derive(ctx, { selectionIds, includeIds, excludeIds = [] }) {
    check(selectionIds.length > 0 && selectionIds.length <= 5, 'selection_budget', 'Combina de uno a cinco conjuntos.');
    const records = new Map(), deps = new Set();
    for (const id of selectionIds) {
      const { payload } = await get(ctx, id);
      for (const r of payload.records) { check(!records.has(r.id) || records.get(r.id).revision === r.revision, 'selection_stale', 'Las revisiones de los conjuntos no coinciden.', 409); records.set(r.id, r); }
      payload.dependencies.forEach(d => deps.add(d));
    }
    const included = includeIds ? new Set(includeIds) : null, excluded = new Set(excludeIds);
    if (included) check([...included].every(id => records.has(id)), 'selection_unavailable', 'El subconjunto contiene un registro ajeno al conjunto.', 404);
    const selected = [...records.values()].filter(r => (!included || included.has(r.id)) && !excluded.has(r.id)).sort((a, b) => a.id.localeCompare(b.id));
    await validate(ctx, selected);
    return save(ctx, selected, { origin: 'derived', dependencies: [...deps], lineage: selectionIds });
  }
  async function renew(ctx, { selectionId, seconds = 900 }) {
    const row = await get(ctx, selectionId); await validate(ctx, row.payload.records);
    const expiresAt = new Date(Math.min(Date.now() + seconds * 1000, Date.parse(row.payload.renewableUntil)));
    check(expiresAt > new Date(), 'selection_expired', 'La selección requiere una captura nueva.', 409);
    await prisma.mcpState.update({ where: { id: row.id }, data: { expiresAt } });
    return { selectionId, selectionHash: row.payload.selectionHash, capturedCount: row.payload.records.length, expiresAt, membershipUnchanged: true };
  }
  return { capture, save, get, batch, read, derive, renew, validate, rows, release: (ctx, id) => store.remove(inventoryBinding(ctx), id) };
}
