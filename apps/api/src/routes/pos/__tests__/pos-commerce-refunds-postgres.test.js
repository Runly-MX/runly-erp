// F02-E2: offline refunds consolidated into Commerce against REAL PostgreSQL carrying the real migrations
// (scripts/test-pos-commercial-postgres.mjs). Synthetic data only; the terminal double builds the Rust envelopes.
import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign as edSign } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Hono } from 'hono';
import { canonicalJson } from '@runly/local-identity';
import { createCatalogRouter } from '../../catalog/index.js';
import { createPosFolioService } from '../pos-folio-service.js';
import { createPosQuotaService } from '../pos-quota-service.js';
import { createPosCommerceImportService } from '../pos-commerce-import-service.js';
import { createPosCommerceReconciliationService } from '../pos-commerce-reconciliation-service.js';
import { createPosRefundQuoteService } from '../pos-refund-quote-service.js';
import { createTerminal } from '../__fixtures__/offline-terminal.js';

const url = process.env.RUNLY_COMMERCE_TEST_DATABASE_URL;
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) || new URL(url).pathname !== '/commerce_test')) throw new Error('Usa commerce_test local desechable.');
const raw = (pub) => pub.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64url');
const reseal = (op, edit) => {
  const { integrity: _i, ...body } = structuredClone(op.payload); edit(body);
  return { ...op, payload: { ...body, integrity: { alg: 'sha256-canonical-json/v1', payloadHash: createHash('sha256').update(canonicalJson(body)).digest('hex') } } };
};

/** Same refund under new ids and journal position, envelope and receipt re-sealed after `edit` (what a tampered terminal could send). */
let forged = 0;
const forge = (op, edit) => {
  const number = 30 + ++forged, folio = { ...op.payload.folio, number, text: `${op.payload.folio.series}-${String(number).padStart(8, '0')}` };
  const ids = { opId: randomUUID(), refundId: randomUUID(), folio };
  const { integrity: _r, ...rb } = structuredClone(op.attachments.receipt);
  rb.refundId = ids.refundId; rb.folio = folio; edit(rb);
  const rh = createHash('sha256').update(canonicalJson(rb)).digest('hex');
  const out = reseal({ ...op, opId: ids.opId, seq: 10_000 + forged }, (b) => { Object.assign(b, ids); edit(b); b.receiptHash = rh; });
  return { ...out, attachments: { receipt: { ...rb, integrity: { alg: 'sha256-canonical-json/v1', payloadHash: rh } } } };
};

