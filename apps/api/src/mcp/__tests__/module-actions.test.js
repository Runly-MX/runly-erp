import test from 'node:test';
import assert from 'node:assert/strict';
import { createModuleActionsAdapter } from '../adapters/module-actions.js';
import { fingerprint } from '../domain-runtime.js';

const COMPANY = '00000000-0000-4000-8000-000000000001';
const ID1 = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';
const ACTION = { key: 'cerrar', label: 'Cerrar', kind: 'business', placements: ['row', 'bulk'], visibleWhen: { op: 'eq', args: [{ field: 'estado' }, { value: 'abierta' }] }, bulk: { max: 100, mode: 'partial' }, params: [{ key: 'nota', label: 'Nota', type: 'text', required: true }], steps: [] };
const rows = { [ID1]: { id: ID1, folio: 'A-1', estado: 'abierta', updated_at: '2026-01-01' }, [ID2]: { id: ID2, folio: 'A-2', estado: 'cerrada', updated_at: '2026-01-01' } };

function setup({ disabled = false, can = true, outcome = null } = {}) {
  const calls = [];
  const prisma = {
    companyModule: { findMany: async () => (disabled ? [{ moduleId: 'm1', enabled: false }] : []) },
    runlyModule: { findMany: async (query) => (query.where.status === 'INSTALLED' && query.where.core === false ? [] : [{ id: 'm1', key: 'custom.ops', name: 'Operación' }]) },
    runlyView: { findMany: async () => [{ moduleKey: 'custom.ops', schema: { entity: 'orden', apiPath: '/ops/ordens', entityActions: true } }] },
  };
  const invokeModule = async (moduleKey, request) => {
    calls.push({ moduleKey, ...request });
    if (request.path.endsWith('/actions') && request.method === 'GET') return can ? { status: 200, body: { data: { actions: [ACTION], fields: [{ name: 'estado', type: 'text' }] } } } : { status: 403, body: {} };
    if (request.method === 'GET' && request.path.includes('limit=')) return { status: 200, body: { data: Object.values(rows) } };
    if (request.method === 'GET') return rows[request.path.split('/').pop()] ? { status: 200, body: { data: rows[request.path.split('/').pop()] } } : { status: 404, body: {} };
    return { status: 200, body: { data: outcome ?? { total: request.body.ids.length, succeeded: request.body.ids.length, failed: 0, message: 'ok' } } };
  };
  const adapter = createModuleActionsAdapter({ prisma, invokeModule });
  const actx = { companyId: COMPANY, profile: { id: 'p1', displayName: 'Ana' }, memberships: [{ companyId: COMPANY }], permissionSet: new Set(['ops.orden.read']), isAdmin: false, can: () => true };
  return { adapter, actx, calls, run: adapter.actions[0] };
}

test('discovery lists only business actions the identity can describe, and eligible records use the real conditions', async () => {
  const { adapter, actx } = setup();
  const list = await adapter.queries.find(q => q.name === 'module_actions_list').run({}, actx);
  assert.deepEqual(list.actions.map((a) => [a.moduleKey, a.entity, a.action, a.maxRecords]), [['custom.ops', 'orden', 'cerrar', 100]]);
  const eligible = await adapter.queries.find(q => q.name === 'module_action_eligible').run({ moduleKey: 'custom.ops', entity: 'orden', action: 'cerrar' }, actx);
  assert.deepEqual(eligible.records.map((r) => r.id), [ID1]);
});

test('a company without the module, or an identity without access, gets nothing', async () => {
  assert.equal((await setup({ disabled: true }).adapter.queries.find(q => q.name === 'module_actions_list').run({}, setup().actx)).total, 0);
  await assert.rejects(setup({ can: false }).adapter.queries.find(q => q.name === 'module_action_eligible').run({ moduleKey: 'custom.ops', entity: 'orden', action: 'cerrar' }, setup().actx), /No tienes acceso/);
});

