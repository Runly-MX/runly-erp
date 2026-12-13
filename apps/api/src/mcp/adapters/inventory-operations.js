import { z } from 'zod';
import { createInventoryIntelligence } from '../../services/intelligence/inventory.js';
import { inventoryBulkInput, inventoryCreateInput, inventoryHandle, inventoryQueryInput } from '../../services/intelligence/inventory-contract.js';
import { defineOperation, createOperationContract } from '../operation-contract.js';
import { accessFor } from '../access.js';

const page = { offset: z.number().int().min(0).max(9999).default(0), limit: z.number().int().min(1).max(50).default(25) };
const selection = { selectionId: inventoryHandle };
export function createInventoryOperationsAdapter({ prisma, supabaseAdmin, inventorySourceReader, withinTransaction = false }) {
  const service = createInventoryIntelligence({ prisma, supabaseAdmin, sourceReader: inventorySourceReader, withinTransaction });
  function ctx(a) {
    return { ...a, selectionBinding: a.mcpIdentity, readScopes: a.mcpScopes, writeScopes: a.mcpScopes,
      assertModule: moduleKey => accessFor(null, prisma, prisma).module(a, moduleKey) };
  }
  const read = (name, inputSchema, run, permission = 'inventory.item.read') => ({ name, permission, inputSchema, run: (input, a) => run(ctx(a), input) });
  const queries = [
    read('inventory_schema', z.strictObject({ ...page }), async (a, input) => { const s = await service.metadata.schema(a); return { ...s, custom: s.custom.slice(input.offset, input.offset + input.limit), customTotal: s.custom.length, nextOffset: input.offset + input.limit < s.custom.length ? input.offset + input.limit : null }; }),
    read('inventory_resolve', z.strictObject({ kind: z.enum(['brand', 'category', 'location', 'model', 'area', 'condition', 'custom-option']), name: z.string().min(1).max(200), fieldId: z.uuid().optional() }), service.metadata.resolve),
    read('inventory_catalog', z.strictObject({ kind: z.enum(['brand', 'category', 'location', 'model', 'area', 'condition']), search: z.string().max(100).default(''), ...page }), service.metadata.catalogRows),
    read('inventory_deep_search', inventoryQueryInput, service.query.query),
    read('inventory_aggregate', z.strictObject({ query: inventoryQueryInput, groupBy: z.array(z.string().max(60)).min(1).max(4), ...page }), service.aggregate),
    read('inventory_select', z.strictObject({ query: inventoryQueryInput.optional(), ids: z.array(z.uuid()).min(1).max(1000).optional(), origin: z.enum(['explicit', 'interface']).default('explicit') }).refine(i => Boolean(i.query) !== Boolean(i.ids)), service.selections.capture),
    read('inventory_selection_read', z.strictObject({ ...selection, ...page }), service.selections.read),
    read('inventory_selection_derive', z.strictObject({ selectionIds: z.array(inventoryHandle).min(1).max(5), includeIds: z.array(z.uuid()).max(1000).optional(), excludeIds: z.array(z.uuid()).max(1000).default([]) }), service.selections.derive),
    read('inventory_selection_renew', z.strictObject({ ...selection, seconds: z.number().int().min(300).max(3600).default(900) }), service.selections.renew),
    read('inventory_selection_release', z.strictObject(selection), async (a, i) => { await service.selections.release(a, i.selectionId); return { released: true }; }),
    read('inventory_selection_from_source', z.strictObject({ sourceId: inventoryHandle, idField: z.string().max(60).default('id') }), service.fromSource),
    read('inventory_source', z.strictObject({ ...selection, offset: page.offset, limit: z.number().int().min(1).max(10000).default(1000), fields: z.array(z.string().max(100)).min(1).max(20).default(['serialNumber', 'model']) }), service.source),
    read('inventory_reconcile', z.strictObject({ expectedSourceId: inventoryHandle, inventorySourceId: inventoryHandle, keys: z.array(z.strictObject({ expected: z.string().max(60), observed: z.string().max(60) })).min(1).max(8), properties: z.array(z.strictObject({ expected: z.string().max(60), observed: z.string().max(60) })).max(20).default([]), rules: z.strictObject({ trim: z.boolean().default(false), ignoreCase: z.boolean().default(false), ignoreSpaces: z.boolean().default(false), equivalences: z.array(z.strictObject({ from: z.string().max(255), to: z.string().max(255) })).max(100).default([]) }).default({}) }), service.reconcile),
    read('inventory_result_read', z.strictObject({ resultId: inventoryHandle, ...page }), service.resultRead),
    read('inventory_result_source', z.strictObject({ resultId: inventoryHandle, statuses: z.array(z.enum(['missing', 'discrepancy', 'exact', 'normalized_exact'])).min(1).max(4), offset: page.offset, limit: z.number().int().min(1).max(200).default(200) }), service.resultSource),
    read('inventory_receipt_read', z.strictObject({ operationId: inventoryHandle, ...page }), service.receiptRead),
    read('inventory_select_result', z.strictObject({ resultId: inventoryHandle, statuses: z.array(z.enum(['exact', 'normalized_exact', 'discrepancy', 'review_required'])).min(1).max(4) }), service.selectFromResult),
    read('inventory_evidence', z.strictObject({ itemId: z.uuid().optional(), unlinked: z.boolean().default(false), folderId: z.uuid().optional(), ...page }), async (a, i) => service.evidence.list(a, i, (await service.query.base(a)).where)),
    read('inventory_ocr_search', z.strictObject({ terms: z.array(z.string().min(1).max(255)).min(1).max(1000), folderId: z.uuid().optional(), approximate: z.boolean().default(false), after: z.uuid().optional() }), service.ocrSearch),
    read('inventory_ocr_result_read', z.strictObject({ resultId: inventoryHandle, ...page }), service.ocrResultRead),
    read('inventory_content_read', z.strictObject({ fileId: z.uuid(), unit: z.number().int().min(1).max(200).default(1), textOffset: z.number().int().min(0).max(2000000).default(0) }), service.evidence.read),
    read('inventory_file_versions', z.strictObject({ fileId: z.uuid() }), service.evidence.versions),
    read('inventory_procurement', z.strictObject({ itemId: z.uuid() }), async (a, i) => { const rows = await service.selections.rows(a, [i.itemId]); if (!rows.length) throw Object.assign(new Error('Activo no disponible.'), { status: 404 }); return service.procurement.list(a, i.itemId); }),
  ];
  const action = (key, kind, inputSchema, prepare, permission = 'inventory.item.update') => ({ key, permission, readPermission: 'inventory.item.read', inputSchema, prepare: (i, a) => prepare(ctx(a), i), execute: (i, a) => service.writes.execute(ctx(a), i), kind });
  const actions = [
    action('inventory.bulk_update', 'bulk_update', inventoryBulkInput, service.writes.prepareUpdate),
    action('inventory.bulk_create', 'bulk_create', inventoryCreateInput, service.writes.prepareCreate, 'inventory.item.create'),
    action('inventory.attach', 'attach', z.strictObject({ ...selection, offset: page.offset, limit: z.number().int().min(1).max(200).default(200), fileIds: z.array(z.uuid()).min(1).max(20), mode: z.enum(['atomic', 'partial']).default('atomic') }), service.prepareLinks),
    action('inventory.relate_purchase', 'relate', z.strictObject({ ...selection, offset: page.offset, limit: z.number().int().min(1).max(200).default(200), document: z.strictObject({ type: z.enum(['purchase_order', 'purchase_invoice', 'purchase_receipt', 'purchase_case']), documentId: z.uuid() }), mode: z.enum(['atomic', 'partial']).default('atomic') }), service.prepareLinks),
    action('inventory.comment', 'comment', z.strictObject({ ...selection, offset: page.offset, limit: z.number().int().min(1).max(200).default(200), comment: z.string().min(1).max(2000), mode: z.enum(['atomic', 'partial']).default('atomic') }), service.prepareLinks),
    action('inventory.assign', 'assign', z.strictObject({ ...selection, offset: page.offset, limit: z.number().int().min(1).max(200).default(200), employeeId: z.uuid(), notes: z.string().max(2000).optional() }), service.writes.prepareAssignment, 'inventory.assignment.manage'),
    action('inventory.return', 'return', z.strictObject({ ...selection, offset: page.offset, limit: z.number().int().min(1).max(200).default(200), notes: z.string().max(2000).optional() }), service.writes.prepareAssignment, 'inventory.assignment.manage'),
  ];
  const contract = createOperationContract();
  for (const a of actions) contract.register('runly.inventory', defineOperation({ ...a, kind: ['assign', 'return'].includes(a.kind) ? 'domain_action' : a.kind, scope: 'inventory:write', fields: {}, guarantee: 'transactional-database', effects: ['Cambios acotados en Inventarios mediante sus servicios, auditoría y outbox en la transacción del recibo.'] }));
  return { moduleKey: 'runly.inventory', label: 'Inteligencia y operaciones de Inventarios', queries, actions, operationContract: contract, sensitive: true, persistentReceipt: true,
    effects: ['Crear/editar únicamente activos seleccionados o asociar archivos/documentos existentes/comentarios; conserva datos no solicitados. No elimina activos, crea catálogos ni ejecuta pagos. Revisión completa por fila disponible en Runly.'],
    lock: (_d, p, a) => service.writes.lock(ctx(a), p),
    compactProposal: p => ({ summary: p.summary, selectionId: p.input.selectionId ?? null, nextOffset: p.input.nextOffset, mode: p.input.mode, review: 'Datos completos y procedencia por fila disponibles en approvalUrl.' }),
    receiptTargets: service.receiptTargets,
    authorizeReceipt: (p, a) => service.authorizeReceipt(ctx(a), p),
    presentResult: r => { const { results, ...summary } = r.result; return { operation: r.operation, result: { ...summary, receiptId: summary.operationId, resultsAvailable: results.length, receiptOperation: 'inventory_receipt_read' } }; },
  };
}