describe('F02-E2 offline refunds on PostgreSQL', { skip: !url }, () => {
  let db; let n = 0;
  const key = () => `f02e2-${process.pid}-${Date.now()}-${++n}`;
  const instance = generateKeyPairSync('ed25519');
  const sign = async (m) => ({ kid: 'k1', sig: edSign(null, Buffer.from(m), instance.privateKey).toString('base64url') });
  before(() => { db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }); });
  after(async () => { await db?.$disconnect(); });
  const services = () => {
    const importer = createPosCommerceImportService({ prisma: db, sign, instanceId: async () => 'inst-test' });
    return { importer, recon: createPosCommerceReconciliationService({ prisma: db, importer }) };
  };

  async function tenant({ refunds = true } = {}) {
    const company = await db.company.create({ data: { id: randomUUID(), name: 'F02E2', slug: key() } });
    const actor = await db.userProfile.create({ data: { id: randomUUID(), authUserId: randomUUID(), displayName: 'Cajera', email: `${key()}@example.test` } });
    const boss = randomUUID();
    await db.posSettings.create({ data: { companyId: company.id, currency: 'MXN', defaultTaxRate: 16, pricesIncludeTax: false } });
    const outlet = await db.posOutlet.create({ data: { companyId: company.id, name: 'Centro', mode: 'RETAIL' } });
    const terminal = await db.posTerminal.create({ data: { companyId: company.id, outletId: outlet.id, name: 'Caja 1' } });
    await db.posPaymentMethod.create({ data: { companyId: company.id, name: 'Efectivo', code: 'cash', kind: 'CASH' } });
    const product = await db.catalogProduct.create({ data: { id: randomUUID(), companyId: company.id, name: 'Café', slug: 'cafe', price: 100, currency: 'MXN', barcode: key().slice(-12), trackStock: true, stock: 10, productType: 'SIMPLE' } });
    const free = await db.catalogProduct.create({ data: { id: randomUUID(), companyId: company.id, name: 'Servicio', slug: 'servicio', price: 50, currency: 'MXN', barcode: key().slice(-12), trackStock: false, stock: 0, productType: 'SIMPLE' } });
    if (!await db.catalogStockBalance.findFirst({ where: { productId: product.id, outletId: null } })) await db.catalogStockBalance.create({ data: { companyId: company.id, productId: product.id, outletId: null, scope: 'LEGACY_UNALLOCATED', quantity: 10 } });
    const app = new Hono();
    app.use('*', async (c, next) => { c.set('companyId', company.id); c.set('userId', actor.id); c.set('userContext', { isAdmin: true, permissionSet: new Set() }); return next(); });
    const pass = () => async (_c, next) => next();
    app.route('', createCatalogRouter({ prisma: db, requirePermission: pass, requireAnyPermission: pass }));
    const r = await app.request(`/catalog/products/${product.id}/stock-allocations`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key() }, body: JSON.stringify({ outletId: outlet.id, quantity: 10, reason: 'Asignación fixture' }) });
    assert.equal(r.status, 200);
    const keys = generateKeyPairSync('ed25519');
    const device = await db.offlineDevice.create({ data: { companyId: company.id, appId: 'runly.pos', label: 'Caja 1', publicKey: raw(keys.publicKey), provisionRequestId: randomUUID(), grantSerial: 1, policy: {}, users: [],
      capabilities: ['pos.sale.create', 'pos.session.open', ...(refunds ? ['pos.return.create'] : [])], branchId: outlet.id, terminalId: terminal.id, createdBy: actor.id } });
    const folios = createPosFolioService({ prisma: db });
    const s = await folios.createSeries({ companyId: company.id, outletId: outlet.id, terminalId: terminal.id, code: `R${String(++n).padStart(4, '0')}`, issuer: 'DEVICE' });
    const lease = await folios.grantLease({ companyId: company.id, seriesId: s.id, deviceId: device.id, size: 50, requestId: randomUUID() });
    await createPosQuotaService({ prisma: db }).assign({ companyId: company.id, actorId: actor.id, outletId: outlet.id, terminalId: terminal.id, productId: product.id, quantity: 6, requestId: randomUUID() });
    const term = createTerminal({ device, privateKey: keys.privateKey, companyId: company.id, outletId: outlet.id, terminalId: terminal.id, operatorId: actor.id, series: { seriesId: s.id, code: s.code }, lease });
    const line = (quantity = '1') => ({ productId: product.id, quantity, unitPrice: '33.33', taxRate: '16', sku: 'CAF-1', name: 'Café' });
    const service = (quantity = '1') => ({ productId: free.id, quantity, unitPrice: '50.00', taxRate: '0', tracked: false, sku: 'SRV-1', name: 'Servicio' });
    return { company, actor, boss, outlet, product, device, term, line, service };
  }
  const outletStock = async (f) => (await db.catalogStockBalance.findFirst({ where: { productId: f.product.id, outletId: f.outlet.id } })).quantity.toNumber();

  it('successive partial refunds consolidate once with exact amounts, own folios, REFUND_OUT, stock by disposition and the close', async () => {
    const f = await tenant();
    const { importer } = services();
    f.term.open('500.00');
    const sale = f.term.sale([f.line('3'), f.service('1')]);
    const r1 = f.term.refund(sale, [{ line: 0, qty: 1, disposition: 'RESALABLE' }], { approver: f.boss });
    const r2 = f.term.refund(sale, [{ line: 0, qty: 2, disposition: 'DAMAGED' }, { line: 1, qty: 1, disposition: 'NOT_RECEIVED' }], { approver: f.boss });
    f.term.close();
    const stockBefore = await outletStock(f);
    const acks = await importer.ingest(f.device, f.term.ops);
    assert.deepEqual(acks.map((a) => a.state), ['APPLIED', 'APPLIED', 'APPLIED', 'APPLIED', 'APPLIED'], acks.map((a) => `${a.reasonCode}: ${a.reason}`).join(' | '));
    const order = await db.posOrder.findUnique({ where: { id: sale.payload.saleId }, include: { lines: true, refunds: { include: { lines: true, payments: true } }, receipts: true } });
    assert.equal(order.status, 'REFUNDED'); assert.equal(order.refundAuthority, 'DEVICE');
    assert.equal(order.refundedAmount.toFixed(2), order.paidAmount.toFixed(2), 'two refunds return exactly what was paid');
    assert.equal(r1.payload.totals.totalAmount, '38.66'); // 33.33*3=99.99 + 16% = 115.99 over 3 units -> 38.66 first
    assert.ok(order.lines.every((l) => l.returnedQuantity.eq(l.quantity)));
    const rf = order.refunds.find((x) => x.id === r1.payload.refundId);
    assert.equal(rf.source, 'OFFLINE_DEVICE'); assert.equal(rf.folioText, r1.payload.folio.text); assert.equal(rf.authorizedById, f.boss); assert.equal(rf.reasonCode, 'DEFECT');
    assert.equal(rf.lines[0].disposition, 'RESALABLE'); assert.equal(rf.lines[0].stockRestored, true);
    assert.deepEqual(order.receipts.filter((x) => x.kind === 'REFUND').map((x) => x.folioText).sort(), [r1.payload.folio.text, r2.payload.folio.text].sort(), 'refund receipts keep the device folios');
    assert.equal(await outletStock(f), stockBefore - 3 + 1, 'the sale took 3; only the resalable unit returns to the outlet');
    assert.equal((await db.posTerminalStockQuota.findFirst({ where: { productId: f.product.id } })).consumed.toNumber(), 3, 'the device quota is never refilled by a return');
    const moves = await db.posCashMovement.findMany({ where: { sessionId: f.term.session.id, kind: 'REFUND_OUT' } });
    assert.equal(moves.length, 2);
    const session = await db.posSession.findUnique({ where: { id: f.term.session.id } });
    assert.equal(session.status, 'CLOSED'); assert.equal(session.expectedCashAmount.toFixed(2), '500.00', 'sale fully refunded: the drawer is back to its opening');
    // Lost reply: replay changes nothing.
    const again = await importer.ingest(f.device, f.term.ops);
    assert.deepEqual(again.map((a) => a.state), acks.map((a) => a.state));
    assert.equal(await db.posRefund.count({ where: { orderId: order.id } }), 2); assert.equal(await db.posCashMovement.count({ where: { sessionId: session.id, kind: 'REFUND_OUT' } }), 2);
  });

  it('out of order: refund before its sale waits, a later refund waits for the earlier one, release waits for its refunds', async () => {
    const f = await tenant();
    const { importer } = services();
    const open = f.term.open(), sale = f.term.sale([f.line('3')]);
    const r1 = f.term.refund(sale, [{ line: 0, qty: 1 }], { approver: f.boss }), r2 = f.term.refund(sale, [{ line: 0, qty: 1 }], { approver: f.boss });
    const rel = f.term.release(sale, { approver: f.boss });
    let acks = await importer.ingest(f.device, [rel, r2, r1]);
    assert.deepEqual(acks.map((a) => a.state), ['WAITING_DEPENDENCY', 'WAITING_DEPENDENCY', 'WAITING_DEPENDENCY']);
    acks = await importer.ingest(f.device, [open, sale]);
    assert.deepEqual(acks.map((a) => a.state), ['APPLIED', 'APPLIED']);
    const rows = await db.posCommerceInbox.findMany({ where: { deviceId: f.device.id }, orderBy: { seq: 'asc' } });
    assert.deepEqual(rows.map((r) => r.state), ['APPLIED', 'APPLIED', 'APPLIED', 'APPLIED', 'APPLIED']);
    const order = await db.posOrder.findUnique({ where: { id: sale.payload.saleId } });
    assert.equal(order.refundAuthority, 'CENTRAL'); assert.equal(order.refundAuthorityRef, `release:${rel.payload.releaseId}`);
    // After the release, a refund made by the device (e.g. a restored backup) is a conflict, never a second refund.
    const late = f.term.refund(sale, [{ line: 0, qty: 1 }], { approver: f.boss });
    const [a] = await importer.ingest(f.device, [late]);
    assert.equal(a.state, 'RECONCILE'); assert.equal(a.reasonCode, 'REFUND_AUTHORITY_CONFLICT');
    assert.equal(await db.posRefund.count({ where: { orderId: order.id } }), 2);
  });

  it('forged or inconsistent refunds never apply: amount, quantity, identity, folio, foreign authority', async () => {
    const f = await tenant(), g = await tenant({ refunds: false });
    const { importer } = services();
    f.term.open(); const sale = f.term.sale([f.line('2')]);
    await importer.ingest(f.device, f.term.ops);
    const genuine = f.term.refund(sale, [{ line: 0, qty: 1 }], { approver: f.boss });
    // Internally consistent (envelope + receipt re-sealed) but not what the sale allows: the instance recomputes.
    let [a] = await importer.ingest(f.device, [forge(genuine, (b) => { b.lines[0].amount = '40.00'; b.lines[0].netBase = (40 - Number(b.lines[0].taxAmount)).toFixed(2); b.totals.totalAmount = '40.00'; b.totals.netBase = b.lines[0].netBase; b.payments[0].amount = '40.00'; })]);
    assert.equal(a.state, 'RECONCILE'); assert.equal(a.reasonCode, 'REFUND_AMOUNT_MISMATCH');
    const edited = forge(genuine, () => {}); edited.payload.totals.totalAmount = '1.00';
    [a] = await importer.ingest(f.device, [edited]);
    assert.equal(a.state, 'REJECTED_INTEGRITY', 'edited after sealing');
    [a] = await importer.ingest(f.device, [forge(genuine, (b) => { if (b.operatorId) b.approvedBy = b.operatorId; })]);
    assert.equal(a.state, 'REJECTED_INTEGRITY', 'the cashier cannot authorize their own refund');
    [a] = await importer.ingest(f.device, [genuine]);
    assert.equal(a.state, 'APPLIED', `${a.reasonCode}: ${a.reason}`);
    const order = await db.posOrder.findUnique({ where: { id: sale.payload.saleId } });
    await assert.rejects(createPosRefundQuoteService({ prisma: db }).preview(f.company.id, order.id, { expectedVersion: order.version, lines: [] }), { code: 'REFUND_AUTHORITY_DEVICE' });
    // A copy that claims nothing was returned before (restored backup): exceeds what remains.
    [a] = await importer.ingest(f.device, [forge(genuine, () => {})]);
    assert.equal(a.state, 'RECONCILE'); assert.equal(a.reasonCode, 'REFUND_EXCEEDS_QUANTITY');
    const sameFolio = f.term.refund(sale, [{ line: 0, qty: 1 }], { approver: f.boss, folioNumber: sale.payload.folio.number });
    [a] = await importer.ingest(f.device, [sameFolio]);
    assert.equal(a.state, 'RECONCILE'); assert.equal(a.reasonCode, 'FOLIO_CONFLICT');
    [a] = await importer.ingest(f.device, [reseal(genuine, (b) => { b.attemptId = randomUUID(); })]);
    assert.equal(a.state, 'RECONCILE'); assert.equal(a.reasonCode, 'IDENTITY_CONFLICT');
    // A terminal without refund authority (no capability when it sold): its refund is a conflict.
    g.term.open(); const gs = g.term.sale([g.line('1')]);
    await importer.ingest(g.device, g.term.ops);
    assert.equal((await db.posOrder.findUnique({ where: { id: gs.payload.saleId } })).refundAuthority, null);
    [a] = await importer.ingest(g.device, [g.term.refund(gs, [{ line: 0, qty: 1 }], { approver: g.boss })]);
    assert.equal(a.state, 'RECONCILE'); assert.equal(a.reasonCode, 'REFUND_AUTHORITY_CONFLICT');
    // Company isolation: a terminal of company F naming a sale of company G never touches it.
    [a] = await importer.ingest(f.device, [f.term.refund(gs, [{ line: 0, qty: 1 }], { approver: f.boss })]);
    assert.notEqual(a.state, 'APPLIED', `${a.state}:${a.reasonCode}`);
    assert.equal((await db.posOrder.findUnique({ where: { id: gs.payload.saleId } })).refundedAmount.toFixed(2), '0.00');
    assert.equal(await db.posRefund.count({ where: { companyId: { in: [f.company.id, g.company.id] } } }), 1, 'only the genuine refund exists');
  });

  it('authority transfer is explicit: refused while the device is active or pending; a lost device transfers with accepted risk', async () => {
    const f = await tenant();
    const { importer, recon } = services();
    f.term.open(); const sale = f.term.sale([f.line('1')]);
    await importer.ingest(f.device, f.term.ops);
    const ask = (extra = {}) => recon.transferRefundAuthority({ companyId: f.company.id, actorId: f.actor.id, orderId: sale.payload.saleId, note: 'Caja robada, cliente en mostrador', ...extra });
    await assert.rejects(ask(), { code: 'DEVICE_ACTIVE' });
    await db.offlineDevice.update({ where: { id: f.device.id }, data: { status: 'REVOKED', revokedAt: new Date(), revocationKind: 'LOST' } });
    await assert.rejects(ask(), { code: 'RECOVERY_REQUIRED' });
    const done = await ask({ acceptUnrecovered: true });
    assert.equal(done.refundAuthority, 'CENTRAL');
    assert.ok(await db.auditLog.findFirst({ where: { companyId: f.company.id, action: 'pos.refund.authority.transfer' } }));
    // A refund the lost device made before being revoked shows up later: conflict for a person, no second refund.
    f.term.refund(sale, [{ line: 0, qty: 1 }], { approver: f.boss });
    const [a] = await importer.ingest(f.device, [f.term.ops.at(-1)], { channel: 'RECOVERY' });
    assert.equal(a.state, 'RECONCILE');
    assert.equal(await db.posRefund.count({ where: { orderId: sale.payload.saleId } }), 0);
  });
});
