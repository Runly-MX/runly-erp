import test from 'node:test';
import assert from 'node:assert/strict';
import { createCapabilityRegistry } from '../registry.js';
import { createUniversalRegistry } from '../../services/intelligence/capability-registry.js';

const real = createCapabilityRegistry({ prisma: {} }).universal;
const open = (over = {}) => ({ surface: 'mcp', can: () => true, moduleKeys: new Proxy(new Set(), { get: (t, k) => k === 'has' ? () => true : Reflect.get(t, k) }), ...over });

test('real catalog is annotated and discovery requires an authorized context', () => {
  assert.throws(() => real.search({ can: () => true }, {}));
  const all = real.inspect(open({ surface: 'internal', administrator: true }));
  assert.ok(all.length > 20, `annotated ${all.length}`);
  assert.ok(all.every(c => c.bindings.length && c.operationKind));
});

test('discovery denies by permission, module and surface and never grants execution', () => {
  const none = real.search(open({ can: () => false }), { query: 'inventario' });
  assert.equal(none.items.length, 0);
  const noModules = real.search(open({ moduleKeys: new Set() }), { query: 'inventario' });
  assert.equal(noModules.items.length, 0);
  const home = real.search(open({ surface: 'home' }), { limit: 10 });
  assert.equal(home.items.length, 8);
  assert.ok(home.items.every(i => i.supportedSurfaces.join() === 'home' && i.resultSetSupport.generates));
  const found = real.search(open(), { query: 'inventario', limit: 10 });
  assert.ok(found.items.every(i => i.moduleKey === 'runly.inventory') && found.items.length > 0 && found.items.length <= 10);
  assert.ok(found.items.every(i => i.description.length <= 160 && !('implementationReference' in i)));
});

test('schemas are returned for one authorized capability and hide context fields', () => {
  const [first] = real.search(open(), { limit: 1 }).items;
  const schema = real.schema(open(), first.capabilityId);
  assert.ok(schema.inputSchema && /^cap_[a-f0-9]{20}$/.test(schema.functionName));
  for (const k of ['companyId', 'actorProfileId', 'permissionSet']) assert.ok(!schema.inputSchema.properties?.[k]);
  assert.equal(real.schema(open({ can: () => false }), first.capabilityId), null);
  assert.equal(real.describe(open(), first.capabilityId, { projection: 'frontend' }).implementationReference, undefined);
  assert.throws(() => real.describe(open(), first.capabilityId, { projection: 'administrative' }));
});

test('revoking a permission removes the capability on the next call (no stale cache)', () => {
  let granted = true;
  const live = open({ can: () => granted });
  const [first] = real.search(live, { limit: 1 }).items;
  assert.ok(real.describe(live, first.capabilityId));
  granted = false;
  assert.equal(real.describe(live, first.capabilityId), null);
  assert.equal(real.search(live, {}).items.length, 0);
});

test('Spanish business terms discover the right domain without choosing a default', () => {
  const top = q => real.search(open(), { query: q, limit: 3 }).items.map(i => i.moduleKey);
  assert.ok(top('switches').includes('runly.inventory'));
  assert.ok(top('camionetas').includes('runly.fleet'));
  assert.ok(top('proveedores').includes('runly.purchases'));
  assert.ok(top('mis tareas').includes('runly.projects'));
  assert.ok(top('contactos').includes('runly.contacts'));
});

test('writes are classified as modification and never as read; reads cannot carry business effects', () => {
  const kinds = real.inspect(open({ surface: 'internal', administrator: true }));
  assert.ok(kinds.some(c => c.operationKind === 'modification' && c.supportedSurfaces.join() === 'mcp'));
  assert.ok(kinds.filter(c => c.operationKind === 'read').every(c => c.sideEffectLevel === 'none'));
  const r = createUniversalRegistry();
  const def = { id: 'x', moduleKey: 'm', permission: 'm.read', operation: 'o', inputSchema: { type: 'object' }, outputSchema: { type: 'object' } };
  assert.throws(() => r.register(def, { supportedSurfaces: ['mcp'], operationKind: 'read', sideEffectLevel: 'business' }));
  assert.throws(() => r.register({ ...def, id: 'y' }, { supportedSurfaces: ['nope'] }));
  assert.throws(() => r.register({ ...def, id: 'z' }, { supportedSurfaces: ['mcp'], entityKey: 'ghost' }));
});

test('initial discovery context stays bounded as the catalog grows to 1000 capabilities', () => {
  const sizes = {};
  for (const n of [10, 100, 1000]) {
    const r = createUniversalRegistry();
    for (let i = 0; i < n; i++) r.register({ id: `t${i}`, moduleKey: `mod.m${i % 20}`, permission: 'p.read', operation: `op_${i}`, inputSchema: { type: 'object', properties: { q: { type: 'string' } } }, outputSchema: { type: 'object' } },
      { supportedSurfaces: ['mirai'], title: `Operacion ${i}`, description: `Consulta sintetica numero ${i} de equipos` });
    const c = { surface: 'mirai', administrator: true, can: () => true, moduleKeys: new Proxy(new Set(), { get: (t, k) => k === 'has' ? () => true : Reflect.get(t, k) }) };
    const t0 = performance.now();
    const hit = r.search(c, { query: 'equipos', limit: 5 });
    sizes[n] = { bytes: JSON.stringify(hit).length, ms: performance.now() - t0, full: JSON.stringify(r.inspect(c)).length };
    assert.equal(hit.items.length, 5);
  }
  assert.ok(sizes[1000].bytes <= sizes[10].bytes * 1.5 + 200, JSON.stringify(sizes));
  assert.ok(sizes[1000].full > sizes[10].full * 50);
  console.log(JSON.stringify(sizes));
});

test('ResultSet follow-ups come from metadata: entity match, expiry, invalidation, partial coverage and blocked writes', () => {
  const header = { sourceModule: 'runly.inventory', entityType: 'item', status: 'active', completeness: 'complete', expiresAt: new Date(Date.now() + 60000).toISOString() };
  const ok = real.resultSetActions(open({ surface: 'home' }), header);
  assert.ok(ok.usable && ok.compatible.some(c => c.capabilityId === 'runly.inventory:home_item'));
  assert.ok(ok.blocked.every(b => b.reason === 'batch_not_supported'), 'no write may be offered over a ResultSet yet');
  assert.equal(real.resultSetActions(open({ surface: 'home' }), { ...header, status: 'invalidated' }).reason, 'invalidated');
  assert.equal(real.resultSetActions(open({ surface: 'home' }), { ...header, expiresAt: new Date(Date.now() - 1).toISOString() }).reason, 'expired');
  assert.equal(real.resultSetActions(open({ surface: 'home' }), { ...header, entityType: 'invoice' }).compatible.length, 0);
  assert.equal(real.resultSetActions(open({ surface: 'home', can: () => false }), header).compatible.length, 0);
});
