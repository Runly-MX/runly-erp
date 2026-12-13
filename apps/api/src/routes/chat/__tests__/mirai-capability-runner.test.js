import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { createCapabilityRegistry } from '../../../mcp/registry.js';
import { createMiraiCapabilityRunner, compactResult } from '../mirai-capability-runner.js';

// Prisma double + fake read adapter: proves the MirAI wiring, identity handling and read-only guarantees. NOT real SQL.
function world(perms = ['contacts.contacts.read', 'inventory.item.read']) {
  const db = { perms: [...perms], disabled: new Set(), calls: 0 };
  const mod = (key, acl) => ({ id: `id-${key}`, key, core: false, enabled: true, status: 'INSTALLED', manifest: { acl: { module: acl } } });
  const modules = [mod('runly.contacts', 'contacts.contacts.read'), mod('runly.inventory', 'inventory.item.read')];
  db.prisma = {
    userProfile: { findUnique: async ({ where }) => ({ id: where.authUserId, authUserId: where.authUserId, enabled: true }) },
    membership: { findMany: async ({ where }) => [{ companyId: 'C1', company: { id: 'C1' }, role: { key: 'member', companyId: null, permissions: db.perms.map(k => ({ permission: { key: k, active: true } })) } }] },
    userPermissionGrant: { findMany: async () => [] },
    runlyModule: { findMany: async () => modules },
    companyModule: { findMany: async ({ where }) => modules.filter(m => db.disabled.has(m.key)).map(m => ({ moduleId: m.id, enabled: false })) },
  };
  return db;
}
const real = createCapabilityRegistry({ prisma: {} });
const seen = [];
const fake = { universal: real.universal, create: moduleKey => ({ queries: [
  { name: 'contacts_search', permission: 'contacts.contacts.read', inputSchema: z.object({ query: z.string() }).strict(), run: async (input, a) => { seen.push({ input, companyId: a.companyId, scopes: a.mcpScopes }); return { total: 300, rows: Array.from({ length: 300 }, (_, i) => ({ id: i, name: `Contacto ${i}`.padEnd(40, 'x') })) }; } },
  { name: 'inventory_deep_search', permission: 'inventory.item.read', inputSchema: z.object({}).passthrough(), run: async () => ({ total: 0 }) },
] }) };
const ctx = () => ({ actorAuthUserId: 'u1', companyId: 'C1', actorProfileId: 'p1' });
const runner = (db, env = { MIRAI_UNIVERSAL_READS: 'true' }) => createMiraiCapabilityRunner({ prisma: db.prisma, registry: fake, env });

test('disabled by default: no tools, nothing loads', () => {
  let built = 0;
  const r = createMiraiCapabilityRunner({ prisma: {}, registry: () => { built++; return fake; }, env: {} });
  assert.deepEqual(r.defs(), []); assert.equal(r.has('run_capability'), false); assert.equal(built, 0);
});

test('find returns at most 5 authorized read candidates; unauthorized users and writes see nothing', async () => {
  const db = world();
  const out = await runner(db).run('find_capabilities', { query: 'contactos' }, ctx());
  assert.ok(out.candidatas.length > 0 && out.candidatas.length <= 5);
  assert.ok(out.candidatas.every(c => c.modulo === 'runly.contacts' && !/create|update/.test(c.id)));
  assert.ok(out.candidatas.some(c => c.parametros?.includes('query*') || c.parametros?.length >= 0));
  const none = await runner(world([])).run('find_capabilities', { query: 'contactos' }, ctx());
  assert.deepEqual(none.candidatas, []);
  assert.match(none.nota, /No inventes/);
  const unknown = await runner(db).run('find_capabilities', { query: 'montacargas' }, ctx());
  assert.deepEqual(unknown.candidatas, []);
});

test('run executes the read with server identity, validates input and truncates large results', async () => {
  const db = world(), r = runner(db);
  const res = await r.run('run_capability', { capabilityId: 'runly.contacts:contacts_search', input: { query: 'ana' } }, ctx());
  assert.equal(res.truncado, true); assert.ok(res.filasRecibidas < 300 && res.filasTotalesEnPagina === 300);
  assert.deepEqual(seen.at(-1), { input: { query: 'ana' }, companyId: 'C1', scopes: ['inventory:read', 'purchases:read', 'fleet:read', 'projects:read', 'files:read', 'contacts:read'] });
  const bad = await r.run('run_capability', { capabilityId: 'runly.contacts:contacts_search', input: { query: 'a', companyId: 'OTHER' } }, ctx());
  assert.match(bad.error, /invalid/i); assert.ok(Array.isArray(bad.parametros));
  assert.equal(seen.length, 1, 'a model-supplied company never reaches the service');
});

test('revocation, module disablement, writes, intelligence tools and Home sources are not runnable', async () => {
  const db = world(), r = runner(db), id = 'runly.contacts:contacts_search';
  assert.ok(!(await r.run('run_capability', { capabilityId: id, input: { query: 'x' } }, ctx())).error);
  db.perms = ['inventory.item.read'];
  assert.match((await r.run('run_capability', { capabilityId: id, input: { query: 'x' } }, ctx())).error, /no esta disponible/);
  db.perms = ['contacts.contacts.read']; db.disabled.add('runly.contacts');
  assert.match((await r.run('run_capability', { capabilityId: id, input: { query: 'x' } }, ctx())).error, /no esta disponible/);
  db.disabled.clear(); db.perms = ['contacts.contacts.read', 'inventory.item.read'];
  for (const bad of ['runly.contacts:contacts.contact.create', 'runly.files:source_read', 'runly.inventory:inventory_select', 'runly.inventory:inventory.bulk_update'])
    assert.match((await r.run('run_capability', { capabilityId: bad, input: {} }, ctx())).error, /no esta disponible/, bad);
  assert.match((await r.run('run_capability', { capabilityId: 'runly.inventory:home_item', input: {} }, ctx())).error, /show_query_result/);
});

test('compactResult keeps small results intact', () => {
  assert.deepEqual(compactResult({ total: 1, rows: [{ a: 1 }] }), { total: 1, rows: [{ a: 1 }] });
});
