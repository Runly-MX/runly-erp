import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { createPosRecoveryService } from '../pos-recovery-service.js';
import { createPosCustomerService } from '../pos-customer-service.js';
import { createPosQuoteService } from '../pos-quote-service.js';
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

  it('quotes: priced snapshot with validity, idempotent conversion into an order, expiry refused', async () => {
    const f = await fixture();
    const q = createPosQuoteService({ prisma: db, recovery: svc });
    await createCatalogPriceRules({ prisma: db }).save(f.company.id, f.actor.id, null, { kind: 'BUY_PAY', name: '2x1', buy: 2, pay: 1 });
    const quote = await q.create(f.company.id, f.actor.id, { outletId: f.outlet.id, contactId: f.contact.id, validDays: 5, lines: [{ productId: f.product.id, quantity: '3' }] });
    assert.equal(quote.number, 1); assert.equal(quote.totalAmount, '200.00'); // 3 x 100 with one free unit
    assert.equal((await q.create(f.company.id, f.actor.id, { outletId: f.outlet.id, lines: [{ productId: f.product.id, quantity: '1' }] })).number, 2);
    const ctx = f.ctx, body = { terminalId: f.terminal.id, sessionId: f.session.id };
    const a = await q.convert(ctx, quote.id, body), b = await q.convert(ctx, quote.id, body);
    assert.equal(a.orderId, b.orderId); assert.equal(a.orderTotal, '200.00'); assert.equal(a.priceChanged, false);
    assert.equal(await db.posOrder.count({ where: { companyId: f.company.id, customerId: f.contact.id } }), 1);
    assert.equal((await q.list(f.company.id)).rows.find((r) => r.id === quote.id).status, 'CONVERTED');
    const old = await db.posQuote.create({ data: { companyId: f.company.id, outletId: f.outlet.id, number: 99, status: 'SENT', validUntil: new Date(Date.now() - 1000), currency: 'MXN', lines: [], totalAmount: 0 } });
    assert.equal((await q.list(f.company.id)).rows.find((r) => r.id === old.id).status, 'EXPIRED');
    await assert.rejects(q.convert(ctx, old.id, body), (e) => e.code === 'QUOTE_EXPIRED');
  });

  it('layaway: advances are ordinary payments, settles at full payment, cancelling needs the advances refunded', async () => {
    const f = await fixture();
    const q = createPosQuoteService({ prisma: db, recovery: svc });
    const future = new Date(Date.now() + 7 * 86_400_000).toISOString();
    await assert.rejects(q.createLayaway(f.ctx, { orderId: (await f.order('2', null)).id, dueDate: future }), (e) => e.code === 'CUSTOMER_REQUIRED');
    const o = await f.order('2');
    await q.createLayaway(f.ctx, { orderId: o.id, dueDate: future });
    await assert.rejects(q.createLayaway(f.ctx, { orderId: o.id, dueDate: future }), (e) => e.code === 'ALREADY_LAYAWAY');
    const adv = (await f.pay(o, f.cash, '80.00')).order;
    assert.equal(adv.status === 'PAID', false);
    let row = (await q.listLayaways(f.company.id)).rows[0];
    assert.deepEqual([row.total, row.advanced, row.pending, row.status], ['200.00', '80.00', '120.00', 'ACTIVE']);
    await assert.rejects(q.cancelLayaway(f.ctx, o.id), (e) => e.code === 'REFUND_ADVANCE_FIRST');
    const done = (await f.pay(adv, f.cash, '120.00')).order;
    assert.equal(done.status, 'PAID');
    assert.equal((await q.listLayaways(f.company.id)).rows[0].status, 'SETTLED');
    assert.equal(await db.posOrder.count({ where: { companyId: f.company.id, status: 'PAID' } }), 1, 'advances never became separate sales');
    // a second layaway whose advance is refunded can be cancelled
    const o2 = await f.order('1'); await q.createLayaway(f.ctx, { orderId: o2.id, dueDate: future });
    const a2 = (await f.pay(o2, f.cash, '30.00')).order;
    await f.run('refund', { expectedVersion: a2.version, reason: 'Cancela apartado', sessionId: f.session.id, lines: [], payments: [{ paymentId: a2.payments[0].id, amount: '30.00' }] }, { orderId: a2.id });
    assert.equal((await q.cancelLayaway(f.ctx, o2.id)).status, 'CANCELLED');
  });
});
