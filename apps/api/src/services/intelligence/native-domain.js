import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { createNativeDomainQuery, domainEntities } from './native-domain-query.js';
import { createNativeSelections, recordBinding } from './native-selections.js';
import { createInventorySelections } from './inventory-selections.js';
import { createInventorySchema } from './inventory-schema.js';
import { createInventoryQuery } from './inventory-query.js';
import { createInventoryEvidence } from './inventory-evidence.js';
import { createNativeDomainProvider } from './native-domain-provider.js';
import { createIntelligenceStore } from './store.js';
import { reconcileRows } from './reconcile.js';
import { nativeBatchInput, nativeDataSchema } from './native-domain-contracts.js';
import { contentFingerprint as hash, requireIntelligence as check } from './canonical.js';

export function nativeEntityService({ prisma, domain, entity, sourceReader, relatedWhere }) {
  const query = createNativeDomainQuery({ prisma, domain, entity, relatedWhere });
  const selections = createNativeSelections({ prisma, query, metadata: { schema: query.schema }, sourceReader, boundedRows: query.boundedRows, kind: `${domain}:${entity}-selection`, namespace: `${domain}.${entity}`, link: query.spec.link });
  return { query, selections, spec: query.spec };
}
export function createNativeDomainIntelligence({ prisma, domain, supabaseAdmin, sourceReader = async () => { check(false, 'source_unavailable', 'No hay lector autorizado de fuentes.'); }, withinTransaction = false, entityServiceFactory = null, evidenceOrigins = null }) {
  const store = createIntelligenceStore(prisma), provider = createNativeDomainProvider({ prisma, domain });
  const evidence = createInventoryEvidence({ prisma, supabaseAdmin, originModules: evidenceOrigins ?? [`runly.${domain}`, `atlas.${domain}`] });
  const entityCache = new Map();
  const entityService = entity => { if (!entityCache.has(entity)) entityCache.set(entity, entityServiceFactory ? entityServiceFactory(entity) : nativeEntityService({ prisma, domain, entity, sourceReader, relatedWhere })); return entityCache.get(entity); };
  async function schema(ctx, { entity } = {}) {
    const entities = domainEntities(domain).filter(e => ctx.can(entityService(e).spec.permission));
    const schemas = [];
    for (const e of entity ? [entity] : entities) {
      const s = await entityService(e).query.schema(ctx);
      const operations = {};
      for (const action of ['create', 'update'].filter(action => nativeDataSchema(domain, e, action))) { let authorized = true; try { await provider.authorize(ctx, e, action); } catch (error) { if (![403, 409].includes(error.status)) throw error; authorized = false; } operations[action] = { authorized, inputSchema: z.toJSONSchema(nativeDataSchema(domain, e, action), { io: 'input' }) }; }
      schemas.push({ ...s, operations });
    }
    return { moduleKey: `runly.${domain}`, entities: schemas, untrusted: true };
  }
  async function fileLinks(ctx, spec, ids) {
    const companyId = ctx.companyId;
    if (domain === 'purchases') return prisma.purchaseFile.findMany({ where: { companyId, ownerType: spec.entityType, ...(ids ? { ownerId: { in: ids } } : {}) }, select: { ownerId: true, fileAssetId: true }, take: 10001 });
    if (spec.entity === 'policies') return (await prisma.fleetInsurancePolicy.findMany({ where: { companyId, enabled: true, documentAssetId: { not: null }, ...(ids ? { id: { in: ids } } : {}) }, select: { id: true, documentAssetId: true }, take: 10001 })).map(r => ({ ownerId: r.id, fileAssetId: r.documentAssetId }));
    const table = { vehicles: ['fleetVehicleDocument', 'vehicleId'], drivers: ['fleetDriverDocument', 'driverId'], reports: ['fleetReportDocument', 'reportId'] }[spec.entity];
    if (!table) return [];
    return (await prisma[table[0]].findMany({ where: { companyId, enabled: true, ...(ids ? { [table[1]]: { in: ids } } : {}) }, select: { [table[1]]: true, fileAssetId: true }, take: 10001 })).map(r => ({ ownerId: r[table[1]], fileAssetId: r.fileAssetId }));
  }
  async function relatedWhere(ctx, spec, node) {
    if (node.field === 'supplierName' && domain === 'purchases' && spec.fields.includes('supplierId')) {
      check(ctx.can('purchases.supplier.read') && ['eq', 'contains'].includes(node.op) && typeof node.value === 'string', 'permission_denied', 'La búsqueda requiere lectura de proveedores.', 403);
      const rows = await prisma.contact.findMany({ where: { companyId: ctx.companyId, enabled: true, name: { [node.op === 'eq' ? 'equals' : 'contains']: node.value, mode: 'insensitive' } }, select: { id: true }, take: 10001 });
      check(rows.length <= 10000, 'query_budget', 'Acota los proveedores.'); return { supplierId: { in: rows.map(r => r.id) } };
    }
    if (node.field === 'vehiclePlate' && domain === 'fleet' && ['reports', 'policies'].includes(spec.entity)) {
      check(node.op === 'eq' && typeof node.value === 'string', 'invalid_filter', 'Indica placa exacta.');
      const found = await entityService('vehicles').query.query(ctx, { entity: 'vehicles', where: { field: 'plate', op: 'eq', value: node.value }, limit: 50 });
      check(found.total <= 50, 'query_budget', 'La placa es ambigua.'); return { vehicleId: { in: found.items.map(r => r.id) } };
    }
    if (node.field === 'inventoryId' && domain === 'purchases') {
      check(node.op === 'eq' && z.uuid().safeParse(node.value).success, 'invalid_filter', 'Indica un inventario exacto.'); await provider.inventoryAccess(ctx, [node.value], false);
      const rows = await prisma.entityRelation.findMany({ where: { companyId: ctx.companyId, targetType: 'inventory_item', targetId: node.value, sourceType: spec.entityType }, select: { sourceId: true }, take: 10001 }); check(rows.length <= 10000, 'query_budget', 'Acota las relaciones.'); return { id: { in: rows.map(r => r.sourceId) } };
    }
    if (['ocr', 'documentText', 'hasPhotos'].includes(node.field)) {
      const found = node.field === 'hasPhotos' ? null : await evidence.search(ctx, { terms: [node.value], evidenceClass: node.field === 'ocr' ? 'image' : 'any' });
      check(node.op === 'eq' && (found || typeof node.value === 'boolean'), 'invalid_filter', 'Usa coincidencia exacta.');
      const links = await fileLinks(ctx, spec); check(links.length <= 10000, 'query_budget', 'Acota los vínculos.');
      const fileIds = found ? found.rows[0].matches.filter(m => m.matchType === 'exact').map(m => m.fileId) : (await prisma.fileAsset.findMany({ where: { AND: [await evidence.where(ctx), { id: { in: links.map(l => l.fileAssetId) } }, { mimeType: { startsWith: 'image/' } }, { mimeType: { not: 'image/svg+xml' } }] }, select: { id: true } })).map(f => f.id);
      const allowed = new Set(fileIds), ids = [...new Set(links.filter(l => allowed.has(l.fileAssetId)).map(l => l.ownerId))];
      return { where: { id: { [node.field === 'hasPhotos' && !node.value ? 'notIn' : 'in']: ids } }, ...(found ? { coverage: found.coverage } : {}) };
    }
    return null;
  }
  async function selection(ctx, { entity, ...input }) { return entityService(entity).selections.capture(ctx, input); }
  async function selectionFromSource(ctx, { entity, sourceId, idField = 'id' }) {
    const source = await sourceReader(ctx, sourceId);
    check(source.document.state === 'done' && source.document.rows?.length && source.document.rows.length <= 10000, 'source_incomplete', 'Extrae hasta 10,000 identificadores completos.');
    check(source.document.rows.every(r => !['inferred', 'approximate'].includes(r.classification) && z.uuid().safeParse(r.values[idField]).success), 'invalid_source', 'Se requieren identificadores UUID literales; los nombres necesitan resolución explícita.');
    const ids = [...new Set(source.document.rows.map(r => r.values[idField]))], { selections } = entityService(entity), rows = await selections.rows(ctx, ids);
    check(rows.length === ids.length, 'not_found', 'Uno de los registros no está disponible.', 404);
    return selections.save(ctx, rows.map(r => ({ id: r.id, revision: hash(r) })), { origin: 'source', dependencies: [sourceId] });
  }
  async function source(ctx, { entity, selectionId, fields, offset = 0, limit = 1000 }) {
    const { query, selections } = entityService(entity), s = await query.schema(ctx), b = await selections.batch(ctx, selectionId, offset, limit);
    fields ??= s.fields.filter(f => ['id', 'number', 'plate', 'policyNumber', 'quantity', 'total'].includes(f.key)).map(f => f.key);
    check(fields.length > 0 && fields.length <= 20 && fields.every(k => s.fields.some(f => f.key === k)), 'invalid_field', 'Columnas no disponibles.');
    const rows = b.records.map((r, i) => { const item = b.found.get(r.id), values = Object.fromEntries(fields.map(f => [f, item[f] == null ? '' : item[f] instanceof Date ? item[f].toISOString() : String(item[f])])); return { values, rawValues: values, classification: 'original', provenance: { domain, entity, recordId: r.id, revision: r.revision, selectionId, row: offset + i + 1 } }; });
    const sourceId = await store.put(recordBinding(ctx), { name: `${domain}.${entity}`, format: 'structured', mimeType: 'application/json', document: { state: 'done', rows }, nativeSelection: { domain, entity, selectionId, offset, limit, capturedTotal: b.row.payload.records.length, selectionHash: b.row.payload.selectionHash }, dependencies: b.row.payload.dependencies });
    return { sourceId, totalRows: rows.length, capturedTotal: b.row.payload.records.length, nextOffset: b.nextOffset, fields, untrusted: true };
  }
  async function reconcile(ctx, input) {
    const [expected, observed] = await Promise.all([sourceReader(ctx, input.expectedSourceId), sourceReader(ctx, input.observedSourceId)]);
    check(expected.document.rows && observed.document.rows, 'invalid_source', 'Extrae fuentes estructuradas antes de conciliar.');
    const data = reconcileRows(expected.document.rows, observed.document.rows, input);
    const complete = [expected, observed].every(s => ['done', 'empty'].includes(s.document.state) && (!s.nativeSelection || s.nativeSelection.offset === 0 && s.document.rows.length === s.nativeSelection.capturedTotal));
    if (!complete) for (const r of data.rows) if (r.status === 'missing') r.status = 'unverifiable';
    data.summary.missing = data.rows.filter(r => r.status === 'missing').length; data.summary.unverifiable = data.rows.filter(r => r.status === 'unverifiable').length;
    const resultId = await store.put(recordBinding(ctx), { kind: `${domain}-reconciliation`, data, dependencies: [input.expectedSourceId, input.observedSourceId], coverage: { exhaustive: complete, reasons: complete ? [] : ['SOURCE_INCOMPLETE'] }, observedSelection: observed.nativeSelection ?? null });
    return { resultId, summary: data.summary, coverage: { exhaustive: complete }, rowsAvailable: data.rows.length, physicalVerification: false };
  }
  async function result(ctx, id) { const r = await store.get(recordBinding(ctx), id); check(r.payload.kind === `${domain}-reconciliation`, 'not_found', 'Resultado no disponible.', 404); for (const dep of r.payload.dependencies) await sourceReader(ctx, dep); return r.payload; }
  async function resultRead(ctx, { resultId, offset = 0, limit = 25 }) { const r = await result(ctx, resultId); return { resultId, summary: r.data.summary, coverage: r.coverage, items: r.data.rows.slice(offset, offset + limit), nextOffset: offset + limit < r.data.rows.length ? offset + limit : null }; }
  async function resultSource(ctx, { resultId, statuses, offset = 0, limit = 200 }) {
    const r = await result(ctx, resultId), original = await sourceReader(ctx, r.dependencies[0]), matching = r.data.rows.filter(row => statuses.includes(row.status));
    const rows = matching.slice(offset, offset + limit).map(row => original.document.rows[row.index]); check(rows.length, 'empty_source', 'No hay filas en ese lote.');
    const sourceId = await store.put(recordBinding(ctx), { name: 'Resultado revisable', format: 'structured', mimeType: 'application/json', document: { state: 'done', rows }, dependencies: r.dependencies });
    return { sourceId, totalRows: rows.length, matchingTotal: matching.length, nextOffset: offset + rows.length < matching.length ? offset + rows.length : null };
  }
  async function selectResult(ctx, { resultId, statuses }) {
    const r = await result(ctx, resultId), original = r.observedSelection; check(original?.domain === domain, 'invalid_source', 'El resultado no tiene una selección nativa de este dominio.');
    const observed = await sourceReader(ctx, r.dependencies[1]), ids = new Set(r.data.rows.filter(row => statuses.includes(row.status)).flatMap(row => row.observed.map(o => observed.document.rows[o.index].provenance.recordId)));
    const { selections } = entityService(original.entity), parent = await selections.get(ctx, original.selectionId), rows = parent.payload.records.filter(r => ids.has(r.id)); await selections.validate(ctx, rows);
    return { ...await selections.save(ctx, rows, { origin: 'reconciliation', dependencies: r.dependencies, lineage: [original.selectionId] }), entity: original.entity };
  }
  async function evidenceSearch(ctx, input) {
    const result = await evidence.search(ctx, input);
    const resultId = await store.put(recordBinding(ctx), { kind: `${domain}-evidence`, result });
    return { resultId, summary: result.summary, coverage: result.coverage, continuation: result.continuation, rowsAvailable: result.rows.length, physicalVerification: false };
  }
  async function evidenceRead(ctx, { resultId, offset = 0, limit = 25 }) {
    const row = await store.get(recordBinding(ctx), resultId); check(row.payload.kind === `${domain}-evidence`, 'not_found', 'Evidencia no disponible.', 404);
    await evidence.revalidate(ctx, row.payload.result.snapshot); const r = row.payload.result;
    return { resultId, items: r.rows.slice(offset, offset + limit), coverage: r.coverage, nextOffset: offset + limit < r.rows.length ? offset + limit : null, physicalVerification: false };
  }
  async function files(ctx, { entity, id, offset = 0, limit = 25 }) {
    const { selections, spec } = entityService(entity); check((await selections.rows(ctx, [id])).length, 'not_found', 'Registro no disponible.', 404);
    const links = await fileLinks(ctx, spec, [id]);
    const where = { AND: [await evidence.where(ctx), { OR: [{ id: { in: links.map(l => l.fileAssetId) } }, { moduleKey: { in: [`runly.${domain}`, `atlas.${domain}`] }, entityType: spec.entityType, metadata: { path: ['sourceEntityId'], equals: id } }] }] };
    const [rows, total] = await Promise.all([prisma.fileAsset.findMany({ where, select: { id: true, originalName: true, mimeType: true, checksum: true, contentRevision: true }, orderBy: { id: 'asc' }, skip: offset, take: limit }), prisma.fileAsset.count({ where })]);
    return { total, items: rows.map(f => ({ id: f.id, name: f.originalName, mimeType: f.mimeType, sha256: f.checksum, revision: f.contentRevision, link: `/app/m/runly.files?fileId=${f.id}` })), nextOffset: offset + rows.length < total ? offset + rows.length : null, physicalVerification: false };
  }
  async function history(ctx, { entity, id, offset = 0, limit = 25 }) {
    const { selections, spec } = entityService(entity); check((await selections.rows(ctx, [id])).length, 'not_found', 'Registro no disponible.', 404);
    const where = { companyId: ctx.companyId, moduleKey: `runly.${domain}`, entityId: id, entityType: { in: [spec.entityType, spec.model, { vehicles: 'Vehicle', reports: 'Report', policies: 'InsurancePolicy', drivers: 'Driver' }[entity]].filter(Boolean) } };
    const [items, total] = await Promise.all([prisma.auditLog.findMany({ where, select: { id: true, action: true, createdAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: offset, take: limit }), prisma.auditLog.count({ where })]);
    return { items, total, nextOffset: offset + items.length < total ? offset + items.length : null };
  }
  async function relations(ctx, { entity, id, offset = 0, limit = 25 }) {
    const { spec, selections } = entityService(entity); check((await selections.rows(ctx, [id])).length, 'not_found', 'Registro no disponible.', 404);
    check(domain === 'purchases' && ctx.can('purchases.relation.read'), 'permission_denied', 'Se requiere lectura de relaciones.', 403);
    // Apply the opposite endpoint's permission in SQL before counting/paging.
    const readable = domainEntities('purchases').filter(e => !entityService(e).spec.parent && ctx.can(entityService(e).spec.permission)).map(e => entityService(e).spec.entityType);
    const permitted = [{ targetType: { in: readable } }, { sourceType: { in: readable } }];
    if (ctx.readScopes.includes('inventory:read') && ctx.can('inventory.item.read')) {
      await ctx.assertModule?.('runly.inventory');
      const metadata = createInventorySchema({ prisma }), query = createInventoryQuery({ prisma, metadata });
      const ids = (await prisma.invItem.findMany({ where: (await query.base(ctx)).where, select: { id: true }, take: 10001 })).map(r => r.id); check(ids.length <= 10000, 'query_budget', 'Acota Inventarios para listar relaciones.');
      permitted.push({ targetType: 'inventory_item', targetId: { in: ids } }, { sourceType: 'inventory_item', sourceId: { in: ids } });
    }
    const where = { companyId: ctx.companyId, OR: [{ sourceType: spec.entityType, sourceId: id, AND: [{ OR: permitted.filter(p => p.targetType) }] }, { targetType: spec.entityType, targetId: id, AND: [{ OR: permitted.filter(p => p.sourceType) }] }] };
    const [items, total] = await Promise.all([prisma.entityRelation.findMany({ where, select: { id: true, sourceType: true, sourceId: true, targetType: true, targetId: true, relationType: true, origin: true, createdAt: true }, orderBy: { id: 'asc' }, skip: offset, take: limit }), prisma.entityRelation.count({ where })]);
    return { items, total, nextOffset: offset + items.length < total ? offset + items.length : null };
  }
  function convertSource(data, schema) {
    const out = { ...data };
    for (const [key, value] of Object.entries(out)) if (typeof value === 'string' && schema.shape[key]) { const info = z.toJSONSchema(schema.shape[key], { io: 'input' }); if (info.type === 'number' || info.type === 'integer' || info.anyOf?.some(t => t.type === 'number')) { check(/^[+-]?[0-9]+(?:\.[0-9]+)?$/.test(value), 'invalid_value', 'Número documental no válido.'); out[key] = Number(value); } if (info.type === 'boolean' && ['true', 'false'].includes(value)) out[key] = value === 'true'; }
    return out;
  }
  const issue = e => ({ code: e.status === 403 ? 'permission_denied' : e.code ?? 'invalid_row', message: e.status === 403 || e.status === 404 ? 'Registro o referencia no disponible.' : e instanceof z.ZodError ? 'Datos incompatibles con el contrato de la entidad.' : e.message });
  function prepared(entity, action, plans, input, extra) {
    const summary = { selected: plans.length, eligible: plans.filter(p => !p.issue && !p.unchanged).length, unchanged: plans.filter(p => p.unchanged).length, invalid: plans.filter(p => p.issue).length };
    return { input: { entity, action, plans, ...input, ...extra }, summary, preview: { title: `${domain}.${entity}: ${action}`, fields: [{ label: 'Seleccionados', value: String(summary.selected) }, { label: 'Elegibles', value: String(summary.eligible) }, { label: 'Sin cambios', value: String(summary.unchanged) }, { label: 'Conflictos', value: String(summary.invalid) }, { label: 'Modo', value: input.mode ?? 'atomic' }, { label: 'Revisión', value: 'Revisa cada fila, valor actual/propuesto y procedencia en Datos completos antes de confirmar.' }] } };
  }
  async function inventorySelection(ctx, selectionId) {
    if (!selectionId) return { ids: [], signature: null };
    const metadata = createInventorySchema({ prisma }), query = createInventoryQuery({ prisma, metadata }), selections = createInventorySelections({ prisma, query, metadata, sourceReader });
    const b = await selections.batch(ctx, selectionId, 0, 200); check(!b.nextOffset, 'batch_budget', 'Divide los inventarios en lotes explícitos de hasta 200.');
    await provider.inventoryAccess(ctx, b.records.map(r => r.id)); return { ids: b.records.map(r => r.id), signature: b.row.payload.selectionHash };
  }
  async function prepare(ctx, raw, action, { appendLines = false } = {}) {
    const input = nativeBatchInput.parse(raw), { entity } = input, { query, selections } = entityService(entity);
    await provider.authorize(ctx, entity, action);
    if (input.fileIds.length) check(ctx.can('files.assets.create') && (domain === 'purchases' ? ['requests', 'quotes', 'orders', 'invoices', 'receipts'] : ['vehicles', 'drivers', 'reports']).includes(entity), 'invalid_attachment', 'Esta asociación requiere permiso de Files y una entidad con adjuntos nativos. Las pólizas usan document_asset_id.');
    const s = await query.schema(ctx), inv = await inventorySelection(ctx, input.inventorySelectionId), fileSnapshots = [];
    for (const fileId of input.fileIds) { const f = await evidence.file(ctx, fileId); fileSnapshots.push({ id: f.id, revision: f.contentRevision, checksum: f.checksum }); }
    const source = input.sourceId ? await sourceReader(ctx, input.sourceId) : null;
    check(!source || source.document.state === 'done' && source.document.rows, 'source_incomplete', 'La fuente no está completa.');
    const b = action === 'update' ? await selections.batch(ctx, input.selectionId, input.offset, input.limit) : null;
    const rows = b ? b.records.map(r => ({ record: b.found.get(r.id), revision: r.revision, values: input.changes })) : (source?.document.rows ?? input.rows?.map(values => ({ values, classification: 'provided' })))?.slice(input.offset, input.offset + input.limit);
    check(rows?.length > 0, 'empty_batch', 'Indica filas o una selección válida.');
    const plans = [], seen = new Set();
    for (const [i, row] of rows.entries()) try {
      check(!['approximate', 'inferred'].includes(row.classification), 'review_required', 'Una inferencia/candidato necesita revisión explícita.');
      let data = b ? input.changes : { ...input.defaults, ...(source ? Object.fromEntries(Object.entries(input.mapping).map(([to, from]) => [to, row.values[from]])) : row.values) };
      if (appendLines) {
        check(domain === 'purchases' && ['orders', 'invoices', 'requests'].includes(entity), 'invalid_operation', 'Entidad sin partidas editables.');
        const old = row.record._lines.map(l => ({ description: l.description, quantity: l.quantity == null ? null : Number(l.quantity), unit: l.unit, unitAmount: l.unitAmount == null ? null : Number(l.unitAmount), taxRate: l.taxRate == null ? null : Number(l.taxRate), taxAmount: l.taxAmount == null ? null : Number(l.taxAmount), itemKind: l.itemKind, categoryId: l.inventoryCategoryId }));
        data = { lines: [...old, ...data.lines] };
      }
      if (source) data = convertSource(data, nativeDataSchema(domain, entity, action));
      const validated = await provider.validate(ctx, entity, action, data, row.record);
      if (validated.data.document_asset_id || validated.data.photo_asset_id) {
        check(ctx.can('files.assets.create'), 'permission_denied', 'Se requiere permiso para enlazar el documento.', 403);
        const f = await evidence.file(ctx, validated.data.document_asset_id ?? validated.data.photo_asset_id);
        if (!fileSnapshots.some(s => s.id === f.id)) fileSnapshots.push({ id: f.id, revision: f.contentRevision, checksum: f.checksum, referenceOnly: true });
      }
      const key = data.plate ?? data.policy_number ?? data.number ?? data.taxId;
      if (action === 'create' && key) { check(!seen.has(String(key).trim().toUpperCase()), 'duplicate_input', 'Identificador repetido en el lote.'); seen.add(String(key).trim().toUpperCase()); }
      const recordKey = k => query.spec.modelInfo.fields.find(f => f.name === k || f.dbName === k)?.name ?? k;
      if (b && data.lines) row.record.lines = row.record._lines.map(l => Object.fromEntries(Object.entries(l).filter(([k]) => ['id', 'description', 'quantity', 'unit', 'itemKind', 'inventoryCategoryId', 'receivedQuantity'].includes(k) || s.economicMode !== 'DOCUMENTARY' && ['unitAmount', 'taxRate', 'taxAmount', 'total'].includes(k))));
      plans.push({ index: input.offset + i, id: row.record?.id ?? null, revision: row.revision ?? null, data: validated.data, references: validated.references, before: b ? Object.fromEntries(Object.keys(data).map(k => [k, row.record[recordKey(k)] ?? null])) : null, unchanged: Boolean(b) && Object.entries(data).every(([k, v]) => hash(row.record[recordKey(k)] ?? null) === hash(v)), provenance: { sourceId: input.sourceId ?? null, original: row.rawValues ?? row.values ?? null, sourceRevision: source?.revision ?? null, sha256: source?.sha256 ?? null, row: row.provenance ?? null, classification: row.classification ?? 'provided' } });
    } catch (e) { plans.push({ index: input.offset + i, id: row.record?.id ?? null, issue: issue(e) }); }
    check(plans.length * Math.max(1, fileSnapshots.length) <= 200, 'batch_budget', 'Divide las filas y sus archivos en hasta 200 asociaciones.');
    const workflow = domain === 'purchases' ? await prisma.purchaseWorkflow.findFirst({ where: { companyId: ctx.companyId, isDefault: true, enabled: true } }) : null;
    return prepared(entity, action, plans, { mode: input.mode, selectionId: input.selectionId ?? null, nextOffset: b?.nextOffset ?? (source && input.offset + rows.length < source.document.rows.length ? input.offset + rows.length : null) }, { schemaHash: s.fingerprint, workflow, inventoryIds: inv.ids, inventorySignature: inv.signature, fileSnapshots, sourceIds: [...new Set([...(input.sourceId ? [input.sourceId] : []), ...(b?.row.payload.dependencies ?? [])])] });
  }
  async function prepareDocument(ctx, input) {
    check(domain === 'purchases' && ['orders', 'invoices', 'requests', 'quotes'].includes(input.entity), 'invalid_operation', 'Documento no disponible.');
    const source = await sourceReader(ctx, input.sourceId); check(source.document.state === 'done' && source.document.rows?.length && source.document.rows.length <= 200, 'source_incomplete', 'Extrae de 1 a 200 partidas completas.');
    const rows = source.document.rows; check(input.headerRow < rows.length, 'invalid_source', 'La fila de encabezado no existe.'); check(rows.every(r => !['approximate', 'inferred'].includes(r.classification)), 'review_required', 'Las partidas inferidas requieren revisión explícita.');
    const mapped = (row, mapping) => Object.fromEntries(Object.entries(mapping).map(([to, from]) => [to, row.values[from]]));
    const data = convertSource({ ...input.defaults, ...mapped(rows[input.headerRow], input.headerMapping) }, nativeDataSchema(domain, input.entity, 'create'));
    if (Object.keys(input.lineMapping).length) {
      const { purchaseLineInput } = await import('./native-domain-contracts.js');
      data.lines = rows.map(r => convertSource(mapped(r, input.lineMapping), purchaseLineInput));
    }
    const p = await prepare(ctx, { entity: input.entity, rows: [data], mode: 'atomic', fileIds: input.fileIds, inventorySelectionId: input.inventorySelectionId }, 'create');
    p.input.sourceIds = [input.sourceId]; p.input.plans[0].provenance = { sourceId: input.sourceId, sourceRevision: source.revision ?? null, sha256: source.sha256 ?? null, originals: rows.map(r => ({ rawValues: r.rawValues ?? r.values, provenance: r.provenance, classification: r.classification })) };
    return p;
  }
  async function prepareCommand(ctx, input) {
    const { query, selections, spec } = entityService(input.entity), s = await query.schema(ctx), b = await selections.batch(ctx, input.selectionId, input.offset, input.limit);
    check(b.records.length && b.records.length * Math.max(1, input.fileIds.length) <= 200, 'batch_budget', 'Divide el comando en hasta 200 efectos.');
    const files = []; for (const id of input.fileIds) { const f = await evidence.file(ctx, id); check(ctx.can('files.assets.create'), 'permission_denied', 'Se requiere permiso para adjuntar.', 403); files.push({ id: f.id, revision: f.contentRevision, checksum: f.checksum }); }
    let target = null;
    if (input.target) {
      check(domain === 'purchases', 'invalid_operation', 'Relación no disponible.');
      if (input.target.type === 'inventory_item') { await provider.inventoryAccess(ctx, [input.target.id]); const row = await prisma.invItem.findFirst({ where: { id: input.target.id, companyId: ctx.companyId } }); target = { ...input.target, revision: hash(row) }; }
      else { const targetEntity = { purchase_order: 'orders', purchase_invoice: 'invoices', purchase_case: 'cases', purchase_request: 'requests', purchase_quote: 'quotes', purchase_receipt: 'receipts' }[input.target.type]; check(targetEntity, 'invalid_reference', 'Relación no disponible.'); const rows = await entityService(targetEntity).selections.rows(ctx, [input.target.id]); check(rows.length, 'not_found', 'Destino no disponible.', 404); target = { ...input.target, revision: hash(rows[0]) }; }
    }
    const plans = [];
    for (const r of b.records) { const row = b.found.get(r.id); await provider.validateCommand(ctx, input.entity, input, row); plans.push({ id: r.id, revision: r.revision, before: Object.fromEntries(s.fields.map(f => [f.key, row[f.key]])), data: { workflowAction: input.workflowAction, payload: input.payload, comment: input.comment, target: input.target } }); }
    const workflow = domain === 'purchases' ? await prisma.purchaseWorkflow.findFirst({ where: { companyId: ctx.companyId, isDefault: true, enabled: true } }) : null;
    return prepared(input.entity, input.action, plans, { mode: input.mode, nextOffset: b.nextOffset, selectionId: input.selectionId, command: { ...input, target: input.target } }, { workflow, target, schemaHash: s.fingerprint, fileSnapshots: files, sourceIds: b.row.payload.dependencies });
  }
  async function lock(ctx, p) {
    await prisma.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`native:${domain}:${ctx.companyId}`},0))::text`;
    const spec = entityService(p.input.entity).spec, ids = p.input.plans.map(p => p.id).filter(Boolean).sort();
    if (ids.length) await prisma.$queryRaw`SELECT id FROM ${Prisma.raw(spec.table)} WHERE company_id=${ctx.companyId}::uuid AND id=ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
    if (domain === 'purchases') await prisma.$queryRaw`SELECT id FROM purchase_workflow WHERE company_id=${ctx.companyId}::uuid ORDER BY id FOR SHARE`;
    if (p.input.target) {
      const table = { inventory_item: 'inv_item', purchase_order: 'purchase_order', purchase_invoice: 'purchase_invoice', purchase_case: 'purchase_case', purchase_request: 'purchase_request', purchase_quote: 'purchase_quote', purchase_receipt: 'purchase_receipt' }[p.input.target.type];
      await prisma.$queryRaw`SELECT id FROM ${Prisma.raw(table)} WHERE company_id=${ctx.companyId}::uuid AND id=${p.input.target.id}::uuid FOR SHARE`;
    }
    for (const plan of p.input.plans) for (const ref of plan.references ?? []) {
      const known = { supplierId: 'contact', caseId: 'purchase_case', requestId: 'purchase_request', orderId: 'purchase_order', vehicle_id: 'fleet_vehicle', driver_id: 'fleet_driver', vehicle_type_id: 'fleet_vehicle_type', vehicle_brand_id: 'fleet_vehicle_brand', vehicle_model_id: 'fleet_vehicle_model', hr_employee_id: 'hr_employee' }[ref.key];
      await prisma.$queryRaw`SELECT id FROM ${Prisma.raw(known)} WHERE company_id=${ctx.companyId}::uuid AND id=${ref.id}::uuid FOR SHARE`;
      if (ref.key === 'orderId') await prisma.$queryRaw`SELECT id FROM purchase_line WHERE company_id=${ctx.companyId}::uuid AND owner_id=${ref.id}::uuid ORDER BY id FOR SHARE`;
    }
    for (const file of p.input.fileSnapshots ?? []) await prisma.$queryRaw`SELECT id FROM file_asset WHERE id=${file.id}::uuid FOR SHARE`;
    for (const id of p.input.sourceIds ?? []) { const s = await sourceReader(ctx, id); if (s.fileId) await prisma.$queryRaw`SELECT id FROM file_asset WHERE id=${s.fileId}::uuid FOR SHARE`; }
  }
  async function execute(ctx, input) {
    check(withinTransaction, 'transaction_required', 'Se requiere la transacción de la propuesta aprobada.', 500);
    check(input.plans.length <= 200 && (input.mode !== 'atomic' || input.plans.every(p => !p.issue)), 'invalid_batch', 'El lote atómico contiene validaciones fallidas.', 409);
    const results = [], { spec } = entityService(input.entity);
    for (const [i, plan] of input.plans.entries()) {
      if (plan.issue || plan.unchanged) { results.push({ id: plan.id, entity: input.entity, index: plan.index ?? i, status: plan.unchanged ? 'unchanged' : 'rejected', ...(plan.issue ? { code: plan.issue.code } : {}) }); continue; }
      const partial = input.mode === 'partial'; if (partial) await prisma.$executeRawUnsafe('SAVEPOINT native_domain_row');
      try {
        const row = input.command ? await provider.command(ctx, input.entity, input.command, plan.id) : await provider.execute(ctx, input.entity, input.action, plan.data, plan.id, input.inventoryIds);
        for (const f of input.fileSnapshots.filter(f => !f.referenceOnly)) await provider.attach(ctx, spec, row.id, await evidence.file(ctx, f.id));
        results.push({ id: row.id, entity: input.entity, index: plan.index ?? i, status: 'applied', link: spec.link(row.id) });
        if (partial) await prisma.$executeRawUnsafe('RELEASE SAVEPOINT native_domain_row');
      } catch (e) { if (!partial) throw e; await prisma.$executeRawUnsafe('ROLLBACK TO SAVEPOINT native_domain_row'); await prisma.$executeRawUnsafe('RELEASE SAVEPOINT native_domain_row'); results.push({ id: plan.id, entity: input.entity, index: plan.index ?? i, status: 'failed', code: issue(e).code }); }
    }
    return { action: input.action, entity: input.entity, total: results.length, applied: results.filter(r => r.status === 'applied').length, unchanged: results.filter(r => r.status === 'unchanged').length, rejected: results.filter(r => ['failed', 'rejected'].includes(r.status)).length, results, nextOffset: input.nextOffset };
  }
  const receiptKind = `${domain}-receipt`;
  async function authorizeReceipt(ctx, receipt) {
    if (!receipt.targets?.entity) return;
    if (['create', 'update'].includes(receipt.targets.action)) await provider.authorize(ctx, receipt.targets.entity, receipt.targets.action);
    else await provider.authorizeCommand(ctx, receipt.targets.entity, receipt.targets.action, receipt.targets.workflowAction);
    const ids = receipt.result.result.results.map(r => r.id).filter(Boolean), rows = await entityService(receipt.targets.entity).selections.rows(ctx, ids);
    check(rows.length === new Set(ids).size, 'permission_denied', 'El recibo dejó de estar autorizado.', 403);
    for (const fileId of receipt.targets.fileIds ?? []) await evidence.file(ctx, fileId);
    if (receipt.targets.inventoryIds?.length) await provider.inventoryAccess(ctx, receipt.targets.inventoryIds, false);
    const target = receipt.targets.target;
    if (target?.type === 'inventory_item') await provider.inventoryAccess(ctx, [target.id], false);
    else if (target) { const entity = domainEntities('purchases').find(e => entityService(e).spec.entityType === target.type); check(entity && (await entityService(entity).selections.rows(ctx, [target.id])).length, 'permission_denied', 'Destino del recibo no disponible.', 403); }
  }
  async function receiptRead(ctx, { operationId, offset = 0, limit = 25 }) {
    const row = await prisma.mcpState.findUnique({ where: { key: createHash('sha256').update(`${receiptKind}:${operationId}`).digest('hex') } }), b = recordBinding(ctx);
    check(row?.kind === receiptKind && row.payload.authUserId === b.ownerId && row.payload.grantId === b.grantId && row.payload.companyId === b.companyId, 'not_found', 'Recibo no disponible.', 404);
    await authorizeReceipt(ctx, row.payload); const r = row.payload.result.result; return { ...r, results: r.results.slice(offset, offset + limit), nextOffset: offset + limit < r.results.length ? offset + limit : null };
  }
  return { schema, entityService, selection, selectionFromSource, source, reconcile, resultRead, resultSource, selectResult, prepare, prepareDocument, prepareCommand, lock, execute, receiptRead, authorizeReceipt, receiptKind, provider, evidence, evidenceSearch, evidenceRead, files, history, relations, prepared, convertSource,
    receiptTargets: p => p.input.entity ? ({ entity: p.input.entity, action: p.input.action, workflowAction: p.input.command?.workflowAction, fileIds: p.input.fileSnapshots?.map(f => f.id) ?? [], inventoryIds: p.input.inventoryIds ?? [], target: p.input.target ?? null }) : {},
    presentResult: r => { if (!Array.isArray(r.result?.results)) return r; const { results, ...summary } = r.result; return { operation: r.operation, result: { ...summary, receiptId: summary.operationId, resultsAvailable: results.length, receiptOperation: `${domain}_receipt_read` } }; } };
}
