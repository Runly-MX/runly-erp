// F02-A: ADR-05 series/leases/identity and online emission against real PostgreSQL carrying the REAL migration
// (scripts/test-pos-commercial-postgres.mjs applies it over a previous-version schema). Synthetic data only.
import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Hono } from 'hono';
import { createPosRouter } from '../pos-routes.js';
import { createCatalogRouter } from '../../catalog/index.js';
import { createRunlyClient } from '../../../../../../packages/sdk/src/index.js';
import { createPosFolioService, payloadHash, canonicalJson } from '../pos-folio-service.js';

const url = process.env.RUNLY_COMMERCE_TEST_DATABASE_URL;
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) || new URL(url).pathname !== '/commerce_test')) throw new Error('Usa commerce_test local desechable.');

describe('F02-A commercial foundation on PostgreSQL', { skip: !url }, () => {
  let db; let seq = 0;
  const key = () => `f02a-${Date.now()}-${++seq}`;
  const uuid = async () => (await db.$queryRaw`SELECT uuidv7()::text AS id`)[0].id;
  before(() => { db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }); });
  after(async () => { await db?.$disconnect(); });
  const svc = () => createPosFolioService({ prisma: db });

  async function tenant() {
    const company = await db.company.create({ data: { id: await uuid(), name: 'F02A', slug: key() } });
    const actor = await db.userProfile.create({ data: { id: await uuid(), authUserId: await uuid(), displayName: 'Caja', email: `${key()}@example.test` } });
    await db.posSettings.create({ data: { companyId: company.id, currency: 'MXN', defaultTaxRate: 0, pricesIncludeTax: false } });
    const outlet = await db.posOutlet.create({ data: { companyId: company.id, name: 'Centro', mode: 'RETAIL' } });
    const t1 = await db.posTerminal.create({ data: { companyId: company.id, outletId: outlet.id, name: 'Caja 1' } });
    const t2 = await db.posTerminal.create({ data: { companyId: company.id, outletId: outlet.id, name: 'Caja 2' } });
    return { company, actor, outlet, t1, t2 };
  }
  const online = (db2, f, terminal) => db2.$transaction((tx) => svc().allocateOnline(tx, { companyId: f.company.id, terminalId: terminal.id }));

  it('migration over legacy data: old receipts keep their numbers and no folio; counters still unique', async (t) => {
    // Only meaningful where scripts/test-pos-commercial-postgres.mjs seeded pre-migration receipts.
    if (!(await db.$queryRaw`SELECT 1 AS x FROM pos_receipt WHERE company_id = '01900000-0000-7000-8000-0000000000a1'::uuid LIMIT 1`).length) return t.skip('no legacy seed in this database');
    const legacy = await db.$queryRaw`SELECT receipt_number, kind, folio_text FROM pos_receipt WHERE company_id = '01900000-0000-7000-8000-0000000000a1'::uuid ORDER BY receipt_number`;
    assert.deepEqual(legacy.map((r) => [r.receipt_number, r.kind, r.folio_text]), [[1, 'SALE', null], [2, 'REPRINT', null], [3, 'REFUND', null]]);
    await assert.rejects(db.$executeRaw`INSERT INTO pos_receipt(company_id,order_id,receipt_number,kind,payload) VALUES ('01900000-0000-7000-8000-0000000000a1'::uuid,'01900000-0000-7000-8000-0000000000a3'::uuid,2,'SALE','{}')`, /unique|duplicate/i);
  });

  it('series: unique code per company, one active per terminal, scope checked, visible folio format', async () => {
    const f = await tenant(), g = await tenant();
    const s = await svc().createSeries({ companyId: f.company.id, outletId: f.outlet.id, terminalId: f.t1.id, code: `CTR-C01-A` });
    assert.equal(s.generation, 1);
    await assert.rejects(svc().createSeries({ companyId: f.company.id, outletId: f.outlet.id, terminalId: f.t1.id, code: 'CTR-C01-B' }), { code: 'SERIES_EXISTS' });
    await assert.rejects(svc().createSeries({ companyId: f.company.id, outletId: f.outlet.id, terminalId: f.t2.id, code: 'CTR-C01-A' }), { code: 'SERIES_CODE_TAKEN' });
    await assert.rejects(svc().createSeries({ companyId: f.company.id, outletId: f.outlet.id, terminalId: g.t1.id, code: 'X1' }), { code: 'NOT_FOUND' }, 'terminal of another company');
    await assert.rejects(svc().createSeries({ companyId: f.company.id, outletId: f.outlet.id, terminalId: f.t2.id, code: 'bad code' }), { code: 'VALIDATION_ERROR' });
    // The same code is free in another company: uniqueness is per company, not global.
    await svc().createSeries({ companyId: g.company.id, outletId: g.outlet.id, terminalId: g.t1.id, code: 'CTR-C01-A' });
    assert.deepEqual(await online(db, f, f.t1), { seriesId: s.id, number: 1, text: 'CTR-C01-A-00000001' });
    assert.equal(await online(db, f, f.t2), null, 'terminal without a series keeps legacy numbering only');
    // Renaming the terminal/outlet never touches the folio.
    await db.posTerminal.update({ where: { id: f.t1.id }, data: { name: 'Caja renombrada' } });
    assert.equal((await online(db, f, f.t1)).text, 'CTR-C01-A-00000002');
  });

  it('online emission under concurrency: dense, unique, two terminals independent; rollback leaves no gap', async () => {
    const f = await tenant();
    await svc().createSeries({ companyId: f.company.id, outletId: f.outlet.id, terminalId: f.t1.id, code: `A${(await uuid()).slice(-6).toUpperCase()}` });
    await svc().createSeries({ companyId: f.company.id, outletId: f.outlet.id, terminalId: f.t2.id, code: `B${(await uuid()).slice(-6).toUpperCase()}` });
    const peer = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
    try {
      const calls = Array.from({ length: 40 }, (_, i) => online(i % 2 ? peer : db, f, i % 4 < 2 ? f.t1 : f.t2));
      const got = await Promise.all(calls);
      for (const t of ['A', 'B']) {
        const nums = got.filter((x) => x.text.startsWith(t)).map((x) => x.number).sort((a, b) => a - b);
        assert.deepEqual(nums, Array.from({ length: 20 }, (_, i) => i + 1), `terminal ${t} dense and duplicate-free`);
      }
      await assert.rejects(db.$transaction(async (tx) => { await svc().allocateOnline(tx, { companyId: f.company.id, terminalId: f.t1.id }); throw new Error('boom'); }));
      assert.equal((await online(db, f, f.t1)).number, 21, 'a rolled-back transaction returns its number');
    } finally { await peer.$disconnect(); }
  });

  it('exhaustion is explicit; revoked series stop issuing', async () => {
    const f = await tenant();
    const s = await svc().createSeries({ companyId: f.company.id, outletId: f.outlet.id, terminalId: f.t1.id, code: 'SMALL', maxNumber: 2 });
    await online(db, f, f.t1); await online(db, f, f.t1);
    await assert.rejects(online(db, f, f.t1), { code: 'SERIES_EXHAUSTED' });
    await svc().revokeSeries({ companyId: f.company.id, seriesId: s.id });
    assert.equal(await online(db, f, f.t1), null, 'revoked: back to legacy numbering, never reuses the series');
    const next = await svc().createSeries({ companyId: f.company.id, outletId: f.outlet.id, terminalId: f.t1.id, code: 'SMALL2' });
    assert.equal(next.generation, 2, 'replacement is a new generation with a new code');
  });

  it('device leases: disjoint by construction, the exclusion constraint is the backstop, revocation keeps blocking', async () => {
    const f = await tenant();
    const s = await svc().createSeries({ companyId: f.company.id, outletId: f.outlet.id, terminalId: f.t1.id, code: 'DEV1', issuer: 'DEVICE' });
    const dev = await uuid();
    const [a, b] = await Promise.all([svc().grantLease({ companyId: f.company.id, seriesId: s.id, deviceId: dev, size: 100 }), svc().grantLease({ companyId: f.company.id, seriesId: s.id, deviceId: dev, size: 100 })]);
    const [lo, hi] = [a, b].sort((x, y) => x.from - y.from);
    assert.deepEqual([lo.from, lo.to, hi.from, hi.to], [1, 100, 101, 200]);
    await assert.rejects(db.$executeRaw`INSERT INTO pos_folio_lease(company_id,series_id,range_from,range_to) VALUES (${f.company.id}::uuid, ${s.id}::uuid, 50, 150)`, /pos_folio_lease_no_overlap|exclusion/i);
    await svc().revokeSeries({ companyId: f.company.id, seriesId: s.id });
    await assert.rejects(db.$executeRaw`INSERT INTO pos_folio_lease(company_id,series_id,range_from,range_to,status) VALUES (${f.company.id}::uuid, ${s.id}::uuid, 10, 20, 'ACTIVE')`, /exclusion/i, 'revoked ranges still block');
    await assert.rejects(svc().grantLease({ companyId: f.company.id, seriesId: s.id, deviceId: dev }), { code: 'SERIES_NOT_LEASABLE' });
    // Restore: a device that reports a higher epoch gets a lease of that epoch from fresh numbers (gap, never reuse).
    const g = await tenant();
    const s2 = await svc().createSeries({ companyId: g.company.id, outletId: g.outlet.id, terminalId: g.t1.id, code: 'DEV2', issuer: 'DEVICE' });
    const l1 = await svc().grantLease({ companyId: g.company.id, seriesId: s2.id, size: 10 });
    const l2 = await svc().grantLease({ companyId: g.company.id, seriesId: s2.id, size: 10, restoreEpoch: 3 });
    assert.equal(l2.from, l1.to + 1); assert.equal(l2.epoch, 3);
    await assert.rejects(svc().grantLease({ companyId: g.company.id, seriesId: await uuid(), size: 10 }), { code: 'NOT_FOUND' });
    await assert.rejects(svc().grantLease({ companyId: f.company.id, seriesId: s2.id, size: 10 }), { code: 'NOT_FOUND' }, 'cross-company');
  });

  it('permanent identity: retry (even much later) is DUPLICATE; same id with other content is a grave conflict; folio collisions are detected', async () => {
    const f = await tenant(), g = await tenant();
    const sale = await uuid(), op = await uuid(), dev = await uuid();
    const doc = { lines: [{ sku: 'A', qty: '1.000', total: '10.00' }], total: '10.00' };
    const reg = (company, over = {}) => db.$transaction((tx) => svc().registerIdentity(tx, { companyId: company.id, kind: 'SALE', id: sale, opId: op, deviceId: dev, terminalId: f.t1.id, folioText: 'X1-00000001', payload: doc, ...over }));
    assert.equal((await reg(f.company)).verdict, 'NEW');
    // Simulate months passing: the generic 30-day idempotency table is irrelevant; the identity row is permanent.
    await db.$executeRaw`UPDATE pos_commercial_identity SET created_at = now() - interval '400 days'`;
    assert.equal((await reg(f.company)).verdict, 'DUPLICATE');
    assert.equal((await reg(f.company, { payload: { ...doc, total: '11.00' } })).verdict, 'IDENTITY_CONFLICT');
    assert.equal((await reg(f.company, { opId: await uuid(), payload: { ...doc, total: '11.00' } })).verdict, 'IDENTITY_CONFLICT', 'same sale id, new op id, other content');
    assert.equal((await reg(f.company, { id: await uuid(), opId: await uuid() })).verdict, 'FOLIO_CONFLICT', 'another sale claims the same folio');
    assert.equal((await reg(g.company)).verdict, 'NEW', 'company isolation: the same ids are free in another company');
    assert.equal(payloadHash({ b: 1, a: [2, { d: 1, c: 2 }] }), payloadHash(JSON.parse('{"a":[2,{"c":2,"d":1}],"b":1}')), 'key order never changes the hash');
    assert.equal(canonicalJson({ b: 'ñ', a: 1 }), '{"a":1,"b":"ñ"}');
    const rows = await db.$queryRaw`SELECT COUNT(*)::int AS n FROM pos_commercial_identity WHERE company_id = ${f.company.id}::uuid`;
    assert.equal(rows[0].n, 1, 'nothing was overwritten or duplicated');
  });

  // ---- a real online sale through the POS routers, with and without a series ----
  const grants = 'pos.caja.operate,pos.caja.close,pos.orders.cancel,pos.refunds.create,pos.receipts.reprint';
  function router(f) {
    const app = new Hono();
    app.use('*', async (c, next) => { c.set('companyId', f.company.id); c.set('userId', f.actor.id); c.set('userContext', { isAdmin: false, permissionSet: new Set((c.req.header('X-Test-Permissions') ?? grants).split(',')) }); return next(); });
    const any = (keys) => async (c, next) => (keys.some((k) => c.get('userContext').permissionSet.has(k)) ? next() : c.json({ error: 'Sin permiso' }, 403));
    const deps = { prisma: db, requirePermission: (k) => any([k]), requireAnyPermission: any };
    app.route('', createCatalogRouter(deps)); app.route('', createPosRouter(deps));
    return app;
  }
  async function sellable(withSeries) {
    const f = await tenant();
    const cash = await db.posPaymentMethod.create({ data: { companyId: f.company.id, name: 'Efectivo', code: 'cash', kind: 'CASH' } });
    const product = await db.catalogProduct.create({ data: { id: await uuid(), companyId: f.company.id, name: 'Articulo', slug: 'articulo', price: 100, currency: 'MXN', barcode: '000101', trackStock: false, productType: 'SIMPLE' } });
    f.app = router(f);
    f.client = createRunlyClient({ baseUrl: 'https://example.test', getActiveCompanyId: () => f.company.id, fetch: async (u, o) => f.app.request(new URL(u).pathname + new URL(u).search, o) });
    f.session = (await f.client.commerce.openSession({ outletId: f.outlet.id, terminalId: f.t1.id, openingCashAmount: '0.00' }, 'token', { idempotencyKey: key() })).data;
    if (withSeries) await svc().createSeries({ companyId: f.company.id, outletId: f.outlet.id, terminalId: f.t1.id, code: 'POS-A' });
    Object.assign(f, { cash, product });
    return f;
  }
  async function sell(f) {
    let o = (await f.client.commerce.createOrder({ outletId: f.outlet.id, terminalId: f.t1.id, sessionId: f.session.id, experience: 'RETAIL', fulfillmentType: 'TAKEAWAY' }, 'token', { idempotencyKey: key() })).data;
    o = (await f.client.commerce.addLine(o.id, { expectedVersion: o.version, productId: f.product.id, quantity: '1' }, 'token', { idempotencyKey: key() })).data;
    return (await f.client.commerce.addPayment(o.id, { expectedVersion: o.version, paymentMethodId: f.cash.id, sessionId: f.session.id, amount: o.remainingAmount, tenderedAmount: o.remainingAmount }, 'token', { idempotencyKey: key() })).data;
  }
  it('an existing install without a series sells exactly as before (legacy number only)', async () => {
    const f = await sellable(false); const paid = await sell(f);
    const r = await db.posReceipt.findUniqueOrThrow({ where: { id: paid.receiptId } });
    assert.equal(r.folioText, null); assert.equal(r.seriesId, null); assert.ok(r.receiptNumber >= 1);
  });
  it('a terminal with a series gets a permanent folio on its sale; reprint and print retries do not consume folios', async () => {
    const f = await sellable(true);
    const a = await sell(f), b = await sell(f);
    const [ra, rb] = await Promise.all([a, b].map((p) => db.posReceipt.findUniqueOrThrow({ where: { id: p.receiptId } })));
    assert.deepEqual([ra.folioText, rb.folioText], ['POS-A-00000001', 'POS-A-00000002']);
    assert.equal(ra.receiptNumber + 1, rb.receiptNumber, 'legacy counter coexists');
    const job = await f.client.commerce.createPrintJob(a.receiptId, { transport: 'BROWSER' }, 'token', { idempotencyKey: key() });
    await f.client.commerce.createPrintJob(a.receiptId, { transport: 'BLUETOOTH', reason: 'Copia' }, 'token', { idempotencyKey: key() });
    assert.ok(job.data.jobId);
    assert.equal(await db.posReceipt.count({ where: { orderId: a.order.id } }), 1, 'reprints are print jobs, not new documents');
    const c = await sell(f);
    assert.equal((await db.posReceipt.findUniqueOrThrow({ where: { id: c.receiptId } })).folioText, 'POS-A-00000003', 'no folio consumed by reprints');
    await assert.rejects(db.posReceipt.update({ where: { id: ra.id }, data: { folioText: 'POS-A-00000002' } }));// a receipt cannot take another folio (unique index, or the receipt immutability trigger of the full schema)');
    const g = await tenant();
    assert.equal(await db.posReceipt.count({ where: { companyId: g.company.id } }), 0);
  });
});
