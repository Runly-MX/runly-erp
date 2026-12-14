import test from 'node:test';
import assert from 'node:assert/strict';
import { allowedHomeActions, homeActionAllowed, VERIFIED_HOME_ACTIONS, writesEnabled, guardUpdates } from '../mirai-write-policy.js';
import { project } from '../mirai-capability-runner.js';

test('writes are off by default and the narrowing env never widens the verified set', () => {
  assert.equal(writesEnabled({}), false);
  assert.equal(allowedHomeActions({}).size, 0);
  const on = { MIRAI_UNIVERSAL_WRITES: 'true' };
  assert.equal(allowedHomeActions(on).size, VERIFIED_HOME_ACTIONS.length);
  assert.deepEqual([...allowedHomeActions({ ...on, MIRAI_WRITE_ACTIONS: 'contacts.contact.create,inventory.item.delete' })], ['contacts.contact.create']);
  assert.ok(!VERIFIED_HOME_ACTIONS.some((k) => /delete/.test(k)));
  assert.deepEqual(VERIFIED_HOME_ACTIONS.filter((k) => /bulk/.test(k)), ['inventory.items.bulk_update']);
  assert.equal(homeActionAllowed(on, 'inventory.item.delete'), false);
});

test('update guard stores the record version at prepare and refuses a stale execute', async () => {
  let updatedAt = new Date('2026-12-14T00:00:00Z'), ran = 0;
  const prisma = { invItem: { findFirst: async () => ({ updatedAt }) } };
  const [cap] = guardUpdates([{ actions: [{ key: 'inventory.item.update', prepare: async () => ({ input: { itemId: 'i1', data: {} }, targetId: 'i1' }), execute: async () => { ran++; return { id: 'i1' }; } }] }], prisma);
  const a = cap.actions[0], actx = { companyId: 'c' };
  const prepared = await a.prepare({}, actx);
  assert.ok(prepared.input.__v);
  await a.execute(prepared.input, actx); assert.equal(ran, 1);
  updatedAt = new Date('2026-12-14T00:05:00Z');
  await assert.rejects(a.execute(prepared.input, actx), /cambio despues/); assert.equal(ran, 1);
});

test('vehicle rows reach the model without financing, notes or company columns', () => {
  const out = project('fleet_vehicles_page', { data: [{ id: 'v', plate: 'A', company_id: 'c', financing_monthly_payment: 9, notes: 'n', status: 'active' }], pagination: { total: 1 } });
  assert.deepEqual(out.data[0], { id: 'v', plate: 'A', status: 'active' });
  assert.equal(out.pagination.total, 1);
});
