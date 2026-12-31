// AirFlow closure D2/D3: transfer verification and card reconciliation. Every state change past PENDING is a person's
// decision with their id; a transfer counts as received only after someone other than the requester confirms it against
// the bank, and a card is settled only when someone matches it with the terminal batch. Runly never decides either.
import { CommerceError, amount, decimal } from './pos-contracts.js';
import { auditOperator } from '../../services/pos-people.js';

const bad = (code, message, status = 409) => new CommerceError(code, message, status);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ATTEMPT = /^[0-9a-f-]{36}$/i;
const text = (v, max) => (v == null || v === '' ? null : String(v).trim().slice(0, max) || null);
const money = (v) => {
  const d = decimal(v ?? 0);
  if (!d.isFinite() || d.lte(0) || d.decimalPlaces() > 2 || d.gte(1e10)) throw bad('VALIDATION_ERROR', 'Importe inválido.', 400);
  return d;
};
const view = (r) => r && ({ id: r.id, kind: r.kind, state: r.state, amount: decimal(r.amount).toFixed(2), contactId: r.contactId, points: r.points, reference: r.reference, bankReference: r.bankReference, note: r.note,
  paymentId: r.paymentId, deviceId: r.deviceId, requestedById: r.requestedById, decidedById: r.decidedById, decidedAt: r.decidedAt, createdAt: r.createdAt });

