import test from 'node:test';
import assert from 'node:assert/strict';
import { createInventorySchema } from '../../services/intelligence/inventory-schema.js';
import { createInventoryQuery, inventoryTimeRange } from '../../services/intelligence/inventory-query.js';
import { inventoryQueryInput, inventoryBulkInput } from '../../services/intelligence/inventory-contract.js';
import { createCapabilityRegistry } from '../registry.js';
import { createInventoryOperations } from '../../services/intelligence/inventory-operations.js';

const companyId = '00000000-0000-4000-8000-000000000001', fieldId = '00000000-0000-4000-8000-000000000003';
function fixture() {
  const fields = [{ id: fieldId, fieldKey: 'grupo', label: 'Grupo', fieldType: 'select', options: [{ value: 'airport', label: 'Necesidades Aeropuerto' }], categoryIds: [], onDemand: true }];
  const prisma = { invCustomField: { findMany: async () => fields }, instanceConfig: { findUnique: async () => null }, invBrand: { findMany: async () => [{ id: fieldId, name: 'Cisco' }] } };
  const ctx = { companyId, actorProfileId: 'actor', can: () => true, isAdmin: true };
  const metadata = createInventorySchema({ prisma }), query = createInventoryQuery({ prisma, metadata });
  return { fields, ctx, metadata, query };
}
test('effective Inventory schema changes with native custom metadata, never grants unsupported field types', async () => {
  const f = fixture(), first = await f.metadata.schema(f.ctx);
  f.fields.push({ id: companyId, fieldKey: 'other', fieldType: 'text', label: 'Other', categoryIds: [] });
  const second = await f.metadata.schema(f.ctx);
  assert.notEqual(first.fingerprint, second.fingerprint); assert.equal(second.custom.length, 2);
  assert.ok(!second.standard.some(f => f.key === 'licenseKey' || f.key === 'purchasePrice'));
  assert.ok(second.unavailableCustomTypes.includes('group'));
  assert.deepEqual(await f.metadata.resolve(f.ctx, { kind: 'custom-option', fieldId, name: 'Necesidades Aeropuerto' }), { fieldId, value: 'airport', label: 'Necesidades Aeropuerto', createsOption: false });
  f.fields[0].options.push({ value: 'second', label: 'Necesidades Aeropuerto' });
  await assert.rejects(f.metadata.resolve(f.ctx, { kind: 'custom-option', fieldId, name: 'Necesidades Aeropuerto' }), /ambigua/);
});
test('time resolution preserves month unions, Monday week and local timestamp versus purchase calendar date', () => {
  const months = inventoryTimeRange({ field: 'createdAt', relative: 'months', months: [8, 11], year: 2026, timeZone: 'America/Mexico_City' }, new Date('2026-12-13T15:00:00Z'));
  assert.deepEqual(months.ranges.map(r => [r.from, r.until]), [['2026-08-01', '2026-09-01'], ['2026-11-01', '2026-12-01']]);
  assert.equal(months.ranges[0].gte.toISOString(), '2026-08-01T06:00:00.000Z');
  const week = inventoryTimeRange({ field: 'createdAt', relative: 'this_week', timeZone: 'America/Mexico_City' }, new Date('2026-12-13T15:00:00Z'));
  assert.equal(week.ranges[0].from, '2026-12-07');
  const date = inventoryTimeRange({ field: 'purchaseDate', relative: 'last_month', timeZone: 'America/Mexico_City' }, new Date('2026-12-13T15:00:00Z'));
  assert.equal(date.ranges[0].gte.toISOString(), '2026-11-01T00:00:00.000Z');
});
test('deep query binds company/actor, preserves serial zeroes and rejects hidden/unknown fields and unbounded boolean trees', async () => {
  const f = fixture();
  const compiled = await f.query.compile(f.ctx, { where: { and: [{ field: 'serialNumber', op: 'in', value: ['00123', '123'] }, { or: [{ field: 'brand', op: 'eq', value: 'Cisco' }, { field: `custom:${fieldId}`, op: 'eq', value: 'airport' }] }] }, createdByMe: true });
  assert.match(JSON.stringify(compiled.where), /00123/); assert.match(JSON.stringify(compiled.where), /companyId/); assert.match(JSON.stringify(compiled.where), /createdById/);
  await assert.rejects(f.query.compile(f.ctx, { where: { field: 'licenseKey', op: 'eq', value: 'x' } }), /restringido/);
  let tree = { field: 'name', op: 'eq', value: 'x' }; for (let n = 0; n < 6; n++) tree = { and: [tree] };
  await assert.rejects(f.query.compile(f.ctx, { where: tree }), /Acota/);
  assert.equal(inventoryQueryInput.safeParse({ sql: 'SELECT *' }).success, false);
  assert.equal(inventoryBulkInput.safeParse({ selectionId: 'a'.repeat(43), changes: {}, limit: 201 }).success, false);
});
test('native Inventory operations preserve old transport names and declare transactional service guarantees', async () => {
  const registry = createCapabilityRegistry({ prisma: {} }), adapter = registry.create('runly.inventory');
  assert.equal(adapter.persistentReceipt, true);
  const descriptor = await adapter.operationContract.resolve('runly.inventory', 'inventory.bulk_update', { can: () => true, mcpScopes: ['inventory:write'] });
  assert.equal(descriptor.guarantee, 'transactional-database'); assert.equal(descriptor.approvalPolicy, 'web-session-explicit');
  for (const name of ['runly_inventory_query', 'runly_inventory_prepare', 'runly_inventory_commit', 'runly_inventory_search', 'runly_inventory_create_commit']) assert.ok(registry.tools.some(t => t.name === name));
});

test('readable own General item cannot be moved into an editor area to bypass its current write scope; neutral engine requires a transaction', async () => {
  const scope = { all: false, roles: new Map([[fieldId, 'editor']]), own: { userId: 'own-profile' } };
  const row = { id: companyId, areaId: null, customValues: [], conditions: [] };
  const ops = createInventoryOperations({ prisma: {}, metadata: { schema: async () => ({ fingerprint: 'schema', standard: [{ key: 'areaId' }], custom: [] }) },
    query: { base: async () => ({ scope }) }, selections: { batch: async () => ({ records: [{ id: row.id, revision: 'revision' }], found: new Map([[row.id, row]]), row: { payload: { selectionHash: 'hash', dependencies: [] } } }) } });
  const result = await ops.prepareUpdate({ can: () => true }, { selectionId: 'a'.repeat(43), changes: { values: { areaId: fieldId } } });
  assert.equal(result.input.plans[0].issue.code, 'permission_denied');
  await assert.rejects(ops.execute({}, { plans: [] }), e => e.code === 'transaction_required');
});
