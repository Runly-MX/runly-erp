import test from 'node:test';
import assert from 'node:assert/strict';
import { createFileOwners } from './file-owners.js';

const ctx = (over = {}) => ({ companyId: 'c1', profileId: 'p1', admin: false, permissionSet: new Set(['inventory.item.read']), ...over });
const make = ({ inventory = [], links = [], scope = { all: true } } = {}) => createFileOwners({
  prisma: { $queryRaw: async (q) => (q.sql.includes('inv_item_file') ? inventory : links) },
  inventoryScope: { resolve: async () => scope },
});
const inv = (fileId, recordId, name = 'Equipo') => ({ fileId, recordId, name, serial: null });

test('an attached inventory item becomes the file owner', async () => {
  const out = await make({ inventory: [inv('f1', 'i1', 'Milesight')] }).attach(ctx(), [{ id: 'f1' }, { id: 'f2' }]);
  assert.deepEqual(out[0].owners.map((o) => o.path), ['/app/m/runly.inventory/inventory/i1']);
  assert.equal(out[1].owners, undefined);
});

test('without inventory permission no inventory owner is exposed', async () => {
  const out = await make({ inventory: [inv('f1', 'i1')] }).attach(ctx({ permissionSet: new Set() }), [{ id: 'f1' }]);
  assert.equal(out[0].owners, undefined);
});

test('several owners are all returned and deduplicated', async () => {
  const out = await make({ inventory: [inv('f1', 'i1'), inv('f1', 'i1'), inv('f1', 'i2')] }).attach(ctx(), [{ id: 'f1' }]);
  assert.deepEqual(out[0].owners.map((o) => o.id), ['i1', 'i2']);
});

test('record links need their provider permission; admins see all', async () => {
  const links = [{ fileId: 'f1', source: 'vehicles', moduleKey: 'runly.fleet', recordId: 'v1', title: 'Camioneta', target: '/app/m/runly.fleet/vehicles/v1', permission: 'fleet.vehicle.read' }];
  assert.equal((await make({ links }).attach(ctx(), [{ id: 'f1' }]))[0].owners, undefined);
  assert.equal((await make({ links }).attach(ctx({ admin: true }), [{ id: 'f1' }]))[0].owners[0].id, 'v1');
});

test('a failing lookup leaves the file without owners instead of failing the search', async () => {
  const owners = createFileOwners({ prisma: { $queryRaw: async () => { throw new Error('boom'); } }, inventoryScope: { resolve: async () => ({ all: true }) } });
  assert.deepEqual(await owners.attach(ctx(), [{ id: 'f1' }]), [{ id: 'f1' }]);
});

test('owner resolution is two queries per page whatever its size (no N+1)', async () => {
  let calls = 0;
  const owners = createFileOwners({ prisma: { $queryRaw: async () => { calls += 1; return []; } }, inventoryScope: { resolve: async () => ({ all: true }) } });
  await owners.attach(ctx(), Array.from({ length: 50 }, (_, i) => ({ id: `f${i}` })));
  assert.equal(calls, 2);
});

test('inventory owners are filtered by the reader area scope in SQL', async () => {
  let sql = '';
  const owners = createFileOwners({ prisma: { $queryRaw: async (q) => { if (q.sql.includes('inv_item_file')) sql = q.sql; return []; } }, inventoryScope: { resolve: async () => ({ all: false, roles: new Map([['a1', 'viewer']]), own: null }) } });
  await owners.attach(ctx(), [{ id: 'f1' }]);
  assert.match(sql, /i\.area_id = ANY/);
  assert.match(sql, /i\.enabled = true/);
});

test('metadata owners need the record in the company and the module permission', async () => {
  const id = '0192f0a0-0000-7000-8000-000000000001';
  const make2 = (found) => createFileOwners({ prisma: { $queryRaw: async (q) => (q.sql.includes('FROM contact') ? found : []) }, inventoryScope: { resolve: async () => ({ all: true }) } });
  const file = { id: 'f1', entityType: 'Contact', metadata: { sourceEntityId: id } };
  assert.equal((await make2([{ id }]).attach(ctx({ permissionSet: new Set(['contacts.contacts.read']) }), [file]))[0].owners[0].path, `/app/m/runly.contacts/contacts/${id}`);
  assert.equal((await make2([{ id }]).attach(ctx(), [file]))[0].owners, undefined, 'no permission');
  assert.equal((await make2([]).attach(ctx({ admin: true }), [file]))[0].owners, undefined, 'record not in this company');
  assert.equal((await make2([{ id }]).attach(ctx({ admin: true }), [{ ...file, metadata: { sourceEntityId: 'x; DROP' } }]))[0].owners, undefined, 'not a uuid');
});
