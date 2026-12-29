import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Hono } from 'hono';
import { createPosAnalyticsRouter } from '../pos-analytics-routes.js';
import { createEdgeAnalyticsRouter } from '../../../edge/edge-analytics.js';
import { createCatalogCommerceStock } from '../../catalog/catalog-commerce-stock.js';

// Synthetic ledger with an independently computed oracle (expected numbers are literals worked out by hand, see comments).
const url = process.env.RUNLY_COMMERCE_TEST_DATABASE_URL;
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) || new URL(url).pathname !== '/commerce_test')) throw new Error('Usa commerce_test local desechable.');

describe('F05-A commerce analytics (analytics-v1)', { skip: !url }, () => {
  let db, f, n = 0;
  const uuid = async () => (await db.$queryRaw`SELECT uuidv7()::text AS id`)[0].id;
  const at = (s) => new Date(s);
  before(async () => { db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }); f = await seed(); });
  after(async () => { await db?.$disconnect(); });

  async function seed(tag = 'a') {
    const company = await db.company.create({ data: { id: await uuid(), name: `Co ${tag}`, slug: `co-${tag}-${Date.now()}` } });
    const mkUser = async (name) => db.userProfile.create({ data: { id: await uuid(), authUserId: await uuid(), displayName: name, email: `${name}-${tag}-${++n}@example.test` } });
    const opA = await mkUser('Ana'), opB = await mkUser('Beto'), boss = await mkUser('Jefe');
    const centro = await db.posOutlet.create({ data: { companyId: company.id, name: 'Centro', mode: 'RETAIL', timezone: 'America/Mexico_City' } });
    const norte = await db.posOutlet.create({ data: { companyId: company.id, name: 'Norte', mode: 'RETAIL', timezone: 'America/Tijuana' } });
    const t1 = await db.posTerminal.create({ data: { companyId: company.id, outletId: centro.id, name: 'Caja 1' } });
    const t2 = await db.posTerminal.create({ data: { companyId: company.id, outletId: norte.id, name: 'Caja 2' } });
    const cash = await db.posPaymentMethod.create({ data: { companyId: company.id, name: 'Efectivo', code: 'cash', kind: 'CASH' } });
    const card = await db.posPaymentMethod.create({ data: { companyId: company.id, name: 'Tarjeta', code: 'card', kind: 'CARD' } });
    const cat = await db.catalogCategory.create({ data: { id: await uuid(), companyId: company.id, name: 'Abarrotes', slug: 'abarrotes' } });
    const prod = async (name, sku, unit, categoryId) => db.catalogProduct.create({ data: { id: await uuid(), companyId: company.id, name, slug: sku, sku, price: 10, currency: 'MXN', trackStock: true, quantityUnit: unit, categoryId } });
    const pan = await prod('Pan', 'PAN', 'PIECE', cat.id), queso = await prod('Queso', 'QUE', 'KG', null), leche = await prod('Leche', 'LEC', 'L', null), sal = await prod('Sal', 'SAL', 'PIECE', null);
    // Historical cost: Pan 20.00 each and Queso 50.00/kg from November; Leche has no cost (unknown, never zero).
    for (const [pr, c] of [[pan, 20], [queso, 50]]) await db.catalogProductCost.create({ data: { companyId: company.id, productId: pr.id, unitCost: c, currency: 'MXN', effectiveFrom: at('2026-11-01T00:00:00Z') } });
    const sess1 = await db.posSession.create({ data: { companyId: company.id, outletId: centro.id, terminalId: t1.id, openedById: opA.id, closedById: opA.id, status: 'CLOSED', currency: 'MXN', openingCashAmount: 500,
      expectedCashAmount: 824, countedCashAmount: 820, differenceAmount: -4, openedAt: at('2026-12-01T12:00:00Z'), closedAt: at('2026-12-05T02:00:00Z') } });
    const sess2 = await db.posSession.create({ data: { companyId: company.id, outletId: norte.id, terminalId: t2.id, openedById: opB.id, status: 'OPEN', currency: 'MXN', openingCashAmount: 200, openedAt: at('2026-12-07T10:00:00Z') } });
    const sess0 = await db.posSession.create({ data: { companyId: company.id, outletId: centro.id, terminalId: t1.id, openedById: opA.id, closedById: opA.id, status: 'CLOSED', currency: 'MXN', openingCashAmount: 0,
      expectedCashAmount: 58, countedCashAmount: 58, differenceAmount: 0, openedAt: at('2026-11-26T12:00:00Z'), closedAt: at('2026-11-27T02:00:00Z') } });
    let num = 0;
    const sale = async ({ outlet, terminal, session, op, paidAt, lines, pays }) => {
      const mapped = lines.map((l) => { const net = l.q * l.p - (l.d ?? 0); const tax = +(net * (l.t ?? 0) / 100).toFixed(2); return { ...l, tax, total: +(net + tax).toFixed(2) }; });
      const total = mapped.reduce((s, l) => s + l.total, 0), tax = mapped.reduce((s, l) => s + l.tax, 0);
      const order = await db.posOrder.create({ data: { companyId: company.id, outletId: outlet.id, terminalId: terminal.id, sessionId: session.id, orderNumber: ++num, status: 'PAID', currency: 'MXN',
        createdById: op.id, openedAt: at(paidAt), paidAt: at(paidAt), subtotalAmount: total - tax, taxAmount: tax, totalAmount: total, paidAmount: total, salesChannel: 'IN_STORE' } });
      const created = [];
      for (const l of mapped) created.push(await db.posOrderLine.create({ data: { orderId: order.id, productId: l.prod.id, productName: l.prod.name, sku: l.prod.sku, quantity: l.q, quantityUnit: l.prod.quantityUnit,
        unitPrice: l.p, discountAmount: l.d ?? 0, taxRate: l.t ?? 0, taxAmount: l.tax, totalAmount: l.total } }));
      for (const [m, amount] of pays) await db.posPayment.create({ data: { companyId: company.id, orderId: order.id, paymentMethodId: m.id, amount, status: 'CAPTURED', paidAt: at(paidAt), createdById: op.id, sessionId: session.id } });
      return { order, lines: created, total };
    };
    const refund = async (s, { session, at: when, lineIdx, qty, sub, tax, method, cancel = false, reason }) => {
      const amount = sub + tax;
      const r = await db.posRefund.create({ data: { companyId: company.id, orderId: s.order.id, sessionId: session.id, amount, currency: 'MXN', reason, createdById: boss.id, createdAt: at(when) } });
      await db.posRefundLine.create({ data: { refundId: r.id, orderLineId: s.lines[lineIdx].id, quantity: qty, amount, subtotalAmount: sub, taxAmount: tax, restock: true } });
      const pay = await db.posPayment.findFirst({ where: { orderId: s.order.id, paymentMethodId: method.id } });
      await db.posRefundPayment.create({ data: { refundId: r.id, paymentId: pay.id, amount } });
      if (cancel) await db.posSaleCancellation.create({ data: { companyId: company.id, orderId: s.order.id, refundId: r.id, receiptId: await uuid(), sessionId: session.id, reason, createdById: boss.id, createdAt: at(when) } });
      return r;
    };
    // S1 Centro/Caja1/Ana 2026-12-02 10:00Z: Pan 2x50 +16% (116.00), Queso 1.250kg x80 -10 desc, 0% (90.00). cash 100 + card 106.
    const s1 = await sale({ outlet: centro, terminal: t1, session: sess1, op: opA, paidAt: '2026-12-02T10:00:00Z', lines: [{ prod: pan, q: 2, p: 50, t: 16 }, { prod: queso, q: 1.25, p: 80, d: 10 }], pays: [[cash, 100], [card, 106]] });
    // S2 Centro/Beto 2026-12-02T05:30Z = 2026-12-01 23:30 local (day boundary): Pan 1x50 +16% = 58.00, cash.
    const s2 = await sale({ outlet: centro, terminal: t1, session: sess1, op: opB, paidAt: '2026-12-02T05:30:00Z', lines: [{ prod: pan, q: 1, p: 50, t: 16 }], pays: [[cash, 58]] });
    // S3 Norte(Tijuana)/Beto 2026-12-08T07:30Z = 2026-12-07 23:30 local (in period, UTC date outside): Leche 3 L x20 = 60.00 cash.
    const s3 = await sale({ outlet: norte, terminal: t2, session: sess2, op: opB, paidAt: '2026-12-08T07:30:00Z', lines: [{ prod: leche, q: 3, p: 20 }], pays: [[cash, 60]] });
    // S4 Centro/Ana 2026-12-03: Pan 4x50 +16% = 232.00 card; CANCELLED 2026-12-03T16:00Z.
    const s4 = await sale({ outlet: centro, terminal: t1, session: sess1, op: opA, paidAt: '2026-12-03T15:00:00Z', lines: [{ prod: pan, q: 4, p: 50, t: 16 }], pays: [[card, 232]] });
    await refund(s4, { session: sess1, at: '2026-12-03T16:00:00Z', lineIdx: 0, qty: 4, sub: 200, tax: 32, method: card, cancel: true, reason: 'Error de captura' });
    // S5 Centro/Ana 2026-12-04: Pan 3x50 +16% = 174.00 cash; partial return of 1 on 12-04 and of 1 more on 12-09 (outside the period).
    const s5 = await sale({ outlet: centro, terminal: t1, session: sess1, op: opA, paidAt: '2026-12-04T15:00:00Z', lines: [{ prod: pan, q: 3, p: 50, t: 16 }], pays: [[cash, 174]] });
    await refund(s5, { session: sess1, at: '2026-12-04T18:00:00Z', lineIdx: 0, qty: 1, sub: 50, tax: 8, method: cash, reason: 'Producto danado' });
    await db.posCashMovement.create({ data: { companyId: company.id, sessionId: sess1.id, kind: 'REFUND_OUT', amount: 58, reason: 'Devolucion', createdById: boss.id } });
    await refund(s5, { session: sess1, at: '2026-12-09T18:00:00Z', lineIdx: 0, qty: 1, sub: 50, tax: 8, method: cash, reason: 'Cliente' });
    // S6 previous period (2026-11-26): Pan 1x50 +16% = 58.00 cash.
    await sale({ outlet: centro, terminal: t1, session: sess0, op: opA, paidAt: '2026-11-26T15:00:00Z', lines: [{ prod: pan, q: 1, p: 50, t: 16 }], pays: [[cash, 58]] });
    await db.posCashMovement.createMany({ data: [
      { companyId: company.id, sessionId: sess1.id, kind: 'IN', amount: 100, reason: 'Fondo', createdById: boss.id },
      { companyId: company.id, sessionId: sess1.id, kind: 'OUT', amount: 50, reason: 'Retiro', createdById: boss.id },
    ] });
    // inventory: Pan 30 in Centro, 10 delegated of which 3 consumed.
    await db.catalogStockBalance.create({ data: { companyId: company.id, productId: pan.id, outletId: centro.id, scope: 'OUTLET', quantity: 30 } });
    await db.posTerminalStockQuota.create({ data: { companyId: company.id, outletId: centro.id, terminalId: t1.id, productId: pan.id, assigned: 10, consumed: 3 } });
    return { company, opA, opB, boss, centro, norte, t1, t2, cash, card, cat, pan, queso, leche, sal, s1, s2, s3, s4, s5 };
  }

  function app(fx, { perms = 'pos.analytics.read,pos.analytics.all', actor, company } = {}) {
    const a = new Hono();
    a.use('*', async (c, next) => {
      c.set('companyId', c.req.header('X-Test-Company') ?? company ?? fx.company.id); c.set('userId', c.req.header('X-Test-Actor') ?? actor ?? fx.boss.id);
      c.set('userContext', { isAdmin: false, permissionSet: new Set((c.req.header('X-Test-Permissions') ?? perms).split(',')) }); return next();
    });
    const any = (keys) => async (c, next) => (keys.some((k) => c.get('userContext').permissionSet.has(k)) ? next() : c.json({ error: 'Sin permiso' }, 403));
    a.route('', createPosAnalyticsRouter({ prisma: db, requireAnyPermission: any }));
    return a;
  }
  const get = async (a, path, headers = {}) => { const r = await a.request(path, { headers }); return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text(), headers: r.headers }; };
  const P = 'from=2026-12-01&to=2026-12-07';

  it('overview follows the metric contract: cancellation is not a return, boundaries use the outlet timezone, comparison uses the previous period', async () => {
    const r = await get(app(f, { perms: 'pos.analytics.read,pos.analytics.all,pos.analytics.costs' }), `/pos/analytics/overview?${P}`); assert.equal(r.status, 200, JSON.stringify(r.body));
    const c = r.body.data.current;
    assert.deepEqual([c.grossSales, c.discounts, c.salesAfterDiscounts, c.tax, c.salesTotal], ['660.00', '10.00', '650.00', '80.00', '730.00']);
    assert.deepEqual(c.returns, { documents: 1, subtotal: '50.00', tax: '8.00', total: '58.00' });
    assert.deepEqual(c.cancellations, { documents: 1, subtotal: '200.00', tax: '32.00', total: '232.00' });
    assert.deepEqual([c.netSales, c.netTax, c.netTotal], ['400.00', '40.00', '440.00']);
    assert.deepEqual([c.transactions, c.cancelledTransactions, c.avgTicket], [5, 1, '110.00']);
    assert.equal(r.body.data.previous.salesTotal, '58.00'); assert.equal(r.body.data.previous.transactions, 1);
    assert.deepEqual(r.body.data.previousPeriod, { from: '2026-11-24', to: '2026-11-30' });
    const q = Object.fromEntries(r.body.data.quantities.map((u) => [u.unit, u])); // units never mixed
    assert.equal(q.PIECE.sold, '10.000'); assert.equal(q.PIECE.returned, '5.000'); assert.equal(q.PIECE.net, '5.000');
    assert.equal(q.KG.net, '1.250'); assert.equal(q.L.net, '3.000');
    // cost oracle (independent): covered net revenue 340.00 = 590 sold - 200 cancelled - 50 returned; cost 262.50 - 80.00 - 20.00 = 162.50; Leche (60.00) has no cost
    assert.deepEqual(r.body.data.cost, { status: 'PARTIAL', coverage: '85.00', coveredRevenue: '340.00', cost: '162.50', grossProfit: '177.50', margin: '52.21' });
    const pay = Object.fromEntries(r.body.data.payments.map((p) => [p.name, p]));
    assert.deepEqual([pay.Efectivo.collected, pay.Efectivo.refunded, pay.Efectivo.net], ['392.00', '58.00', '334.00']);
    assert.deepEqual([pay.Tarjeta.collected, pay.Tarjeta.refunded, pay.Tarjeta.net], ['338.00', '232.00', '106.00']);
  });

  it('aggregates reconcile with the documents that originate them (days, products, outlets, transactions, returns)', async () => {
    const a = app(f), sum = (rows, k) => rows.reduce((s, x) => s + Number(x[k]), 0);
    const total = (await get(a, `/pos/analytics/overview?${P}`)).body.data.current;
    for (const group of ['day', 'week', 'month', 'hour', 'product', 'category', 'outlet', 'terminal', 'operator', 'channel']) {
      const g = (await get(a, `/pos/analytics/sales?${P}&group=${group}&pageSize=200`)).body.data;
      assert.equal(sum(g.rows, 'netTotal').toFixed(2), total.netTotal, `netTotal by ${group}`);
      assert.equal(sum(g.rows, 'salesTotal').toFixed(2), total.salesTotal, `salesTotal by ${group}`);
    }
    const days = Object.fromEntries((await get(a, `/pos/analytics/sales?${P}&group=day`)).body.data.rows.map((r) => [r.key, r]));
    assert.equal(days['2026-12-01'].salesTotal, '58.00'); assert.equal(days['2026-12-02'].salesTotal, '206.00'); assert.equal(days['2026-12-07'].salesTotal, '60.00');
    assert.equal(days['2026-12-03'].cancellations.total, '232.00'); assert.equal(days['2026-12-04'].returns.total, '58.00'); assert.equal(days['2026-12-04'].netTotal, '116.00');
    const tx = (await get(a, `/pos/analytics/transactions?${P}`)).body.data;
    assert.equal(tx.total, 5); assert.equal(sum(tx.rows, 'total').toFixed(2), total.salesTotal);
    assert.equal(tx.rows.filter((r) => r.status === 'CANCELLED').length, 1);
    const cancelled = tx.rows.find((r) => r.status === 'CANCELLED'); assert.equal(cancelled.returned, '0.00');
    const s5 = tx.rows.find((r) => r.orderNumber === f.s5.order.orderNumber); assert.equal(s5.returned, '116.00', 'returned to date (both returns), not only the period');
    const ret = (await get(a, `/pos/analytics/returns?${P}`)).body.data, can = (await get(a, `/pos/analytics/cancellations?${P}`)).body.data;
    assert.equal(ret.total, 1); assert.equal(ret.rows[0].amount, '58.00'); assert.equal(ret.rows[0].coverage, 'PARTIAL'); assert.equal(ret.rows[0].orderId, f.s5.order.id);
    assert.equal(can.total, 1); assert.equal(can.rows[0].amount, '232.00'); assert.equal(can.rows[0].coverage, 'TOTAL'); assert.equal(can.rows[0].reason, 'Error de captura');
    assert.equal((await get(a, `/pos/analytics/returns?from=2026-12-01&to=2026-12-31`)).body.data.total, 2, 'a return made in a later period appears in that period');
    const prod = (await get(a, `/pos/analytics/sales?${P}&group=product`)).body.data.rows.find((r) => r.label === 'Queso');
    assert.deepEqual(prod.quantities, { KG: '1.250' }); assert.equal(prod.discounts, '10.00'); assert.equal(prod.salesAfterDiscounts, '90.00');
  });

  it('filters affect every metric consistently', async () => {
    const a = app(f), o = async (q) => (await get(a, `/pos/analytics/overview?${P}&${q}`)).body.data.current;
    assert.equal((await o(`outletId=${f.norte.id}`)).salesTotal, '60.00');
    assert.equal((await o(`terminalId=${f.t1.id}`)).netTotal, '380.00'); // 206+58+232+174 = 670 sold, less 58 returned and 232 cancelled
    assert.equal((await o(`operatorId=${f.opB.id}`)).salesTotal, '118.00');
    assert.equal((await o(`productId=${f.queso.id}`)).salesTotal, '90.00');
    const pan = await o(`categoryId=${f.cat.id}`); // Pan only: 116+58+232+174
    assert.deepEqual([pan.salesTotal, pan.tax], ['580.00', '80.00']);
  });

  it('cash report keeps the cash contract (expected = opening + cash + in - out - refund out) and flags no drift', async () => {
    const rows = (await get(app(f), `/pos/analytics/cash?${P}`)).body.data.rows;
    const s1 = rows.find((r) => r.terminal === 'Caja 1'), s2 = rows.find((r) => r.terminal === 'Caja 2');
    assert.deepEqual([s1.opening, s1.cashSales, s1.cashIn, s1.cashOut, s1.refundOut, s1.expected, s1.counted, s1.difference, s1.consistent], ['500.00', '332.00', '100.00', '50.00', '58.00', '824.00', '820.00', '-4.00', true]);
    assert.equal(s1.cancelledTotal, '232.00'); assert.equal(s1.returnedTotal, '116.00');
    assert.deepEqual([s2.status, s2.expected, s2.counted], ['OPEN', '260.00', null]);
  });

  it('inventory: current stock, delegation is part of the balance (never added), no-sales products', async () => {
    const r = (await get(app(f), `/pos/analytics/inventory?${P}`)).body.data;
    const pan = r.rows.find((x) => x.name === 'Pan'), sal = r.rows.find((x) => x.name === 'Sal');
    assert.deepEqual([pan.stock, pan.delegated, pan.availableCentral, pan.soldInPeriod, pan.noSales], ['30.000', '7.000', '23.000', '5.000', false]);
    assert.equal(sal.noSales, true); assert.equal(r.valuation, undefined, 'valuation needs pos.analytics.costs');
  });

  it('permissions: own-operations restriction on aggregates, lists, details and exports; costs and export are separate; companies are isolated', async () => {
    const own = app(f, { perms: 'pos.analytics.read', actor: f.opB.id });
    const o = (await get(own, `/pos/analytics/overview?${P}`)).body.data;
    assert.equal(o.current.salesTotal, '118.00'); assert.equal(o.scope.restrictedToOwn, true); assert.equal(o.cost, undefined, 'no cost field without pos.analytics.costs');
    const tx = (await get(own, `/pos/analytics/transactions?${P}`)).body.data; assert.equal(tx.total, 2);
    assert.equal((await get(own, `/pos/analytics/transactions/${f.s1.order.id}`)).status, 404, 'detail of another operator');
    assert.equal((await get(own, `/pos/analytics/transactions/${f.s2.order.id}`)).status, 200);
    assert.equal((await get(own, `/pos/analytics/inventory?${P}`)).status, 403, 'consolidated inventory needs all-outlet access');
    assert.equal((await get(own, `/pos/analytics/sales?${P}&operatorId=${f.opA.id}`)).body.data.totals.salesTotal, '0.00', 'filtering by someone else yields nothing');
    assert.equal((await get(own, `/pos/analytics/profitability?${P}`)).status, 403);
    assert.equal((await get(own, `/pos/analytics/export?report=sales&${P}`)).status, 403);
    const prof = (await get(app(f, { perms: 'pos.analytics.read,pos.analytics.all,pos.analytics.costs' }), `/pos/analytics/profitability?${P}`)).body.data.rows;
    assert.equal(prof.find((x) => x.label === 'Leche').cost.status, 'UNAVAILABLE');
    assert.equal((await get(app(f, { perms: 'pos.access' }), `/pos/analytics/overview?${P}`)).status, 403);
    const other = await seed('b');
    const foreign = app(other); // company B reads: nothing of company A
    assert.equal((await get(foreign, `/pos/analytics/overview?${P}`)).body.data.current.salesTotal, '730.00', 'own company only (same fixture shape)');
    assert.equal((await get(foreign, `/pos/analytics/transactions/${f.s1.order.id}`)).status, 404, 'cross-company detail');
    assert.equal((await get(app(f, { company: other.company.id }), `/pos/analytics/sales?${P}&outletId=${f.centro.id}`)).body.data.totals.salesTotal, '0.00', 'cross-company outlet filter');
    assert.equal((await get(app(f), `/pos/analytics/overview?from=bad`)).status, 400);
  });

  it('exports respect filters, scope and formula injection; xlsx opens', async () => {
    const a = app(f, { perms: 'pos.analytics.read,pos.analytics.export,pos.analytics.all' });
    const csv = await get(a, `/pos/analytics/export?report=transactions&format=csv&${P}`);
    assert.equal(csv.status, 200); assert.match(csv.headers.get('content-disposition'), /\.csv/);
    const lines = csv.body.replace(/^﻿/, '').trim().split('\r\n'); assert.equal(lines.length, 3 + 1 + 1 + 5, 'header block + column row + 5 sales');
    const own = await get(app(f, { perms: 'pos.analytics.read,pos.analytics.export', actor: f.opB.id }), `/pos/analytics/export?report=transactions&${P}`);
    assert.equal(own.body.trim().split('\r\n').length, 3 + 1 + 1 + 2, 'export honours the own-operations restriction');
    const x = await a.request(`/pos/analytics/export?report=sales&group=day&format=xlsx&${P}`);
    assert.equal(x.status, 200); assert.equal((await x.arrayBuffer()).byteLength > 1000, true);
    assert.equal((await get(a, `/pos/analytics/export?report=nope&${P}`)).status, 400);
    // The file says what the screen says: Spanish titles, the chosen grouping, the summary, and costs only with their permission.
    const table = (r) => r.body.replace(/^\uFEFF/, '').trim().split('\r\n').slice(4);
    const byProduct = table(await get(a, `/pos/analytics/export?report=sales&group=product&${P}`));
    assert.match(byProduct[0], /^Clave,Nombre,/); assert.ok(byProduct.some((l) => l.includes('Queso')));
    const summary = table(await get(a, `/pos/analytics/export?report=overview&${P}`));
    assert.equal(summary[0], 'Sección,Concepto,Transacciones,Importe'); assert.equal(summary[1], `Totales,Ventas netas,,${(await get(a, `/pos/analytics/overview?${P}`)).body.data.current.netTotal}`);
    assert.equal(summary.some((l) => l.includes('Utilidad bruta')), false, 'no cost without its permission');
    assert.equal((await get(a, `/pos/analytics/export?report=profitability&${P}`)).status, 403);
    assert.equal((await get(app(f, { perms: 'pos.analytics.read,pos.analytics.export,pos.analytics.all,pos.analytics.costs' }), `/pos/analytics/export?report=profitability&${P}`)).status, 200);
  });

  it('costs: stamped once at the sale-date cost, later changes never rewrite history, returns use the original cost, unknown stays unknown', async () => {
    const full = 'pos.analytics.read,pos.analytics.all,pos.analytics.costs';
    const stamped = await db.posOrderLine.findFirst({ where: { orderId: f.s1.order.id, productName: 'Pan' } });
    assert.equal(stamped.unitCost.toFixed(4), '20.0000');
    await db.catalogProductCost.create({ data: { companyId: f.company.id, productId: f.pan.id, unitCost: 35, currency: 'MXN', effectiveFrom: at('2026-12-06T00:00:00Z') } });
    await assert.rejects(() => db.posOrderLine.update({ where: { id: stamped.id }, data: { unitCost: 1 } }), /LINE_COST_IMMUTABLE/);
    await assert.rejects(() => db.$executeRaw`UPDATE catalog_product_cost SET unit_cost = 1 WHERE product_id = ${f.pan.id}::uuid`);
    const after = (await get(app(f), `/pos/analytics/overview?${P}`)); // no costs permission: no cost field at all
    assert.equal(after.body.data.cost, undefined);
    const withCost = (await get(app(f, { perms: full }), `/pos/analytics/overview?${P}`)).body.data.cost;
    assert.equal(withCost.cost, '162.50', 'a later cost change does not move past profit');
    // a sale paid before the change gets 20.00, one paid after it gets 35.00, fractional quantities multiply exactly
    const mk = async (paidAt, q) => { const o = await db.posOrder.create({ data: { companyId: f.company.id, outletId: f.centro.id, terminalId: f.t1.id, orderNumber: 9000 + Math.floor(Math.random() * 999), status: 'PAID', currency: 'MXN', createdById: f.opA.id, openedAt: at(paidAt), paidAt: at(paidAt), subtotalAmount: 10, totalAmount: 10, paidAmount: 10 } });
      return db.posOrderLine.create({ data: { orderId: o.id, productId: f.queso.id, productName: 'Queso', sku: 'QUE', quantity: q, quantityUnit: 'KG', unitPrice: 80, totalAmount: 10 } }); };
    const l1 = await mk('2026-12-20T10:00:00Z', 0.333);
    assert.equal(l1.unitCost, null); // trigger fires on the order insert, lines are stamped by their own trigger
    const re = await db.posOrderLine.findUnique({ where: { id: l1.id } });
    assert.equal(re.unitCost.toFixed(4), '50.0000');
    // backfill: a cost dated before an old sale, recorded afterwards, stamps with the sale-date cost (never today's)
    const leche = await db.posOrderLine.findFirst({ where: { orderId: f.s3.order.id } }); assert.equal(leche.unitCost, null);
    await db.catalogProductCost.create({ data: { companyId: f.company.id, productId: f.leche.id, unitCost: 12, currency: 'MXN', effectiveFrom: at('2026-12-01T00:00:00Z') } });
    await db.$executeRaw`SELECT pos_stamp_line_cost(${f.s3.order.id}::uuid)`;
    assert.equal((await db.posOrderLine.findUnique({ where: { id: leche.id } })).unitCost.toFixed(4), '12.0000');
    assert.equal((await get(app(f, { perms: full }), `/pos/analytics/overview?${P}`)).body.data.cost.status, 'COMPLETE');
  });

  it('cost management: permission-gated, validated, append-only; brand/min stock drive brand, low-stock and valuation reports', async () => {
    const mgr = app(f, { perms: 'pos.analytics.read,pos.analytics.all,pos.analytics.costs,pos.costs.manage' });
    const put = (a, path, method, body) => a.request(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await put(app(f), `/pos/analytics/costs/${f.sal.id}`, 'PUT', { unitCost: '3' })).status, 403);
    assert.equal((await put(mgr, `/pos/analytics/costs/${f.sal.id}`, 'PUT', { unitCost: '-1' })).status, 400);
    assert.equal((await put(mgr, `/pos/analytics/costs/${f.sal.id}`, 'PUT', { unitCost: '1.23456' })).status, 400);
    assert.equal((await put(mgr, `/pos/analytics/costs/${f.sal.id}`, 'PUT', { unitCost: '3.5' })).status, 200);
    assert.equal((await put(mgr, `/pos/analytics/products/${f.pan.id}`, 'PATCH', { brand: 'Bimbo', minStock: '40' })).status, 200);
    assert.equal((await put(mgr, `/pos/analytics/products/${f.pan.id}`, 'PATCH', { minStock: '-2' })).status, 400);
    const list = (await get(mgr, '/pos/analytics/costs?search=sal')).body.data; assert.equal(list.rows[0].unitCost, '3.5000');
    const inv = (await get(mgr, `/pos/analytics/inventory?${P}`)).body.data;
    const pan = inv.rows.find((x) => x.name === 'Pan');
    assert.deepEqual([pan.low, pan.minStock, pan.brand, pan.unitCost, pan.value], [true, '40.000', 'Bimbo', '35.0000', '1050.00']); // current valuation: 30 x 35.00
    assert.deepEqual([inv.valuation.status, inv.valuation.totalValue, inv.valuation.productsWithoutCost], ['COMPLETE', '1050.00', 0]); // only products holding stock are valued
    const low = (await get(mgr, `/pos/analytics/inventory?${P}&lowOnly=true`)).body.data; assert.deepEqual(low.rows.map((x) => x.name), ['Pan']);
    const brand = (await get(mgr, `/pos/analytics/sales?${P}&group=brand`)).body.data.rows.find((x) => x.label === 'Bimbo');
    assert.equal(brand.netSales, '250.00'); // Pan: 500 sold - 200 cancelled - 50 returned (brand is the product's current brand)
    const bf = await put(mgr, '/pos/analytics/costs/backfill', 'POST', { from: '2026-12-01', to: '2026-12-07' }); assert.equal(bf.status, 200);
    const again = (await (await put(mgr, '/pos/analytics/costs/backfill', 'POST', { from: '2026-12-01', to: '2026-12-07' })).json()).data;
    assert.equal(again.stamped, 0, 'repeating the backfill (or a repeated sync) stamps nothing twice');
  });

  it('waste (merma): closed reason, exits outlet stock exactly once, valued at the cost of its date, hidden values without cost permission', async () => {
    const co = f.company.id, today = new Date().toLocaleDateString('sv-SE'), next = new Date(Date.now() + 86400000).toLocaleDateString('sv-SE'); // this schema-only harness keeps created_at without its zone: an evening movement reads as the next day
    const cafe = await db.catalogProduct.create({ data: { id: await uuid(), companyId: co, name: 'Cafe', slug: 'cafe', sku: 'CAF', price: 30, currency: 'MXN', trackStock: true, quantityUnit: 'KG', stock: 10 } });
    // The schema opens a LEGACY_UNALLOCATED balance for a tracked product: move it to the outlet instead of adding a second one.
    const legacy = await db.catalogStockBalance.findFirst({ where: { productId: cafe.id, outletId: null } });
    if (legacy) await db.catalogStockBalance.update({ where: { id: legacy.id }, data: { outletId: f.centro.id, scope: 'OUTLET', quantity: 10 } });
    else await db.catalogStockBalance.create({ data: { companyId: co, productId: cafe.id, outletId: f.centro.id, scope: 'OUTLET', quantity: 10 } });
    await db.catalogProductCost.create({ data: { companyId: co, productId: cafe.id, unitCost: 120, currency: 'MXN', effectiveFrom: at('2026-11-01T00:00:00Z') } });
    const stock = createCatalogCommerceStock({ prisma: db }), ctx = { companyId: co, actorId: f.boss.id };
    const input = { outletId: f.centro.id, quantity: '1.500', wasteCode: 'EXPIRED', note: 'Caducado' };
    await stock.waste(ctx, cafe.id, input, 'waste-key-0000000001');
    await db.catalogProduct.update({ where: { id: cafe.id }, data: { stock: 8.5 } }); // the aggregate is maintained by a production trigger this schema-only harness lacks
    await stock.waste(ctx, cafe.id, input, 'waste-key-0000000001'); // the same intent twice exits once
    await assert.rejects(() => stock.waste(ctx, cafe.id, { ...input, quantity: '99' }, 'waste-key-0000000002'), /existencias suficientes/);
    const bal = await db.catalogStockBalance.findFirst({ where: { productId: cafe.id } }); assert.equal(bal.quantity.toFixed(3), '8.500');
    await db.catalogProductCost.create({ data: { companyId: co, productId: cafe.id, unitCost: 500, currency: 'MXN', effectiveFrom: new Date(Date.now() + 86400000) } }); // a later cost never changes the past
    const mgr = app(f, { perms: 'pos.analytics.read,pos.analytics.all,pos.analytics.costs' });
    const r = (await get(mgr, `/pos/analytics/waste?from=${today}&to=${next}`)).body.data;
    assert.equal(r.total, 1); assert.deepEqual([r.rows[0].product, r.rows[0].quantity, r.rows[0].code, r.rows[0].unitCost, r.rows[0].value, r.totals.value, r.totals.movementsWithoutCost], ['Cafe', '1.500', 'EXPIRED', '120.0000', '180.00', '180.00', 0]);
    const plain = (await get(app(f), `/pos/analytics/waste?from=${today}&to=${next}`)).body.data; assert.equal(plain.rows[0].value, undefined); assert.equal(plain.totals, undefined);
    assert.equal((await get(app(f, { perms: 'pos.analytics.read', actor: f.opB.id }), `/pos/analytics/waste?from=${today}&to=${next}`)).status, 403);
    assert.equal((await get(app(f, { perms: 'pos.analytics.read,pos.analytics.all,pos.analytics.export' }), `/pos/analytics/export?report=waste&from=${today}&to=${next}&format=csv`)).status, 200);
  });

  it('scope reports pending synchronization and rejected operations (partial data is never presented as complete)', async () => {
    const dev = await uuid();
    await db.posCommerceInbox.create({ data: { companyId: f.company.id, deviceId: dev, opId: await uuid(), opType: 'SALE', entityId: await uuid(), seq: 1, payloadHash: 'a'.repeat(64), payload: {}, state: 'WAITING_DEPENDENCY' } });
    await db.posCommerceInbox.create({ data: { companyId: f.company.id, deviceId: dev, opId: await uuid(), opType: 'SALE', entityId: await uuid(), seq: 2, payloadHash: 'b'.repeat(64), payload: {}, state: 'DUPLICATE', appliedAt: at('2026-12-05T00:00:00Z') } });
    const s = (await get(app(f), `/pos/analytics/overview?${P}`)).body.data.scope;
    assert.equal(s.kind, 'CENTRAL'); assert.equal(s.pendingSync, 1); assert.equal(s.partial, true); assert.equal(s.rejectedSync, 0);
  });

  it('Edge serves its own outlet only, through the same service, and reports its authority and pending upstream work', async () => {
    const admin = async (c, next) => { c.set('actorId', f.boss.id); return next(); };
    const mk = (mode, upstreamStatus) => { const a = new Hono(); a.route('', createEdgeAnalyticsRouter({ prisma: db, admin, scope: { companyId: f.company.id, outletId: f.centro.id }, mode, upstreamStatus })); return a; };
    const perm = await get(mk('PERMANENT', null), `/edge/analytics/overview?${P}&outletId=${f.norte.id}`); // the client cannot widen the outlet
    assert.equal(perm.status, 200, JSON.stringify(perm.body));
    assert.deepEqual([perm.body.data.current.salesTotal, perm.body.data.current.netTotal, perm.body.data.current.transactions], ['670.00', '380.00', 4]);
    assert.deepEqual([perm.body.data.scope.kind, perm.body.data.scope.pendingSync, perm.body.data.scope.partial, perm.body.data.scope.localOnly], ['EDGE_PERMANENT', 0, false, true]);
    if (process.env.F05A_EDGE_DUMP) (await import('node:fs')).writeFileSync(process.env.F05A_EDGE_DUMP, JSON.stringify(perm.body)); // real shape for the browser check
    assert.deepEqual([perm.body.data.cost.status, perm.body.data.cost.grossProfit], ['COMPLETE', '177.50']);
    const hyb = await get(mk('HYBRID', async () => ({ pendingEvents: 2, lastSuccessAt: '2026-12-05T00:00:00.000Z' })), `/edge/analytics/transactions?${P}`);
    assert.deepEqual([hyb.body.data.scope.kind, hyb.body.data.scope.pendingSync, hyb.body.data.scope.partial, hyb.body.data.total], ['EDGE_HYBRID', 2, true, 4]);
    assert.equal((await get(mk('PERMANENT', null), `/edge/analytics/transactions/${f.s3.order.id}`)).status, 404, 'another outlet is not reachable by id');
    assert.equal((await get(mk('PERMANENT', null), `/edge/analytics/transactions/${f.s1.order.id}`)).status, 200);
  });
});
