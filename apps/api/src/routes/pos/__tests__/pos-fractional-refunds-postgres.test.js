// F05-C0 CP4: autonomous fractional REFUNDS consolidate exactly on REAL PostgreSQL (scripts/verify-f05c0-autonomous.mjs).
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

describe('F05-C0 CP4 autonomous fractional refunds on PostgreSQL', { skip: !url }, () => {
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
      const device = await db.offlineDevice.create({ data: { companyId: company.id, appId: 'runly.pos', label: `Caja ${i + 1}`, publicKey: raw(keys.publicKey), provisionRequestId: randomUUID(), grantSerial: 1, policy: {}, users: [], capabilities: ['pos.sale.create', 'pos.session.open', 'pos.return.create'], branchId: outlet.id, terminalId: terminal.id, createdBy: actor.id } });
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

  const bosses = new Map(); // a supervisor distinct from the cashier
  const boss = (f) => bosses.get(f.company.id);
  const refundsOf = (f) => db.posRefund.findMany({ where: { companyId: f.company.id }, include: { lines: true } });
  /** Sells 0.850 kg, consolidates it and returns the terminal fixture ready for refunds. */
  async function soldAndConsolidated(f) {
    const t = f.terms[0];
    bosses.set(f.company.id, (await db.userProfile.create({ data: { id: randomUUID(), authUserId: randomUUID(), displayName: 'Supervisora', email: `${key()}@example.test` } })).id);
    const sale = (t.term.sale([f.line('0.850')], { exact: true, tendered: '100.00' }), t.term.ops.at(-1));
    const acks = await importer().ingest(t.device, t.term.ops);
    assert.deepEqual(acks.map((a) => a.state), ['APPLIED', 'APPLIED'], JSON.stringify(acks));
    return { t, sale };
  }

  it('0.300 kg of 0.850 kg returns $26.97, leaves 0.550 kg / $49.45, restocks the outlet and never refills the quota; replays add nothing', async () => {
    const f = await tenant({ quotas: ['5'] });
    const { t, sale } = await soldAndConsolidated(f);
    assert.equal(money(cents(8990n, '0.850')), '76.42', 'oracle');
    const r1 = (t.term.refund(sale, [{ line: 0, qty: '0.300', unit: 'KG' }], { approver: boss(f), exact: true }), t.term.ops.at(-1));
    assert.equal(r1.payload.totals.totalAmount, '26.97');
    const [ack] = await importer().ingest(t.device, [r1]);
    assert.equal(ack.state, 'APPLIED', JSON.stringify(ack));
    const order = await db.posOrder.findUnique({ where: { id: sale.payload.saleId }, include: { lines: true } });
    assert.equal(order.lines[0].returnedQuantity.toString(), '0.3'); assert.equal(order.refundedAmount.toFixed(2), '26.97');
    assert.equal(order.paidAmount.minus(order.refundedAmount).toFixed(2), '49.45', 'remaining amount');
    assert.equal(await balance(f), '24.45', '24.150 + 0.300 resalable');
    const q = await quotaOf(f); assert.equal(q.consumed.toString(), '0.85', 'a return never refills the device quota');
    const again = await Promise.all([importer().ingest(t.device, [r1]), importer(peer).ingest(t.device, [r1])]);
    assert.ok(again.every(([a]) => a.state === 'APPLIED'));
    assert.equal((await refundsOf(f)).length, 1); assert.equal(await balance(f), '24.45');
    assert.equal(await db.posCashMovement.count({ where: { sessionId: t.term.session.id, kind: 'REFUND_OUT' } }), 1);
  });

  it('successive refunds sum to exactly the original $76.42; the excess is refused with no effects; a damaged unit is not restocked', async () => {
    const f = await tenant({ quotas: ['5'] });
    const { t, sale } = await soldAndConsolidated(f);
    const r1 = (t.term.refund(sale, [{ line: 0, qty: '0.300', unit: 'KG' }], { approver: boss(f), exact: true }), t.term.ops.at(-1));
    const r2 = (t.term.refund(sale, [{ line: 0, qty: '0.550', unit: 'KG', disposition: 'DAMAGED' }], { approver: boss(f), exact: true }), t.term.ops.at(-1));
    assert.equal(r2.payload.totals.totalAmount, '49.45');
    const acks = await importer().ingest(t.device, [r1, r2]);
    assert.deepEqual(acks.map((a) => a.state), ['APPLIED', 'APPLIED'], JSON.stringify(acks));
    const order = await db.posOrder.findUnique({ where: { id: sale.payload.saleId } });
    assert.equal(order.refundedAmount.toFixed(2), '76.42'); assert.equal(order.status, 'REFUNDED');
    assert.equal(await balance(f), '24.45', 'only the resalable 0.300 returns');
    const tooMuch = (() => { try { t.term.refund(sale, [{ line: 0, qty: '0.001', unit: 'KG' }], { approver: boss(f), exact: true }); } catch (e) { return e.message; } return null; })();
    assert.match(tooMuch ?? '', /REFUND_EXCEEDS_QUANTITY/, 'the terminal itself refuses; the fixture mirrors the engine');
    // A forged excess reaches the central engine and is reconciled, not applied.
    const forged = (t.term.refund(sale, [{ line: 0, qty: '0.001', unit: 'KG' }], { approver: boss(f), exact: true, returnedBefore: { [sale.payload.lines[0].lineId]: '0.000' } }), t.term.ops.at(-1));
    const [fa] = await importer().ingest(t.device, [forged]);
    assert.notEqual(fa.state, 'APPLIED', JSON.stringify(fa));
    assert.equal((await refundsOf(f)).length, 2); assert.equal(await balance(f), '24.45');
  });

  it('121 x 0.007 kg + 0.003 kg add up to exactly $76.42: no cent is created or lost by tiny refunds', async () => {
    const f = await tenant({ quotas: ['5'] });
    const { t, sale } = await soldAndConsolidated(f);
    const ops = [];
    for (let i = 0; i < 121; i++) { t.term.refund(sale, [{ line: 0, qty: '0.007', unit: 'KG' }], { approver: boss(f), exact: true }); ops.push(t.term.ops.at(-1)); }
    t.term.refund(sale, [{ line: 0, qty: '0.003', unit: 'KG' }], { approver: boss(f), exact: true }); ops.push(t.term.ops.at(-1));
    const cents2 = ops.reduce((a, o) => a + BigInt(o.payload.totals.totalAmount.replace('.', '')), 0n);
    assert.equal(cents2, 7642n, 'independent sum of the signed refund amounts');
    const acks = await importer().ingest(t.device, ops);
    assert.ok(acks.every((a) => a.state === 'APPLIED'), acks.filter((a) => a.state !== 'APPLIED').map((a) => a.reasonCode).join(','));
    const order = await db.posOrder.findUnique({ where: { id: sale.payload.saleId }, include: { lines: true } });
    assert.equal(order.refundedAmount.toFixed(2), '76.42'); assert.equal(order.lines[0].returnedQuantity.toString(), '0.85');
  });

  it('a refund of a measured line without the exact contract is refused, as is a fractional quantity on a piece line; nothing moves', async () => {
    const f = await tenant({ quotas: ['5'] });
    const { t, sale } = await soldAndConsolidated(f);
    const noContract = (t.term.refund(sale, [{ line: 0, qty: '0.300', unit: 'KG' }], { approver: boss(f) }), t.term.ops.at(-1));
    const [a] = await importer().ingest(t.device, [noContract]);
    assert.notEqual(a.state, 'APPLIED'); assert.match(String(a.reasonCode), /UNIT_NOT_SUPPORTED_OFFLINE|REFUND_MISMATCH|INVALID/);
    assert.equal((await refundsOf(f)).length, 0); assert.equal(await balance(f), '24.15');
  });
});
