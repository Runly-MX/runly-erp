import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDiscoveryContext } from '../../services/intelligence/capability-context.js';
import { createCapabilityRegistry } from '../registry.js';

// Real createMcpAccess/computeScopedPermissions over an in-memory Prisma double. This is NOT PostgreSQL:
// it proves the identity -> company -> permissions -> modules chain and revocation, not SQL behavior.
function world() {
  const db = { calls: 0, perms: { 'u-a:A': ['inventory.item.read'], 'u-a:B': ['purchases.access', 'purchases.read'] }, disabled: new Set(), members: { 'u-a': ['A', 'B'], 'u-x': [] } };
  const mod = (key, acl) => ({ id: `id-${key}`, key, core: false, enabled: true, status: 'INSTALLED', manifest: { acl: { module: acl } } });
  const modules = [mod('runly.inventory', 'inventory.item.read'), mod('runly.purchases', 'purchases.access')];
  const count = fn => (...a) => { db.calls++; return fn(...a); };
  db.prisma = {
    userProfile: { findUnique: count(async ({ where }) => ({ id: where.authUserId, authUserId: where.authUserId, enabled: true })) },
    membership: { findMany: count(async ({ where }) => (db.members[where.userId] ?? []).map(c => ({ companyId: c, company: { id: c }, role: { key: 'member', companyId: null, permissions: (db.perms[`${where.userId}:${c}`] ?? []).map(k => ({ permission: { key: k, active: true } })) } }))) },
    userPermissionGrant: { findMany: count(async () => []) },
    runlyModule: { findMany: count(async () => modules) },
    companyModule: { findMany: count(async ({ where }) => modules.filter(m => db.disabled.has(`${where.companyId}:${m.key}`)).map(m => ({ moduleId: m.id, enabled: false }))) },
  };
  return db;
}
const registry = createCapabilityRegistry({ prisma: {} }).universal;
const found = (ctx, q) => registry.search(ctx, { query: q, limit: 10 }).items.map(i => i.moduleKey);

test('discovery follows membership, company, role and module state; company never comes from the model', async () => {
  const w = world();
  const a = await buildDiscoveryContext({ prisma: w.prisma, authUserId: 'u-a', companyId: 'A', surface: 'mcp' });
  const b = await buildDiscoveryContext({ prisma: w.prisma, authUserId: 'u-a', companyId: 'B', surface: 'mcp' });
  assert.ok(found(a, 'inventario').every(m => m === 'runly.inventory') && found(a, 'inventario').length);
  assert.ok(!found(a, 'compras').includes('runly.purchases'));
  assert.ok(found(b, 'compras').includes('runly.purchases'));
  assert.equal(found(b, 'inventario').length, 0);
  await assert.rejects(buildDiscoveryContext({ prisma: w.prisma, authUserId: 'u-x', companyId: 'A', surface: 'mcp' }));
  await assert.rejects(buildDiscoveryContext({ prisma: w.prisma, authUserId: 'u-a', companyId: 'C', surface: 'mcp' }));
});

test('revocation and module disablement apply on the next request; one request reuses its own lookups', async () => {
  const w = world();
  const cache = new Map();
  await buildDiscoveryContext({ prisma: w.prisma, authUserId: 'u-a', companyId: 'A', surface: 'mcp', cache });
  const first = w.calls;
  await buildDiscoveryContext({ prisma: w.prisma, authUserId: 'u-a', companyId: 'A', surface: 'home', cache });
  assert.equal(w.calls, first, 'same request: no repeated queries');
  assert.ok(first <= 6, `grouped resolution, got ${first} queries`);
  w.perms['u-a:A'] = [];
  const revoked = await buildDiscoveryContext({ prisma: w.prisma, authUserId: 'u-a', companyId: 'A', surface: 'mcp' });
  assert.equal(found(revoked, 'inventario').length, 0);
  w.perms['u-a:A'] = ['inventory.item.read'];
  w.disabled.add('A:runly.inventory');
  const off = await buildDiscoveryContext({ prisma: w.prisma, authUserId: 'u-a', companyId: 'A', surface: 'mcp' });
  assert.equal(found(off, 'inventario').length, 0);
});
