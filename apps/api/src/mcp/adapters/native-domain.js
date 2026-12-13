import { z } from 'zod';
import { createNativeDomainIntelligence } from '../../services/intelligence/native-domain.js';
import { nativeQueryInput, domainEntities } from '../../services/intelligence/native-domain-query.js';
import { nativeBatchInput, handle, purchaseLineInput } from '../../services/intelligence/native-domain-contracts.js';
import { accessFor } from '../access.js';
import { isSensitive } from '../domain-runtime.js';
import { defineOperation, createOperationContract } from '../operation-contract.js';

// Extends a domain's existing three tools. The transport supplies its own live
// identity/consent; the shared engine never imports OAuth or the MCP runtime.
export function withNativeDomain(base, { prisma, supabaseAdmin, inventorySourceReader, withinTransaction }, domain) {
  const engine = createNativeDomainIntelligence({ prisma, domain, supabaseAdmin, sourceReader: inventorySourceReader, withinTransaction });
  const entity = z.enum(domainEntities(domain)), page = { offset: z.number().int().min(0).max(9999).default(0), limit: z.number().int().min(1).max(50).default(25) };
  const selection = { entity, selectionId: handle };
  const ctx = a => ({ ...a, selectionBinding: a.mcpIdentity, readScopes: a.mcpScopes, writeScopes: a.mcpScopes, assertModule: key => accessFor(null, prisma, prisma).module(a, key) });
  const query = (name, inputSchema, run) => ({ native: true, name: `${domain}_${name}`, permission: `${domain}.access`, inputSchema, run: (input, a) => run(ctx(a), input) });
  const queries = [
    query('schema', z.strictObject({ entity: entity.optional() }), engine.schema),
    query('deep_search', nativeQueryInput.extend({ entity }), (a, i) => engine.entityService(i.entity).query.query(a, i)),
    query('aggregate', z.strictObject({ entity, query: nativeQueryInput.omit({ entity: true }), groupBy: z.array(z.string().max(60)).min(1).max(4), ...page }), (a, i) => engine.entityService(i.entity).query.aggregate(a, i)),
    query('select', z.strictObject({ entity, query: nativeQueryInput.omit({ entity: true }).optional(), ids: z.array(z.uuid()).min(1).max(1000).optional(), origin: z.enum(['explicit', 'interface']).default('explicit') }).refine(i => Boolean(i.query) !== Boolean(i.ids)), engine.selection),
    query('selection_from_source', z.strictObject({ entity, sourceId: handle, idField: z.string().min(1).max(60).default('id') }), engine.selectionFromSource),
    query('selection_read', z.strictObject({ ...selection, ...page }), (a, i) => engine.entityService(i.entity).selections.read(a, i)),
    query('selection_derive', z.strictObject({ entity, selectionIds: z.array(handle).min(1).max(5), includeIds: z.array(z.uuid()).max(1000).optional(), excludeIds: z.array(z.uuid()).max(1000).default([]) }), (a, i) => engine.entityService(i.entity).selections.derive(a, i)),
    query('selection_renew', z.strictObject({ ...selection, seconds: z.number().int().min(300).max(3600).default(900) }), (a, i) => engine.entityService(i.entity).selections.renew(a, i)),
    query('selection_release', z.strictObject(selection), async (a, i) => { await engine.entityService(i.entity).selections.release(a, i.selectionId); return { released: true }; }),
    query('source', z.strictObject({ ...selection, fields: z.array(z.string().max(60)).min(1).max(20).optional(), offset: page.offset, limit: z.number().int().min(1).max(10000).default(1000) }), engine.source),
    query('reconcile', z.strictObject({ expectedSourceId: handle, observedSourceId: handle, keys: z.array(z.strictObject({ expected: z.string().max(60), observed: z.string().max(60) })).min(1).max(8), properties: z.array(z.strictObject({ expected: z.string().max(60), observed: z.string().max(60) })).max(20).default([]), rules: z.strictObject({ trim: z.boolean().default(false), ignoreCase: z.boolean().default(false), ignoreSpaces: z.boolean().default(false), equivalences: z.array(z.strictObject({ from: z.string().max(255), to: z.string().max(255) })).max(100).default([]) }).default({}) }), engine.reconcile),
    query('result_read', z.strictObject({ resultId: handle, ...page }), engine.resultRead),
    query('result_source', z.strictObject({ resultId: handle, statuses: z.array(z.enum(['exact', 'normalized_exact', 'discrepancy', 'missing'])).min(1).max(4), offset: page.offset, limit: z.number().int().min(1).max(200).default(200) }), engine.resultSource),
    query('select_result', z.strictObject({ resultId: handle, statuses: z.array(z.enum(['exact', 'normalized_exact', 'discrepancy'])).min(1).max(3) }), engine.selectResult),
    query('receipt_read', z.strictObject({ operationId: handle, ...page }), engine.receiptRead),
    query('files', z.strictObject({ entity, id: z.uuid(), ...page }), engine.files),
    query('history', z.strictObject({ entity, id: z.uuid(), ...page }), engine.history),
    query('content_search', z.strictObject({ terms: z.array(z.string().min(1).max(255)).min(1).max(1000), folderId: z.uuid().optional(), approximate: z.boolean().default(false), after: z.uuid().optional(), evidenceClass: z.enum(['image', 'document', 'any']).default('image') }), engine.evidenceSearch),
    query('evidence_read', z.strictObject({ resultId: handle, ...page }), engine.evidenceRead),
    query('content_read', z.strictObject({ fileId: z.uuid(), unit: z.number().int().min(1).max(200).default(1), textOffset: z.number().int().min(0).max(2000000).default(0) }), engine.evidence.read),
    query('file_versions', z.strictObject({ fileId: z.uuid() }), engine.evidence.versions),
  ];
  if (domain === 'purchases') queries.push(query('relations', z.strictObject({ entity, id: z.uuid(), ...page }), engine.relations));
  const action = (key, schema, action, prepare = null) => ({ native: true, persistentReceipt: true, key: `${domain}.${key}`, permission: `${domain}.access`, readPermission: `${domain}.access`, inputSchema: schema,
    prepare: (input, a) => prepare ? prepare(ctx(a), input) : engine.prepare(ctx(a), input, action), execute: (input, a) => engine.execute(ctx(a), input) });
  const actions = [action('records.create', nativeBatchInput.extend({ entity }).refine(i => Boolean(i.rows) !== Boolean(i.sourceId) && !i.selectionId), 'create'),
    action('records.update', nativeBatchInput.extend({ entity }).refine(i => Boolean(i.selectionId && i.changes) && !i.rows && !i.sourceId), 'update')];
  if (domain === 'purchases') actions.push(action('records.append_lines', z.strictObject({ entity: z.enum(['orders', 'invoices', 'requests']), selectionId: handle, lines: z.array(purchaseLineInput).min(1).max(200), offset: page.offset, limit: z.number().int().min(1).max(200).default(200), mode: z.enum(['atomic', 'partial']).default('atomic') }), 'update', (a, { lines, ...input }) => engine.prepare(a, { ...input, changes: { lines } }, 'update', { appendLines: true })));
  if (domain === 'purchases') actions.push(action('documents.create_from_source', z.strictObject({ entity: z.enum(['orders', 'invoices', 'requests', 'quotes']), sourceId: handle, headerRow: z.number().int().min(0).max(199).default(0), headerMapping: z.record(z.string().max(80), z.string().max(60)).default({}), lineMapping: z.record(z.string().max(80), z.string().max(60)).default({}), defaults: z.record(z.string().max(80), z.unknown()).default({}), inventorySelectionId: handle.optional(), fileIds: z.array(z.uuid()).max(20).default([]) }), 'create', engine.prepareDocument));
  const commandInput = z.strictObject({ entity, selectionId: handle, action: z.enum(domain === 'purchases' ? ['workflow', 'attach', 'relate', 'comment'] : ['workflow', 'attach', 'comment']), workflowAction: z.enum(['submit', 'approve', 'reject', 'issue', 'cancel', 'close', 'reopen', 'finalize', 'select', 'discard']).optional(), payload: z.strictObject({ reason: z.string().max(1000).optional(), comment: z.string().max(1000).optional() }).default({}), comment: z.string().min(1).max(2000).regex(/^(?!.*(?:@\[|<@))[\s\S]*$/).optional(), target: z.strictObject({ type: z.enum(['inventory_item', 'purchase_order', 'purchase_invoice', 'purchase_case', 'purchase_request', 'purchase_quote', 'purchase_receipt']), id: z.uuid() }).optional(), fileIds: z.array(z.uuid()).max(20).default([]), offset: page.offset, limit: z.number().int().min(1).max(200).default(200), mode: z.enum(['atomic', 'partial']).default('atomic') }).refine(i => i.action === 'workflow' ? Boolean(i.workflowAction) : i.action === 'attach' ? i.fileIds.length > 0 : i.action === 'relate' ? Boolean(i.target) : Boolean(i.comment));
  actions.push(action('records.command', commandInput, 'command', engine.prepareCommand));
  const operationContract = createOperationContract();
  for (const definition of actions) operationContract.register(`runly.${domain}`, defineOperation({ ...definition, kind: definition.key.endsWith('.create') || definition.key.endsWith('create_from_source') ? 'bulk_create' : definition.key.endsWith('.update') || definition.key.endsWith('append_lines') ? 'bulk_update' : 'domain_action', scope: `${domain}:write`, guarantee: 'transactional-database', effects: ['Servicio nativo, asociaciones autorizadas, auditoría y recibo persistente en la misma transacción; sin pagos genéricos.'] }));
  return { ...base, queries: [...base.queries, ...queries], actions: [...base.actions, ...actions],
    authorizePlanStep: (definition, input, a) => !definition.native ? base.authorizePlanStep?.(definition, input, a) : definition.key ? input.action && definition.key.endsWith('records.command') ? engine.provider.authorizeCommand(ctx(a), input.entity, input.action, input.workflowAction) : engine.provider.authorize(ctx(a), input.entity, definition.key.endsWith('records.update') || definition.key.endsWith('append_lines') ? 'update' : 'create') : input.entity ? engine.entityService(input.entity).query.base(ctx(a)) : undefined,
    operationContract,
    availableOperations: base.availableOperations ? async a => new Set([...(await base.availableOperations(a)), ...queries.map(q => q.name), ...actions.map(a => a.key)]) : undefined,
    guard: (d, i, a) => d.native ? undefined : base.guard?.(d, i, a),
    revision: (d, p, a) => d.native ? null : base.revision?.(d, p, a),
    sensitive: (d, i) => d.native || isSensitive(base, d, i),
    lock: (d, p, a) => d.native ? engine.lock(ctx(a), p) : base.lock?.(d, p, a),
    compactProposal: p => p.input.plans ? ({ summary: p.summary, entity: p.input.entity, mode: p.input.mode, nextOffset: p.input.nextOffset, review: 'Datos completos y procedencia por fila en approvalUrl.' }) : p.input,
    receiptKind: engine.receiptKind, authorizeReceipt: (r, a) => engine.authorizeReceipt(ctx(a), r), receiptTargets: engine.receiptTargets, presentResult: engine.presentResult,
    effects: [...(base.effects ?? []), 'Operaciones nativas acotadas con aprobación sensible, revisiones, auditoría y recibo en la misma transacción. Los seguimientos de Flota pueden reflejarse en Calendario según la regla existente. No crea catálogos implícitos ni ejecuta pagos genéricos.'],
  };
}
