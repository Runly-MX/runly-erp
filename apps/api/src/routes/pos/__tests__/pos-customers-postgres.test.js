import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { createPosRecoveryService } from '../pos-recovery-service.js';
import { createPosCustomerService } from '../pos-customer-service.js';
import { createCatalogPriceRules } from '../../catalog/catalog-price-rules.js';

const url = process.env.RUNLY_COMMERCE_TEST_DATABASE_URL;
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) || new URL(url).pathname !== '/commerce_test')) throw new Error('Usa exclusivamente la base local desechable commerce_test.');

describe('F05-C customers, credit book and points on PostgreSQL', { skip: !url }, () => {
  let db, svc, cust, n = 0;
  const batch = Date.now();
  const key = () => `customers-test-attempt-${++n}`;
  const uuid = async () => (await db.$queryRaw`SELECT uuidv7()::text AS id`)[0].id;
  before(() => { db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }); svc = createPosRecoveryService({ prisma: db }); cust = createPosCustomerService({ prisma: db }); });
  after(async () => { await db?.$disconnect(); });

  async function fixture() {
    const s = ++n;
    const company = await db.company.create({ data: { id: await uuid(), name: 'Cust test', slug: `cust-${batch}-${s}` } });
    const actor = await db.userProfile.create({ data: { id: await uuid(), authUserId: await uuid(), displayName: 'Operador', email: `op-${batch}-${s}@example.test` } });
    await db.membership.create({ data: { id: await uuid(), companyId: company.id, userId: actor.id } });
    const ctx = { companyId: company.id, actorId: actor.id };
    await db.posSettings.create({ data: { companyId: company.id, currency: 'MXN', defaultTaxRate: 0, pricesIncludeTax: false } });
    const outlet = await db.posOutlet.create({ data: { companyId: company.id, name: 'Centro', mode: 'RETAIL' } });
    const terminal = await db.posTerminal.create({ data: { companyId: company.id, outletId: outlet.id, name: 'Caja' } });
    const mk = (name, code, kind) => db.posPaymentMethod.create({ data: { companyId: company.id, name, code, kind } });
    const cash = await mk('Efectivo', 'cash', 'CASH'), credit = await mk('Crédito', 'credit', 'CREDIT'), pts = await mk('Puntos', 'points', 'POINTS');
    const product = await db.catalogProduct.create({ data: { id: await uuid(), companyId: company.id, name: 'Artículo', slug: 'a', price: 100, currency: 'MXN', trackStock: false, stock: 1 } });
    const contact = await db.contact.create({ data: { id: await uuid(), companyId: company.id, type: 'PERSON', name: 'Cliente Uno' } });
    const run = (action, data, params = {}) => svc.execute(action, ctx, data, params, key());
    const session = await run('openSession', { outletId: outlet.id, terminalId: terminal.id, openingCashAmount: '0.00' });
    // a fresh order with the customer assigned and `qty` units
    const order = async (qty = '1', contactId = contact.id) => {
      let o = await run('createOrder', { outletId: outlet.id, terminalId: terminal.id, sessionId: session.id, experience: 'RETAIL', fulfillmentType: 'TAKEAWAY' });
      if (contactId) o = await run('orderCustomer', { expectedVersion: o.version, contactId }, { orderId: o.id });
      return run('addLine', { expectedVersion: o.version, productId: product.id, quantity: qty }, { orderId: o.id });
    };
    const pay = (o, method, amount, extra = {}) => run('payment', { expectedVersion: o.version, paymentMethodId: method.id, amount, ...(method.kind === 'CASH' ? { tenderedAmount: amount } : {}), sessionId: session.id, ...extra }, { orderId: o.id });
    return { ctx, company, actor, outlet, terminal, cash, credit, pts, product, contact, session, run, order, pay };
  }

  it('sells on credit inside the limit, refuses beyond it and a customerless credit sale', async () => {
    const f = await fixture();
    await cust.saveProfile(f.company.id, f.actor.id, f.contact.id, { creditLimit: '500.00', creditDays: 30 });
    const o1 = await f.order('1');
    const paid = await f.pay(o1, f.credit, '100.00');
    assert.equal(paid.order.status, 'PAID');
    assert.equal((await cust.balance(db, f.company.id, f.contact.id)).toFixed(2), '100.00');
    const entry = await db.posCreditEntry.findFirst({ where: { companyId: f.company.id, orderId: o1.id } });
    assert.equal(entry.kind, 'CHARGE');
    assert.ok(entry.dueDate.getTime() > Date.now() + 29 * 86_400_000);
    await assert.rejects(f.pay(await f.order('5'), f.credit, '500.00'), (e) => e.code === 'CREDIT_LIMIT_EXCEEDED'); // 100 + 500 > 500
    await assert.rejects(f.pay(await f.order('1', null), f.credit, '100.00'), (e) => e.code === 'CUSTOMER_REQUIRED');
    assert.equal((await cust.balance(db, f.company.id, f.contact.id)).toFixed(2), '100.00');
  });

  it('abonos lower the receivable once (idempotent), enter the cash session and are never sales', async () => {
    const f = await fixture();
    await cust.saveProfile(f.company.id, f.actor.id, f.contact.id, { creditLimit: '500.00', creditDays: 30 });
    await f.pay(await f.order('1'), f.credit, '100.00');
    const body = { amount: '40.00', paymentMethodId: f.cash.id, sessionId: f.session.id };
    const a = await cust.payment(f.company.id, f.actor.id, f.contact.id, body, 'abono-key-0001');
    const b = await cust.payment(f.company.id, f.actor.id, f.contact.id, body, 'abono-key-0001');
    assert.equal(a.balance, '60.00'); assert.equal(b.replay, true); assert.equal(b.balance, '60.00');
    assert.equal(await db.posCashMovement.count({ where: { companyId: f.company.id, kind: 'IN' } }), 1);
    assert.equal(await db.posOrder.count({ where: { companyId: f.company.id, status: 'PAID' } }), 1, 'an abono creates no order');
    await assert.rejects(cust.payment(f.company.id, f.actor.id, f.contact.id, { ...body, amount: '60.01' }, 'abono-key-0002'), (e) => e.code === 'OVERPAYMENT');
    await assert.rejects(cust.payment(f.company.id, '00000000-0000-4000-8000-000000000099', f.contact.id, { ...body, sessionId: undefined }, 'abono-key-0003'), /caja/); // a collector without an open session
    const st = await cust.statement(f.company.id, f.contact.id);
    assert.deepEqual(st.entries.map((e) => [e.kind, e.amount, e.balance]), [['CHARGE', '100.00', '100.00'], ['PAYMENT', '-40.00', '60.00']]);
    assert.equal(st.overdue, '0.00');
  });

  it('the books are append-only and overdue debt blocks new credit sales', async () => {
    const f = await fixture();
    await cust.saveProfile(f.company.id, f.actor.id, f.contact.id, { creditLimit: '500.00', creditDays: 0 });
    await f.pay(await f.order('1'), f.credit, '100.00'); // due immediately
    await new Promise((r) => setTimeout(r, 20));
    assert.equal((await cust.overdueAmount(db, f.company.id, f.contact.id)).toFixed(2), '100.00');
    await assert.rejects(f.pay(await f.order('1'), f.credit, '100.00'), (e) => e.code === 'CREDIT_OVERDUE');
    const entry = await db.posCreditEntry.findFirst({ where: { companyId: f.company.id } });
    await assert.rejects(db.posCreditEntry.update({ where: { id: entry.id }, data: { amount: 1 } }), /append-only|BOOK_ENTRY_IMMUTABLE/);
    await assert.rejects(db.posCreditEntry.delete({ where: { id: entry.id } }), /append-only|BOOK_ENTRY_IMMUTABLE/);
    await cust.payment(f.company.id, f.actor.id, f.contact.id, { amount: '100.00', paymentMethodId: f.cash.id, sessionId: f.session.id }, 'abono-key-0010');
    assert.equal((await cust.overdueAmount(db, f.company.id, f.contact.id)).toFixed(2), '0.00');
  });

  it('refunding a credit sale reverses the receivable; a cancellation is the same compensation, not a second return', async () => {
    const f = await fixture();
    await cust.saveProfile(f.company.id, f.actor.id, f.contact.id, { creditLimit: '500.00', creditDays: 30 });
    const paid = await f.pay(await f.order('1'), f.credit, '100.00');
    const o = paid.order, pay = o.payments[0];
    await f.run('refund', { expectedVersion: o.version, reason: 'Defecto', sessionId: f.session.id, lines: [{ orderLineId: o.lines[0].id, quantity: '1', restock: false }], payments: [{ paymentId: pay.id, amount: '100.00' }] }, { orderId: o.id });
    assert.equal((await cust.balance(db, f.company.id, f.contact.id)).toFixed(2), '0.00');
    const rev = await db.posCreditEntry.findFirst({ where: { companyId: f.company.id, kind: 'REVERSAL' } });
    assert.equal(rev.amount.toFixed(2), '-100.00');
  });

  it('points: earned when the order closes, redeemed as payment, reversed cumulatively on partial refunds', async () => {
    const f = await fixture();
    await cust.saveLoyaltySetting(f.company.id, f.actor.id, { enabled: true, earnPer100: '5', redeemValue: '0.10' });
    const o = (await f.pay(await f.order('2'), f.cash, '200.00')).order; // 200.00 -> 10 points
    assert.equal(await cust.points(db, f.company.id, f.contact.id), 10);
    // 5 points pay 0.50 of a 100.00 order, the rest in cash: no points are earned on the points part
    const o2 = await f.order('1');
    const partial = (await f.pay(o2, f.pts, '0.50')).order;
    assert.equal(await cust.points(db, f.company.id, f.contact.id), 5);
    await f.pay(partial, f.cash, '99.50'); // earns floor(99.50/100*5) = 4
    assert.equal(await cust.points(db, f.company.id, f.contact.id), 9);
    await assert.rejects(f.pay(await f.order('1'), f.pts, '5.00'), (e) => e.code === 'INSUFFICIENT_POINTS'); // 50 points needed
    // two partial refunds of the 200.00 order: 5 + 5 points back, never more than earned
    const refundCash = (order, amount, qty) => f.run('refund', { expectedVersion: order.version, reason: 'Defecto', sessionId: f.session.id, lines: [{ orderLineId: order.lines[0].id, quantity: qty, restock: false }], payments: [{ paymentId: order.payments[0].id, amount }] }, { orderId: order.id });
    const r1 = (await refundCash(o, '100.00', '1')).order;
    assert.equal(await cust.points(db, f.company.id, f.contact.id), 4);
    await refundCash(r1, '100.00', '1');
    assert.equal(await cust.points(db, f.company.id, f.contact.id), -1 + 0, 'all 10 earned points reversed (9 - 10)');
    const h = await cust.history(f.company.id, f.contact.id);
    assert.ok(h.orders.length >= 1);
  });

  it('the customer price group reprices the order, other companies cannot assign a foreign contact', async () => {
    const f = await fixture();
    const rules = createCatalogPriceRules({ prisma: db });
    await rules.save(f.company.id, f.actor.id, null, { kind: 'PRICE', name: 'Mayoreo', unitPrice: '90.00', customerGroups: ['MAYOREO'] });
    await cust.saveProfile(f.company.id, f.actor.id, f.contact.id, { priceGroup: 'MAYOREO' });
    const o = await f.order('1');
    assert.equal(o.totalAmount, '90.00');
    const retail = await f.order('1', null);
    assert.equal(retail.totalAmount, '100.00');
    const g = await fixture();
    const o3 = await g.run('createOrder', { outletId: g.outlet.id, terminalId: g.terminal.id, sessionId: g.session.id, experience: 'RETAIL', fulfillmentType: 'TAKEAWAY' });
    await assert.rejects(g.run('orderCustomer', { expectedVersion: o3.version, contactId: f.contact.id }, { orderId: o3.id }), (e) => e.code === 'NOT_FOUND');
  });
});
