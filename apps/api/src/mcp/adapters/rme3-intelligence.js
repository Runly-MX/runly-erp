import { z } from 'zod';
import { createRme3Intelligence } from '../../services/intelligence/rme3.js';
import { handle } from '../../services/intelligence/native-domain-contracts.js';
import { accessFor } from '../access.js';
import { createMcpState } from '../state.js';
import { defineOperation } from '../operation-contract.js';

export function rme3Context(a) {
  return { ...a, selectionBinding: a.mcpIdentity, readScopes: a.mcpScopes, writeScopes: a.mcpScopes };
}
export function invokeRme3(invokeModule, a, moduleKey, request) {
  return invokeModule(moduleKey, { ...request, headers: { 'X-Runly-Company-Id': a.companyId }, vars: { companyId: a.companyId, authUserId: a.actorAuthUserId,
    tenantContext: { companyId: a.companyId, permissionSet: a.permissionSet, isAdmin: a.isAdmin, isCompanyAdmin: a.isAdmin, activeMembership: a.memberships?.find(m => m.companyId === a.companyId) },
    userContext: { profile: a.profile ?? { id: a.actorProfileId }, memberships: a.memberships, isAdmin: a.isAdmin, permissionSet: a.permissionSet }, userId: a.actorProfileId } });
}
export function withRme3Intelligence(base, { prisma, invokeModule, inventorySourceReader, supabaseAdmin }) {
  const engine = createRme3Intelligence({ prisma, invoke: (a, key, request) => invokeRme3(invokeModule, a, key, request), sourceReader: inventorySourceReader, supabaseAdmin });
  const target = { moduleKey: z.string().regex(/^custom\.[a-z0-9]+$/), entity: z.string().regex(/^[a-z][a-z0-9_]*$/) };
  const page = { offset: z.number().int().min(0).max(9999).default(0), limit: z.number().int().min(1).max(50).default(25) };
  const scalar = z.union([z.string().max(5000), z.number().finite(), z.boolean(), z.null(), z.array(z.string().max(200)).max(100)]);
  const values = z.record(z.string().max(80), scalar), selection = { ...target, selectionId: handle };
  const ctx = a => ({ ...rme3Context(a), assertModule: key => accessFor(null, prisma, prisma).module(a, key) });
  const query = (name, schema, run) => ({ name: `module_${name}`, native: true, permission: 'core.access', inputSchema: schema, run: (input, a) => run(ctx(a), input) });
  const service = i => engine.entityService(engine.key(i.moduleKey, i.entity));
  const encoded = i => ({ ...i, entity: engine.key(i.moduleKey, i.entity) });
  const compact = result => result && ({ action: result.action, applied: result.applied, operationId: result.operationId, resultsAvailable: result.results.length, receiptOperation: 'module_receipt_read' });
  const queryInput = z.strictObject({ where: z.record(z.string(), z.unknown()).optional(), ids: z.array(z.uuid()).max(1000).optional(), fields: z.array(z.string().max(80)).max(50).optional(), sort: z.strictObject({ field: z.string().max(80), direction: z.enum(['asc', 'desc']) }).optional(), groupBy: z.array(z.string().max(80)).min(1).max(4).optional(), measures: z.array(z.strictObject({ field: z.string().max(80), op: z.enum(['sum', 'avg', 'min', 'max']) })).max(4).optional(), ...page });
  const queries = [
    query('schema', z.strictObject({ moduleKey: target.moduleKey.optional(), entity: target.entity.optional() }), engine.schema),
    query('deep_search', z.strictObject({ ...target, query: queryInput }), (a, i) => service(i).query.query(a, i.query)),
    query('select', z.strictObject({ ...target, query: queryInput.optional(), ids: z.array(z.uuid()).min(1).max(1000).optional() }).refine(i => Boolean(i.query) !== Boolean(i.ids)), (a, i) => service(i).selections.capture(a, i)),
    query('selection_read', z.strictObject({ ...selection, ...page }), (a, i) => service(i).selections.read(a, i)),
    query('selection_derive', z.strictObject({ ...target, selectionIds: z.array(handle).min(1).max(5), includeIds: z.array(z.uuid()).max(1000).optional(), excludeIds: z.array(z.uuid()).max(1000).default([]) }), (a, i) => service(i).selections.derive(a, i)),
    query('selection_renew', z.strictObject({ ...selection, seconds: z.number().int().min(300).max(3600).default(900) }), (a, i) => service(i).selections.renew(a, i)),
    query('selection_release', z.strictObject(selection), async (a, i) => { await service(i).selections.release(a, i.selectionId); return { released: true }; }),
    query('selection_from_source', z.strictObject({ ...target, sourceId: handle, idField: z.string().max(80).default('id') }), (a, i) => engine.shared.selectionFromSource(a, encoded(i))),
    query('source', z.strictObject({ ...selection, fields: z.array(z.string().max(80)).min(1).max(20), offset: page.offset, limit: z.number().int().min(1).max(10000).default(1000) }), (a, i) => engine.shared.source(a, encoded(i))),
    query('reconcile', z.strictObject({ expectedSourceId: handle, observedSourceId: handle, keys: z.array(z.strictObject({ expected: z.string().max(80), observed: z.string().max(80) })).min(1).max(8), properties: z.array(z.strictObject({ expected: z.string().max(80), observed: z.string().max(80) })).max(20).default([]), rules: z.strictObject({ trim: z.boolean().default(false), ignoreCase: z.boolean().default(false), ignoreSpaces: z.boolean().default(false), equivalences: z.array(z.strictObject({ from: z.string().max(255), to: z.string().max(255) })).max(100).default([]) }).default({}) }), engine.shared.reconcile),
    query('result_read', z.strictObject({ resultId: handle, ...page }), engine.shared.resultRead),
    query('result_source', z.strictObject({ resultId: handle, statuses: z.array(z.enum(['exact', 'normalized_exact', 'discrepancy', 'missing'])).min(1).max(4), offset: page.offset, limit: z.number().int().min(1).max(200).default(200) }), engine.shared.resultSource),
    query('select_result', z.strictObject({ resultId: handle, statuses: z.array(z.enum(['exact', 'normalized_exact', 'discrepancy'])).min(1).max(3) }), engine.shared.selectResult),
    query('files', z.strictObject({ ...target, id: z.uuid(), ...page }), engine.files),
    query('receipt_read', z.strictObject({ operationId: handle, ...page }), async (a, i) => {
      const row = await createMcpState(prisma).get('operation', `operation:${i.operationId}`, { expired: true });
      if (!row || row.payload.authUserId !== a.actorAuthUserId || row.payload.grantId !== a.selectionBinding.grantId || row.payload.companyId !== a.companyId || !row.payload.prepared.input.rme3Intelligence) throw Object.assign(new Error('Recibo no disponible.'), { status: 404 });
      const r = await engine.recover(a, row.payload.prepared.input, i.operationId); if (!r) throw Object.assign(new Error('El efecto aún necesita reconciliación.'), { status: 409 });
      return { ...r, results: r.results.slice(i.offset, i.offset + i.limit), nextOffset: i.offset + i.limit < r.results.length ? i.offset + i.limit : null };
    }),
  ];
  const operationInput = z.strictObject({ ...target, action: z.enum(['create', 'update', 'archive', 'attach']), rows: z.array(values).min(1).max(200).optional(), selectionId: handle.optional(), changes: values.optional(), sourceId: handle.optional(), mapping: z.record(z.string().max(80), z.string().max(80)).default({}), defaults: values.default({}), offset: page.offset, limit: z.number().int().min(1).max(200).default(200) }).refine(i => i.action === 'create' ? Boolean(i.rows) !== Boolean(i.sourceId) && !i.selectionId : Boolean(i.selectionId) && !i.rows && !i.sourceId && (i.action === 'archive' || Boolean(i.changes)));
  const action = { key: 'module_records', permission: 'core.access', readPermission: 'core.access', inputSchema: operationInput, guarantee: 'durable-dispatch',
    prepare: async (i, a) => { const p = await engine.prepare(ctx(a), i); return { ...p, input: { ...p.input, rme3Intelligence: true } }; },
    execute: async (i, a) => compact(await engine.execute(ctx(a), i, a.mcpOperationId)) };
  base.operationContract.register('runly.core', defineOperation({ ...action, kind: 'domain_action', scope: 'core:write', effects: ['Operaciones tipadas mediante el servicio y recibo transaccional de la entidad instalada; transporte durable sin repetir estados inciertos.'] }));
  return { ...base, queries: [...base.queries, ...queries], actions: [...base.actions, action],
    authorizePlanStep: (definition, input, a) => definition.key === 'module_records' ? engine.authorize(ctx(a), input) : base.authorizePlanStep?.(definition, input, a),
    compactProposal: p => p.input.rme3Intelligence ? { moduleKey: p.input.moduleKey, entity: p.input.entity, action: p.input.action, rows: p.input.rows.length, nextOffset: p.input.nextOffset, review: 'Valores anteriores/propuestos y procedencia en approvalUrl.' } : base.compactProposal?.(p) ?? p.input,
    authorizeRecovery: (i, a) => i.rme3Intelligence ? engine.authorize(rme3Context(a), i) : base.authorizeRecovery(i, a),
    recover: async (i, a) => i.rme3Intelligence ? compact(await engine.recover(ctx(a), i, a.mcpOperationId)) : base.recover(i, a),
    rme3: engine,
  };
}
