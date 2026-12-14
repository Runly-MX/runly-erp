import test from 'node:test';
import assert from 'node:assert/strict';
import { allowedHomeActions, homeActionAllowed, VERIFIED_HOME_ACTIONS } from '../mirai-write-policy.js';
import { CERTIFIED_ACTIONS, NEW_ACTIONS, STAGED_ACTIONS, HELD_ACTIONS, decide, tierOf, panelActionVisible, disabledBy, capabilityState } from '../mirai-enterprise-catalog.js';
import { createEnterpriseModules } from '../mirai-enterprise-actions.js';
import { createMiraiModuleCapabilities } from '../mirai-actions-wiring.js';
import { aiSettingsSchema } from '../../../services/ai/ai-settings.js';
import { resolveCompanyConfig } from '../../../services/ai/ai-effective.js';

const on = { MIRAI_UNIVERSAL_WRITES: 'true' };
const stub = () => new Proxy(function () {}, { get: (_t, k) => (k === 'then' ? undefined : stub()), apply: () => stub() });

test('default Home set is exactly the six certified actions; bulk and staged stay out', () => {
  assert.deepEqual([...allowedHomeActions(on)].sort(), [...CERTIFIED_ACTIONS].sort());
  assert.equal(allowedHomeActions({}).size, 0);
});

test('naming a staged or bulk key opts in; unknown keys never widen the set', () => {
  assert.ok(homeActionAllowed({ ...on, MIRAI_WRITE_ACTIONS: 'purchases.order.create' }, 'purchases.order.create'));
  assert.ok(!homeActionAllowed({ ...on, MIRAI_WRITE_ACTIONS: 'purchases.order.create' }, 'inventory.item.update'));
  assert.ok(!homeActionAllowed({ ...on, MIRAI_WRITE_ACTIONS: 'purchases.order.delete,made.up' }, 'purchases.order.delete'));
  assert.ok(VERIFIED_HOME_ACTIONS.includes('inventory.items.bulk_update') && !allowedHomeActions(on).has('inventory.items.bulk_update'));
});

test('every staged action is built, and every new action is staged and gated on the panel too', () => {
  const mods = createEnterpriseModules({ prisma: stub(), getRegistry: () => ({}) });
  const built = new Set(mods.flatMap((m) => m.actions.map((a) => a.key)));
  for (const k of NEW_ACTIONS) { assert.ok(built.has(k), `${k} not built`); assert.ok(STAGED_ACTIONS.includes(k)); }
  const existing = new Set(createMiraiModuleCapabilities({ prisma: stub() }).flatMap((m) => m.actions.map((a) => a.key)));
  for (const k of STAGED_ACTIONS) assert.ok(built.has(k) || existing.has(k), `${k} has no executor`);
  for (const k of built) { assert.equal(typeof [...mods.flatMap((m) => m.actions)].find((a) => a.key === k).permission, 'string'); assert.ok(!panelActionVisible(k, null, {}), `${k} visible by default`); }
  assert.ok(panelActionVisible('files.folder.create', null, { ...on, MIRAI_WRITE_ACTIONS: 'files.folder.create' }));
});

test('tiers: deletes and approvals are blocked, bulk restricted, never staged', () => {
  for (const k of ['inventory.item.delete', 'purchases.approval.decide', 'fleet.vehicle.deactivate', 'website.pages.publish']) assert.equal(tierOf(k), 'blocked');
  assert.equal(tierOf('inventory.items.bulk_update'), 'restricted');
  assert.equal(tierOf('inventory.item.update'), 'certified');
  assert.ok(!STAGED_ACTIONS.some((k) => !HELD_ACTIONS.includes(k) && ['blocked', 'restricted'].includes(tierOf(k))));
});

test('administrative disable: instance list, company list and module wildcard; empty lists change nothing', () => {
  const rt = (i, c) => ({ settings: () => ({ capabilities: { disabled: i } }), companyRow: () => (c ? { settings: { capabilities: { disabled: c } } } : null) });
  assert.equal(disabledBy('files.folder.create', 'c1', rt([], null)), null);
  assert.equal(disabledBy('files.folder.create', 'c1', rt(['files.folder.create'], null)), 'instance');
  assert.equal(disabledBy('files.folder.create', 'c1', rt([], ['module:runly.files'])), 'company');
  const state = capabilityState({ key: 'files.folder.create', permission: 'files.assets.create' }, { env: { ...on, MIRAI_WRITE_ACTIONS: 'files.folder.create' }, companyId: 'c1', can: () => false });
  assert.deepEqual([state.tier, state.available, state.unauthorized], ['staged', true, true]);
});

test('settings schema: capabilities.disabled defaults empty and a custom company adds to the instance list', () => {
  const instance = aiSettingsSchema.parse({ capabilities: { disabled: ['a.b'] } }), own = aiSettingsSchema.parse({ capabilities: { disabled: ['c.d'] } });
  assert.deepEqual(aiSettingsSchema.parse({}).capabilities.disabled, []);
  assert.deepEqual(resolveCompanyConfig(instance, { mode: 'custom', settings: own }).settings.capabilities.disabled.sort(), ['a.b', 'c.d']);
});

test('held Purchases writes stay restricted through env list, instance enable-all, quick profile and panel visibility', () => {
  const rt = { settings: () => ({ capabilities: { enabled: [...STAGED_ACTIONS] } }), companyRow: () => null };
  for (const k of HELD_ACTIONS) {
    for (const env of [on, { ...on, MIRAI_WRITE_ACTIONS: HELD_ACTIONS.join(',') }]) {
      const d = decide(k, { env, companyId: 'c1', runtime: rt });
      assert.deepEqual([d.available, d.blockedBy, tierOf(k)], [false, 'restricted', 'restricted'], k);
    }
    assert.equal(panelActionVisible(k, 'c1', { ...on, MIRAI_WRITE_ACTIONS: k }), false, k);
  }
});
