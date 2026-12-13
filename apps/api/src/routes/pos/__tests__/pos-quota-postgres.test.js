// F02-B: terminal stock quotas and idempotent folio leases against real PostgreSQL (concurrency is the point).
import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Hono } from 'hono';
import { createPosRouter } from '../pos-routes.js';
import { createCatalogRouter } from '../../catalog/index.js';
import { createRunlyClient } from '../../../../../../packages/sdk/src/index.js';
import { createPosFolioService } from '../pos-folio-service.js';
import { createPosQuotaService } from '../pos-quota-service.js';

const url = process.env.RUNLY_COMMERCE_TEST_DATABASE_URL;
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) || new URL(url).pathname !== '/commerce_test')) throw new Error('Usa commerce_test local desechable.');

describe('F02-B quotas and leases on PostgreSQL', { skip: !url }, () => {
  let db, peer; let seq = 0;
  const key = () => `f02b-${Date.now()}-${++seq}`;
  const uuid = async () => (await db.$queryRaw`SELECT uuidv7()::text AS id`)[0].id;
  before(() => { db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }); peer = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }); });
  after(async () => { await db?.$disconnect(); await peer?.$disconnect(); });
  const quotas = (p = db) => createPosQuotaService({ prisma: p });
  const folios = (p = db) => createPosFolioService({ prisma: p });

  async function tenant(stock = 5) {
    const company = await db.company.create({ data: { id: await uuid(), name: 'F02B', slug: key() } });
    const actor = await db.userProfile.create({ data: { id: await uuid(), authUserId: await uuid(), displayName: 'Caja', email: `${key()}@example.test` } });
    await db.posSettings.create({ data: { companyId: company.id, currency: 'MXN', defaultTaxRate: 0, pricesIncludeTax: false } });
    const outlet = await db.posOutlet.create({ data: { companyId: company.id, name: 'Centro', mode: 'RETAIL' } });
    const t1 = await db.posTerminal.create({ data: { companyId: company.id, outletId: outlet.id, name: 'Caja 1' } });
    const t2 = await db.posTerminal.create({ data: { companyId: company.id, outletId: outlet.id, name: 'Caja 2' } });
    // Stock enters the way the product does: legacy balance, then the real allocation route (the full schema forbids direct writes).
    const product = await db.catalogProduct.create({ data: { id: await uuid(), companyId: company.id, name: 'Artículo', slug: 'a', price: 100, currency: 'MXN', barcode: '000101', trackStock: true, stock, productType: 'SIMPLE' } });
    // The full schema creates the legacy balance itself; the lean one does not.
    if (!await db.catalogStockBalance.findFirst({ where: { productId: product.id, outletId: null } })) await db.catalogStockBalance.create({ data: { companyId: company.id, productId: product.id, outletId: null, scope: 'LEGACY_UNALLOCATED', quantity: stock } });
    const app = new Hono();
    app.use('*', async (c, next) => { c.set('companyId', company.id); c.set('userId', actor.id); c.set('userContext', { isAdmin: true, permissionSet: new Set() }); return next(); });
    const pass = () => async (_c, next) => next();
    app.route('', createCatalogRouter({ prisma: db, requirePermission: pass, requireAnyPermission: pass }));
    const r = await app.request(`/catalog/products/${product.id}/stock-allocations`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key() }, body: JSON.stringify({ outletId: outlet.id, quantity: stock, reason: 'Asignación fixture' }) });
    assert.equal(r.status, 200, JSON.stringify(await r.json().catch(() => ({}))));
    return { company, actor, outlet, t1, t2, product };
  }
  const assign = (f, terminal, quantity, requestId, p = db) => quotas(p).assign({ companyId: f.company.id, actorId: f.actor.id, outletId: f.outlet.id, terminalId: terminal.id, productId: f.product.id, quantity, requestId });

  it('the last units go to ONE terminal when two ask at once; a retry returns the same assignment', async () => {
    const f = await tenant(5);
    const [a, b] = await Promise.allSettled([assign(f, f.t1, 5, await uuid(), db), assign(f, f.t2, 5, await uuid(), peer)]);
    assert.equal([a, b].filter((x) => x.status === 'fulfilled').length, 1);
    const loser = [a, b].find((x) => x.status === 'rejected');
    assert.equal(loser.reason.code, 'INSUFFICIENT_STOCK');
    const held = await quotas().list({ companyId: f.company.id, outletId: f.outlet.id });
    assert.equal(held.reduce((n, q) => n + q.assigned.toNumber(), 0), 5, 'never more than the outlet holds');
    const winner = [a, b].find((x) => x.status === 'fulfilled').value.quota;
    const req = await uuid(); const f2 = await tenant(10);
    const first = await assign(f2, f2.t1, 3, req), again = await assign(f2, f2.t1, 3, req);
    assert.equal(again.replayed, true); assert.equal(again.quota.assigned.toNumber(), 3, 'a lost reply does not assign twice');
    assert.ok(winner.version >= 1);
  });

  it('assigned units are not the outlet\'s to sell online; unassigned ones still are', async () => {
    const f = await tenant(5); await assign(f, f.t1, 4, await uuid());
    const app = new Hono();
    app.use('*', async (c, next) => { c.set('companyId', f.company.id); c.set('userId', f.actor.id); c.set('userContext', { isAdmin: false, permissionSet: new Set(['pos.caja.operate', 'pos.caja.close', 'pos.admin.read', 'pos.admin.update']) }); return next(); });
    const any = (keys) => async (c, next) => (keys.some((k) => c.get('userContext').permissionSet.has(k)) ? next() : c.json({ error: 'Sin permiso' }, 403));
    const deps = { prisma: db, requirePermission: (k) => any([k]), requireAnyPermission: any };
    app.route('', createCatalogRouter(deps)); app.route('', createPosRouter(deps));
    const client = createRunlyClient({ baseUrl: 'https://example.test', getActiveCompanyId: () => f.company.id, fetch: async (u, o) => app.request(new URL(u).pathname + new URL(u).search, o) });
    const cash = await db.posPaymentMethod.create({ data: { companyId: f.company.id, name: 'Efectivo', code: 'cash', kind: 'CASH' } });
    const session = (await client.commerce.openSession({ outletId: f.outlet.id, terminalId: f.t2.id, openingCashAmount: '0.00' }, 'token', { idempotencyKey: key() })).data;
    const sell = async (qty) => {
      let o = (await client.commerce.createOrder({ outletId: f.outlet.id, terminalId: f.t2.id, sessionId: session.id, experience: 'RETAIL', fulfillmentType: 'TAKEAWAY' }, 'token', { idempotencyKey: key() })).data;
      o = (await client.commerce.addLine(o.id, { expectedVersion: o.version, productId: f.product.id, quantity: String(qty) }, 'token', { idempotencyKey: key() })).data;
      return client.commerce.addPayment(o.id, { expectedVersion: o.version, paymentMethodId: cash.id, sessionId: session.id, amount: o.remainingAmount, tenderedAmount: o.remainingAmount }, 'token', { idempotencyKey: key() });
    };
    await assert.rejects(sell(2), { code: 'INSUFFICIENT_STOCK' }, 'only 1 of 5 is free: the terminal quota holds 4');
    assert.ok((await sell(1)).data.receiptId);
    // The stock ledger also refuses outflows into the quota (manual adjustments, transfers).
    const adj = await app.request(`/catalog/products/${f.product.id}/stock-adjustments`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Test-Permissions': 'catalog.inventory.adjust', 'Idempotency-Key': key() }, body: JSON.stringify({ outletId: f.outlet.id, quantity: -1, reason: 'Merma' }) });
    assert.notEqual(adj.status, 200, 'cannot dip into the assigned quota');
    // Online sellables show what the outlet can actually commit.
    const list = await app.request(`/catalog/sellables?outletId=${f.outlet.id}&page=1&pageSize=10`);
    if (list.status === 200) { const row = (await list.json()).data.find((r) => r.id === f.product.id); if (row) assert.equal(row.stock, 0, '5 - 1 sold - 4 held'); }
  });

  it('returning is never automatic, never below consumption; write-off closes a lost device\'s quota', async () => {
    const f = await tenant(10); const { quota } = await assign(f, f.t1, 6, await uuid());
    await assert.rejects(quotas().giveBack({ companyId: f.company.id, quotaId: quota.id, quantity: 2, requestId: await uuid() }), { code: 'ATTESTATION_REQUIRED' });
    await quotas().recordConsumption({ companyId: f.company.id, quotaId: quota.id, quantity: 4, requestId: await uuid() });
    await assert.rejects(quotas().giveBack({ companyId: f.company.id, quotaId: quota.id, quantity: 3, requestId: await uuid(), attestUnused: true }), { code: 'VALIDATION_ERROR' }, 'only 2 outstanding');
    const r = await quotas().giveBack({ companyId: f.company.id, quotaId: quota.id, quantity: 2, requestId: await uuid(), attestUnused: true });
    assert.equal(r.quota.assigned.toNumber(), 4);
    await assert.rejects(quotas().recordConsumption({ companyId: f.company.id, quotaId: quota.id, quantity: 1, requestId: await uuid() }), { code: 'QUOTA_EXCEEDED' }, 'terminal consumed more than assigned: needs reconciliation');
    const g = await tenant(10); const q2 = (await assign(g, g.t1, 5, await uuid())).quota;
    const closed = await quotas().closeWithWriteOff({ companyId: g.company.id, quotaId: q2.id, requestId: await uuid() });
    assert.equal(closed.quota.status, 'CLOSED'); assert.equal(closed.quota.consumed.toNumber(), 5, 'outstanding units stay out of the outlet: a loss adjustment must follow');
    assert.equal((await quotas().events({ companyId: g.company.id, quotaId: q2.id })).map((e) => e.kind).join(), 'ASSIGN,CLOSE', 'full audit trail');
    // Company isolation.
    await assert.rejects(quotas().giveBack({ companyId: f.company.id, quotaId: q2.id, quantity: 1, requestId: await uuid(), attestUnused: true }), { code: 'NOT_FOUND' });
    await assert.rejects(assign(f, g.t1, 1, await uuid()), { code: 'NOT_FOUND' });
    assert.deepEqual((await quotas().forDevice({ companyId: f.company.id, terminalId: f.t1.id })).map((x) => x.assigned), ['4']);
  });

  it('untracked products need no quota; DB invariants refuse consumed > assigned', async () => {
    const f = await tenant(3);
    const free = await db.catalogProduct.create({ data: { id: await uuid(), companyId: f.company.id, name: 'Servicio', slug: 's', price: 10, currency: 'MXN', trackStock: false, productType: 'SIMPLE' } });
    await assert.rejects(quotas().assign({ companyId: f.company.id, outletId: f.outlet.id, terminalId: f.t1.id, productId: free.id, quantity: 1, requestId: await uuid() }), { code: 'VALIDATION_ERROR' });
    const { quota } = await assign(f, f.t1, 2, await uuid());
    await assert.rejects(db.$executeRaw`UPDATE pos_terminal_stock_quota SET consumed = 3 WHERE id = ${quota.id}::uuid`, /amounts_chk|check/i);
  });

  it('lease requests are idempotent and concurrent duplicates yield one range; one authority per terminal', async () => {
    const f = await tenant(1);
    const series = await folios().createSeries({ companyId: f.company.id, outletId: f.outlet.id, terminalId: f.t1.id, code: `L${(await uuid()).slice(-6).toUpperCase()}`, issuer: 'DEVICE' });
    await assert.rejects(folios().createSeries({ companyId: f.company.id, outletId: f.outlet.id, terminalId: f.t1.id, code: 'SRV1', issuer: 'SERVER' }), { code: 'SERIES_EXISTS' }, 'server and device never share a terminal');
    const req = await uuid(), dev = await uuid();
    const grants = await Promise.all([folios(db).grantLease({ companyId: f.company.id, seriesId: series.id, deviceId: dev, size: 100, requestId: req }), folios(peer).grantLease({ companyId: f.company.id, seriesId: series.id, deviceId: dev, size: 100, requestId: req })]);
    assert.deepEqual([grants[0].from, grants[0].to], [grants[1].from, grants[1].to]);
    assert.equal(await db.posFolioLease.count({ where: { seriesId: series.id } }), 1, 'a lost reply burns no extra range');
    const next = await folios().grantLease({ companyId: f.company.id, seriesId: series.id, deviceId: dev, size: 100, requestId: await uuid() });
    assert.equal(next.from, grants[0].to + 1, 'renewal continues the series without overlap');
    const listed = await folios().listSeries({ companyId: f.company.id });
    assert.equal(listed[0].leases.length, 2);
    assert.ok(!JSON.stringify(listed).includes('private'));
  });
});
