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
