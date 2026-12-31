import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { createPosCardTerminalService } from '../pos-card-terminal-service.js';
import { createMercadoPagoPoint } from '../../../services/mercado-pago-point.js';
import { createClipPinpad } from '../../../services/clip-pinpad.js';
import { CLIP_READER, createClipSim } from '../../../../../../scripts/fixtures/clip-pinpad-sim.mjs';
import { createMercadoPagoSim } from '../../../../../../scripts/fixtures/mercado-pago-sim.mjs';

const url = process.env.RUNLY_COMMERCE_TEST_DATABASE_URL;
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) || new URL(url).pathname !== '/commerce_test')) throw new Error('Usa exclusivamente la base local desechable commerce_test.');

describe('Card terminals on PostgreSQL with a simulated provider', { skip: !url }, () => {
  process.env.JWT_SECRET ??= 'card-terminal-test-secret';
  let db, n = 0;
  const uuid = async () => (await db.$queryRaw`SELECT uuidv7()::text AS id`)[0].id;
  const code = async (p) => { try { await p; return 'OK'; } catch (e) { return e.code; } };
  before(() => { db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }); });
  after(async () => { await db?.$disconnect(); });

  async function shop() {
    const companyId = (await db.company.create({ data: { id: await uuid(), name: 'Cards', slug: `cards-${Date.now()}-${++n}` } })).id;
    const outlet = await db.posOutlet.create({ data: { companyId, name: 'Centro' } });
    const terminalId = (await db.posTerminal.create({ data: { companyId, outletId: outlet.id, name: 'Caja', code: `C${n}` } })).id;
    const sim = createMercadoPagoSim(), clock = { at: Date.now() };
    const svc = createPosCardTerminalService({ prisma: db, providerFor: (o) => createMercadoPagoPoint({ ...o, fetchImpl: sim.fetch, env: {} }), now: () => clock.at });
    const set = await svc.connect(companyId, null, { provider: 'MERCADO_PAGO', accessToken: sim.token });
    await svc.assign(companyId, null, set.readers.find((r) => r.test).id, terminalId);
    const sale = async (amount = '116.00') => ({ companyId, terminalId, orderId: await uuid(), amount });
    const use = (charge, orderId, amount = '116.00', paymentId) => db.$transaction(async (tx) => svc.consume(tx, { companyId, chargeId: charge.id, orderId, amount, paymentId: paymentId ?? await uuid() }));
    return { companyId, terminalId, sim, svc, clock, sale, use, outlet };
  }

  it('keeps the credential encrypted and out of every answer, and refuses one the provider rejects', async () => {
    const { companyId, sim, svc } = await shop();
    const raw = await db.posCardAccount.findFirst({ where: { companyId } });
    assert.ok(raw.encryptedToken && !raw.encryptedToken.includes(sim.token));
    assert.ok(!JSON.stringify(await svc.settings(companyId)).includes(raw.encryptedToken));
    assert.equal(sim.terminals[0].operating_mode, 'PDV');
    assert.equal(await code(svc.connect(companyId, null, { provider: 'MERCADO_PAGO', accessToken: 'APP_USR-wrong-token-000000000' })), 'CARD_ACCOUNT_REJECTED');
    assert.equal((await db.auditLog.findMany({ where: { companyId } })).some((a) => JSON.stringify(a).includes(sim.token)), false);
  });

  it('closes a sale only after approval, once, with the exact amount', async () => {
    const { sim, svc, sale, use, companyId } = await shop();
    const s = await sale(), c = await svc.start(s);
    assert.equal(c.state, 'WAITING');
    assert.equal(sim.last().transactions.payments[0].amount, '116.00');
    assert.equal(await use(c, s.orderId), null, 'not approved yet');
    sim.act(sim.last().id, 'approve');
    const ok = await svc.status({ id: c.id, companyId });
    assert.equal(ok.state, 'APPROVED'); assert.match(ok.reference, /^[A-Z0-9]{10} \*{4}4242$/);
    assert.equal(await use(c, s.orderId, '115.00'), null, 'other amount');
    assert.equal(await use(c, await uuid()), null, 'other sale');
    assert.ok(await use(c, s.orderId));
    assert.equal(await use(c, s.orderId), null, 'only once');
  });

  it('a lost answer, a double click and a reload are one single charge at the provider', async () => {
    const { sim, svc, sale, companyId } = await shop();
    const s = await sale();
    sim.drop = 1;
    const lost = await svc.start(s);
    assert.equal(lost.state, 'PENDING');
    const again = await svc.start(s);
    assert.equal(again.id, lost.id); assert.equal(again.state, 'WAITING');
    await Promise.all([svc.start(s), svc.start(s), svc.status({ id: lost.id, companyId })]);
    assert.equal(sim.orders.size, 1);
    sim.act(sim.last().id, 'approve');
    assert.equal((await svc.start(s)).state, 'APPROVED', 'an approved charge is offered again, never repeated');
    assert.equal(sim.orders.size, 1);
    assert.equal(await db.posCardCharge.count({ where: { companyId } }), 1);
  });

  it('two sales asking for the same terminal at once: one waits, the other is told', async () => {
    const { svc, sale, sim } = await shop();
    const r = await Promise.allSettled([svc.start(await sale()), svc.start(await sale())]);
    assert.deepEqual(r.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
    assert.equal(r.find((x) => x.status === 'rejected').reason.code, 'CARD_READER_BUSY');
    assert.equal(sim.orders.size, 1);
  });

  it('declined and cancelled leave the sale free for another try; a payment during the cancellation wins', async () => {
    const { sim, svc, sale, companyId } = await shop();
    const s = await sale(), a = await svc.start(s);
    sim.act(sim.last().id, 'decline');
    const no = await svc.status({ id: a.id, companyId });
    assert.equal(no.state, 'DECLINED'); assert.match(no.message, /saldo/);
    const b = await svc.start(s);
    assert.notEqual(b.id, a.id);
    assert.equal((await svc.cancel({ id: b.id, companyId })).state, 'CANCELLED');
    const d = await svc.start(s);
    sim.act(sim.last().id, 'approve');
    assert.equal((await svc.cancel({ id: d.id, companyId })).state, 'APPROVED');
  });

  it('another amount than the one asked never closes a sale and waits for a person', async () => {
    const { sim, svc, sale, use, companyId } = await shop();
    const s = await sale(), c = await svc.start(s);
    sim.act(sim.last().id, 'approve', { paid_amount: '11.60' });
    assert.equal((await svc.status({ id: c.id, companyId })).state, 'REVIEW');
    assert.equal(await use(c, s.orderId), null);
    assert.equal((await svc.pending(companyId)).length, 1);
    assert.equal(await code(svc.close(companyId, null, c.id, { note: '' })), 'VALIDATION_ERROR');
    assert.equal((await svc.close(companyId, null, c.id, { note: 'Se devolvió en Mercado Pago' })).state, 'CANCELLED');
  });

  it('a request that never got an answer is not repeated after the provider forgets its key', async () => {
    const { sim, svc, sale, companyId, clock } = await shop();
    sim.down = 1;
    const c = await svc.start(await sale());
    assert.equal(c.state, 'PENDING');
    clock.at += 24 * 3_600_000;
    assert.equal((await svc.status({ id: c.id, companyId })).state, 'REVIEW');
    assert.equal(sim.orders.size, 0);
  });

  it('refunds: never more than charged, a lost answer returns the money once, and an unused charge goes back whole', async () => {
    const { sim, svc, sale, use, companyId, clock } = await shop();
    const s = await sale(), c = await svc.start(s), paymentId = await uuid();
    sim.act(sim.last().id, 'approve'); await svc.status({ id: c.id, companyId }); await use(c, s.orderId, '116.00', paymentId);
    const back = (amount) => svc.refund({ companyId, where: { paymentId }, amount });
    sim.drop = 1;
    assert.equal(await code(back('16.00')), 'CARD_PROVIDER_UNAVAILABLE');
    const r = await back('16.00');
    assert.equal(r.state, 'APPROVED'); assert.equal((await back('16.00')).id, r.id, 'the same money until it is recorded');
    assert.equal(sim.last().transactions.refunds.length, 1);
    assert.equal(await code(back('20.00')), 'CARD_REFUND_PENDING');
    await svc.refundRecorded(db, { companyId, refundId: await uuid(), payments: [{ paymentId, amount: '16.00' }] });
    assert.equal(await code(back('100.01')), 'VALIDATION_ERROR');
    assert.equal((await back('100.00')).state, 'APPROVED');
    const t = await sale('50.00'), u = await svc.start(t);
    sim.act(sim.last().id, 'approve'); await svc.status({ id: u.id, companyId });
    clock.at += 4 * 60_000;
    assert.ok((await svc.pending(companyId)).some((x) => x.id === u.id));
    await svc.refund({ companyId, where: { id: u.id, paymentId: null } });
    assert.equal(await use(u, t.orderId, '50.00'), null, 'returned money pays nothing');
    assert.ok(!(await svc.pending(companyId)).some((x) => x.id === u.id));
  });

  it('a register is matched by its own code, and nothing crosses companies', async () => {
    const a = await shop(), b = await shop();
    const deviceId = await uuid(), attemptId = randomUUID(), who = { companyId: a.companyId, terminalId: a.terminalId, deviceId, attemptId, amount: '116.00' };
    const c = await a.svc.start(who);
    a.sim.act(a.sim.last().id, 'approve');
    const ok = await a.svc.status({ id: c.id, companyId: a.companyId, deviceId, attemptId });
    assert.equal((await a.svc.context(who)).charge.id, c.id);
    const take = (over) => db.$transaction(async (tx) => a.svc.consume(tx, { companyId: a.companyId, deviceId, code: ok.code, amount: '116.00', paymentId: await uuid(), ...over }));
    assert.equal(await take({ deviceId: await uuid() }), null); assert.equal(await take({ companyId: b.companyId }), null);
    assert.ok(await take({}));
    assert.equal(await code(b.svc.status({ id: c.id, companyId: b.companyId })), 'NOT_FOUND');
    assert.equal(await code(b.svc.assign(b.companyId, null, (await a.svc.settings(a.companyId)).readers[0].id, b.terminalId)), 'NOT_FOUND');
    assert.equal(await code(b.svc.start({ ...(await b.sale()), terminalId: a.terminalId })), 'CARD_READER_NOT_ASSIGNED');
  });

  it('an account with unresolved money cannot be disconnected; a clean one forgets its credential', async () => {
    const { sim, svc, sale, companyId } = await shop();
    const c = await svc.start(await sale());
    assert.equal(await code(svc.disconnect(companyId, null, 'MERCADO_PAGO')), 'CARD_CHARGES_PENDING');
    await svc.cancel({ id: c.id, companyId });
    assert.equal((await svc.disconnect(companyId, null, 'MERCADO_PAGO')).accounts[0].connected, false);
    assert.equal((await db.posCardAccount.findFirst({ where: { companyId } })).encryptedToken, null);
    assert.equal(sim.orders.size, 1);
  });

  async function clipShop() {
    const base = await shop(), sim = createClipSim(), { companyId, terminalId, clock } = base;
    const svc = createPosCardTerminalService({ prisma: db, providerFor: (o) => createClipPinpad({ ...o, fetchImpl: sim.fetch, env: {} }), now: () => clock.at });
    const set = await svc.connect(companyId, null, { provider: 'CLIP', accessToken: `Basic ${sim.token}` });
    await svc.assign(companyId, null, set.readers.find((r) => r.serial === CLIP_READER).id, terminalId);
    const use = (charge, orderId) => db.$transaction(async (tx) => svc.consume(tx, { companyId, chargeId: charge.id, orderId, amount: '116.00', paymentId: await uuid() }));
    return { ...base, sim, svc, use };
  }

  it('Clip: takes the register over, charges once, and a refund is sent to the Clip account', async () => {
    const { sim, svc, sale, use, companyId, terminalId } = await clipShop();
    const set = await svc.settings(companyId);
    assert.deepEqual(set.accounts.map((a) => a.connected), [true, true]);
    assert.deepEqual(set.readers.filter((r) => r.terminalId === terminalId).map((r) => r.provider), ['CLIP']);
    const s = await sale(), c = await svc.start(s);
    assert.equal((await svc.start(s)).id, c.id, 'a second click is the same charge');
    assert.equal(sim.payments.size, 1); assert.equal(sim.last().reference, c.id);
    sim.act('take');
    const held = await svc.cancel({ id: c.id, companyId });
    assert.equal(held.state, 'WAITING'); assert.match(held.message, /Cancélalo ahí/);
    sim.act('approve');
    const ok = await svc.status({ id: c.id, companyId });
    assert.equal(ok.state, 'APPROVED'); assert.equal(ok.message, null); assert.match(ok.reference, /^[A-Z0-9]{10} \*{4}4242$/);
    const used = await use(c, s.orderId);
    assert.match(used.batch, /^Clip pinpad-/);
    const { paymentId } = await db.posCardCharge.findUnique({ where: { id: c.id } });
    assert.equal(await svc.refundable(companyId, paymentId), false);
    assert.equal(await code(svc.refund({ companyId, where: { paymentId }, amount: '116.00' })), 'CARD_PROVIDER_REFUSED');
    assert.equal(await db.posCardCharge.count({ where: { companyId, kind: 'REFUND' } }), 0);
  });

  it('Clip: a lost answer is never sent again; it is withdrawn, or a person looks at it', async () => {
    const { sim, svc, sale, companyId, clock } = await clipShop();
    sim.drop = 1;
    const s = await sale(), a = await svc.start(s);
    assert.equal(a.state, 'PENDING');
    assert.equal((await svc.start(s)).state, 'PENDING', 'still travelling: nothing is sent');
    clock.at += 20_000; sim.down = 1;
    assert.equal((await svc.status({ id: a.id, companyId })).state, 'PENDING', 'no connection: asked later');
    const back = await svc.status({ id: a.id, companyId });
    assert.equal(back.state, 'CANCELLED'); assert.match(back.message, /no llegó/);
    assert.equal(sim.payments.size, 0);
    clock.at = Date.now(); sim.drop = 1;
    const b = await svc.start(await sale()); sim.act('take'); clock.at += 20_000;
    assert.equal((await svc.status({ id: b.id, companyId })).state, 'REVIEW');
    assert.equal(sim.calls.filter((x) => x.startsWith('POST')).length, 2, 'one request per charge');
    assert.ok((await svc.pending(companyId)).some((r) => r.id === b.id && r.provider === 'Clip' && !r.refundable));
    assert.equal((await svc.close(companyId, null, b.id, { note: 'No se cobró' })).state, 'CANCELLED');
  });

  it('Clip: not ready, declined, cancelled and unclear answers never close a sale; money without a sale is closed with a note', async () => {
    const { sim, svc, sale, companyId, clock } = await clipShop();
    sim.open = false;
    const off = await svc.start(await sale());
    assert.equal(off.state, 'DECLINED'); assert.match(off.message, /app PinPad/);
    sim.open = true;
    for (const [what, state] of [['decline', 'DECLINED'], ['cancel', 'CANCELLED'], ['empty', 'REVIEW']]) {
      const c = await svc.start(await sale()); sim.act(what);
      assert.equal((await svc.status({ id: c.id, companyId })).state, state, what);
    }
    const c = await svc.start(await sale()); sim.act('approve'); await svc.status({ id: c.id, companyId });
    assert.equal(await code(svc.close(companyId, null, c.id, { note: 'Devuelto en Clip' })), 'NOT_FOUND', 'the cashier still has time');
    clock.at += 4 * 60_000;
    assert.equal((await svc.close(companyId, null, c.id, { note: 'Devuelto en Clip' })).state, 'CANCELLED');
  });
});
