import test from 'node:test';
import assert from 'node:assert/strict';
import { miraiBinding, selectionBoundAllowed } from '../mirai-execution-scope.js';
import { runnableFor } from '../mirai-capability-runner.js';

const U = '0197f3a0-0000-7000-8000-000000000001', C = '0197f3a0-0000-7000-8000-000000000002', V = '0197f3a0-0000-7000-8000-000000000003';

test('the binding is owner + company + conversation and fails closed without a real conversation', () => {
  assert.deepEqual(miraiBinding({ actorAuthUserId: U, companyId: C, conversationId: V }), { ownerId: U, grantId: `mirai:${V}`, companyId: C });
  for (const bad of [{}, { actorAuthUserId: U, companyId: C }, { actorAuthUserId: U, companyId: C, conversationId: 'x/../y' }, { companyId: C, conversationId: V }]) assert.equal(miraiBinding(bad), null);
});

test('only Purchases selection reads are runnable from MirAI; Document Intelligence and other modules stay out', () => {
  const m = (moduleKey, op, runtime = 'selection-bound') => ({ capabilityId: `${moduleKey}:${op}`, moduleKey, operationKind: 'read', entityStatus: 'transversal', implementationReference: { runtime } });
  const run = runnableFor(new Set(['runly.purchases', 'runly.inventory']), {});
  assert.equal(run(m('runly.purchases', 'purchases_select')), true);
  assert.equal(run(m('runly.purchases', 'purchases_selection_derive')), true);
  for (const op of ['purchases_source', 'purchases_reconcile', 'purchases_result_read', 'purchases_select_result', 'purchases_selection_from_source', 'purchases_content_read']) assert.equal(run(m('runly.purchases', op)), false, op);
  assert.equal(run(m('runly.inventory', 'inventory_select')), false);
  assert.equal(selectionBoundAllowed('runly.purchases', 'purchases_history'), true);
});