export function createPosPaymentReviewService({ prisma }) {
  const audit = (db, companyId, actorId, id, action, metadata) =>
    auditOperator(db, { companyId, actorId: actorId ?? null, moduleKey: 'runly.pos', entityType: 'pos_payment_review', entityId: id, action, metadata });

  /** Register side: a transfer the customer says they sent. Idempotent per device and charge attempt. */
  async function requestTransfer({ companyId, deviceId, operatorId, attemptId, amount: value, reference, bank }) {
    if (!ATTEMPT.test(attemptId ?? '')) throw bad('VALIDATION_ERROR', 'Intento de cobro inválido.', 400);
    const ref = text(reference, 80);
    if (!ref || ref.length < 4) throw bad('VALIDATION_ERROR', 'Escribe la referencia de la transferencia.', 400);
    const v = money(value);
    const where = { companyId_deviceId_attemptId_kind: { companyId, deviceId, attemptId, kind: 'TRANSFER' } };
    const again = await prisma.posPaymentReview.findUnique({ where });
    if (again) {
      if (!decimal(again.amount).eq(v) || again.reference !== ref) throw bad('IDEMPOTENCY_CONFLICT', 'Este cobro ya registró otra transferencia.');
      return view(again);
    }
    const row = await prisma.posPaymentReview.create({ data: { companyId, kind: 'TRANSFER', deviceId, attemptId, amount: amount(v), reference: ref, note: text(bank, 60), requestedById: operatorId } });
    await audit(prisma, companyId, operatorId, row.id, 'pos.transfer.request', { amount: row.amount.toString(), deviceId });
    return view(row);
  }

  /** ERP side: a cashier registers a transfer for an order; it waits in Conciliación (no device, keyed by the order). */
  async function requestErpTransfer({ companyId, actorId, orderId, amount: value, reference }) {
    if (!UUID.test(orderId ?? '')) throw bad('VALIDATION_ERROR', 'Orden inválida.', 400);
    const ref = text(reference, 80);
    if (!ref || ref.length < 4) throw bad('VALIDATION_ERROR', 'Escribe la referencia de la transferencia.', 400);
    const v = money(value);
    const order = await prisma.posOrder.findFirst({ where: { id: orderId, companyId }, select: { id: true, status: true } });
    if (!order) throw bad('NOT_FOUND', 'Orden no encontrada.', 404);
    if (['PAID', 'CANCELLED', 'REFUNDED'].includes(order.status)) throw bad('INVALID_TRANSITION', 'La orden no admite pagos.');
    // The same reference and amount for the same order is the same request (a retry), whatever its state.
    const again = await prisma.posPaymentReview.findFirst({ where: { companyId, kind: 'TRANSFER', deviceId: null, attemptId: orderId, reference: ref, state: { in: ['PENDING', 'CONFIRMED'] } } });
    if (again) { if (!decimal(again.amount).eq(v)) throw bad('IDEMPOTENCY_CONFLICT', 'Esa referencia ya se registró con otro importe.'); return view(again); }
    const row = await prisma.posPaymentReview.create({ data: { companyId, kind: 'TRANSFER', attemptId: orderId, amount: amount(v), reference: ref, requestedById: actorId } });
    await audit(prisma, companyId, actorId, row.id, 'pos.transfer.request', { amount: row.amount.toString(), orderId });
    return view(row);
  }

  /** ERP collector: a customer says they paid an abono by transfer; it waits in Conciliación (keyed `abono:<contact>`). */
  async function requestAbonoTransfer({ companyId, actorId, contactId, amount: value, reference }) {
    if (!UUID.test(contactId ?? '')) throw bad('VALIDATION_ERROR', 'Cliente inválido.', 400);
    const ref = text(reference, 80);
    if (!ref || ref.length < 4) throw bad('VALIDATION_ERROR', 'Escribe la referencia de la transferencia.', 400);
    const v = money(value);
    const contact = await prisma.contact.findFirst({ where: { id: contactId, companyId }, select: { id: true } });
    if (!contact) throw bad('NOT_FOUND', 'Cliente no encontrado.', 404);
    const attemptId = `abono:${contactId}`;
    const again = await prisma.posPaymentReview.findFirst({ where: { companyId, kind: 'TRANSFER', deviceId: null, attemptId, reference: ref, state: { in: ['PENDING', 'CONFIRMED'] } } });
    if (again) { if (!decimal(again.amount).eq(v)) throw bad('IDEMPOTENCY_CONFLICT', 'Esa referencia ya se registró con otro importe.'); return view(again); }
    const row = await prisma.posPaymentReview.create({ data: { companyId, kind: 'TRANSFER', attemptId, contactId, amount: amount(v), reference: ref, requestedById: actorId } });
    await audit(prisma, companyId, actorId, row.id, 'pos.transfer.request', { amount: row.amount.toString(), contactId, abono: true });
    return view(row);
  }

  async function reviewStatus(companyId, id) {
    const row = UUID.test(id ?? '') ? await prisma.posPaymentReview.findFirst({ where: { id, companyId, kind: 'TRANSFER' } }) : null;
    if (!row) throw bad('NOT_FOUND', 'Transferencia no encontrada.', 404);
    return view(row);
  }

  async function transferStatus({ companyId, deviceId, attemptId }) {
    const row = await prisma.posPaymentReview.findUnique({ where: { companyId_deviceId_attemptId_kind: { companyId, deviceId, attemptId: String(attemptId ?? ''), kind: 'TRANSFER' } } });
    if (!row) throw bad('NOT_FOUND', 'No hay transferencia registrada para este cobro.', 404);
    return view(row);
  }

  /** ERP: confirm (with the bank movement) or reject (with the reason). The requester can never confirm their own. */
  async function decide(companyId, actorId, id, body = {}) {
    if (!UUID.test(id ?? '')) throw bad('VALIDATION_ERROR', 'Registro inválido.', 400);
    const confirm = body.decision === 'CONFIRM';
    if (!confirm && body.decision !== 'REJECT') throw bad('VALIDATION_ERROR', 'Decisión inválida.', 400);
    const bankReference = text(body.bankReference, 80), note = text(body.note, 300);
    if (confirm && !bankReference) throw bad('VALIDATION_ERROR', 'Escribe el movimiento bancario que comprobaste.', 400);
    if (!confirm && !note) throw bad('VALIDATION_ERROR', 'Escribe el motivo del rechazo.', 400);
    return prisma.$transaction(async (tx) => {
      const row = await tx.posPaymentReview.findFirst({ where: { id, companyId, kind: 'TRANSFER' } });
      if (!row) throw bad('NOT_FOUND', 'Transferencia no encontrada.', 404);
      if (row.state !== 'PENDING') throw bad('INVALID_TRANSITION', 'Esta transferencia ya fue decidida.');
      if (row.requestedById && row.requestedById === actorId) throw bad('FOUR_EYES', 'Quien registró la transferencia no puede confirmarla.', 403);
      const done = await tx.posPaymentReview.updateMany({ where: { id, state: 'PENDING' }, data: { state: confirm ? 'CONFIRMED' : 'REJECTED', bankReference, note: note ?? row.note, decidedById: actorId, decidedAt: new Date() } });
      if (done.count !== 1) throw bad('INVALID_TRANSITION', 'Esta transferencia ya fue decidida.');
      await audit(tx, companyId, actorId, id, confirm ? 'pos.transfer.confirm' : 'pos.transfer.reject', { bankReference, note });
      return view(await tx.posPaymentReview.findUnique({ where: { id } }));
    });
  }

  /** Import side: a TRANSFER payment needs a confirmed, unconsumed request of the same device and amount. */
  async function consumeTransfer(tx, { companyId, deviceId, reviewId, amount: value, paymentId, orderId, contactId }) {
    // A register request belongs to its device; an ERP request (no device) to its order, an abono request to its customer.
    const scope = deviceId ? {} : contactId ? { attemptId: `abono:${contactId}`, contactId } : { attemptId: orderId };
    const row = UUID.test(reviewId ?? '') ? await tx.posPaymentReview.findFirst({ where: { id: reviewId, companyId, deviceId: deviceId ?? null, kind: 'TRANSFER', ...scope } }) : null;
    if (!row || row.state !== 'CONFIRMED' || !decimal(row.amount).eq(decimal(value))) return false;
    const done = await tx.posPaymentReview.updateMany({ where: { id: row.id, state: 'CONFIRMED' }, data: { state: 'CONSUMED', paymentId } });
    return done.count === 1;
  }

  /** A captured card payment starts "por conciliar" until it is matched with the bank batch. `batch`: the provider already did. */
  async function cardCaptured(tx, { companyId, paymentId, amount: value, reference, deviceId = null, batch = null }) {
    return tx.posPaymentReview.create({ data: { companyId, kind: 'CARD', paymentId, deviceId, amount: amount(decimal(value)), reference: text(reference, 80), ...(batch ? { state: 'RECONCILED', bankReference: batch, decidedAt: new Date() } : {}) } });
  }

  /** ERP: match card payments with the terminal batch or bank settlement. Only "por conciliar" rows move. */
  async function reconcile(companyId, actorId, body = {}) {
    const ids = Array.isArray(body.ids) ? [...new Set(body.ids)].filter((x) => UUID.test(x)) : [];
    const batch = text(body.batchReference, 80);
    if (!ids.length || ids.length > 500) throw bad('VALIDATION_ERROR', 'Selecciona entre 1 y 500 pagos.', 400);
    if (!batch) throw bad('VALIDATION_ERROR', 'Escribe el lote o la liquidación con que conciliaste.', 400);
    return prisma.$transaction(async (tx) => {
      const done = await tx.posPaymentReview.updateMany({ where: { companyId, kind: 'CARD', state: 'PENDING', id: { in: ids } }, data: { state: 'RECONCILED', bankReference: batch, decidedById: actorId, decidedAt: new Date() } });
      await audit(tx, companyId, actorId, ids[0], 'pos.card.reconcile', { ids, batchReference: batch, reconciled: done.count });
      return { reconciled: done.count, skipped: ids.length - done.count };
    });
  }

  async function list(companyId, q = {}) {
    const kinds = String(q.kind ?? '').split(',').filter((k) => ['CARD', 'TRANSFER', 'CREDIT', 'POINTS'].includes(k));
    const kind = kinds.length > 1 ? { in: kinds } : kinds[0];
    const state = ['PENDING', 'CONFIRMED', 'REJECTED', 'CONSUMED', 'RECONCILED'].includes(q.state) ? q.state : undefined;
    const size = Math.min(200, Math.max(1, Number.parseInt(q.pageSize, 10) || 50)), page = Math.max(1, Number.parseInt(q.page, 10) || 1);
    // stale=true: register holds still unused after 24 h, for a person to release ("Autorizaciones sin venta").
    const until = q.stale === 'true' ? new Date(Date.now() - 86_400_000) : q.to ? new Date(q.to) : null;
    const createdAt = { ...(q.from ? { gte: new Date(q.from) } : {}), ...(until ? { lt: until } : {}) };
    const where = { companyId, ...(kind ? { kind } : {}), ...(state ? { state } : {}), ...(Object.keys(createdAt).length ? { createdAt } : {}) };
    const [rows, total] = await Promise.all([prisma.posPaymentReview.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * size, take: size }), prisma.posPaymentReview.count({ where })]);
    return { data: rows.map(view), total, page, pageSize: size };
  }

  return { requestTransfer, requestErpTransfer, requestAbonoTransfer, reviewStatus, transferStatus, decide, consumeTransfer, cardCaptured, reconcile, list };
}
