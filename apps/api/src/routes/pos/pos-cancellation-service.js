import { createPosRefundService } from './pos-refund-service.js';
import { decimal, fail, json } from './pos-contracts.js';

/**
 * R06: commercial cancellation of a CONFIRMED sale. The sale, its payments and its stock movements are never edited:
 * the compensation is a full refund (cash out of the open register, stock back, allocations reduced) linked to an
 * independent cancellation record, and the document is a CANCELLATION receipt that repeats the sale's folio.
 * Not a CFDI cancellation. Safe initial policy: a sale that already had any refund keeps the refund flow.
 */
export function createPosCancellationService({ commands, store }) {
  const { refundCore } = createPosRefundService({ commands, store });

  async function cancelSale(tx, ctx, data, { orderId }) {
    const order = await store.row(tx, 'posOrder', ctx.companyId, orderId);
    // Serialise concurrent attempts on the same sale before reading its cancellation state.
    await commands.lock(tx, `cancel-sale:${ctx.companyId}:${orderId}`);
    if (await tx.posSaleCancellation.findUnique({ where: { orderId } })) fail('ALREADY_CANCELLED', 'La venta ya fue cancelada.');
    if (order.status !== 'PAID') fail('INVALID_TRANSITION', 'Solo se cancela una venta confirmada y pagada.');
    if (decimal(order.refundedAmount).gt(0)) fail('CANCEL_AFTER_REFUND', 'La venta ya tiene devoluciones: continúa con el flujo de devolución.');
    const lines = (await tx.posOrderLine.findMany({ where: { orderId, voided: false }, orderBy: { createdAt: 'asc' } }))
      .map((l) => ({ orderLineId: l.id, quantity: decimal(l.quantity).toFixed(3), restock: true }));
    if (!lines.length) fail('INVALID_TRANSITION', 'La venta no tiene líneas que cancelar.');
    const captures = await tx.posPayment.findMany({ where: { companyId: ctx.companyId, orderId, status: 'CAPTURED' }, orderBy: [{ paidAt: 'asc' }, { id: 'asc' }] });
    const payments = captures.map((p) => {
      const reference = data.references.find((r) => r.paymentId === p.id)?.reference;
      return { paymentId: p.id, amount: decimal(p.amount).toFixed(2), ...(reference ? { reference } : {}) };
    });
    if (!payments.length) fail('RECONCILIATION_REQUIRED', 'La venta no tiene pagos capturados.');
    const done = await refundCore(tx, ctx, { expectedVersion: data.expectedVersion, reason: data.reason, sessionId: data.sessionId, lines, payments }, { orderId }, true);
    const original = await tx.posReceipt.findFirst({ where: { id: done.receiptId } });
    const row = await tx.posSaleCancellation.create({ data: { companyId: ctx.companyId, orderId, refundId: done.refund.id, receiptId: done.receiptId,
      sessionId: data.sessionId, folioText: original?.folioText ?? null, reason: data.reason, createdById: ctx.actorId } });
    await commands.audit(tx, { ...ctx, entityType: 'PosSaleCancellation', entityId: row.id, action: 'pos.sale.cancel', before: order,
      after: { cancellation: json(row), refundId: done.refund.id, receiptId: done.receiptId }, metadata: { orderId, folioText: row.folioText } });
    return { ...done, order: await store.dto(tx, ctx.companyId, orderId), cancellation: json(row) };
  }
  return { cancelSale };
}
