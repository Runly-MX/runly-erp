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

describe('R06 offline cancellations on PostgreSQL', { skip: !url }, () => {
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

  it('a device cancellation consolidates once as a CANCELLATION that keeps the sale folio, with exact compensation and no second classification',async()=>{
    const f=await tenant(),{importer}=services();
    f.term.open('500.00');
    const sale=f.term.sale([f.line('3'),f.service('1')]);
    const stockBefore0=await outletStock(f);
    const c=f.term.refund(sale,[{line:0,qty:3,disposition:'RESALABLE'},{line:1,qty:1,disposition:'RESALABLE'}],{approver:f.boss,cancellation:true,reason:{code:'CAPTURE_ERROR',label:'Error de captura',text:null}});
    f.term.close();
    const acks=await importer.ingest(f.device,f.term.ops);
    assert.deepEqual(acks.map((a)=>a.state),['APPLIED','APPLIED','APPLIED','APPLIED'],acks.map((a)=>`${a.reasonCode}: ${a.reason}`).join(' | '));
    const order=await db.posOrder.findUnique({where:{id:sale.payload.saleId},include:{receipts:true,refunds:true}});
    assert.equal(order.status,'REFUNDED');assert.equal(order.refundedAmount.toFixed(2),order.paidAmount.toFixed(2));
    const cancellation=await db.posSaleCancellation.findUnique({where:{orderId:order.id}});
    assert.ok(cancellation);assert.equal(cancellation.refundId,c.payload.refundId);assert.equal(cancellation.folioText,sale.payload.folio.text);assert.equal(cancellation.source,'DEVICE');assert.equal(cancellation.createdById,f.actor.id);
    const docs=order.receipts.filter((x)=>x.kind==='CANCELLATION');
    assert.equal(docs.length,1);assert.equal(order.receipts.filter((x)=>x.kind==='REFUND').length,0,'the cancellation is not also counted as a refund document');
    assert.equal(docs[0].folioText,sale.payload.folio.text);assert.equal(docs[0].payload.document.kind,'CANCELLATION');
    assert.equal(await outletStock(f),stockBefore0,'the sale took 3 and the cancellation returned exactly those 3, once');
    assert.equal(await db.posCashMovement.count({where:{sessionId:f.term.session.id,kind:'REFUND_OUT'}}),1);
    const again=await importer.ingest(f.device,f.term.ops);
    assert.deepEqual(again.map((a)=>a.state),acks.map((a)=>a.state));
    assert.equal(await db.posSaleCancellation.count({where:{orderId:order.id}}),1);assert.equal(await db.posRefund.count({where:{orderId:order.id}}),1);assert.equal(await outletStock(f),stockBefore0);
  });

  it('a local print exception consolidates once against the sale receipt and is refused without the capability',async()=>{
    const f=await tenant(),{importer}=services();
    f.term.open('500.00');
    const sale=f.term.sale([f.line('1')]);
    const ex=f.term.printException(sale,{approver:f.boss});
    const withCap={...f.device,users:[{userId:f.boss,capabilities:['pos.print.exception']}]};
    const acks=await importer.ingest(withCap,f.term.ops);
    const exAck=acks.find((a)=>a.opId===ex.opId);
    assert.equal(exAck.state,'APPLIED',`${exAck.reasonCode}: ${exAck.reason}`);
    const receipt=await db.posReceipt.findFirst({where:{orderId:sale.payload.saleId,kind:'SALE'}});
    const row=await db.posPrintException.findUnique({where:{receiptId:receipt.id}});
    assert.ok(row);assert.equal(row.createdById,f.boss);assert.equal(row.reason,'Impresora sin papel');
    await importer.ingest(withCap,f.term.ops);
    assert.equal(await db.posPrintException.count({where:{receiptId:receipt.id}}),1,'replay does not duplicate the exception');
    const f2=await tenant();f2.term.open('100.00');
    const sale2=f2.term.sale([f2.line('1')]);const ex2=f2.term.printException(sale2,{approver:f2.boss});
    const acks2=await services().importer.ingest(f2.device,f2.term.ops);
    assert.equal(acks2.find((a)=>a.opId===ex2.opId).state,'REJECTED_AUTH');
  });

  it('refuses a cancellation that does not cover the whole sale or follows a refund, and a second cancellation of the same sale',async()=>{
    const f=await tenant(),{importer}=services();
    f.term.open('500.00');
    const partial=f.term.sale([f.line('3')]);
    const badPartial=f.term.refund(partial,[{line:0,qty:2,disposition:'RESALABLE'}],{approver:f.boss,cancellation:true});
    const afterRefund=f.term.sale([f.line('2')]);
    const plain=f.term.refund(afterRefund,[{line:0,qty:1,disposition:'RESALABLE'}],{approver:f.boss});
    const lateCancel=f.term.refund(afterRefund,[{line:0,qty:1,disposition:'RESALABLE'}],{approver:f.boss,cancellation:true});
    const once=f.term.sale([f.line('1')]);
    const first=f.term.refund(once,[{line:0,qty:1,disposition:'RESALABLE'}],{approver:f.boss,cancellation:true});
    const acks=await importer.ingest(f.device,f.term.ops);
    const byOp=Object.fromEntries(acks.map((a)=>[a.opId,a]));
    assert.equal(byOp[badPartial.opId].state,'RECONCILE');assert.equal(byOp[badPartial.opId].reasonCode,'CANCELLATION_NOT_FULL');
    assert.equal(byOp[plain.opId].state,'APPLIED');assert.equal(byOp[lateCancel.opId].state,'RECONCILE');assert.equal(byOp[lateCancel.opId].reasonCode,'CANCELLATION_NOT_FULL');
    assert.equal(byOp[first.opId].state,'APPLIED');
    assert.equal(await db.posSaleCancellation.count({where:{companyId:f.company.id}}),1);
    assert.equal(await db.posRefund.count({where:{orderId:afterRefund.payload.saleId}}),1);assert.equal(await db.posRefund.count({where:{orderId:partial.payload.saleId}}),0);
  });
});
