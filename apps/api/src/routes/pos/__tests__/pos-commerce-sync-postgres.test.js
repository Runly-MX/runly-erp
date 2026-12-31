// F02-E: offline terminal consolidation, reconciliation and revoked-device recovery against REAL PostgreSQL carrying the
// real migrations (scripts/test-pos-commercial-postgres.mjs). Synthetic data only. The terminal double builds the same
// envelopes the Rust runtime journals (apps/api/src/routes/pos/__fixtures__/offline-terminal.js).
import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign as edSign, verify as edVerify, createPublicKey } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Hono } from 'hono';
import { createCatalogRouter } from '../../catalog/index.js';
import { createPosFolioService } from '../pos-folio-service.js';
import { createPosQuotaService } from '../pos-quota-service.js';
import { createPosCommerceImportService, ackMessage } from '../pos-commerce-import-service.js';
import { createPosCommerceReconciliationService } from '../pos-commerce-reconciliation-service.js';
import { createPosCommerceRecoveryService } from '../pos-commerce-recovery-service.js';
import { encodeSigned, canonicalJson } from '@runly/local-identity';
import { createTerminal } from '../__fixtures__/offline-terminal.js';
import { createPosQuoteService } from '../pos-quote-service.js';
import { createPosAnalyticsService } from '../pos-analytics-service.js';
import { toLocalIso } from '@runly/core';

const url = process.env.RUNLY_COMMERCE_TEST_DATABASE_URL;
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) || new URL(url).pathname !== '/commerce_test')) throw new Error('Usa commerce_test local desechable.');
const ED_SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const raw = (pub) => pub.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64url');

