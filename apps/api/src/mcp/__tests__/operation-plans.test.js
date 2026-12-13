import test from 'node:test';
import assert from 'node:assert/strict';
import { createOperationPlans } from '../../services/intelligence/operation-plans.js';

function fixture({ loseResponse = false } = {}) {
  const data = new Map(), approvals = new Set(), receipts = new Map(), calls = { prepared: 0, executed: 0, queried: 0 };
  let queue = Promise.resolve();
  const prisma = { $queryRaw: async () => [], $transaction: fn => { const run = queue.then(() => fn(prisma)); queue = run.catch(() => {}); return run; }, mcpState: {
    findUnique: async ({ where }) => [...data.values()].find(r => where.id ? r.id === where.id : r.key === where.key),
    count: async () => data.size,
    deleteMany: async () => ({ count: 0 }),
    create: async ({ data: d }) => { const row = { ...d, id: String(data.size + 1) }; data.set(row.id, row); return row; },
    update: async ({ where, data: d }) => { const row = { ...data.get(where.id), ...d }; data.set(row.id, row); return row; },
  } };
  const ctx = { selectionBinding: { ownerId: 'own-independent-session', grantId: 'own-consent', companyId: 'company' }, companyId: 'company' };
  const service = createOperationPlans({ prisma,
    authorizeStep: async (_ctx, step) => { if (!['inventory', 'purchases'].includes(step.domain)) throw Object.assign(new Error('denied'), { status: 403 }); },
    prepareStep: async (_ctx, step) => { calls.prepared++; return { proposalId: step.id, approvalUrl: 'https://example.test/review/' + step.id }; },
    queryStep: async () => { calls.queried++; return { selectionId: 'immutable-selection' }; },
    approvalStep: async (_ctx, step) => ({ approved: approvals.has(step.id), rejected: false, completed: false }),
    executeStep: async (_ctx, step) => { calls.executed++; const result = { results: [{ id: 'confirmed-record' }] }; receipts.set(step.id, result); if (loseResponse) throw new Error('response lost after effect'); return { confirmed: true, result }; },
    recoverStep: async (_ctx, step) => receipts.get(step.id) ?? null,
  });
  const step = (id, extra = {}) => ({ id, kind: 'write', domain: 'inventory', operation: 'registered', input: { rows: [{ reference: null }] }, dependsOn: [], bindings: {}, ...extra });
  return { service, ctx, approvals, receipts, calls, step };
}

test('plans require independent domain decisions and never redispatch an uncertain effect; receipt recovery unblocks dependencies', async () => {
  const f = fixture({ loseResponse: true }), { service, ctx, step } = f;
  const plan = await service.create(ctx, { title: 'Two domains', steps: [step('inventory'), step('invoice', { domain: 'purchases', dependsOn: ['inventory'], bindings: { 'rows.0.reference': { stepId: 'inventory', path: 'results.0.id' } } })] });
  const prepared = await service.advance(ctx, plan); assert.equal(prepared.steps[0].state, 'approval_required'); assert.equal(prepared.steps[1].state, 'waiting');
  await assert.rejects(service.prepare(ctx, { planId: plan.planId, stepIds: ['inventory'] }), e => e.status === 403);
  f.approvals.add('inventory'); const p = await service.prepare(ctx, { planId: plan.planId, stepIds: ['inventory'] });
  const uncertain = await service.execute(ctx, p.input); assert.equal(uncertain.steps[0].state, 'uncertain'); assert.equal(f.calls.executed, 1);
  await service.execute(ctx, p.input); await service.advance(ctx, plan); assert.equal(f.calls.executed, 1); assert.equal(f.calls.prepared, 1);
  await service.recover(ctx, plan); const next = await service.advance(ctx, plan); assert.equal(next.steps[0].state, 'confirmed'); assert.equal(next.steps[1].state, 'approval_required');
  await assert.rejects(service.prepare(ctx, { planId: plan.planId, stepIds: ['invoice'] }), e => e.status === 403);
  const detail = await service.detail(ctx, plan.planId); assert.equal(detail.payload.steps[1].resolvedInput.rows[0].reference, 'confirmed-record');
});

test('plans reject cycles, arbitrary domains, unsafe bindings and other identities', async () => {
  const f = fixture(), { service, ctx, step } = f;
  await assert.rejects(service.create(ctx, { title: 'Cycle', steps: [step('a', { dependsOn: ['b'] })] }));
  await assert.rejects(service.create(ctx, { title: 'Code', steps: [step('a', { domain: 'arbitrary' })] }), e => e.status === 403);
  await assert.rejects(service.create(ctx, { title: 'Unsafe', steps: [step('a'), step('b', { dependsOn: ['a'], bindings: { '__proto__.x': { stepId: 'a', path: 'results.0.id' } } })] }));
  const plan = await service.create(ctx, { title: 'Owned', steps: [step('a')] });
  await assert.rejects(service.read({ ...ctx, selectionBinding: { ...ctx.selectionBinding, grantId: 'other' } }, plan), e => e.status === 404);
});

test('query snapshots are materialized once and concurrent execution claims exactly one dispatch', async () => {
  const f = fixture(), { service, ctx, step } = f;
  const plan = await service.create(ctx, { title: 'Continuity', steps: [step('query', { kind: 'query' }), step('write', { dependsOn: ['query'], bindings: { 'rows.0.reference': { stepId: 'query', path: 'selectionId' } } })] });
  await service.advance(ctx, plan); await service.advance(ctx, plan); assert.equal(f.calls.queried, 1);
  f.approvals.add('write'); const p = await service.prepare(ctx, { planId: plan.planId, stepIds: ['write'] });
  const results = await Promise.all(Array.from({ length: 3 }, () => service.execute(ctx, p.input))); assert.equal(f.calls.executed, 1); assert.ok(results.every(r => ['confirmed', 'running'].includes(r.steps[1].state)));
});
