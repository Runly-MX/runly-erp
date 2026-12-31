import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { createPosPaymentReviewService } from '../pos-payment-review-service.js';
import { createPosCustomerService } from '../pos-customer-service.js';

const url = process.env.RUNLY_COMMERCE_TEST_DATABASE_URL;
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) || new URL(url).pathname !== '/commerce_test')) throw new Error('Usa exclusivamente la base local desechable commerce_test.');

describe('AirFlow closure: transfer verification and card reconciliation on PostgreSQL', { skip: !url }, () => {
  let db, svc, cust;
  const uuid = async () => (await db.$queryRaw`SELECT uuidv7()::text AS id`)[0].id;
  before(() => { db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }); svc = createPosPaymentReviewService({ prisma: db }); cust = createPosCustomerService({ prisma: db }); });
  after(async () => { await db?.$disconnect(); });
  let n = 0;
  const company = async () => (await db.company.create({ data: { id: await uuid(), name: 'Reviews', slug: `reviews-${Date.now()}-${++n}` } })).id;
  const person = async () => (await db.userProfile.create({ data: { id: await uuid(), authUserId: await uuid(), displayName: 'Persona', email: `rev-${Date.now()}-${++n}@example.test` } })).id;
  const code = async (p) => { try { await p; return 'OK'; } catch (e) { return e.code; } };

  it('a transfer is received only after another person confirms it, and is consumed once', async () => {
    const [companyId, deviceId, cashier, supervisor, attemptId] = [await company(), await uuid(), await person(), await person(), randomUUID()];
    const req = await svc.requestTransfer({ companyId, deviceId, operatorId: cashier, attemptId, amount: '150.00', reference: 'SPEI 12345' });
    assert.equal(req.state, 'PENDING');
    assert.equal((await svc.requestTransfer({ companyId, deviceId, operatorId: cashier, attemptId, amount: '150.00', reference: 'SPEI 12345' })).id, req.id, 'repeat is idempotent');
    assert.equal(await code(svc.requestTransfer({ companyId, deviceId, operatorId: cashier, attemptId, amount: '151.00', reference: 'SPEI 12345' })), 'IDEMPOTENCY_CONFLICT');
    // a pending request is not money: the import refuses it
    assert.equal(await db.$transaction((tx) => svc.consumeTransfer(tx, { companyId, deviceId, reviewId: req.id, amount: '150.00', paymentId: null })), false);
    assert.equal(await code(svc.decide(companyId, cashier, req.id, { decision: 'CONFIRM', bankReference: 'MOV-1' })), 'FOUR_EYES');
    assert.equal(await code(svc.decide(companyId, supervisor, req.id, { decision: 'CONFIRM' })), 'VALIDATION_ERROR', 'confirm needs the bank movement');
    const ok = await svc.decide(companyId, supervisor, req.id, { decision: 'CONFIRM', bankReference: 'MOV-1' });
    assert.equal(ok.state, 'CONFIRMED');
    assert.equal(await code(svc.decide(companyId, supervisor, req.id, { decision: 'REJECT', note: 'tarde' })), 'INVALID_TRANSITION');
    assert.equal(await db.$transaction((tx) => svc.consumeTransfer(tx, { companyId, deviceId, reviewId: req.id, amount: '149.00', paymentId: null })), false, 'other amount');
    assert.equal(await db.$transaction((tx) => svc.consumeTransfer(tx, { companyId, deviceId: randomUUID(), reviewId: req.id, amount: '150.00', paymentId: null })), false, 'other device');
    assert.equal(await db.$transaction((tx) => svc.consumeTransfer(tx, { companyId, deviceId, reviewId: req.id, amount: '150.00', paymentId: null })), true);
    assert.equal(await db.$transaction((tx) => svc.consumeTransfer(tx, { companyId, deviceId, reviewId: req.id, amount: '150.00', paymentId: null })), false, 'consumed once');
    assert.equal((await svc.transferStatus({ companyId, deviceId, attemptId })).state, 'CONSUMED');
  });

  it('an ERP transfer waits for another person and applies once, only to its own order', async () => {
    const [companyId, cashier, supervisor, orderId, otherOrder] = [await company(), await person(), await person(), await uuid(), await uuid()];
    // The order lookup is the only thing outside the review table; the rest runs on PostgreSQL.
    const erp = createPosPaymentReviewService({ prisma: { posOrder: { findFirst: async ({ where }) => ({ id: where.id, status: 'OPEN' }) }, posPaymentReview: db.posPaymentReview, auditLog: db.auditLog, userProfile: db.userProfile } });
    const req = await erp.requestErpTransfer({ companyId, actorId: cashier, orderId, amount: '320.00', reference: 'SPEI 445566' });
    assert.equal(req.state, 'PENDING');
    assert.equal((await erp.requestErpTransfer({ companyId, actorId: cashier, orderId, amount: '320.00', reference: 'SPEI 445566' })).id, req.id, 'a retry is the same request');
    assert.equal(await code(erp.requestErpTransfer({ companyId, actorId: cashier, orderId, amount: '300.00', reference: 'SPEI 445566' })), 'IDEMPOTENCY_CONFLICT');
    const consume = (o, value = '320.00') => db.$transaction((tx) => svc.consumeTransfer(tx, { companyId, deviceId: null, reviewId: req.id, amount: value, paymentId: null, orderId: o }));
    assert.equal(await consume(orderId), false, 'pending is not money');
    assert.equal(await code(svc.decide(companyId, cashier, req.id, { decision: 'CONFIRM', bankReference: 'MOV-9' })), 'FOUR_EYES');
    await svc.decide(companyId, supervisor, req.id, { decision: 'CONFIRM', bankReference: 'MOV-9' });
    assert.equal((await svc.reviewStatus(companyId, req.id)).state, 'CONFIRMED');
    assert.equal(await consume(otherOrder), false, 'another order');
    assert.equal(await consume(orderId, '319.99'), false, 'another amount');
    const device = await uuid()
    assert.equal(await db.$transaction((tx) => svc.consumeTransfer(tx, { companyId, deviceId: device, reviewId: req.id, amount: '320.00', paymentId: null })), false, 'a register cannot use it');
    assert.equal(await consume(orderId), true);
    assert.equal(await consume(orderId), false, 'once');
  });

  it('an abono by transfer applies only once confirmed, to its own customer and amount, with no duplicate', async () => {
    const [companyId, collector, supervisor] = [await company(), await person(), await person()];
    const [a, b] = [await db.contact.create({ data: { id: await uuid(), companyId, type: 'PERSON', name: 'A' } }), await db.contact.create({ data: { id: await uuid(), companyId, type: 'PERSON', name: 'B' } })];
    const other = await company();
    for (const c of [a, b]) {
      await cust.saveProfile(companyId, collector, c.id, { creditLimit: '1000.00', creditDays: 30 });
      await db.$transaction((tx) => cust.charge(tx, { companyId, actorId: collector }, { contactId: c.id, orderId: randomUUID(), amount: '500.00', key: `ch-${randomUUID()}` }));
    }
    const method = await db.posPaymentMethod.create({ data: { companyId, name: 'Transferencia', code: 'transfer', kind: 'TRANSFER', requiresReference: true } });
    const pay = (body, key = `ab-${randomUUID()}`) => cust.payment(companyId, collector, a.id, { paymentMethodId: method.id, amount: '200.00', ...body }, key);
    assert.equal(await code(pay({ reference: 'SPEI 777888' })), 'TRANSFER_UNVERIFIED', 'a reference alone is not money');
    assert.equal(await code(svc.requestAbonoTransfer({ companyId: other, actorId: collector, contactId: a.id, amount: '200.00', reference: 'SPEI 777888' })), 'NOT_FOUND', 'another company');
    const req = await svc.requestAbonoTransfer({ companyId, actorId: collector, contactId: a.id, amount: '200.00', reference: 'SPEI 777888' });
    assert.equal((await svc.requestAbonoTransfer({ companyId, actorId: collector, contactId: a.id, amount: '200.00', reference: 'SPEI 777888' })).id, req.id, 'retry');
    assert.equal(await code(pay({ transferReviewId: req.id })), 'TRANSFER_UNVERIFIED', 'pending');
    assert.equal(await code(svc.decide(companyId, collector, req.id, { decision: 'CONFIRM', bankReference: 'MOV-5' })), 'FOUR_EYES');
    await svc.decide(companyId, supervisor, req.id, { decision: 'CONFIRM', bankReference: 'MOV-5' });
    assert.equal(await code(pay({ transferReviewId: req.id, amount: '150.00' })), 'TRANSFER_UNVERIFIED', 'another amount');
    assert.equal(await code(cust.payment(companyId, collector, b.id, { paymentMethodId: method.id, amount: '200.00', transferReviewId: req.id }, `ab-${randomUUID()}`)), 'TRANSFER_UNVERIFIED', 'another customer');
    const key = `ab-${randomUUID()}`;
    const done = await pay({ transferReviewId: req.id }, key);
    assert.equal(done.balance, '300.00');
    assert.equal(done.entry.reference, 'SPEI 777888');
    assert.equal((await pay({ transferReviewId: req.id }, key)).replay, true, 'same key replays');
    assert.equal(await code(pay({ transferReviewId: req.id })), 'TRANSFER_UNVERIFIED', 'consumed once');
    assert.equal((await cust.balance(db, companyId, a.id)).toFixed(2), '300.00');
    assert.equal((await svc.reviewStatus(companyId, req.id)).state, 'CONSUMED');
    assert.ok(await db.auditLog.findFirst({ where: { companyId, entityId: req.id, action: 'pos.transfer.confirm', actorId: supervisor } }));
  });

  it('a rejected transfer needs a reason and is never consumable', async () => {
    const [companyId, deviceId, cashier, supervisor, attemptId] = [await company(), await uuid(), await person(), await person(), randomUUID()];
    const req = await svc.requestTransfer({ companyId, deviceId, operatorId: cashier, attemptId, amount: '80.00', reference: 'REF-9876' });
    assert.equal(await code(svc.decide(companyId, supervisor, req.id, { decision: 'REJECT' })), 'VALIDATION_ERROR');
    assert.equal((await svc.decide(companyId, supervisor, req.id, { decision: 'REJECT', note: 'No aparece en el banco' })).state, 'REJECTED');
    assert.equal(await db.$transaction((tx) => svc.consumeTransfer(tx, { companyId, deviceId, reviewId: req.id, amount: '80.00', paymentId: null })), false);
  });

  it('card payments start por conciliar and move only with a batch reference', async () => {
    const [companyId, actor] = [await company(), await person()];
    const a = await db.$transaction((tx) => svc.cardCaptured(tx, { companyId, paymentId: randomUUID(), amount: '99.50', reference: '123456 ****4242' }));
    const b = await db.$transaction((tx) => svc.cardCaptured(tx, { companyId, paymentId: randomUUID(), amount: '10.00', reference: '654321' }));
    assert.equal(await code(svc.reconcile(companyId, actor, { ids: [a.id] })), 'VALIDATION_ERROR');
    assert.deepEqual(await svc.reconcile(companyId, actor, { ids: [a.id, b.id], batchReference: 'LOTE 0045' }), { reconciled: 2, skipped: 0 });
    assert.deepEqual(await svc.reconcile(companyId, actor, { ids: [a.id], batchReference: 'LOTE 0046' }), { reconciled: 0, skipped: 1 }, 'already reconciled rows do not move');
    const list = await svc.list(companyId, { kind: 'CARD', state: 'RECONCILED' });
    assert.equal(list.total, 2);
    assert.equal(list.data[0].bankReference, 'LOTE 0045');
  });

  it('credit and points holds: limit counts holds, repeat is idempotent, consume writes the book once, release only unused', async () => {
    const [companyId, deviceId, op] = [await company(), await uuid(), await person()];
    const contact = await db.contact.create({ data: { id: await uuid(), companyId, type: 'PERSON', name: 'Cliente' } });
    await cust.saveProfile(companyId, op, contact.id, { creditLimit: '100.00', creditDays: 30, loyaltyEnabled: true });
    await cust.saveLoyaltySetting(companyId, op, { enabled: true, earnPer100: 5, redeemValue: 0.5 });
    await db.posLoyaltyEntry.create({ data: { companyId, contactId: contact.id, kind: 'ADJUST', points: 20 } });
    const hold = (attemptId, method, amount) => cust.authorizeHold({ companyId, deviceId, operatorId: op, attemptId, method, contactId: contact.id, amount });
    const a1 = randomUUID(), a2 = randomUUID(), a3 = randomUUID(), p1 = randomUUID();
    const h1 = await hold(a1, 'CREDIT', '70.00');
    assert.equal((await hold(a1, 'CREDIT', '70.00')).id, h1.id);
    assert.equal(await code(hold(a2, 'CREDIT', '40.00')), 'CREDIT_LIMIT_EXCEEDED', 'the first hold uses the limit');
    const ctx = { companyId, actorId: op };
    assert.equal(await code(db.$transaction((tx) => cust.charge(tx, ctx, { contactId: contact.id, orderId: randomUUID(), amount: '40.00', key: `k-${a2}` }))), 'CREDIT_LIMIT_EXCEEDED', 'the ERP charge sees the hold too');
    const order = randomUUID(), pay = randomUUID();
    assert.equal(await db.$transaction((tx) => cust.consumeHold(tx, ctx, { deviceId, holdId: h1.id, method: 'CREDIT', contactId: contact.id, amount: '69.00', orderId: order, paymentId: pay })), false, 'other amount');
    assert.equal(await db.$transaction((tx) => cust.consumeHold(tx, ctx, { deviceId, holdId: h1.id, method: 'CREDIT', contactId: contact.id, amount: '70.00', orderId: order, paymentId: pay })), true);
    assert.equal(await db.$transaction((tx) => cust.consumeHold(tx, ctx, { deviceId, holdId: h1.id, method: 'CREDIT', contactId: contact.id, amount: '70.00', orderId: order, paymentId: pay })), false, 'once');
    assert.equal((await cust.balance(db, companyId, contact.id)).toFixed(2), '70.00', 'one CHARGE, no double count');
    assert.equal((await cust.heldCredit(db, companyId, contact.id)).toFixed(2), '0.00');
    assert.equal(await code(cust.releaseHold({ companyId, actorId: op, deviceId, attemptId: a1, method: 'CREDIT' })), 'INVALID_TRANSITION', 'a consumed hold is never released');
    // points: 20 available, value 0.50 each
    assert.equal(await code(hold(p1, 'POINTS', '10.25')), 'VALIDATION_ERROR', 'not a multiple of the point value');
    const hp = await hold(p1, 'POINTS', '8.00');
    assert.equal(hp.points, 16);
    assert.equal(await code(hold(a3, 'POINTS', '3.00')), 'INSUFFICIENT_POINTS', '4 left, 6 asked');
    assert.equal((await cust.releaseHold({ companyId, actorId: op, deviceId, attemptId: p1, method: 'POINTS' })).state, 'REJECTED');
    assert.equal((await hold(a3, 'POINTS', '3.00')).points, 6, 'released points are available again');
    assert.equal(await cust.points(db, companyId, contact.id), 20, 'holds never touch the book');
    // Sync sweep and Conciliación both release: a second release is a no-op, a released hold is never consumed (a late
    // import becomes HOLD_INVALID for a person), and a re-authorization of the same attempt is refused, never a new hold.
    assert.equal((await cust.releaseHold({ companyId, actorId: null, deviceId, attemptId: p1, method: 'POINTS' })).state, 'REJECTED', 'repeat');
    assert.equal(await db.$transaction((tx) => cust.consumeHold(tx, ctx, { deviceId, holdId: hp.id, method: 'POINTS', contactId: contact.id, amount: '8.00', orderId: randomUUID(), paymentId: randomUUID() })), false);
    assert.equal(await code(hold(p1, 'POINTS', '8.00')), 'IDEMPOTENCY_CONFLICT');
    assert.equal(await code(cust.releaseHold({ companyId, actorId: null, deviceId, attemptId: randomUUID(), method: 'CREDIT' })), 'NOT_FOUND', 'a lost request never reached the central');
    assert.equal(await cust.points(db, companyId, contact.id), 20);
  });
});
