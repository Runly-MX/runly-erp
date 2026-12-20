import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { buildDiscoveryContext } from '../../services/intelligence/capability-context.js';
import { createCapabilityRegistry } from '../registry.js';

// MI02-A1 authorization lab. Run only against a disposable migrated database.
// Needs a disposable PostgreSQL with the Prisma migrations applied (see docs/mirai-3/37-MI02A1-PG-LAB.md).
// Skipped unless RUNLY_MI02A1_LAB_URL points at 127.0.0.1/localhost and a database named runly_mi02a1_lab*.
const url = process.env.RUNLY_MI02A1_LAB_URL;
const safe = (() => { try { const u = new URL(url); return ['127.0.0.1', 'localhost'].includes(u.hostname) && /^\/runly_mi02a1_lab/.test(u.pathname); } catch { return false; } })();

test('discovery follows real memberships, grants, company modules and revocation (PostgreSQL)', { skip: !safe }, async t => {
  const queries = [];
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }), log: [{ emit: 'event', level: 'query' }] });
  db.$on('query', e => queries.push(e.query));
  const made = { companies: [], profiles: [], roles: [], permissions: [], modules: [] };
  t.after(async () => {
    try {
      await db.userPermissionGrant.deleteMany({ where: { companyId: { in: made.companies } } });
      await db.companyModule.deleteMany({ where: { companyId: { in: made.companies } } });
      await db.membership.deleteMany({ where: { companyId: { in: made.companies } } });
      await db.rolePermission.deleteMany({ where: { roleId: { in: made.roles } } });
      await db.role.deleteMany({ where: { id: { in: made.roles } } });
      await db.company.deleteMany({ where: { id: { in: made.companies } } });
      await db.userProfile.deleteMany({ where: { id: { in: made.profiles } } });
      await db.permission.deleteMany({ where: { id: { in: made.permissions } } });
      await db.runlyModule.deleteMany({ where: { id: { in: made.modules } } });
    } finally { await db.$disconnect(); }
  });
  const uuid = async () => (await db.$queryRaw`SELECT uuidv7()::text AS id`)[0].id;
  const tag = await uuid();
  // Two companies, two users, one inventory permission, one purchases permission, two modules.
  const [A, B] = await Promise.all([0, 1].map(async n => db.company.create({ data: { name: `MI02A1 ${n}`, slug: `mi02a1-${tag}-${n}` } })));
  made.companies.push(A.id, B.id);
  const mkUser = async name => { const id = await uuid(); const p = await db.userProfile.create({ data: { authUserId: id, email: `${id}@example.test`, displayName: name } }); made.profiles.push(p.id); return p; };
  const [alice, bob] = [await mkUser('alice'), await mkUser('bob')];
  const mod = async (key, acl) => { const m = await db.runlyModule.upsert({ where: { key }, update: { manifest: { acl: { module: acl } } }, create: { key, name: key, version: '0.0.0', manifest: { acl: { module: acl } } } }); made.modules.push(m.id); return m; };
  const invMod = await mod('runly.inventory', 'inventory.item.read'), purMod = await mod('runly.purchases', 'purchases.access');
  const readInv = await db.permission.upsert({ where: { key: 'inventory.item.read' }, update: {}, create: { key: 'inventory.item.read', name: 'inv read' } });
  const access = await db.permission.upsert({ where: { key: 'purchases.access' }, update: {}, create: { key: 'purchases.access', name: 'pur access' } });
  const read = await db.permission.upsert({ where: { key: 'purchases.read' }, update: {}, create: { key: 'purchases.read', name: 'pur read' } });
  const role = async (c, perms) => { const r = await db.role.create({ data: { companyId: c.id, key: `member-${tag}`, name: 'member' } }); made.roles.push(r.id); for (const p of perms) await db.rolePermission.create({ data: { roleId: r.id, permissionId: p.id } }); return r; };
  const roleA = await role(A, [readInv]), roleB = await role(B, [access, read]);
  await db.membership.create({ data: { companyId: A.id, userId: alice.id, roleId: roleA.id } });
  await db.membership.create({ data: { companyId: B.id, userId: alice.id, roleId: roleB.id } });
  for (const c of [A, B]) for (const m of [invMod, purMod]) await db.companyModule.create({ data: { companyId: c.id, moduleId: m.id, enabled: true } });
  const registry = createCapabilityRegistry({ prisma: db }).universal;
  const found = async (companyId, who, q, cache) => registry.search(await buildDiscoveryContext({ prisma: db, authUserId: who.authUserId, companyId, surface: 'mcp', cache }), { query: q, limit: 10 }).items.map(i => i.moduleKey);

  assert.ok((await found(A.id, alice, 'inventario')).includes('runly.inventory'));
  assert.ok(!(await found(A.id, alice, 'facturas')).includes('runly.purchases'), 'company A role has no purchases');
  assert.ok((await found(B.id, alice, 'facturas')).includes('runly.purchases'));
  assert.equal((await found(B.id, alice, 'inventario')).filter(m => m === 'runly.inventory').length, 0, 'no cross-company leakage');
  await assert.rejects(buildDiscoveryContext({ prisma: db, authUserId: bob.authUserId, companyId: A.id, surface: 'mcp' }), /membres|empresa|acceso/i);
  // Query budget per request, measured on real SQL.
  queries.length = 0; const cache = new Map();
  await found(A.id, alice, 'inventario', cache); const first = queries.length; await found(A.id, alice, 'inventario', cache);
  assert.equal(queries.length, first, 'a second discovery in the same request issues no SQL');
  assert.ok(queries.every(q => /^\s*SELECT\b/i.test(q)), 'discovery performs only reads');
  queries.length = 0;
  const simultaneous = await Promise.all([
    found(A.id, alice, 'inventario'), found(B.id, alice, 'facturas'),
    found(A.id, alice, 'facturas'), found(B.id, alice, 'inventario'),
  ]);
  assert.deepEqual(simultaneous.map(items => [...new Set(items)]), [['runly.inventory'], ['runly.purchases'], [], []]);
  const concurrentQueries = queries.length;
  // Revocation and module disablement take effect on the next request.
  await db.rolePermission.deleteMany({ where: { roleId: roleA.id } });
  assert.ok(!(await found(A.id, alice, 'inventario')).includes('runly.inventory'));
  await db.companyModule.updateMany({ where: { companyId: B.id, moduleId: purMod.id }, data: { enabled: false } });
  assert.ok(!(await found(B.id, alice, 'facturas')).includes('runly.purchases'));
  await db.membership.updateMany({ where: { companyId: B.id, userId: alice.id }, data: { enabled: false } });
  await assert.rejects(found(B.id, alice, 'facturas'), /membres|empresa|acceso/i);
  console.log(JSON.stringify({ sqlPerRequest: first, concurrentRequests: simultaneous.length, concurrentQueries }));
});
