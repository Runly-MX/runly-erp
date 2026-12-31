// F05-C customers: profiles on top of Contacts, the credit book (receivables) and the points book. Every balance is a SUM of
// append-only entries (DB triggers refuse UPDATE/DELETE); a credit charge locks the customer first so two sales cannot both fit the limit.
import { Prisma } from '@prisma/client';
import { auditOperator } from '../../services/pos-people.js';
import { CommerceError, amount, decimal, money } from './pos-contracts.js';
import { createPosPaymentReviewService } from './pos-payment-review-service.js';

const { sql } = Prisma;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (code, message, status = 409) => new CommerceError(code, message, status);
const D = (v) => decimal(v ?? 0);
const KEY = /^[\x21-\x7e]{8,128}$/;

export function createPosCustomerService({ prisma }) {
  const lockCustomer = (tx, companyId, contactId) => tx.$executeRaw(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-customer:${companyId}:${contactId}`}, 0))`);
  const reviews = createPosPaymentReviewService({ prisma });
  const must = (v, msg) => { if (!UUID.test(v ?? '')) throw bad('VALIDATION_ERROR', msg, 400); return v; };

  async function contactOf(db, companyId, contactId) {
    const c = await db.contact.findFirst({ where: { id: must(contactId, 'Cliente inválido.'), companyId, enabled: true }, select: { id: true, name: true, phone: true, email: true, taxId: true } });
    if (!c) throw bad('NOT_FOUND', 'Contacto no encontrado.', 404);
    return c;
  }
  async function profileOf(db, companyId, contactId) {
    return db.posCustomerProfile.findUnique({ where: { companyId_contactId: { companyId, contactId } } });
  }
  async function balance(db, companyId, contactId) {
    const r = await db.$queryRaw(sql`SELECT COALESCE(SUM(amount), 0)::text AS b FROM pos_credit_entry WHERE company_id = ${companyId}::uuid AND contact_id = ${contactId}::uuid`);
    return D(r[0].b);
  }
  async function points(db, companyId, contactId) {
    const r = await db.$queryRaw(sql`SELECT COALESCE(SUM(points), 0)::int AS p FROM pos_loyalty_entry WHERE company_id = ${companyId}::uuid AND contact_id = ${contactId}::uuid`);
    return r[0].p;
  }
  // A negative balance is a legitimate debt (earned points were already spent when the purchase was refunded), never a rounding artifact:
  // reversals are cumulative and capped by what was earned, so rounding cannot push the balance below what the customer actually used.
  const debtOf = (p) => (p < 0 ? -p : 0);

  // ---- profiles ----
  async function saveProfile(companyId, actorId, contactId, body = {}) {
    await contactOf(prisma, companyId, contactId);
    const data = {};
    if (body.priceGroup !== undefined) data.priceGroup = body.priceGroup ? String(body.priceGroup).trim().slice(0, 60) : null;
    if (body.creditLimit !== undefined) { const v = D(body.creditLimit); if (!v.isFinite() || v.lt(0) || v.decimalPlaces() > 2 || v.gte(1e10)) throw bad('VALIDATION_ERROR', 'Límite de crédito inválido.', 400); data.creditLimit = amount(v); }
    if (body.creditDays !== undefined) { const n = Number(body.creditDays); if (!Number.isInteger(n) || n < 0 || n > 365) throw bad('VALIDATION_ERROR', 'Días de crédito inválidos.', 400); data.creditDays = n; }
    if (body.loyaltyEnabled !== undefined) data.loyaltyEnabled = Boolean(body.loyaltyEnabled);
    if (body.enabled !== undefined) data.enabled = Boolean(body.enabled);
    const row = await prisma.posCustomerProfile.upsert({ where: { companyId_contactId: { companyId, contactId } }, create: { companyId, contactId, ...data }, update: data });
    await prisma.auditLog.create({ data: { companyId, actorId: actorId ?? null, moduleKey: 'runly.pos', entityType: 'pos_customer_profile', entityId: contactId, action: 'pos.customer.profile', metadata: { ...data } } });
    return row;
  }

  async function list(companyId, q = {}) {
    const like = q.search ? `%${String(q.search).replace(/[%_\\]/g, '\\$&')}%` : null;
    const size = Math.min(100, Math.max(1, Number.parseInt(q.pageSize, 10) || 25)), page = Math.max(1, Number.parseInt(q.page, 10) || 1);
    const rows = await prisma.$queryRaw(sql`
      SELECT c.id, c.name, c.phone, c.email, p.price_group, p.credit_limit::text AS credit_limit, p.credit_days, p.loyalty_enabled, p.enabled AS profile_enabled,
             COALESCE((SELECT SUM(amount) FROM pos_credit_entry e WHERE e.company_id = c.company_id AND e.contact_id = c.id), 0)::text AS balance,
             COALESCE((SELECT SUM(points) FROM pos_loyalty_entry l WHERE l.company_id = c.company_id AND l.contact_id = c.id), 0)::int AS points,
             COUNT(*) OVER()::int AS n
      FROM contact c LEFT JOIN pos_customer_profile p ON p.company_id = c.company_id AND p.contact_id = c.id
      WHERE c.company_id = ${companyId}::uuid AND c.enabled ${like ? sql`AND (c.name ILIKE ${like} OR c.phone ILIKE ${like} OR c.email ILIKE ${like})` : Prisma.empty}
        ${q.onlyProfiles === 'true' ? sql`AND p.contact_id IS NOT NULL` : Prisma.empty}
      ORDER BY c.name, c.id LIMIT ${size} OFFSET ${(page - 1) * size}`);
    return { total: rows[0]?.n ?? 0, rows: rows.map((r) => ({ id: r.id, name: r.name, phone: r.phone, email: r.email, hasProfile: r.profile_enabled !== null, priceGroup: r.price_group, creditLimit: r.credit_limit ? decimal(r.credit_limit).toFixed(2) : '0.00',
      creditDays: r.credit_days ?? 0, loyaltyEnabled: r.loyalty_enabled ?? false, balance: decimal(r.balance).toFixed(2), points: r.points })) };
  }

  // ---- credit book ----
  // Called inside the payment transaction: the sale on credit and its CHARGE commit together.
  // `authorized`: the register's hold already passed these checks under the same lock (consumeHold); the charge only lands.
  async function charge(tx, ctx, { contactId, orderId, amount: value, key, authorized = false }) {
    await lockCustomer(tx, ctx.companyId, contactId);
    const profile = await profileOf(tx, ctx.companyId, contactId);
    const v = money(value);
    if (!authorized) await creditFits(tx, ctx.companyId, contactId, profile, v);
    const due = new Date(Date.now() + profile.creditDays * 86_400_000);
    return tx.posCreditEntry.create({ data: { companyId: ctx.companyId, contactId, kind: 'CHARGE', amount: amount(v), orderId, dueDate: due, createdById: ctx.actorId ?? null, idempotencyKey: key ?? `charge:${orderId}:${amount(v)}:${Date.now()}` } });
  }
  // Holds a register obtained online (pos_payment_review CREDIT/POINTS, state CONFIRMED) count as used until consumed or released.
  async function heldCredit(db, companyId, contactId) {
    const r = await db.$queryRaw(sql`SELECT COALESCE(SUM(amount), 0)::text AS h FROM pos_payment_review WHERE company_id = ${companyId}::uuid AND contact_id = ${contactId}::uuid AND kind = 'CREDIT' AND state = 'CONFIRMED'`);
    return D(r[0].h);
  }
  async function heldPoints(db, companyId, contactId) {
    const r = await db.$queryRaw(sql`SELECT COALESCE(SUM(points), 0)::int AS h FROM pos_payment_review WHERE company_id = ${companyId}::uuid AND contact_id = ${contactId}::uuid AND kind = 'POINTS' AND state = 'CONFIRMED'`);
    return r[0].h;
  }
  async function creditFits(tx, companyId, contactId, profile, v) {
    if (!profile?.enabled || D(profile.creditLimit).lte(0)) throw bad('CREDIT_NOT_ENABLED', 'El cliente no tiene crédito habilitado.');
    const owed = (await balance(tx, companyId, contactId)).plus(await heldCredit(tx, companyId, contactId));
    if (owed.plus(v).gt(profile.creditLimit)) throw bad('CREDIT_LIMIT_EXCEEDED', `La venta excede el límite de crédito (saldo ${owed.toFixed(2)} de ${D(profile.creditLimit).toFixed(2)}).`);
    const overdue = await overdueAmount(tx, companyId, contactId);
    if (overdue.gt(0)) throw bad('CREDIT_OVERDUE', `El cliente tiene ${overdue.toFixed(2)} vencidos: cobra el abono antes de vender a crédito.`);
  }
  async function reverse(tx, ctx, { contactId, orderId, refundId, amount: value }) {
    await lockCustomer(tx, ctx.companyId, contactId);
    return tx.posCreditEntry.create({ data: { companyId: ctx.companyId, contactId, kind: 'REVERSAL', amount: amount(money(value).neg()), orderId, refundId, createdById: ctx.actorId ?? null, idempotencyKey: `reverse:${refundId}:${orderId}` } });
  }
  // FIFO: payments and reversals settle the oldest charges first; what is left of charges already past due is overdue.
  async function overdueAmount(db, companyId, contactId, now = new Date()) {
    const e = await db.posCreditEntry.findMany({ where: { companyId, contactId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    let credit = e.filter((x) => x.kind !== 'CHARGE' && D(x.amount).lt(0)).reduce((t, x) => t.plus(D(x.amount).neg()), D(0));
    let overdue = D(0);
    for (const c of e.filter((x) => x.kind === 'CHARGE')) {
      const open = D(c.amount).minus(credit.gt(c.amount) ? D(c.amount) : credit);
      credit = credit.minus(D(c.amount).minus(open));
      if (open.gt(0) && c.dueDate && c.dueDate.getTime() < now.getTime()) overdue = overdue.plus(open);
    }
    return overdue;
  }
  // Customer payment (abono). Never a sale: it only lowers the receivable and, when cash, enters the open cash session as an IN movement.
  async function payment(companyId, actorId, contactId, body = {}, key) {
    if (!KEY.test(key ?? '')) throw bad('IDEMPOTENCY_REQUIRED', 'Falta la llave de idempotencia.', 428);
    await contactOf(prisma, companyId, contactId);
    const v = D(body.amount);
    if (!v.isFinite() || v.lte(0) || v.decimalPlaces() > 2) throw bad('VALIDATION_ERROR', 'Importe inválido.', 400);
    return prisma.$transaction(async (tx) => {
      await lockCustomer(tx, companyId, contactId);
      const again = await tx.posCreditEntry.findFirst({ where: { companyId, idempotencyKey: key } });
      if (again) return { entry: again, balance: amount(await balance(tx, companyId, contactId)), replay: true };
      const owed = await balance(tx, companyId, contactId);
      if (v.gt(owed)) throw bad('OVERPAYMENT', `El abono excede el saldo (${owed.toFixed(2)}).`);
      const method = await tx.posPaymentMethod.findFirst({ where: { id: must(body.paymentMethodId, 'Método de pago inválido.'), companyId, enabled: true } });
      if (!method || !['CASH', 'CARD', 'TRANSFER'].includes(method.kind)) throw bad('VALIDATION_ERROR', 'Método de pago no admitido para abonos.', 400);
      // A transfer abono applies only with a request someone else confirmed against the bank (AirFlow closure D).
      const transfer = method.kind === 'TRANSFER';
      if (transfer && !UUID.test(body.transferReviewId ?? '')) throw bad('TRANSFER_UNVERIFIED', 'Registra la transferencia y espera su confirmación antes de aplicarla.');
      if (!transfer && body.transferReviewId) throw bad('VALIDATION_ERROR', 'Solo una transferencia lleva registro de verificación.', 400);
      if (!transfer && method.requiresReference && !body.reference) throw bad('VALIDATION_ERROR', 'El método requiere referencia.', 400);
      let sessionId = null;
      if (method.kind === 'CASH') {
        // Cash enters the open session the collector holds (or the one named); without one the abono is refused.
        const s = await tx.posSession.findFirst({ where: { companyId, status: 'OPEN', ...(body.sessionId ? { id: must(body.sessionId, 'Caja inválida.') } : { openedById: actorId }) }, orderBy: { openedAt: 'desc' } });
        if (!s) throw bad('VALIDATION_ERROR', 'Un abono en efectivo requiere una caja abierta a tu nombre.', 400);
        sessionId = s.id;
        await tx.posCashMovement.create({ data: { companyId, sessionId, kind: 'IN', amount: amount(v), reason: `Abono de cliente ${contactId}`.slice(0, 200), createdById: actorId } });
      }
      const review = transfer ? await tx.posPaymentReview.findFirst({ where: { id: body.transferReviewId, companyId }, select: { reference: true } }) : null;
      const entry = await tx.posCreditEntry.create({ data: { companyId, contactId, kind: 'PAYMENT', amount: amount(v.neg()), sessionId, methodId: method.id, reference: review?.reference ?? body.reference ?? null, note: body.note ?? null, createdById: actorId ?? null, idempotencyKey: key } });
      if (transfer && !(await reviews.consumeTransfer(tx, { companyId, deviceId: null, reviewId: body.transferReviewId, amount: v, paymentId: entry.id, contactId }))) {
        throw bad('TRANSFER_UNVERIFIED', 'La transferencia no está confirmada para este cliente e importe, o ya se aplicó.');
      }
      await tx.auditLog.create({ data: { companyId, actorId: actorId ?? null, moduleKey: 'runly.pos', entityType: 'pos_credit_entry', entityId: entry.id, action: 'pos.credit.payment', metadata: { contactId, amount: amount(v) } } });
      return { entry, balance: amount(await balance(tx, companyId, contactId)), replay: false };
    });
  }
  async function statement(companyId, contactId, q = {}) {
    const contact = await contactOf(prisma, companyId, contactId);
    const profile = await profileOf(prisma, companyId, contactId);
    const entries = await prisma.posCreditEntry.findMany({ where: { companyId, contactId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    let run = D(0);
    const rows = entries.map((e) => { run = run.plus(e.amount); return { id: e.id, kind: e.kind, amount: D(e.amount).toFixed(2), balance: run.toFixed(2), orderId: e.orderId, refundId: e.refundId, dueDate: e.dueDate, reference: e.reference, note: e.note, createdAt: e.createdAt }; });
    const from = q.from ? new Date(q.from) : null, to = q.to ? new Date(q.to) : null;
    return { contact, profile: profile && { ...profile, creditLimit: D(profile.creditLimit).toFixed(2) }, balance: run.toFixed(2), overdue: (await overdueAmount(prisma, companyId, contactId)).toFixed(2), points: await points(prisma, companyId, contactId),
      entries: rows.filter((r) => (!from || r.createdAt >= from) && (!to || r.createdAt < to)) };
  }

  // ---- points book ----
  async function loyaltySetting(db, companyId) { return db.posLoyaltySetting.findUnique({ where: { companyId } }); }
  async function saveLoyaltySetting(companyId, actorId, body = {}) {
    const earn = D(body.earnPer100 ?? 5), redeem = D(body.redeemValue ?? 0.1);
    if (!earn.isFinite() || earn.lt(0) || earn.gt(1000) || earn.decimalPlaces() > 2 || !redeem.isFinite() || redeem.lte(0) || redeem.gt(1000) || redeem.decimalPlaces() > 4) throw bad('VALIDATION_ERROR', 'Parámetros de puntos inválidos.', 400);
    const data = { enabled: Boolean(body.enabled), earnPer100: earn.toFixed(2), redeemValue: redeem.toFixed(4) };
    const row = await prisma.posLoyaltySetting.upsert({ where: { companyId }, create: { companyId, ...data }, update: data });
    await prisma.auditLog.create({ data: { companyId, actorId: actorId ?? null, moduleKey: 'runly.pos', entityType: 'pos_loyalty_setting', entityId: companyId, action: 'pos.loyalty.settings', metadata: data } });
    return row;
  }
  // Points redeemed as a payment: value = points x redeemValue; checks the balance under the customer lock.
  async function redeem(tx, ctx, { contactId, orderId, amount: value, paymentKey, authorized = false }) {
    const set = await loyaltySetting(tx, ctx.companyId);
    if (!set?.enabled) throw bad('LOYALTY_DISABLED', 'La fidelización no está habilitada.');
    await lockCustomer(tx, ctx.companyId, contactId);
    const profile = await profileOf(tx, ctx.companyId, contactId);
    if (profile && !profile.loyaltyEnabled) throw bad('LOYALTY_DISABLED', 'El cliente no participa en puntos.');
    const pts = money(value).div(set.redeemValue);
    if (!pts.isInteger()) throw bad('VALIDATION_ERROR', `El importe debe ser múltiplo del valor del punto (${D(set.redeemValue).toFixed(4)}).`, 400);
    if (!authorized && pts.gt((await points(tx, ctx.companyId, contactId)) - await heldPoints(tx, ctx.companyId, contactId))) throw bad('INSUFFICIENT_POINTS', 'El cliente no tiene puntos suficientes.');
    return tx.posLoyaltyEntry.create({ data: { companyId: ctx.companyId, contactId, kind: 'REDEEM', points: -pts.toNumber(), orderId, createdById: ctx.actorId ?? null, idempotencyKey: paymentKey } });
  }
  // On the payment that closes the order. Earned on what the customer paid with value (not with points).
  async function earn(tx, ctx, order) {
    if (!order.customerId) return null;
    const set = await loyaltySetting(tx, ctx.companyId);
    const profile = await profileOf(tx, ctx.companyId, order.customerId);
    if (!set?.enabled || (profile && !profile.loyaltyEnabled)) return null;
    const pays = await tx.posPayment.findMany({ where: { companyId: ctx.companyId, orderId: order.id, status: 'CAPTURED' }, include: { paymentMethod: true } });
    const base = pays.filter((p) => p.paymentMethod.kind !== 'POINTS').reduce((t, p) => t.plus(p.amount), D(0));
    const pts = base.div(100).times(set.earnPer100).floor().toNumber();
    if (pts <= 0) return null;
    return tx.posLoyaltyEntry.create({ data: { companyId: ctx.companyId, contactId: order.customerId, kind: 'EARN', points: pts, orderId: order.id, createdById: ctx.actorId ?? null, idempotencyKey: `earn:${order.id}` } });
  }
  // Refund of an order of a customer: earned points shrink proportionally (cumulative, so partial refunds add up exactly)
  // and points paid with come back in proportion to the points payment refunded.
  async function onRefund(tx, ctx, order, refund, payments) {
    if (!order.customerId) return;
    const contactId = order.customerId;
    const credit = payments.filter((p) => p.kind === 'CREDIT').reduce((t, p) => t.plus(p.amount), D(0));
    if (credit.gt(0)) await reverse(tx, ctx, { contactId, orderId: order.id, refundId: refund.id, amount: credit });
    const back = payments.filter((p) => p.kind === 'POINTS').reduce((t, p) => t.plus(p.amount), D(0));
    const set = await loyaltySetting(tx, ctx.companyId);
    await lockCustomer(tx, ctx.companyId, contactId);
    if (back.gt(0) && set) {
      // Points paid with come back exactly: partial refunds round per refund, so the closing refund returns whatever is still outstanding.
      const entries = await tx.posLoyaltyEntry.findMany({ where: { companyId: ctx.companyId, orderId: order.id, kind: { in: ['REDEEM', 'REVERSE_REDEEM'] } } });
      const outstanding = entries.reduce((t, e) => t - e.points, 0);
      const closing = D(order.refundedAmount).plus(refund.amount).gte(order.paidAmount);
      const pts = Math.min(outstanding, closing ? outstanding : back.div(set.redeemValue).round().toNumber());
      if (pts > 0) await tx.posLoyaltyEntry.create({ data: { companyId: ctx.companyId, contactId, kind: 'REVERSE_REDEEM', points: pts, orderId: order.id, refundId: refund.id, createdById: ctx.actorId ?? null, idempotencyKey: `unredeem:${refund.id}` } });
    }
    const earned = await tx.posLoyaltyEntry.findFirst({ where: { companyId: ctx.companyId, orderId: order.id, kind: 'EARN' } });
    if (earned) {
      const reversed = (await tx.posLoyaltyEntry.findMany({ where: { companyId: ctx.companyId, orderId: order.id, kind: 'REVERSE_EARN' } })).reduce((t, e) => t + -e.points, 0);
      const refunded = D(order.refundedAmount).plus(refund.amount);
      const target = D(earned.points).times(refunded).div(order.totalAmount).floor().toNumber();
      const delta = Math.min(earned.points, target) - reversed;
      if (delta > 0) await tx.posLoyaltyEntry.create({ data: { companyId: ctx.companyId, contactId, kind: 'REVERSE_EARN', points: -delta, orderId: order.id, refundId: refund.id, createdById: ctx.actorId ?? null, idempotencyKey: `unearn:${refund.id}` } });
    }
  }
  async function history(companyId, contactId) {
    await contactOf(prisma, companyId, contactId);
    const [orders, loyalty] = await Promise.all([
      prisma.posOrder.findMany({ where: { companyId, customerId: contactId, status: { in: ['PAID', 'REFUNDED'] } }, orderBy: { paidAt: 'desc' }, take: 100, select: { id: true, orderNumber: true, paidAt: true, totalAmount: true, refundedAmount: true, status: true, outletId: true } }),
      prisma.posLoyaltyEntry.findMany({ where: { companyId, contactId }, orderBy: { createdAt: 'desc' }, take: 100 }),
    ]);
    return { orders: orders.map((o) => ({ ...o, totalAmount: D(o.totalAmount).toFixed(2), refundedAmount: D(o.refundedAmount).toFixed(2) })), loyalty, points: await points(prisma, companyId, contactId), pointsDebt: debtOf(await points(prisma, companyId, contactId)) };
  }
  // ---- register holds (AirFlow closure D1) ----
  // A native register charges credit or points only with a hold the central granted online, under the customer lock,
  // idempotent per device and charge attempt. The import consumes it and writes the real book entry; an unused hold is
  // released by the register or by a person, never on its own.
  const holdKey = (companyId, deviceId, attemptId, kind) => ({ companyId_deviceId_attemptId_kind: { companyId, deviceId, attemptId, kind } });
  const holdView = (r) => ({ id: r.id, kind: r.kind, state: r.state, contactId: r.contactId, amount: D(r.amount).toFixed(2), points: r.points });
  async function authorizeHold({ companyId, deviceId, operatorId, attemptId, method, contactId, amount: value }) {
    if (!['CREDIT', 'POINTS'].includes(method)) throw bad('VALIDATION_ERROR', 'Método inválido.', 400);
    if (!/^[0-9a-f-]{36}$/i.test(attemptId ?? '')) throw bad('VALIDATION_ERROR', 'Intento de cobro inválido.', 400);
    await contactOf(prisma, companyId, contactId);
    const v = money(value);
    return prisma.$transaction(async (tx) => {
      await lockCustomer(tx, companyId, contactId);
      const again = await tx.posPaymentReview.findUnique({ where: holdKey(companyId, deviceId, attemptId, method) });
      if (again) {
        if (again.contactId !== contactId || !D(again.amount).eq(v) || again.state !== 'CONFIRMED') throw bad('IDEMPOTENCY_CONFLICT', 'Este cobro ya tiene otra autorización.');
        return holdView(again);
      }
      const profile = await profileOf(tx, companyId, contactId);
      let pts = null;
      if (method === 'CREDIT') await creditFits(tx, companyId, contactId, profile, v);
      else {
        const set = await loyaltySetting(tx, companyId);
        if (!set?.enabled || (profile && !profile.loyaltyEnabled)) throw bad('LOYALTY_DISABLED', 'El cliente no participa en puntos.');
        const p = v.div(set.redeemValue);
        if (!p.isInteger()) throw bad('VALIDATION_ERROR', `El importe debe ser múltiplo del valor del punto (${D(set.redeemValue).toFixed(4)}).`, 400);
        if (p.gt((await points(tx, companyId, contactId)) - await heldPoints(tx, companyId, contactId))) throw bad('INSUFFICIENT_POINTS', 'El cliente no tiene puntos suficientes.');
        pts = p.toNumber();
      }
      const row = await tx.posPaymentReview.create({ data: { companyId, kind: method, state: 'CONFIRMED', deviceId, attemptId, contactId, amount: amount(v), points: pts, requestedById: operatorId, decidedAt: new Date() } });
      await auditOperator(tx, { companyId, actorId: operatorId ?? null, moduleKey: 'runly.pos', entityType: 'pos_payment_review', entityId: row.id, action: `pos.${method.toLowerCase()}.hold`, metadata: { contactId, amount: amount(v), points: pts, deviceId } });
      return holdView(row);
    });
  }
  /** Register (by attempt) or a person in the ERP (by id). Only an unconsumed hold is released. */
  async function releaseHold({ companyId, actorId, deviceId = null, attemptId = null, method = null, id = null, note = null }) {
    const where = id ? { id, companyId, kind: { in: ['CREDIT', 'POINTS'] } } : { companyId, deviceId, attemptId, kind: method };
    const row = await prisma.posPaymentReview.findFirst({ where });
    if (!row) throw bad('NOT_FOUND', 'Autorización no encontrada.', 404);
    if (row.state === 'REJECTED') return holdView(row);
    if (row.state !== 'CONFIRMED') throw bad('INVALID_TRANSITION', 'La autorización ya se usó en una venta.');
    const done = await prisma.posPaymentReview.updateMany({ where: { id: row.id, state: 'CONFIRMED' }, data: { state: 'REJECTED', decidedById: actorId ?? null, decidedAt: new Date(), note: note ? String(note).slice(0, 300) : 'Liberada' } });
    if (done.count !== 1) throw bad('INVALID_TRANSITION', 'La autorización ya se usó en una venta.');
    await prisma.auditLog.create({ data: { companyId, actorId: actorId ?? null, moduleKey: 'runly.pos', entityType: 'pos_payment_review', entityId: row.id, action: 'pos.hold.release', metadata: { kind: row.kind, note } } });
    return holdView({ ...row, state: 'REJECTED' });
  }
  /** Import: the CREDIT/POINTS payment names its hold; same device, customer and amount, consumed once, in the sale transaction. */
  async function consumeHold(tx, ctx, { deviceId, holdId, method, contactId, amount: value, orderId, paymentId }) {
    const row = UUID.test(holdId ?? '') ? await tx.posPaymentReview.findFirst({ where: { id: holdId, companyId: ctx.companyId, deviceId, kind: method } }) : null;
    if (!row || row.state !== 'CONFIRMED' || row.contactId !== contactId || !D(row.amount).eq(D(value))) return false;
    await lockCustomer(tx, ctx.companyId, contactId);
    const done = await tx.posPaymentReview.updateMany({ where: { id: row.id, state: 'CONFIRMED' }, data: { state: 'CONSUMED', paymentId } });
    if (done.count !== 1) return false;
    if (method === 'CREDIT') await charge(tx, ctx, { contactId, orderId, amount: value, key: `charge:${paymentId}`, authorized: true });
    else await tx.posLoyaltyEntry.create({ data: { companyId: ctx.companyId, contactId, kind: 'REDEEM', points: -row.points, orderId, createdById: ctx.actorId ?? null, idempotencyKey: `redeem:${paymentId}` } });
    return true;
  }

  return { authorizeHold, releaseHold, consumeHold, heldCredit, heldPoints, saveProfile, profileOf, list, charge, reverse, payment, statement, balance, points, overdueAmount, loyaltySetting, saveLoyaltySetting, redeem, earn, onRefund, history, contactOf };
}
