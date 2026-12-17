// F05-C0 CP2-B: autonomous fractional sales consolidate exactly on REAL PostgreSQL (scripts/verify-f05c0-autonomous.mjs).
// Oracle: independent BigInt arithmetic in thousandths and cents. Synthetic data only. The terminal double builds the same
// envelopes the Rust runtime journals (the SQLite side is proven by apps/local-runtime/src-tauri/tests/fractional.rs).
import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign as edSign } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Hono } from 'hono';
import { createCatalogRouter } from '../../catalog/index.js';
import { createPosFolioService } from '../pos-folio-service.js';
import { createPosQuotaService, committedQuota } from '../pos-quota-service.js';
import { createPosCommerceImportService } from '../pos-commerce-import-service.js';
import { createTerminal } from '../__fixtures__/offline-terminal.js';

const url = process.env.RUNLY_COMMERCE_TEST_DATABASE_URL;
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) || new URL(url).pathname !== '/commerce_test')) throw new Error('Usa commerce_test local desechable.');
const raw = (pub) => pub.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64url');
// Independent oracle: thousandths and cents as BigInt, half-up money.
const milli = (t) => { const [w, f = ''] = t.split('.'); return BigInt(w) * 1000n + BigInt(f.padEnd(3, '0')); };
const cents = (priceCents, q) => { const n = priceCents * milli(q); return (n + 500n) / 1000n; };
const money = (c) => `${c / 100n}.${String(c % 100n).padStart(2, '0')}`;

