import { createInventorySchema } from './inventory-schema.js';
import { createInventoryQuery } from './inventory-query.js';
import { createInventorySelections, inventoryBinding } from './inventory-selections.js';
import { createInventoryOperations } from './inventory-operations.js';
import { createInventoryEvidence } from './inventory-evidence.js';
import { createInventoryProcurement } from './inventory-procurement.js';
import { createIntelligenceStore } from './store.js';
import { reconcileRows } from './reconcile.js';
import { requireIntelligence as check, contentFingerprint as hash } from './canonical.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';

// Shared deterministic service. MCP supplies one authorized context/reader;
// MirAI can supply its own session/reader without any MCP token or consent.
export function createInventoryIntelligence({ prisma, supabaseAdmin, withinTransaction = false, sourceReader = async () => { check(false, 'source_unavailable', 'No hay lector autorizado de fuentes.'); } }) {
  const metadata = createInventorySchema({ prisma }), evidence = createInventoryEvidence({ prisma, supabaseAdmin }), procurement = createInventoryProcurement({ prisma });
  const query = createInventoryQuery({ prisma, metadata, sourceReader, filesWhere: evidence.where, procurementWhere: procurement.where, ocrWhere: evidence.ocrWhere });
  const selections = createInventorySelections({ prisma, query, metadata, sourceReader });
  const writes = createInventoryOperations({ prisma, metadata, query, selections, sourceReader, evidence, procurement, withinTransaction });
  const store = createIntelligenceStore(prisma);
  async function aggregate(ctx, { query: input, groupBy, offset = 0, limit = 50 }) {
    const compiled = await query.compile(ctx, input);
    check(groupBy.length > 0 && groupBy.length <= 4 && groupBy.every(f => compiled.schema.standard.some(d => d.key === f && !['DateTime'].includes(d.type))), 'invalid_group', 'Agrupa por hasta cuatro columnas estándar disponibles.');
    const rows = await prisma.invItem.groupBy({ by: groupBy, where: compiled.where, _count: { _all: true }, orderBy: groupBy.map(f => ({ [f]: 'asc' })), skip: offset, take: limit + 1 });
    const total = await prisma.invItem.count({ where: compiled.where });
    return { total, groups: rows.slice(0, limit).map(({ _count, ...values }) => ({ values, count: _count._all })), nextOffset: rows.length > limit ? offset + limit : null, coverage: compiled.coverage, interpretedTime: compiled.interpretedTime };
  }
  async function source(ctx, { selectionId, offset = 0, limit = 1000, fields = ['serialNumber', 'model'] }) {
    check(fields.length > 0 && fields.length <= 20, 'source_budget', 'Selecciona hasta 20 columnas.');
    const schema = await metadata.schema(ctx), batch = await selections.batch(ctx, selectionId, offset, limit);
    for (const key of fields) check(schema.standard.some(f => f.key === key) || schema.custom.some(f => f.key === key && f.supported), 'invalid_field', 'Columna no disponible.');
    const columns = Object.fromEntries(fields.map(f => [f, f.startsWith('custom:') ? `custom_${f.slice(7).replaceAll('-', '')}` : f]));
    const rows = batch.records.map((r, index) => {
      const item = batch.found.get(r.id), values = Object.fromEntries(fields.map(f => { const v = f.startsWith('custom:') ? item.customValues.find(v => v.fieldId === f.slice(7))?.value : item[f]; return [columns[f], v == null ? '' : v instanceof Date ? v.toISOString() : String(v)]; }));
      return { values, rawValues: values, classification: 'original', provenance: { recordId: r.id, revision: r.revision, selectionId, row: offset + index + 1 } };
    });
    const sourceId = await store.put(inventoryBinding(ctx), { name: 'Inventarios autorizados', format: 'structured', mimeType: 'application/json', sizeBytes: Buffer.byteLength(JSON.stringify(rows)),
      inventorySelection: { selectionId, offset, limit, capturedTotal: batch.row.payload.records.length, selectionHash: batch.row.payload.selectionHash }, document: { state: 'done', rows }, dependencies: batch.row.payload.dependencies });
    return { sourceId, totalRows: rows.length, capturedTotal: batch.row.payload.records.length, nextOffset: batch.nextOffset, columns, untrusted: true };
  }
  async function reconcile(ctx, { expectedSourceId, inventorySourceId, keys, properties = [], rules = {} }) {
    const [expected, observed] = await Promise.all([sourceReader(ctx, expectedSourceId), sourceReader(ctx, inventorySourceId)]);
    check(observed.inventorySelection && expected.document.rows && observed.document.rows, 'invalid_source', 'Usa fuentes estructuradas y una fuente de Inventarios.');
    const data = reconcileRows(expected.document.rows, observed.document.rows, { keys, properties, rules });
    const complete = [expected, observed].every(s => ['done', 'empty'].includes(s.document.state)) && observed.inventorySelection.offset === 0 && observed.document.rows.length === observed.inventorySelection.capturedTotal;
    data.coverage = { exhaustive: complete, reasons: complete ? [] : ['SOURCE_INCOMPLETE'], inventoryBatch: observed.inventorySelection };
    for (const row of data.rows) {
      row.inventoryIds = row.observed.map(o => observed.document.rows[o.index].provenance.recordId);
      if (!complete && row.status === 'missing') row.status = 'unverifiable';
    }
    data.summary.missing = data.rows.filter(r => r.status === 'missing').length;
    data.summary.unverifiable = data.rows.filter(r => r.status === 'unverifiable').length;
    const resultId = await store.put(inventoryBinding(ctx), { kind: 'inventory-reconciliation', data, dependencies: [expectedSourceId, inventorySourceId], selectionId: observed.inventorySelection.selectionId });
    return { resultId, summary: data.summary, coverage: data.coverage, rowsAvailable: data.rows.length, warnings: ['Las fotografías/OCR se consultan como evidencia independiente; esta conciliación no inspecciona equipos físicamente.'] };
  }
  async function reconciliation(ctx, resultId) {
    const row = await store.get(inventoryBinding(ctx), resultId);
    check(row.payload.kind === 'inventory-reconciliation', 'not_found', 'Resultado no disponible.', 404);
    for (const id of row.payload.dependencies) await sourceReader(ctx, id);
    return row.payload;
  }
  async function resultRead(ctx, { resultId, offset = 0, limit = 25 }) {
    const r = await reconciliation(ctx, resultId);
    return { resultId, rows: r.data.rows.slice(offset, offset + limit), summary: r.data.summary, coverage: r.data.coverage, nextOffset: offset + limit < r.data.rows.length ? offset + limit : null };
  }
  async function selectFromResult(ctx, { resultId, statuses }) {
    const r = await reconciliation(ctx, resultId), ids = [...new Set(r.data.rows.filter(row => statuses.includes(row.status)).flatMap(row => row.inventoryIds))];
    check(ids.length, 'empty_selection', 'No hay activos existentes en esos resultados.');
    const parent = await selections.get(ctx, r.selectionId), wanted = new Set(ids);
    const records = parent.payload.records.filter(row => wanted.has(row.id));
    await selections.validate(ctx, records);
    return selections.save(ctx, records, { origin: 'reconciliation', dependencies: r.dependencies, lineage: [r.selectionId] });
  }
  async function resultSource(ctx, { resultId, statuses, offset = 0, limit = 200 }) {
    const r = await reconciliation(ctx, resultId), original = await sourceReader(ctx, r.dependencies[0]);
    const matching = r.data.rows.filter(row => statuses.includes(row.status));
    const rows = matching.slice(offset, offset + limit).map(row => ({ ...original.document.rows[row.index], reconciliation: { resultId, index: row.index, status: row.status } }));
    check(rows.length > 0, 'empty_source', 'El resultado no contiene filas en ese lote.');
    const sourceId = await store.put(inventoryBinding(ctx), { name: 'Filas revisables de conciliación', format: 'structured', mimeType: 'application/json', sizeBytes: Buffer.byteLength(JSON.stringify(rows)), document: { state: 'done', rows }, dependencies: r.dependencies });
    return { sourceId, totalRows: rows.length, matchingTotal: matching.length, nextOffset: offset + rows.length < matching.length ? offset + rows.length : null, untrusted: true };
  }
  async function prepareLinks(ctx, { selectionId, offset = 0, limit = 200, fileIds, document, comment, mode = 'atomic' }) {
    check(Number.isInteger(limit) && limit > 0 && limit <= 200 && ['atomic', 'partial'].includes(mode) && (!fileIds || fileIds.length <= 20), 'batch_budget', 'Divide los efectos en lotes de hasta 200.');
    check(ctx.can('inventory.item.update'), 'permission_denied', 'Se requiere edición de Inventarios.', 403);
    const batch = await selections.batch(ctx, selectionId, offset, limit), { scope } = await query.base(ctx, true);
    check(batch.records.length > 0 && batch.records.every(r => { const row = batch.found.get(r.id); return scope.all || scope.roles.get(row.areaId) === 'editor' || scope.roles.get(row.areaId) === 'manager'; }), 'permission_denied', 'La selección no permite edición.', 403);
    const plans = [], snapshots = [];
    const linkedFiles = fileIds ? await prisma.invItemFile.findMany({ where: { itemId: { in: batch.records.map(r => r.id) }, fileAssetId: { in: fileIds } }, select: { itemId: true, fileAssetId: true } }) : [];
    if (fileIds) {
      check(ctx.can('files.assets.create'), 'permission_denied', 'Se requiere permiso para adjuntar archivos.', 403);
      for (const id of fileIds) { const f = await evidence.file(ctx, id); snapshots.push({ id: f.id, revision: f.contentRevision, sha256: f.checksum }); }
    }
    if (document) snapshots.push({ type: document.type, id: document.documentId, revision: (await procurement.endpoint(ctx, document.type, document.documentId, true)).updatedAt });
    if (comment) check(comment.length <= 2000 && !/@\[/.test(comment), 'comment_budget', 'Comentario acotado sin menciones; usa la interfaz para notificaciones explícitas.');
    for (const r of batch.records) {
      if (fileIds) for (const fileId of fileIds) { const linked = linkedFiles.some(f => f.itemId === r.id && f.fileAssetId === fileId); plans.push({ id: r.id, revision: r.revision, fileId, before: { linked }, unchanged: linked }); }
      if (document) plans.push({ id: r.id, revision: r.revision, ...document });
      if (comment) plans.push({ id: r.id, revision: r.revision, body: comment });
    }
    check(plans.length <= 200 && plans.length > 0, 'batch_budget', 'Divide los vínculos en lotes de hasta 200 efectos.');
    return writes.prepared(fileIds ? 'attach' : document ? 'relate' : 'comment', plans, { selectionId, selectionHash: batch.row.payload.selectionHash, mode, nextOffset: batch.nextOffset }, { snapshots, fileIds: fileIds ?? [], sourceIds: batch.row.payload.dependencies, schemaHash: (await metadata.schema(ctx)).fingerprint });
  }
  async function authorizeReceipt(ctx, receipt) {
    const ids = [...new Set(receipt.result.result.results.map(r => r.id).filter(Boolean))];
    check((await selections.rows(ctx, ids)).length === ids.length, 'permission_denied', 'El recibo dejó de estar autorizado.', 403);
    for (const fileId of receipt.targets?.fileIds ?? []) await evidence.file(ctx, fileId);
    for (const doc of receipt.targets?.documents ?? []) await procurement.endpoint(ctx, doc.type, doc.id);
  }
  async function receiptRead(ctx, { operationId, offset = 0, limit = 25 }) {
    const key = createHash('sha256').update(`inventory-receipt:${operationId}`).digest('hex');
    const row = await prisma.mcpState.findUnique({ where: { key } }), binding = inventoryBinding(ctx);
    check(row?.kind === 'inventory-receipt' && row.payload.authUserId === binding.ownerId && row.payload.grantId === binding.grantId && row.payload.companyId === ctx.companyId, 'not_found', 'Recibo no disponible.', 404);
    await authorizeReceipt(ctx, row.payload);
    const result = row.payload.result.result;
    return { ...result, results: result.results.slice(offset, offset + limit), nextOffset: offset + limit < result.results.length ? offset + limit : null };
  }
  async function fromSource(ctx, { sourceId, idField = 'id' }) {
    const s = await sourceReader(ctx, sourceId), ids = [...new Set((s.document.rows ?? []).map(r => r.values[idField]))];
    check(s.document.state === 'done' && ids.length > 0 && ids.every(id => z.uuid().safeParse(id).success) && s.document.rows.every(r => !['inferred', 'approximate'].includes(r.classification) && r.matchType !== 'approximate'), 'invalid_source', 'La fuente no contiene IDs originales de activos.');
    const captured = await selections.capture(ctx, { ids, origin: 'attachment' });
    const record = await selections.get(ctx, captured.selectionId);
    await prisma.mcpState.update({ where: { id: record.id }, data: { payload: { ...record.payload, dependencies: [sourceId] } } });
    return captured;
  }
  async function ocrSearch(ctx, input) {
    const result = await evidence.search(ctx, input);
    const resultId = await store.put(inventoryBinding(ctx), { kind: 'inventory-evidence', result });
    return { resultId, summary: result.summary, coverage: result.coverage, continuation: result.continuation, rowsAvailable: result.rows.length, physicalVerification: false };
  }
  async function ocrResultRead(ctx, { resultId, offset = 0, limit = 25 }) {
    const row = await store.get(inventoryBinding(ctx), resultId);
    check(row.payload.kind === 'inventory-evidence', 'not_found', 'Evidencia no disponible.', 404);
    const r = row.payload.result; await evidence.revalidate(ctx, r.snapshot);
    return { resultId, items: r.rows.slice(offset, offset + limit), coverage: r.coverage, nextOffset: offset + limit < r.rows.length ? offset + limit : null, physicalVerification: false };
  }
  return { metadata, query, selections, aggregate, source, reconcile, reconciliation, resultRead, resultSource, selectFromResult, prepareLinks, fromSource, writes, evidence, ocrSearch, ocrResultRead, procurement, authorizeReceipt, receiptRead,
    receiptTargets: prepared => ({ fileIds: prepared.input.fileIds ?? [], documents: (prepared.input.snapshots ?? []).filter(s => s.type), planHash: hash(prepared.input) }) };
}