describe('F02-E commercial synchronization on PostgreSQL', { skip: !url }, () => {
  let db, peer; let n = 0;
  const key = () => `f02e-${process.pid}-${Date.now()}-${++n}`;
  const instance = generateKeyPairSync('ed25519');
  const instancePub = raw(instance.publicKey);
  const sign = async (m) => ({ kid: 'k1', sig: edSign(null, Buffer.from(m), instance.privateKey).toString('base64url') });
  const signToken = (claims) => encodeSigned({ ...claims, iss: { instanceId: 'inst-test', kid: 'k1' }, instanceId: 'inst-test' }, async (d) => new Uint8Array(edSign(null, Buffer.from(d), instance.privateKey)));
  before(() => {
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url })}); peer = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  });
  after(async () => { await db?.$disconnect(); await peer?.$disconnect(); });
  const services = (p = db) => {
    const importer = createPosCommerceImportService({ prisma: p, sign, instanceId: async () => 'inst-test' });
    return { importer, recon: createPosCommerceReconciliationService({ prisma: p, importer }), recovery: createPosCommerceRecoveryService({ prisma: p, devices: { signToken }, importer }) };
  };
  const verifyAck = (device, a) => edVerify(null, Buffer.from(ackMessage({ ...a, instanceId: 'inst-test', deviceId: device.id })), createPublicKey({ key: Buffer.concat([ED_SPKI, Buffer.from(instancePub, 'base64url')]), format: 'der', type: 'spki' }), Buffer.from(a.sig, 'base64url'));

  async function tenant({ stock = 10, quota = 5, code = null } = {}) {
    const company = await db.company.create({ data: { id: randomUUID(), name: 'F02E', slug: key() } });
    const actor = await db.userProfile.create({ data: { id: randomUUID(), authUserId: randomUUID(), displayName: 'Cajera', email: `${key()}@example.test` } });
    await db.posSettings.create({ data: { companyId: company.id, currency: 'MXN', defaultTaxRate: 16, pricesIncludeTax: false } });
    const outlet = await db.posOutlet.create({ data: { companyId: company.id, name: 'Centro', mode: 'RETAIL' } });
    const terminal = await db.posTerminal.create({ data: { companyId: company.id, outletId: outlet.id, name: 'Caja 1' } });
    await db.posPaymentMethod.create({ data: { companyId: company.id, name: 'Efectivo', code: 'cash', kind: 'CASH' } });
    const product = await db.catalogProduct.create({ data: { id: randomUUID(), companyId: company.id, name: 'Café', slug: 'cafe', price: 100, currency: 'MXN', barcode: key().slice(-12), trackStock: true, stock, productType: 'SIMPLE' } });
    const free = await db.catalogProduct.create({ data: { id: randomUUID(), companyId: company.id, name: 'Servicio', slug: 'servicio', price: 50, currency: 'MXN', barcode: key().slice(-12), trackStock: false, stock: 0, productType: 'SIMPLE' } });
    if (!await db.catalogStockBalance.findFirst({ where: { productId: product.id, outletId: null } })) await db.catalogStockBalance.create({ data: { companyId: company.id, productId: product.id, outletId: null, scope: 'LEGACY_UNALLOCATED', quantity: stock } });
    const app = new Hono();
    app.use('*', async (c, next) => { c.set('companyId', company.id); c.set('userId', actor.id); c.set('userContext', { isAdmin: true, permissionSet: new Set() }); return next(); });
    const pass = () => async (_c, next) => next();
    app.route('', createCatalogRouter({ prisma: db, requirePermission: pass, requireAnyPermission: pass }));
    const r = await app.request(`/catalog/products/${product.id}/stock-allocations`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key() }, body: JSON.stringify({ outletId: outlet.id, quantity: stock, reason: 'Asignación fixture' }) });
    assert.equal(r.status, 200);
    const keys = generateKeyPairSync('ed25519');
    const device = await db.offlineDevice.create({ data: { companyId: company.id, appId: 'runly.pos', label: 'Caja 1', publicKey: raw(keys.publicKey), provisionRequestId: randomUUID(), grantSerial: 1, policy: {}, users: [],
      capabilities: ['pos.sale.create', 'pos.session.open'], branchId: outlet.id, terminalId: terminal.id, createdBy: actor.id } });
    const folios = createPosFolioService({ prisma: db });
    const s = await folios.createSeries({ companyId: company.id, outletId: outlet.id, terminalId: terminal.id, code: code ?? `T${String(++n).padStart(4, '0')}`, issuer: 'DEVICE' });
    const lease = await folios.grantLease({ companyId: company.id, seriesId: s.id, deviceId: device.id, size: 50, requestId: randomUUID() });
    if (quota) await createPosQuotaService({ prisma: db }).assign({ companyId: company.id, actorId: actor.id, outletId: outlet.id, terminalId: terminal.id, productId: product.id, quantity: quota, requestId: randomUUID() });
    const term = createTerminal({ device, privateKey: keys.privateKey, companyId: company.id, outletId: outlet.id, terminalId: terminal.id, operatorId: actor.id, series: { seriesId: s.id, code: s.code }, lease });
    const line = (quantity = '1', extra = {}) => ({ productId: product.id, quantity, unitPrice: '100.00', taxRate: '16', sku: 'CAF-1', name: 'Café', ...extra });
    const service = (quantity = '1') => ({ productId: free.id, quantity, unitPrice: '50.00', taxRate: '0', tracked: false, sku: 'SRV-1', name: 'Servicio' });
    return { company, actor, outlet, terminal, product, free, device, keys, term, line, service, series: s, lease };
  }
  const outlet = async (f) => (await db.catalogStockBalance.findFirst({ where: { productId: f.product.id, outletId: f.outlet.id } })).quantity.toNumber();
  const quotaOf = (f) => db.posTerminalStockQuota.findFirst({ where: { terminalId: f.terminal.id, productId: f.product.id } });

  it('a full offline day (open, sales, movements, close) consolidates once; a lost reply replays without duplicates', async () => {
    const f = await tenant();
    const { importer } = services();
    f.term.open('500.00');
    f.term.sale([f.line('2')], { tendered: '300.00' });
    f.term.sale([f.line('1'), f.service('1')]);
    f.term.movement('IN', '100.00', 'Cambio');
    f.term.movement('OUT', '50.00', 'Retiro parcial');
    f.term.movement('CORRECTION_IN', '1.00', 'Ajuste de conteo');
    f.term.close();
    const before = await outlet(f);
    const acks = await importer.ingest(f.device, f.term.ops);
    assert.deepEqual(acks.map((a) => a.state), ['APPLIED', 'APPLIED', 'APPLIED', 'APPLIED', 'APPLIED', 'APPLIED', 'APPLIED']);
    assert.ok(acks.every((a) => verifyAck(f.device, a)), 'every ack verifies against the instance key');
    const orders = await db.posOrder.findMany({ where: { companyId: f.company.id }, include: { payments: true, lines: true, receipts: true }, orderBy: { orderNumber: 'asc' } });
    assert.equal(orders.length, 2);
    assert.equal(orders[0].totalAmount.toFixed(2), '232.00'); assert.equal(orders[0].payments[0].amount.toFixed(2), '232.00');
    assert.equal(orders[0].payments[0].tenderedAmount.toFixed(2), '300.00'); assert.equal(orders[0].payments[0].changeAmount.toFixed(2), '68.00');
    assert.equal(orders[0].source, 'OFFLINE_DEVICE'); assert.equal(orders[0].deviceId, f.device.id);
    assert.equal(orders[0].paidAt.getTime(), f.term.ops[1].payload.localAt, 'original sale time kept'); assert.ok(orders[0].importedAt >= orders[0].paidAt);
    assert.equal(orders[0].receipts[0].folioText, f.term.ops[1].payload.folio.text, 'the folio the device printed, never renumbered');
    assert.equal(orders[1].receipts[0].payload.document.totals.totalAmount, '166.00');
    const quota = await quotaOf(f);
    assert.equal(quota.consumed.toNumber(), 3, 'quota consumption recorded once');
    assert.equal(await outlet(f), before - 3, 'stock leaves the outlet once');
    const session = await db.posSession.findUnique({ where: { id: f.term.session.id } });
    assert.equal(session.status, 'CLOSED'); assert.equal(session.expectedCashAmount.toFixed(2), '949.00'); assert.equal(session.differenceAmount.toFixed(2), '0.00');
    assert.equal(await db.posCashMovement.count({ where: { sessionId: session.id } }), 3, 'only manual movements; opening and sales are not double counted');
    // Lost reply: the same batch again, and concurrently from another connection.
    const [again, other] = await Promise.all([services().importer.ingest(f.device, f.term.ops), services(peer).importer.ingest(f.device, f.term.ops)]);
    assert.deepEqual(again.map((a) => a.state), acks.map((a) => a.state)); assert.deepEqual(other.map((a) => a.centralRef), acks.map((a) => a.centralRef));
    assert.equal(await db.posOrder.count({ where: { companyId: f.company.id } }), 2);
    assert.equal(await db.posPayment.count({ where: { companyId: f.company.id } }), 2);
    assert.equal(await db.posReceipt.count({ where: { companyId: f.company.id } }), 2);
    assert.equal((await quotaOf(f)).consumed.toNumber(), 3); assert.equal(await outlet(f), before - 3);
    assert.equal(await db.catalogStockMovement.count({ where: { companyId: f.company.id, sourceType: 'POS_SALE' } }), 2, 'one ledger movement per tracked line');
  });

  it('a register sale charged from a quote keeps the quoted price, converts the quote once and refuses another use or a changed line', async () => {
    const f = await tenant({ quota: 10 });
    const { importer } = services();
    const quotes = createPosQuoteService({ prisma: db, recovery: null });
    const q = await quotes.create(f.company.id, f.actor.id, { outletId: f.outlet.id, lines: [{ productId: f.product.id, quantity: 2 }] });
    await db.catalogProduct.update({ where: { id: f.product.id }, data: { price: 120 } }); // the price rises after the quote
    const pinned = (quote, unitPrice = quote.lines[0].unitPrice) => ({ ...f.line('2'), unitPrice, pricing: { pinned: 'quote', quoteId: quote.id }, ruleDiscount: quote.lines[0].discountAmount, discount: quote.lines[0].discountAmount });
    f.term.open('500.00');
    const sold = f.term.sale([pinned(q), f.service('1')], { quote: q.id });
    f.term.sale([pinned(q)], { quote: q.id });
    const q2 = await quotes.create(f.company.id, f.actor.id, { outletId: f.outlet.id, lines: [{ productId: f.product.id, quantity: 2 }] });
    f.term.sale([pinned(q2, '99.00')], { quote: q2.id });
    const acks = await importer.ingest(f.device, f.term.ops);
    assert.deepEqual(acks.map((a) => [a.state, a.reasonCode ?? null]), [['APPLIED', null], ['APPLIED', null], ['RECONCILE', 'QUOTE_ALREADY_USED'], ['RECONCILE', 'QUOTE_MISMATCH']]);
    const order = await db.posOrder.findUnique({ where: { id: sold.payload.saleId }, include: { lines: true } });
    assert.equal(order.lines.find((l) => l.productId === f.product.id).unitPrice.toFixed(2), '100.00', 'quoted price, not today\'s 120.00');
    const after1 = await db.posQuote.findUnique({ where: { id: q.id } });
    assert.equal(after1.status, 'CONVERTED'); assert.equal(after1.convertedOrderId, order.id);
    assert.equal((await db.posQuote.findUnique({ where: { id: q2.id } })).status, 'DRAFT', 'a mismatching sale never converts the quote');
    const again = await services().importer.ingest(f.device, f.term.ops);
    assert.deepEqual(again.map((a) => a.state), acks.map((a) => a.state), 'repeated consolidation');
    assert.equal(await db.posOrder.count({ where: { companyId: f.company.id } }), 1);
    assert.equal((await db.posQuote.findUnique({ where: { id: q.id } })).convertedOrderId, order.id);
  });

  it('a staff operator without a Runly user sells: the sale applies, the audit carries the operator and reports show the name', async () => {
    const f = await tenant();
    const employee = await db.hrEmployee.create({ data: { id: randomUUID(), companyId: f.company.id, firstName: 'Ana', lastName: 'Ruiz' } });
    await db.posStaff.create({ data: { companyId: f.company.id, employeeId: employee.id, personId: employee.id, role: 'CASHIER' } });
    const quotes = createPosQuoteService({ prisma: db, recovery: null });
    const q = await quotes.create(f.company.id, employee.id, { outletId: f.outlet.id, lines: [{ productId: f.product.id, quantity: 1 }] });
    const term = createTerminal({ device: f.device, privateKey: f.keys.privateKey, companyId: f.company.id, outletId: f.outlet.id, terminalId: f.terminal.id, operatorId: employee.id, series: { seriesId: f.series.id, code: f.series.code }, lease: f.lease });
    term.open('500.00');
    term.sale([{ ...f.line('1'), pricing: { pinned: 'quote', quoteId: q.id }, ruleDiscount: q.lines[0].discountAmount, discount: q.lines[0].discountAmount }], { quote: q.id });
    const acks = await services().importer.ingest(f.device, term.ops);
    assert.deepEqual(acks.map((a) => [a.state, a.reasonCode ?? null]), [['APPLIED', null], ['APPLIED', null]]);
    const audit = await db.auditLog.findFirst({ where: { companyId: f.company.id, action: 'pos.quote.convert' } });
    assert.deepEqual([audit.actorId, audit.metadata.operatorId], [null, employee.id]);
    const day = toLocalIso(new Date());
    const analytics = createPosAnalyticsService({ prisma: db });
    const range = { from: day.slice(0, 8) + '01', to: day };
    assert.equal((await analytics.transactions(f.company.id, range, { all: true })).rows[0].operator, 'Ana Ruiz');
    assert.equal((await analytics.sales(f.company.id, { ...range, group: 'operator' }, { all: true })).rows[0].label, 'Ana Ruiz');
    assert.equal((await analytics.cash(f.company.id, range, { all: true })).rows[0].openedBy, 'Ana Ruiz');
  });

  it('out-of-order arrival waits for its dependency and applies when it arrives; the close waits for its sales', async () => {
    const f = await tenant();
    const { importer } = services();
    const open = f.term.open(), s1 = f.term.sale([f.line()]), s2 = f.term.sale([f.service()]), close = f.term.close();
    let acks = await importer.ingest(f.device, [close, s2]);
    assert.deepEqual(acks.map((a) => a.state), ['WAITING_DEPENDENCY', 'WAITING_DEPENDENCY']);
    acks = await importer.ingest(f.device, [s1]);
    assert.equal(acks[0].state, 'WAITING_DEPENDENCY');
    acks = await importer.ingest(f.device, [open]);
    assert.equal(acks[0].state, 'APPLIED');
    const rows = await db.posCommerceInbox.findMany({ where: { deviceId: f.device.id }, orderBy: { seq: 'asc' } });
    assert.deepEqual(rows.map((r) => r.state), ['APPLIED', 'APPLIED', 'APPLIED', 'APPLIED'], 'drained in dependency order');
    assert.equal((await db.posSession.findUnique({ where: { id: f.term.session.id } })).status, 'CLOSED');
  });

  it('conflicts never overwrite: reused op id, reused sale id, reused folio, tampered content, foreign company, clone', async () => {
    const f = await tenant(), g = await tenant();
    const { importer } = services();
    const open = f.term.open(), sale = f.term.sale([f.line()]);
    await importer.ingest(f.device, [open, sale]);
    const changed = structuredClone(sale); changed.payload.cartId = randomUUID();
    let [a] = await importer.ingest(f.device, [changed]);
    assert.equal(a.state, 'RECONCILE'); assert.equal(a.reasonCode, 'IDENTITY_CONFLICT');
    // A second sale reusing the same folio number.
    const dup = f.term.sale([f.line()], { folioNumber: sale.payload.folio.number });
    [a] = await importer.ingest(f.device, [dup]);
    assert.equal(a.state, 'RECONCILE'); assert.equal(a.reasonCode, 'FOLIO_CONFLICT');
    // Content edited after sealing (amount) is an integrity rejection, not an import.
    const forged = f.term.sale([f.line()]); forged.payload.totals.totalAmount = '1.00';
    [a] = await importer.ingest(f.device, [forged]);
    assert.equal(a.state, 'REJECTED_INTEGRITY');
    const noReceipt = f.term.sale([f.line()]); delete noReceipt.attachments;
    [a] = await importer.ingest(f.device, [noReceipt]);
    assert.equal(a.state, 'REJECTED_INTEGRITY'); assert.equal(a.reasonCode, 'RECEIPT_MISSING');
    // Device of company G pushing an operation of company F.
    [a] = await importer.ingest(g.device, [f.term.sale([f.line()])]);
    assert.equal(a.state, 'REJECTED_AUTH'); assert.equal(a.reasonCode, 'SCOPE');
    assert.equal(await db.posOrder.count({ where: { companyId: g.company.id } }), 0, 'no cross-company effect');
    // A restored copy reuses journal positions with different operations.
    const clone = structuredClone(f.term.sale([f.line()])); clone.opId = randomUUID(); clone.seq = sale.seq;
    clone.payload = { ...clone.payload, opId: clone.opId }; // re-seal as a genuine-looking device would
    const { integrity: _i, ...body } = clone.payload;
    clone.payload = { ...body, seq: sale.seq, integrity: { alg: 'sha256-canonical-json/v1', payloadHash: createHash('sha256').update(canonicalJson({ ...body, seq: sale.seq })).digest('hex') } };
    [a] = await importer.ingest(f.device, [clone]);
    assert.equal(a.state, 'RECONCILE'); assert.equal(a.reasonCode, 'CLONE_SUSPECTED');
    assert.equal(await db.posOrder.count({ where: { companyId: f.company.id } }), 1, 'only the genuine sale exists');
  });

  it('a reviewed excess that a layaway hold blocks stays reviewable and loses nothing; releasing the hold lets the reviewer accept it', async () => {
    const f = await tenant({ stock: 10, quota: 2 });
    const { importer, recon } = services();
    const before = await outlet(f);
    // A layaway holds 7 of the 8 units the quota left free: the terminal's excess (2 beyond quota) cannot take them.
    const order = await db.posOrder.create({ data: { companyId: f.company.id, outletId: f.outlet.id, orderNumber: 9001, status: 'OPEN', fulfillmentType: 'TAKEAWAY', createdById: f.actor.id } });
    const contact = await db.contact.create({ data: { id: randomUUID(), companyId: f.company.id, type: 'PERSON', name: 'Cliente apartado' } });
    await db.posLayaway.create({ data: { orderId: order.id, companyId: f.company.id, contactId: contact.id, dueDate: new Date(Date.now() + 7 * 86_400_000) } });
    await db.posLayawayReservation.create({ data: { companyId: f.company.id, orderId: order.id, outletId: f.outlet.id, productId: f.product.id, quantity: '7.000' } });
    f.term.open(); f.term.sale([f.line('4')]);
    const acks = await importer.ingest(f.device, f.term.ops);
    assert.equal(acks[1].reasonCode, 'QUOTA_EXCEEDED');
    const row = await db.posCommerceInbox.findFirst({ where: { opId: acks[1].opId } });
    const blocked = await recon.resolve({ companyId: f.company.id, actorId: f.actor.id, id: row.id, action: 'ACCEPT_REVIEWED', note: 'Verificado con el ticket físico' });
    assert.equal(blocked.state, 'RECONCILE');
    assert.equal(blocked.reasonCode, 'QUOTA_EXCEEDED', 'still reviewable: not trapped behind a ledger reason that cannot be accepted');
    assert.match(blocked.reason, /apartad|asignad|libres/i, 'the reviewer is told why and what to release');
    assert.equal(await outlet(f), before, 'nothing moved'); assert.equal((await quotaOf(f)).consumed.toNumber(), 0);
    assert.equal(await db.posLayawayReservation.count({ where: { orderId: order.id } }), 1, 'the customer\'s reservation is untouched');
    await db.posLayaway.update({ where: { orderId: order.id }, data: { status: 'CANCELLED' } });
    const done = await recon.resolve({ companyId: f.company.id, actorId: f.actor.id, id: row.id, action: 'ACCEPT_REVIEWED', note: 'Apartado cancelado; se acepta la venta' });
    assert.equal(done.state, 'APPLIED');
    assert.equal(await outlet(f), before - 4); assert.equal((await quotaOf(f)).consumed.toNumber(), 2);
    assert.equal((await recon.detail({ companyId: f.company.id, id: row.id })).resolutions.length, 2, 'both decisions are traced');
  });

  it('stock: over-quota sales go to reconciliation; a reviewer accepts with free stock and it is traced; untracked items never move', async () => {
    const f = await tenant({ stock: 10, quota: 2 });
    const { importer, recon } = services();
    const before = await outlet(f);
    f.term.open(); f.term.sale([f.line('3'), f.service('2')]);
    let acks = await importer.ingest(f.device, f.term.ops);
    assert.equal(acks[1].state, 'RECONCILE'); assert.equal(acks[1].reasonCode, 'QUOTA_EXCEEDED');
    assert.equal(await outlet(f), before, 'nothing moved'); assert.equal((await quotaOf(f)).consumed.toNumber(), 0);
    const row = await db.posCommerceInbox.findFirst({ where: { opId: acks[1].opId } });
    await assert.rejects(recon.resolve({ companyId: f.company.id, actorId: f.actor.id, id: row.id, action: 'ACCEPT_REVIEWED', note: '' }), { code: 'VALIDATION_ERROR' });
    const done = await recon.resolve({ companyId: f.company.id, actorId: f.actor.id, id: row.id, action: 'ACCEPT_REVIEWED', note: 'Se vendió la unidad de exhibición, verificado en sucursal' });
    assert.equal(done.state, 'APPLIED');
    assert.equal((await quotaOf(f)).consumed.toNumber(), 2, 'quota fully consumed'); assert.equal(await outlet(f), before - 3, 'the excess unit came from free outlet stock');
    const detail = await recon.detail({ companyId: f.company.id, id: row.id });
    assert.equal(detail.resolutions.length, 1); assert.equal(detail.resolutions[0].fromState, 'RECONCILE'); assert.equal(detail.resolutions[0].toState, 'APPLIED');
    assert.equal(await db.catalogStockMovement.count({ where: { companyId: f.company.id, productId: f.free.id } }), 0);
    // A device replay of the reviewed op returns the reviewed state (no second effect).
    acks = await importer.ingest(f.device, [f.term.ops[1]]);
    assert.equal(acks[0].state, 'APPLIED'); assert.equal(await outlet(f), before - 3);
    // Integrity/identity reasons are never acceptable.
    const fake = structuredClone(f.term.ops[1]); fake.payload.attemptId = randomUUID();
    const [c] = await importer.ingest(f.device, [fake]);
    const crow = await db.posCommerceInbox.findFirst({ where: { opId: c.opId, payloadHash: { not: row.payloadHash } } });
    await assert.rejects(recon.resolve({ companyId: f.company.id, actorId: f.actor.id, id: crow.id, action: 'ACCEPT_REVIEWED', note: 'intento forzar' }), { code: 'NOT_REVIEWABLE' });
  });

  it('review rejection persists its signed final ack and replay never returns the previous reconciliation decision', async () => {
    const f = await tenant({ stock: 10, quota: 1 });
    const { importer, recon } = services();
    f.term.open(); const sale = f.term.sale([f.line('2')]);
    const original = await importer.ingest(f.device, f.term.ops);
    assert.equal(original[1].state, 'RECONCILE');
    const row = await db.posCommerceInbox.findFirst({ where: { opId: sale.opId } });
    await recon.resolve({ companyId: f.company.id, actorId: f.actor.id, id: row.id, action: 'REJECT', note: 'No se entrego mercancia ni se recibio efectivo' });
    const final = await db.posCommerceInbox.findUnique({ where: { id: row.id } });
    assert.equal(final.state, 'RESOLVED'); assert.equal(final.ack.state, final.state);
    assert.equal(final.ack.reasonCode, 'REJECTED_BY_REVIEW'); assert.ok(verifyAck(f.device, final.ack));
    const [again] = await importer.ingest(f.device, [sale]);
    assert.deepEqual(again, final.ack);
    assert.equal(await db.posOrder.count({ where: { companyId: f.company.id } }), 0);
    assert.equal((await quotaOf(f)).consumed.toNumber(), 0);
  });

  it('a quota written off (lost device procedure) or missing sends the sale to reconciliation; an old (40 days) authorized sale imports', async () => {
    const f = await tenant({ stock: 10, quota: 3 });
    const { importer } = services();
    const day = 24 * 3600_000, old = Date.now() - 40 * day;
    f.term.open('0.00', old); f.term.sale([f.line()], { at: old + 1000 });
    let acks = await importer.ingest(f.device, f.term.ops);
    assert.deepEqual(acks.map((a) => a.state), ['APPLIED', 'APPLIED']);
    const q = await quotaOf(f);
    await createPosQuotaService({ prisma: db }).closeWithWriteOff({ companyId: f.company.id, actorId: f.actor.id, quotaId: q.id, requestId: randomUUID() });
    f.term.sale([f.line()]);
    acks = await importer.ingest(f.device, [f.term.ops[2]]);
    assert.equal(acks[0].state, 'RECONCILE'); assert.equal(acks[0].reasonCode, 'QUOTA_CLOSED');
  });

  it('revoked device: sync refused; recovery imports what was sold before an administrative revocation and reviews the rest', async () => {
    const f = await tenant({ stock: 10, quota: 5 });
    const { importer, recovery, recon } = services();
    f.term.open(); f.term.sale([f.line()]);
    const revokedAt = Date.now() + 5;
    await new Promise((r) => setTimeout(r, 20));
    f.term.sale([f.line()], { at: revokedAt + 60_000 }); // sold after the revocation (clock of the device)
    await db.offlineDevice.update({ where: { id: f.device.id }, data: { status: 'REVOKED', revokedAt: new Date(revokedAt), revocationKind: 'ADMINISTRATIVE' } });
    const device = await db.offlineDevice.findUnique({ where: { id: f.device.id } });
    const [refused] = await importer.ingest(device, [f.term.ops[0]]);
    assert.equal(refused.state, 'REJECTED_AUTH'); assert.equal(refused.reasonCode, 'DEVICE_REVOKED');
    await assert.rejects(recovery.authorize({ companyId: f.company.id, actorId: f.actor.id, deviceId: f.device.id, reason: '' }), { code: 'VALIDATION_ERROR' });
    const auth = await recovery.authorize({ companyId: f.company.id, actorId: f.actor.id, deviceId: f.device.id, reason: 'Terminal reemplazada; recuperar ventas pendientes' });
    const pkg = f.term.recoveryPackage(auth.token);
    // Tampering and foreign signatures are refused before anything is imported.
    await assert.rejects(recovery.receive({ companyId: f.company.id, pkg: { ...pkg, ciphertext: pkg.ciphertext.slice(0, -4) + 'AAAA' } }), { code: 'BAD_SIGNATURE' });
    const other = generateKeyPairSync('ed25519');
    const forged = { ...pkg, sig: edSign(null, Buffer.from('x'), other.privateKey).toString('base64url') };
    await assert.rejects(recovery.receive({ companyId: f.company.id, pkg: forged }), { code: 'BAD_SIGNATURE' });
    const res = await recovery.receive({ companyId: f.company.id, pkg });
    assert.deepEqual(res.acks.map((a) => a.state), ['APPLIED', 'APPLIED', 'RECONCILE'], 'the earlier sync refusal left no trace that blocks recovery');
    assert.equal(res.acks[2].reasonCode, 'AFTER_REVOCATION');
    assert.equal(await db.posOrder.count({ where: { companyId: f.company.id } }), 1);
    // Lost reply: the same package again gives the same answers; another package needs a new authorization.
    const again = await recovery.receive({ companyId: f.company.id, pkg });
    assert.equal(again.replayed, true); assert.deepEqual(again.acks.map((a) => a.state), res.acks.map((a) => a.state));
    await assert.rejects(recovery.receive({ companyId: f.company.id, pkg: f.term.recoveryPackage(auth.token) }), { code: 'RECOVERY_USED' });
    // The reviewer accepts the after-revocation sale with a reason; it is traced.
    const row = await db.posCommerceInbox.findFirst({ where: { opId: res.acks[2].opId } });
    assert.equal(row.channel, 'RECOVERY');
    const ok = await recon.resolve({ companyId: f.company.id, actorId: f.actor.id, id: row.id, action: 'ACCEPT_REVIEWED', note: 'Venta confirmada con el ticket físico' });
    assert.equal(ok.state, 'APPLIED'); assert.equal(await db.posOrder.count({ where: { companyId: f.company.id } }), 2);
  });

  it('compromised key: nothing is accepted automatically, every operation goes to reinforced review', async () => {
    const f = await tenant();
    const { recovery } = services();
    f.term.open(); f.term.sale([f.line()]); f.term.close();
    await db.offlineDevice.update({ where: { id: f.device.id }, data: { status: 'REVOKED', revokedAt: new Date(Date.now() + 3600_000), revocationKind: 'COMPROMISED' } });
    const auth = await recovery.authorize({ companyId: f.company.id, actorId: f.actor.id, deviceId: f.device.id, reason: 'Robo del equipo' });
    const res = await recovery.receive({ companyId: f.company.id, pkg: f.term.recoveryPackage(auth.token) });
    assert.deepEqual(res.acks.map((a) => [a.state, a.reasonCode, a.severity]), Array(3).fill(['RECONCILE', 'KEY_COMPROMISED', 'GRAVE']));
    assert.equal(await db.posOrder.count({ where: { companyId: f.company.id } }), 0);
    assert.equal(await db.posSession.count({ where: { companyId: f.company.id } }), 0);
  });
});