describe('F05-C0 autonomous fractional sales on PostgreSQL', { skip: !url }, () => {
  let db, peer; let n = 0;
  const key = () => `f05c0-${process.pid}-${Date.now()}-${++n}`;
  const instance = generateKeyPairSync('ed25519');
  const sign = async (m) => ({ kid: 'k1', sig: edSign(null, Buffer.from(m), instance.privateKey).toString('base64url') });
  before(() => { db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }); peer = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }); });
  after(async () => { await db?.$disconnect(); await peer?.$disconnect(); });
  const importer = (p = db) => createPosCommerceImportService({ prisma: p, sign, instanceId: async () => 'inst-test' });

  /** One company, one outlet, a kilogram product (25 kg at $89.90) and `terminals` autonomous terminals with their own quota. */
  async function tenant({ quotas = ['5'], stock = 25, unit = 'KG', min = '0.005', step = '0.005' } = {}) {
    const company = await db.company.create({ data: { id: randomUUID(), name: 'F05C0', slug: key() } });
    const actor = await db.userProfile.create({ data: { id: randomUUID(), authUserId: randomUUID(), displayName: 'Cajera', email: `${key()}@example.test` } });
    await db.posSettings.create({ data: { companyId: company.id, currency: 'MXN', defaultTaxRate: 0, pricesIncludeTax: false } });
    const outlet = await db.posOutlet.create({ data: { companyId: company.id, name: 'Centro', mode: 'RETAIL' } });
    await db.posPaymentMethod.create({ data: { companyId: company.id, name: 'Efectivo', code: 'cash', kind: 'CASH' } });
    const product = await db.catalogProduct.create({ data: { id: randomUUID(), companyId: company.id, name: 'Granel', slug: 'granel', price: 89.9, currency: 'MXN', barcode: key().slice(-12), trackStock: true, stock, productType: 'SIMPLE', quantityUnit: unit, quantityMin: min, quantityStep: step } });
    if (!await db.catalogStockBalance.findFirst({ where: { productId: product.id, outletId: null } })) await db.catalogStockBalance.create({ data: { companyId: company.id, productId: product.id, outletId: null, scope: 'LEGACY_UNALLOCATED', quantity: stock } });
    const app = new Hono();
    app.use('*', async (c, next) => { c.set('companyId', company.id); c.set('userId', actor.id); c.set('userContext', { isAdmin: true, permissionSet: new Set() }); return next(); });
    const pass = () => async (_c, next) => next();
    app.route('', createCatalogRouter({ prisma: db, requirePermission: pass, requireAnyPermission: pass }));
    const r = await app.request(`/catalog/products/${product.id}/stock-allocations`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key() }, body: JSON.stringify({ outletId: outlet.id, quantity: String(stock), reason: 'Entrada fixture' }) });
    assert.equal(r.status, 200, await r.clone().text());
    const folios = createPosFolioService({ prisma: db });
    const terms = [];
    for (const [i, q] of quotas.entries()) {
      const terminal = await db.posTerminal.create({ data: { companyId: company.id, outletId: outlet.id, name: `Caja ${i + 1}` } });
      const keys = generateKeyPairSync('ed25519');
      const device = await db.offlineDevice.create({ data: { companyId: company.id, appId: 'runly.pos', label: `Caja ${i + 1}`, publicKey: raw(keys.publicKey), provisionRequestId: randomUUID(), grantSerial: 1, policy: {}, users: [], capabilities: ['pos.sale.create', 'pos.session.open'], branchId: outlet.id, terminalId: terminal.id, createdBy: actor.id } });
      const series = await folios.createSeries({ companyId: company.id, outletId: outlet.id, terminalId: terminal.id, code: `K${String(++n).padStart(4, '0')}`, issuer: 'DEVICE' });
      const lease = await folios.grantLease({ companyId: company.id, seriesId: series.id, deviceId: device.id, size: 400, requestId: randomUUID() });
      if (q) await createPosQuotaService({ prisma: db }).assign({ companyId: company.id, actorId: actor.id, outletId: outlet.id, terminalId: terminal.id, productId: product.id, quantity: q, requestId: randomUUID() });
      const term = createTerminal({ device, privateKey: keys.privateKey, companyId: company.id, outletId: outlet.id, terminalId: terminal.id, operatorId: actor.id, series: { seriesId: series.id, code: series.code }, lease });
      term.open('500.00');
      terms.push({ device, terminal, term });
    }
    const line = (quantity) => ({ productId: product.id, quantity, unitPrice: '89.90', taxRate: '0', sku: 'GRA-1', name: 'Granel' });
    return { company, actor, outlet, product, terms, line };
  }
  const balance = async (f) => (await db.catalogStockBalance.findFirst({ where: { productId: f.product.id, outletId: f.outlet.id } })).quantity.toString();
  const quotaOf = (f, i = 0) => db.posTerminalStockQuota.findFirst({ where: { terminalId: f.terms[i].terminal.id, productId: f.product.id } });

  it('0.850 kg sold offline: $76.42, quota 4.150 left, stock 24.150, one payment, one sale, one folio, replays add nothing', async () => {
    const f = await tenant({ quotas: ['5'] });
    const t = f.terms[0];
    t.term.sale([f.line('0.850')], { exact: true, tendered: '100.00' });
    assert.equal(money(cents(8990n, '0.850')), '76.42', 'oracle');
    const before = await balance(f);
    assert.equal(before, '25');
    const sale = t.term.ops.at(-1);
    const acks = await importer().ingest(t.device, t.term.ops);
    assert.deepEqual(acks.map((a) => a.state), ['APPLIED', 'APPLIED'], JSON.stringify(acks));
    const order = await db.posOrder.findFirst({ where: { companyId: f.company.id }, include: { lines: true, payments: true, receipts: true } });
    assert.equal(order.totalAmount.toFixed(2), '76.42');
    assert.equal(order.payments[0].amount.toFixed(2), '76.42'); assert.equal(order.payments[0].changeAmount.toFixed(2), '23.58');
    assert.equal(order.lines[0].quantity.toString(), '0.85'); assert.equal(order.lines[0].quantityUnit, 'KG');
    assert.equal(order.receipts[0].folioText, sale.payload.folio.text);
    const q = await quotaOf(f);
    assert.equal(`${q.assigned}/${q.consumed}`, '5/0.85');
    assert.equal(q.assigned.minus(q.consumed).toString(), '4.15', 'quota remaining');
    assert.equal(await balance(f), '24.15', 'total commercial stock after consolidation');
    const tx = db;
    assert.equal((await committedQuota(tx, f.company.id, f.outlet.id, f.product.id, null)).toString(), '4.15', 'delegated stock still committed');
    const free = new (await import('@prisma/client')).Prisma.Decimal(await balance(f)).minus(await committedQuota(tx, f.company.id, f.outlet.id, f.product.id, null));
    assert.equal(free.toString(), '20', 'free central stock = total - delegated');
    // A lost reply: the same batch again, also concurrently from another connection. Nothing is applied twice.
    const [again, other] = await Promise.all([importer().ingest(t.device, t.term.ops), importer(peer).ingest(t.device, t.term.ops)]);
    assert.deepEqual(again.map((a) => a.state), ['APPLIED', 'APPLIED']); assert.deepEqual(other.map((a) => a.centralRef), acks.map((a) => a.centralRef));
    assert.equal(await db.posOrder.count({ where: { companyId: f.company.id } }), 1);
    assert.equal(await db.posPayment.count({ where: { companyId: f.company.id } }), 1);
    assert.equal(await db.posReceipt.count({ where: { companyId: f.company.id } }), 1);
    assert.equal(await db.catalogStockMovement.count({ where: { companyId: f.company.id, sourceType: 'POS_SALE' } }), 1);
    assert.equal(await db.posTerminalStockQuotaEvent.count({ where: { quotaId: q.id, kind: 'CONSUMED' } }), 1);
    assert.equal((await quotaOf(f)).consumed.toString(), '0.85'); assert.equal(await balance(f), '24.15');
  });

  it('a terminal that never declared the exact contract cannot apply a measured sale; nothing moves', async () => {
    const f = await tenant({ quotas: ['5'] });
    const t = f.terms[0];
    t.term.sale([f.line('0.850')], { tendered: '100.00' }); // no quantityContract in the signed operation
    const acks = await importer().ingest(t.device, t.term.ops);
    assert.equal(acks[1].state, 'RECONCILE'); assert.equal(acks[1].reasonCode, 'UNIT_NOT_SUPPORTED_OFFLINE');
    assert.equal(await db.posOrder.count({ where: { companyId: f.company.id } }), 0);
    assert.equal(await balance(f), '25'); assert.equal((await quotaOf(f)).consumed.toString(), '0');
  });

  it('quantity rules hold at consolidation: below the minimum or off the step is refused without effects', async () => {
    const f = await tenant({ quotas: ['5'] });
    const t = f.terms[0];
    t.term.sale([f.line('0.003')], { exact: true, tendered: '100.00' });
    const acks = await importer().ingest(t.device, t.term.ops);
    assert.equal(acks[1].state, 'RECONCILE'); assert.equal(acks[1].reasonCode, 'QUANTITY_RULE');
    assert.equal(await db.posOrder.count({ where: { companyId: f.company.id } }), 0); assert.equal(await balance(f), '25');
  });

  it('quotas are exact: strings with up to 3 decimals, piece items stay whole, a device without the contract never sees them', async () => {
    const f = await tenant({ quotas: ['5'] });
    const quotas = createPosQuotaService({ prisma: db });
    const args = { companyId: f.company.id, actorId: f.actor.id, outletId: f.outlet.id, terminalId: f.terms[0].terminal.id, productId: f.product.id };
    for (const bad of ['0.8555', '0', '-1', '1e3', ' 1', 0.1 + 0.2]) await assert.rejects(quotas.assign({ ...args, quantity: bad, requestId: randomUUID() }), (e) => e.status === 400, String(bad));
    await quotas.assign({ ...args, quantity: '0.250', requestId: randomUUID() });
    assert.equal((await quotaOf(f)).assigned.toString(), '5.25');
    await assert.rejects(quotas.assign({ ...args, quantity: '30', requestId: randomUUID() }), (e) => e.code === 'INSUFFICIENT_STOCK');
    const q = await quotaOf(f);
    await quotas.giveBack({ companyId: f.company.id, actorId: f.actor.id, quotaId: q.id, quantity: '1.250', requestId: randomUUID(), attestUnused: true });
    assert.equal((await quotaOf(f)).assigned.toString(), '4');
    const exact = await quotas.forDevice({ companyId: f.company.id, terminalId: f.terms[0].terminal.id, exact: true });
    const old = await quotas.forDevice({ companyId: f.company.id, terminalId: f.terms[0].terminal.id });
    assert.equal(exact[0].assigned, '4'); assert.deepEqual(old, []);
    // A piece product keeps whole units.
    const piece = await tenant({ quotas: [null], unit: 'PIECE', min: '1', step: '1', stock: 10 });
    await assert.rejects(createPosQuotaService({ prisma: db }).assign({ companyId: piece.company.id, actorId: piece.actor.id, outletId: piece.outlet.id, terminalId: piece.terms[0].terminal.id, productId: piece.product.id, quantity: '1.5', requestId: randomUUID() }), (e) => e.status === 400);
    await createPosQuotaService({ prisma: db }).assign({ companyId: piece.company.id, actorId: piece.actor.id, outletId: piece.outlet.id, terminalId: piece.terms[0].terminal.id, productId: piece.product.id, quantity: 4, requestId: randomUUID() });
    const asOld = await createPosQuotaService({ prisma: db }).forDevice({ companyId: piece.company.id, terminalId: piece.terms[0].terminal.id });
    assert.equal(asOld[0].assigned, '4', 'piece quotas keep the integer text older runtimes parse');
  });

  it('two terminals with independent quotas exhaust them exactly; the next gram is reconciled, never sold', async () => {
    const f = await tenant({ quotas: ['2', '1.500'] });
    const [a, b] = f.terms;
    a.term.sale([f.line('2.000')], { exact: true, tendered: '200.00' });
    b.term.sale([f.line('1.500')], { exact: true, tendered: '200.00' });
    a.term.sale([f.line('0.005')], { exact: true, tendered: '10.00' });
    const ackA = await importer().ingest(a.device, a.term.ops);
    const ackB = await importer().ingest(b.device, b.term.ops);
    assert.deepEqual(ackA.map((x) => x.state), ['APPLIED', 'APPLIED', 'RECONCILE'], JSON.stringify(ackA)); assert.equal(ackA[2].reasonCode, 'QUOTA_EXCEEDED');
    assert.deepEqual(ackB.map((x) => x.state), ['APPLIED', 'APPLIED']);
    assert.equal(money(cents(8990n, '2.000')), '179.80'); assert.equal(money(cents(8990n, '1.500')), '134.85');
    const totals = (await db.posOrder.findMany({ where: { companyId: f.company.id }, orderBy: { totalAmount: 'asc' } })).map((o) => o.totalAmount.toFixed(2));
    assert.deepEqual(totals, ['134.85', '179.80']);
    assert.equal((await quotaOf(f, 0)).consumed.toString(), '2'); assert.equal((await quotaOf(f, 1)).consumed.toString(), '1.5');
    assert.equal(await balance(f), '21.5', '25 - 2 - 1.5');
  });

  it('sixty tiny sales of 0.005 kg add up to exactly 0.300 kg with no drift', async () => {
    const f = await tenant({ quotas: ['1'] });
    const t = f.terms[0];
    for (let i = 0; i < 60; i++) t.term.sale([f.line('0.005')], { exact: true, tendered: '10.00' });
    const acks = await importer().ingest(t.device, t.term.ops);
    assert.ok(acks.every((a) => a.state === 'APPLIED'));
    assert.equal((await quotaOf(f)).consumed.toString(), '0.3'); assert.equal(await balance(f), '24.7');
    assert.equal(await db.catalogStockMovement.count({ where: { companyId: f.company.id, sourceType: 'POS_SALE' } }), 60);
  });
});
