import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNativeData } from '../../services/intelligence/native-domain-contracts.js';
import { createNativeDomainQuery } from '../../services/intelligence/native-domain-query.js';
import { nativeSpec } from '../../services/intelligence/native-domain-specs.js';

test('native contracts retain Fleet refinements and reject generic financial/status bypasses', () => {
  assert.throws(() => parseNativeData('fleet', 'reports', 'create', { vehicle_id: '018e0000-0000-7000-8000-000000000001', report_type: 'maintenance', title: 'Inspection', report_date: '2026-12-13' }));
  assert.throws(() => parseNativeData('fleet', 'policies', 'create', { vehicle_id: '018e0000-0000-7000-8000-000000000001', insurer_name: 'Synthetic', policy_number: 'TEST', start_date: '2026-12-31', expiry_date: '2026-01-01' }));
  assert.throws(() => parseNativeData('purchases', 'invoices', 'update', { status: 'PAID', paidAmount: 100 }));
  assert.throws(() => parseNativeData('fleet', 'vehicles', 'update', { vin: 'invented-field' }));
  assert.throws(() => nativeSpec('purchases', 'userProfile'));
});

test('native typed queries enforce actual fields, separate consent and module checks, and treat SQL-looking text literally', async () => {
  const literal = "x' OR true --", calls = [];
  const prisma = { fleetVehicle: { findMany: async q => { calls.push(q); return []; }, count: async () => 0 }, instanceConfig: { findUnique: async () => null } };
  const q = createNativeDomainQuery({ prisma, domain: 'fleet', entity: 'vehicles' });
  const ctx = { companyId: '018e0000-0000-7000-8000-000000000001', can: p => p === 'fleet.vehicles.read', readScopes: ['fleet:read'], assertModule: async key => assert.equal(key, 'runly.fleet') };
  assert.equal((await q.query(ctx, { where: { field: 'plate', op: 'eq', value: literal } })).total, 0);
  assert.equal(calls[0].where.AND[1].plate.equals, literal); assert.equal(calls[0].where.AND[0].companyId, ctx.companyId);
  await assert.rejects(q.query({ ...ctx, readScopes: [] }, {}), e => e.status === 403);
  await assert.rejects(q.query(ctx, { fields: ['vin'] }));
  await assert.rejects(q.query(ctx, { where: { field: 'year', op: 'eq', value: '2026' } }));
  await assert.rejects(q.query({ ...ctx, assertModule: async () => { throw Object.assign(new Error('disabled'), { status: 403 }); } }, {}), e => e.status === 403);
});

test('documentary discovery hides money and rejects filters, sorting and grouping on hidden amounts', async () => {
  const prisma = { purchaseOrder: {}, instanceConfig: { findUnique: async () => ({ value: 'DOCUMENTARY' }) } }, q = createNativeDomainQuery({ prisma, domain: 'purchases', entity: 'orders' });
  const ctx = { companyId: '018e0000-0000-7000-8000-000000000001', can: () => true, readScopes: ['purchases:read'] };
  assert.ok(!(await q.schema(ctx)).fields.some(f => f.key === 'total'));
  await assert.rejects(q.compile(ctx, { where: { field: 'total', op: 'gte', value: 0 } }));
  await assert.rejects(q.compile(ctx, { sort: { field: 'total', direction: 'asc' } }));
  await assert.rejects(q.aggregate(ctx, { query: {}, groupBy: ['total'] }));
});
