import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { createPosRecoveryService } from '../pos-recovery-service.js';
import { createPosCustomerService } from '../pos-customer-service.js';
import { createPosQuoteService } from '../pos-quote-service.js';
import { createPosQuotaService } from '../pos-quota-service.js';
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
    assert.equal(h.pointsDebt, 1, 'the 1-point deficit is a legitimate debt: those points were already spent');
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
  it('points paid with come back exactly across uneven partial refunds, and the earned reversal nets to zero', async () => {
    const f = await fixture();
    await cust.saveLoyaltySetting(f.company.id, f.actor.id, { enabled: true, earnPer100: '5', redeemValue: '0.10' });
    await f.pay(await f.order('2'), f.cash, '200.00'); // +10 points
    const o = await f.order('3');
    const withPoints = (await f.pay(o, f.pts, '1.00')).order; // -10 points
    const paid = (await f.pay(withPoints, f.cash, '299.00')).order; // +14 points
    assert.equal(await cust.points(db, f.company.id, f.contact.id), 14);
    const ptsPay = paid.payments.find((p) => p.paymentMethodId === f.pts.id), cashPay = paid.payments.find((p) => p.paymentMethodId === f.cash.id);
    let cur = paid;
    for (const [pts, cash] of [['0.33', '99.67'], ['0.33', '99.67'], ['0.34', '99.66']]) {
      cur = (await f.run('refund', { expectedVersion: cur.version, reason: 'Defecto', sessionId: f.session.id, lines: [{ orderLineId: cur.lines[0].id, quantity: '1', restock: false }],
        payments: [{ paymentId: ptsPay.id, amount: pts }, { paymentId: cashPay.id, amount: cash }] }, { orderId: cur.id })).order;
    }
    // 3 + 3 + 3 would lose a point; the closing refund returns the 10 outstanding, and the 14 earned are fully reversed
    assert.equal(await cust.points(db, f.company.id, f.contact.id), 10);
    assert.equal((await cust.history(f.company.id, f.contact.id)).pointsDebt, 0);
  });

  it('a quote keeps its prices during the validity; refresh is the explicit way to re-quote', async () => {
    const f = await fixture();
    const q = createPosQuoteService({ prisma: db, recovery: svc }), rules = createCatalogPriceRules({ prisma: db });
    const quote = await q.create(f.company.id, f.actor.id, { outletId: f.outlet.id, contactId: f.contact.id, validDays: 5, lines: [{ productId: f.product.id, quantity: '2' }] });
    assert.equal(quote.totalAmount, '200.00');
    await rules.save(f.company.id, f.actor.id, null, { kind: 'PERCENT', name: 'Mitad', percent: '50' }); // today's prices are now lower
    const r = await q.convert(f.ctx, quote.id, { terminalId: f.terminal.id, sessionId: f.session.id });
    assert.equal(r.orderTotal, '200.00', 'quoted price honored');
    const line = await db.posOrderLine.findFirst({ where: { orderId: r.orderId, voided: false } });
    assert.equal(line.pricing.pinned, 'quote');
    // an expired quote must be refreshed explicitly; the refresh re-prices at today's rules and audits both totals
    const q2 = await q.create(f.company.id, f.actor.id, { outletId: f.outlet.id, lines: [{ productId: f.product.id, quantity: '2' }] });
    await db.posQuote.update({ where: { id: q2.id }, data: { validUntil: new Date(Date.now() - 1000) } });
    await assert.rejects(q.convert(f.ctx, q2.id, { terminalId: f.terminal.id, sessionId: f.session.id }), (e) => e.code === 'QUOTE_EXPIRED');
    const fresh = await q.refresh(f.company.id, f.actor.id, q2.id, {});
    assert.equal(fresh.status, 'DRAFT'); assert.equal(fresh.totalAmount, '100.00');
    assert.ok(await db.auditLog.findFirst({ where: { companyId: f.company.id, action: 'pos.quote.refresh', entityId: q2.id } }));
  });

  // The current schema opens a LEGACY_UNALLOCATED balance for a tracked product; move it to the outlet instead of adding a second one
  // (a second balance made the aggregate disagree with its locations: a fixture defect, not an inventory defect).
  const place = async (p, outletId, units) => {
    const legacy = await db.catalogStockBalance.findFirst({ where: { productId: p.id, outletId: null } });
    if (legacy) await db.catalogStockBalance.update({ where: { id: legacy.id }, data: { outletId, scope: 'OUTLET', quantity: units } });
    else await db.catalogStockBalance.create({ data: { companyId: p.companyId, productId: p.id, variantId: null, outletId, scope: 'OUTLET', quantity: units } });
  };
  it('layaway holds and terminal quotas are mutually exclusive in both orders and when racing for the last units', async () => {
    const f = await fixture();
    const q = createPosQuoteService({ prisma: db, recovery: svc }), quotas = createPosQuotaService({ prisma: db }), future = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const tracked = async (name, units = 5) => {
      const p = await db.catalogProduct.create({ data: { id: await uuid(), companyId: f.company.id, name, slug: name, price: 100, currency: 'MXN', trackStock: true, stock: units } });
      await place(p, f.outlet.id, units);
      return p;
    };
    const mk = async (p, qty) => {
      let o = await f.run('createOrder', { outletId: f.outlet.id, terminalId: f.terminal.id, sessionId: f.session.id, experience: 'RETAIL', fulfillmentType: 'TAKEAWAY' });
      o = await f.run('orderCustomer', { expectedVersion: o.version, contactId: f.contact.id }, { orderId: o.id });
      return f.run('addLine', { expectedVersion: o.version, productId: p.id, quantity: qty }, { orderId: o.id });
    };
    const assign = (p, qty) => quotas.assign({ companyId: f.company.id, actorId: f.actor.id, outletId: f.outlet.id, terminalId: f.terminal.id, productId: p.id, quantity: qty, requestId: crypto.randomUUID() });
    // quota first: the layaway can only take what the terminal does not hold
    const a = await tracked('excl-a');
    await assign(a, '3');
    await assert.rejects(q.createLayaway(f.ctx, { orderId: (await mk(a, '3')).id, dueDate: future }), (e) => e.code === 'INSUFFICIENT_STOCK');
    await q.createLayaway(f.ctx, { orderId: (await mk(a, '2')).id, dueDate: future });
    await assert.rejects(assign(a, '1'), (e) => e.code === 'INSUFFICIENT_STOCK', 'the reserved units are not assignable');
    // layaway first: the terminal can only be assigned what is not reserved
    const b = await tracked('excl-b');
    await q.createLayaway(f.ctx, { orderId: (await mk(b, '4')).id, dueDate: future });
    await assert.rejects(assign(b, '2'), (e) => e.code === 'INSUFFICIENT_STOCK');
    await assign(b, '1');
    // racing for the last units: exactly one authority wins, never both
    const c = await tracked('excl-c');
    const order = await mk(c, '5');
    const [hold, quota] = await Promise.allSettled([q.createLayaway(f.ctx, { orderId: order.id, dueDate: future }), assign(c, '5')]);
    assert.equal([hold, quota].filter((r) => r.status === 'fulfilled').length, 1, 'one winner');
    assert.equal([hold, quota].find((r) => r.status === 'rejected').reason.code, 'INSUFFICIENT_STOCK');
    const held = Number((await db.$queryRaw`SELECT COALESCE(SUM(quantity),0)::text AS n FROM pos_layaway_reservation WHERE product_id = ${c.id}::uuid`)[0].n);
    const quoted = Number((await db.$queryRaw`SELECT COALESCE(SUM(assigned - consumed),0)::text AS n FROM pos_terminal_stock_quota WHERE product_id = ${c.id}::uuid`)[0].n);
    assert.ok(held + quoted <= 5, `reserved ${held} + quota ${quoted} never exceed the 5 on hand`);
  });

  it('layaway holds real stock: others cannot consume it, cancel/expiry release it, settlement consumes it, lines are locked to the hold', async () => {
    const f = await fixture();
    const q = createPosQuoteService({ prisma: db, recovery: svc }), future = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const tracked = async (name) => {
      const p = await db.catalogProduct.create({ data: { id: await uuid(), companyId: f.company.id, name, slug: name, price: 100, currency: 'MXN', trackStock: true, stock: 5 } });
      await place(p, f.outlet.id, 5);
      return p;
    };
    const mk = async (p, qty) => {
      let o = await f.run('createOrder', { outletId: f.outlet.id, terminalId: f.terminal.id, sessionId: f.session.id, experience: 'RETAIL', fulfillmentType: 'TAKEAWAY' });
      o = await f.run('orderCustomer', { expectedVersion: o.version, contactId: f.contact.id }, { orderId: o.id });
      return f.run('addLine', { expectedVersion: o.version, productId: p.id, quantity: qty }, { orderId: o.id });
    };
    // 1. a hold blocks another sale of the same stock, and a hold beyond the free stock is refused
    const a = await tracked('apartado-a'), la = await mk(a, '3');
    await assert.rejects(q.createLayaway(f.ctx, { orderId: (await mk(a, '6')).id, dueDate: future }), (e) => e.code === 'INSUFFICIENT_STOCK');
    await q.createLayaway(f.ctx, { orderId: la.id, dueDate: future });
    await assert.rejects(f.pay(await mk(a, '3'), f.cash, '300.00'), (e) => e.code === 'INSUFFICIENT_STOCK');
    // 2. the layaway's own advances and settlement ignore its own hold; the lines are locked to what was held
    const adv = (await f.pay(la, f.cash, '100.00')).order;
    assert.equal((await f.pay(adv, f.cash, '200.00')).order.status, 'PAID', 'settlement consumes its own hold');
    const d = await tracked('apartado-d'), ld = await mk(d, '2'); await q.createLayaway(f.ctx, { orderId: ld.id, dueDate: future });
    const more = await f.run('addLine', { expectedVersion: ld.version, productId: d.id, quantity: '1' }, { orderId: ld.id });
    await assert.rejects(f.pay(more, f.cash, '100.00'), (e) => e.code === 'LAYAWAY_LINES_CHANGED');
    await q.extendLayaway(f.ctx, ld.id, future); // explicit update re-holds the new lines
    assert.equal((await f.pay(more, f.cash, '300.00')).order.status, 'PAID');
    // 3. cancel releases (advance refunded first); the freed stock sells normally
    const b = await tracked('apartado-b'), lb = await mk(b, '3'); await q.createLayaway(f.ctx, { orderId: lb.id, dueDate: future });
    await q.cancelLayaway(f.ctx, lb.id);
    assert.equal((await f.pay(await mk(b, '3'), f.cash, '300.00')).order.status, 'PAID');
    // 4. expiry releases without any sweeper, blocks further payments and an explicit extension re-checks free stock
    const c = await tracked('apartado-c'), lc = await mk(c, '3'); await q.createLayaway(f.ctx, { orderId: lc.id, dueDate: future });
    await db.posLayaway.update({ where: { orderId: lc.id }, data: { dueDate: new Date(Date.now() - 1000) } });
    await assert.rejects(f.pay(lc, f.cash, '100.00'), (e) => e.code === 'LAYAWAY_EXPIRED');
    assert.equal((await f.pay(await mk(c, '3'), f.cash, '300.00')).order.status, 'PAID');
    await assert.rejects(q.extendLayaway(f.ctx, lc.id, future), (e) => e.code === 'INSUFFICIENT_STOCK');
  });
});
