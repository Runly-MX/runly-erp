// POS staff against real PostgreSQL (scripts/test-commerce-current-schema.mjs). Synthetic data only.
import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Hono } from 'hono';
import { createPosStaffRouter } from '../pos-staff-routes.js';
import { createPosPeople } from '../../../services/pos-people.js';

const url = process.env.RUNLY_COMMERCE_TEST_DATABASE_URL;
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) || new URL(url).pathname !== '/commerce_test')) throw new Error('Usa commerce_test local desechable.');

describe('POS staff', { skip: !url }, () => {
  let db;
  before(() => { db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }); });
  after(async () => { await db?.$disconnect(); });

  async function tenant() {
    const tag = randomUUID();
    const company = await db.company.create({ data: { id: randomUUID(), name: 'Staff', slug: `staff-${tag}` } });
    const admin = await db.userProfile.create({ data: { id: randomUUID(), authUserId: randomUUID(), displayName: 'Admin', email: `staff-${tag}@example.test` } });
    const role = await db.role.create({ data: { id: randomUUID(), companyId: company.id, key: `r-${tag}`, name: 'Admin' } });
    await db.membership.create({ data: { companyId: company.id, userId: admin.id, roleId: role.id } });
    const app = new Hono();
    app.use('*', async (c, next) => { c.set('companyId', company.id); c.set('userId', admin.id); c.set('authUserId', admin.authUserId); return next(); });
    app.route('', createPosStaffRouter({ prisma: db, requireAnyPermission: () => async (_c, next) => next() }));
    const call = async (method, path, body) => {
      const res = await app.request(path, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
      return { status: res.status, ...(await res.json()) };
    };
    return { company, admin, call };
  }

  it('creates, refuses another company\'s employee, takes out and enables the same row again', async () => {
    const f = await tenant();
    const other = await tenant();
    const foreign = await db.hrEmployee.create({ data: { id: randomUUID(), companyId: other.company.id, firstName: 'Ajeno', lastName: 'X' } });
    assert.equal((await f.call('POST', '/pos/staff', { role: 'CASHIER', employeeId: foreign.id })).status, 404);
    assert.equal((await f.call('POST', '/pos/staff', { role: 'ADMIN', firstName: 'A', lastName: 'B' })).status, 400);
    assert.equal((await f.call('POST', '/pos/staff', { role: 'CASHIER', firstName: '  ', lastName: 'B' })).status, 400);

    const made = await f.call('POST', '/pos/staff', { role: 'CASHIER', firstName: ' Ana ', lastName: 'Ruiz' });
    assert.equal(made.status, 200);
    const [row] = made.data.staff;
    assert.equal(made.data.personId, row.employeeId, 'no account: the person is the employee');
    assert.deepEqual([row.name, row.role, row.active, row.reason], ['Ana Ruiz', 'CASHIER', true, null]);
    assert.equal((await other.call('PATCH', `/pos/staff/${row.id}`, { role: 'SUPERVISOR' })).status, 404);
    assert.equal((await other.call('DELETE', `/pos/staff/${row.id}`)).status, 404);

    assert.equal((await f.call('PATCH', `/pos/staff/${row.id}`, { role: 'SUPERVISOR' })).data.staff[0].role, 'SUPERVISOR');
    assert.deepEqual((await f.call('DELETE', `/pos/staff/${row.id}`)).data.staff, []);
    assert.ok((await f.call('GET', '/pos/staff/candidates?q=ana ru')).data.employees.some((e) => e.id === row.employeeId));
    const [one, two] = await Promise.all([1, 2].map(() => f.call('POST', '/pos/staff', { role: 'CASHIER', employeeId: row.employeeId })));
    assert.deepEqual([one.status, two.status], [200, 200]);
    assert.equal(one.data.staff[0].id, row.id, 'same row, same person id');

    const linked = await db.hrEmployee.create({ data: { id: randomUUID(), companyId: f.company.id, firstName: 'Con', lastName: 'Cuenta', userProfileId: f.admin.id } });
    const offered = await f.call('GET', '/pos/staff/candidates?q=con cuenta');
    assert.deepEqual([offered.data.canCreate, offered.data.employees[0].personId], [true, f.admin.id]);
    assert.equal((await f.call('POST', '/pos/staff', { role: 'CASHIER', employeeId: linked.id })).data.personId, f.admin.id);

    const people = createPosPeople({ prisma: db });
    assert.equal(await people.may(f.company.id, row.employeeId, 'pos.sale.create', 'pos.payments.create'), true);
    assert.equal(await people.may(f.company.id, row.employeeId, 'pos.discount.apply', 'pos.discounts.apply'), false);
    assert.equal(await people.may(other.company.id, row.employeeId, 'pos.sale.create', 'pos.payments.create'), false);
    await db.hrEmployee.update({ where: { id: row.employeeId }, data: { status: 'terminated' } });
    assert.equal((await f.call('GET', '/pos/staff')).data.staff[0].reason, 'EMPLOYEE_INACTIVE');
    assert.equal(await people.may(f.company.id, row.employeeId, 'pos.sale.create', 'pos.payments.create'), false);
    assert.equal(await db.auditLog.count({ where: { companyId: f.company.id, entityType: 'pos_staff' } }), 6);
  });
});
