import test from 'node:test';
import assert from 'node:assert/strict';
import { allowedHomeActions, homeActionAllowed, VERIFIED_HOME_ACTIONS, writesEnabled, guardUpdates } from '../mirai-write-policy.js';
import { project } from '../mirai-capability-runner.js';

test('writes are off by default and the narrowing env never widens the verified set', () => {
  assert.equal(writesEnabled({}), false);
  assert.equal(allowedHomeActions({}).size, 0);
  const on = { MIRAI_UNIVERSAL_WRITES: 'true' };
  assert.equal(allowedHomeActions(on).size, VERIFIED_HOME_ACTIONS.length - 1);
  assert.equal(homeActionAllowed(on, 'inventory.items.bulk_update'), false);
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

test('read results never carry credentials, auth identities, company ids or signed links', async () => {
  const { redact } = await import('../mirai-capability-runner.js');
  const stats = { removed: 0 };
  const out = redact({ items: [{ id: 'a', company_id: 'c', authUserId: 'u', api_key: 'k', name: 'ok', url: 'https://x/f?token=abc', link: 'https://x/f' }], pagination: { total: 1 } }, stats);
  assert.deepEqual(out, { items: [{ id: 'a', name: 'ok', url: '[enlace firmado omitido]', link: 'https://x/f' }], pagination: { total: 1 } });
  assert.equal(stats.removed, 4);
});

test('unscanned reads stay out of the pilot and MIRAI_READ_DENY can only add exclusions', async () => {
  const { runnableFor } = await import('../mirai-capability-runner.js');
  const m = (id) => ({ capabilityId: `runly.fleet:${id}`, moduleKey: 'runly.fleet', operationKind: 'read', entityStatus: 'declared', implementationReference: { runtime: 'service-read' } });
  const allow = runnableFor(new Set(['runly.fleet']), {});
  assert.equal(allow(m('fleet_vehicles_page')), true);
  assert.equal(allow({ ...m('purchases_spend_summary'), moduleKey: 'runly.fleet' }), true, 'the three Purchases reads left the deny list once scanned in the Purchases lab');
  assert.equal(allow(m('inventory_ocr_search')), false);
  assert.equal(runnableFor(new Set(['runly.fleet']), { MIRAI_READ_DENY: 'fleet_vehicles_page' })(m('fleet_vehicles_page')), false);
});

test('secrets pasted into free text are masked without touching serials or normal notes', async () => {
  const { scrubText } = await import('../mirai-capability-runner.js');
  const M = '[dato sensible omitido]';
  assert.equal(scrubText('wifi contraseña: Hunter2! del piso 3'), `wifi ${M} del piso 3`);
  assert.equal(scrubText('usar Bearer eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.SflKxwRJSMeKKF2QT4f'), `usar Bearer ${M}`);
  assert.equal(scrubText('key gsk_abcdefghijklmnopqrstuvwx fin'), `key ${M} fin`);
  assert.equal(scrubText('tarjeta 4111 1111 1111 1111 vence 12/28'), `tarjeta ${M} vence 12/28`);
  assert.equal(scrubText('serie 1234567890123 y folio SWX-001, equipo de red'), 'serie 1234567890123 y folio SWX-001, equipo de red');
});

test('staged activation: bulk is off by default and only an explicit MIRAI_WRITE_ACTIONS entry turns it on', () => {
  const stage2 = { MIRAI_UNIVERSAL_WRITES: 'true', MIRAI_WRITE_ACTIONS: VERIFIED_HOME_ACTIONS.filter((k) => k !== 'inventory.items.bulk_update').join(',') };
  assert.equal(homeActionAllowed(stage2, 'inventory.item.update'), true);
  assert.equal(homeActionAllowed(stage2, 'inventory.items.bulk_update'), false);
  assert.equal(homeActionAllowed({ MIRAI_UNIVERSAL_WRITES: 'true' }, 'inventory.items.bulk_update'), false);
  assert.equal(homeActionAllowed({ MIRAI_UNIVERSAL_WRITES: 'true', MIRAI_WRITE_ACTIONS: 'inventory.items.bulk_update' }, 'inventory.items.bulk_update'), true);
});