test('prepare enforces limit, parameters and eligibility, and binds exact records and parameters', async () => {
  const { run, actx } = setup();
  const base = { moduleKey: 'custom.ops', entity: 'orden', action: 'cerrar' };
  assert.match((await run.prepare({ ...base, ids: Array.from({ length: 101 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`) }, actx)).error, /hasta 100/);
  assert.match((await run.prepare({ ...base, ids: [ID1], params: {} }, actx)).error, /Parámetros inválidos/);
  assert.match((await run.prepare({ ...base, ids: [ID2], params: { nota: 'x' } }, actx)).error, /ninguno/);
  const a = await run.prepare({ ...base, ids: [ID1, ID2], params: { nota: 'ok' } }, actx);
  assert.deepEqual(a.input.ids, [ID1]);
  assert.match(a.input.idempotencyKey, /^mcp-[0-9a-f]{40}$/);
  assert.ok(a.preview.fields.some((f) => /no cumplen/.test(f.value)));
  const same = await run.prepare({ ...base, ids: [ID1], params: { nota: 'ok' } }, actx);
  const other = await run.prepare({ ...base, ids: [ID1], params: { nota: 'distinta' } }, actx);
  assert.equal(fingerprint(same), fingerprint(await run.prepare({ ...base, ids: [ID1], params: { nota: 'ok' } }, actx)));
  assert.notEqual(fingerprint(same), fingerprint(other), 'changing a parameter voids the approval');
  rows[ID1].updated_at = '2026-02-02';
  assert.notEqual(fingerprint(same), fingerprint(await run.prepare({ ...base, ids: [ID1], params: { nota: 'ok' } }, actx)), 'a changed record voids the approval');
  rows[ID1].updated_at = '2026-01-01';
});

test('commit goes through the module route with the approver identity and the bound idempotency key', async () => {
  const { run, actx, calls } = setup();
  const prepared = await run.prepare({ moduleKey: 'custom.ops', entity: 'orden', action: 'cerrar', ids: [ID1], params: { nota: 'ok' } }, actx);
  const result = await run.execute(prepared.input, actx);
  assert.equal(result.succeeded, 1);
  const post = calls.find((c) => c.method === 'POST');
  assert.equal(post.path, '/ops/ordens/actions/cerrar');
  assert.deepEqual(post.body, { ids: [ID1], params: { nota: 'ok' }, idempotencyKey: prepared.input.idempotencyKey });
  assert.equal(post.vars.companyId, COMPANY);
  assert.equal(post.vars.tenantContext.permissionSet.has('ops.orden.read'), true);
  assert.equal(post.vars.userId, 'p1');
});

test('the action input schema rejects unknown keys and more than 100 records', () => {
  const { run } = setup();
  assert.equal(run.inputSchema.safeParse({ moduleKey: 'a', entity: 'b', action: 'c', extra: 1 }).success, false);
  assert.equal(run.inputSchema.safeParse({ moduleKey: 'a', entity: 'b', action: 'c', ids: Array.from({ length: 101 }, () => ID1) }).success, false);
});

test('partial action receipt retains each outcome without copying record properties', async () => {
  const { run, actx } = setup({ outcome: { executionId: ID1, total: 2, succeeded: 1, failed: 1, message: 'Partial', results: [{ id: ID1, ok: true, record: { hidden: 'omit' } }, { id: ID2, ok: false, code: 'RECORD_CHANGED', message: 'Review again' }] } });
  const result = await run.execute({ moduleKey: 'custom.ops', entity: 'orden', action: 'cerrar', ids: [ID1, ID2], params: {}, idempotencyKey: 'partial-test' }, actx);
  assert.deepEqual(result.results, [{ id: ID1, ok: true }, { id: ID2, ok: false, code: 'RECORD_CHANGED', message: 'Review again' }]);
  assert.equal(result.executionId, ID1);
});
