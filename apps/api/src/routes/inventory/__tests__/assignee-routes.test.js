import test from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { createInventoryAssigneeRouter } from '../assignee-routes.js';

function app(rows, seen = []) {
  const prisma = {
    hrEmployee: { findMany: async (q) => { seen.push(q); return rows; } },
    fileAsset: { findMany: async () => [] },
  };
  const outer = new Hono();
  outer.use('*', async (c, next) => { c.set('companyId', 'co-1'); await next(); });
  outer.route('/', createInventoryAssigneeRouter({ prisma, requirePermission: () => async (_c, next) => next() }));
  return outer;
}

test('assignees: every search word must match, company scoped, with code and email', async () => {
  const seen = [];
  const res = await app([{ id: 'e1', firstName: 'Ana', lastName: 'López', employeeCode: 'E-7', workEmail: null, userProfile: { email: 'ana@example.com' } }], seen)
    .request('/inventory/assignees?search=ana%20lopez');
  const { data } = await res.json();
  assert.equal(seen[0].where.companyId, 'co-1');
  assert.equal(seen[0].where.AND.length, 2);
  assert.deepEqual(data, [{ id: 'e1', name: 'Ana López', employeeCode: 'E-7', email: 'ana@example.com', jobTitle: null, avatarUrl: null }]);
});

test('assignees: ?ids= resolves the selected people without the search', async () => {
  const seen = [];
  await app([], seen).request('/inventory/assignees?ids=a,b&search=x');
  assert.deepEqual(seen[0].where.id, { in: ['a', 'b'] });
  assert.equal(seen[0].where.AND, undefined);
});
