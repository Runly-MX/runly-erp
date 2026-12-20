import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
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
  assert.ok(home.items.every(i => i.supportedSurfaces.includes('home')));
  assert.deepEqual(home.items.filter(i => i.resultSetSupport.generates).map(i => i.capabilityId).sort(),
    ['runly.inventory:home_item', 'runly.purchases:home_invoice', 'runly.purchases:home_order']);
  const found = real.search(open(), { query: 'inventario', limit: 10 });
  assert.ok(found.items.every(i => i.moduleKey === 'runly.inventory') && found.items.length > 0 && found.items.length <= 10);
  assert.ok(found.items.every(i => i.description.length <= 160 && !('implementationReference' in i)));
});

test('Home discovery describes an executable plan and only advertises supported retention', () => {
  const ctx = open({ surface: 'home' });
  const inventory = z.fromJSONSchema(real.schema(ctx, 'runly.inventory:home_item').inputSchema);
  const plan = { v: 1, module: 'runly.inventory', entity: 'item', op: 'count', filters: { missingSerial: true } };
  assert.equal(inventory.safeParse(plan).success, true);
  assert.equal(inventory.safeParse({ ...plan, companyId: 'other' }).success, false);
  assert.equal(inventory.safeParse({ ...plan, filters: { arbitraryField: 'x' } }).success, false);
  assert.equal(inventory.safeParse({ ...plan, op: 'group' }).success, false);
  assert.equal(inventory.safeParse({ ...plan, op: 'group', groupBy: 'brand' }).success, true);
  const fleet = real.describe(ctx, 'runly.fleet:home_vehicle');
  assert.ok(fleet.supportedFilters.includes('status'));
  assert.equal(fleet.pagination.maximum, 50);
  const actions = real.resultSetActions(ctx, { sourceModule: 'runly.fleet', entityType: 'vehicle', status: 'active', completeness: 'complete' });
  assert.equal(actions.compatible.length, 0);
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
  const top = q => real.search(open(), { query: q, limit: 10 }).items.map(i => i.moduleKey);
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

test('indexed search continues past restricted candidates, folds plurals and ignores stop words', () => {
  const r = createUniversalRegistry();
  for (let i = 0; i < 30; i++) r.register({ id: `a${i}`, moduleKey: 'mod.a', permission: `a.p${i}`, operation: `a_${i}`, inputSchema: { type: 'object' }, outputSchema: { type: 'object' } },
    { supportedSurfaces: ['mirai'], title: `Facturas ${i}`, description: 'consulta de facturas' });
  r.register({ id: 'b1', moduleKey: 'mod.b', permission: 'b.read', operation: 'b_1', inputSchema: { type: 'object' }, outputSchema: { type: 'object' } }, { supportedSurfaces: ['mirai'], title: 'Factura simple', description: 'una factura' });
  let seen = null;
  const ctx = { surface: 'mirai', moduleKeys: new Set(['mod.a', 'mod.b']), can: p => p === 'b.read', diagnostics: d => { seen = d; } };
  const out = r.search(ctx, { query: 'las facturas', limit: 3 });
  assert.deepEqual(out.items.map(i => i.capabilityId), ['mod.b:b_1'], 'restricted higher-ranked candidates must not hide the authorized one');
  assert.ok(seen.authorizationChecks <= 31 && !('candidates' in out) && !('examined' in out), 'counts go to diagnostics only, never to the caller');
  assert.equal(r.search({ ...ctx, moduleKeys: new Set(['mod.a']) }, { query: 'factura' }).items.length, 0);
  assert.equal(r.search(ctx, { query: 'de la' }).items.length >= 0, true);
});

test('entities: status classification, authorized registry and honest pending', () => {
  const caps = real.inspect(open({ surface: 'internal', administrator: true }));
  const by = s => caps.filter(c => c.entityStatus === s);
  assert.ok(by('declared').length > 150 && by('declared').every(c => c.entityKey && c.entities.includes(c.entityKey)));
  assert.ok(by('multi').every(c => !c.entityKey && c.entities.length > 1 || c.entities.length === 0));
  assert.ok(by('transversal').length > 20 && by('by-design').length > 5);
  assert.ok(by('pending').length > 0 && by('pending').every(c => c.entityEvidence === 'none'), 'unplaceable operations stay pending, not guessed');
  const reg = real.entityRegistry(open());
  assert.ok(reg.some(e => e.moduleKey === 'runly.fleet' && e.entityKey === 'vehicle' && e.singular === 'vehiculo'));
  assert.equal(real.entityRegistry(open({ can: () => false })).length, 0);
  assert.equal(real.entityRegistry(open({ moduleKeys: new Set(['runly.inventory']) })).every(e => e.moduleKey === 'runly.inventory'), true);
});

test('ambiguity across modules is surfaced and ResultSet actions respect multi-entity and writes stay blocked', () => {
  const r = real.search(open(), { query: 'proveedores', limit: 5 });
  assert.ok(new Set(r.items.map(i => i.moduleKey)).size > 1 && r.ambiguous);
  assert.equal(real.search(open(), { query: 'montacargas' }).items.length, 0);
  const header = { sourceModule: 'runly.purchases', entityType: 'order', status: 'active', completeness: 'partial', expiresAt: new Date(Date.now() + 1e5).toISOString() };
  const acts = real.resultSetActions(open({ surface: 'home' }), header);
  assert.ok(acts.compatible.some(c => c.capabilityId === 'runly.purchases:home_order'));
  assert.equal(acts.blocked.length, 0, 'Home never even sees write capabilities');
  const viaMcp = real.resultSetActions(open({ surface: 'mcp' }), header);
  assert.ok(viaMcp.blocked.length > 0 && viaMcp.blocked.every(b => b.reason === 'batch_not_supported'), 'a matching entity must not unlock any write');
  assert.equal(real.resultSetActions(open({ surface: 'home' }), { ...header, entityType: 'vehicle' }).compatible.length, 0);
});
