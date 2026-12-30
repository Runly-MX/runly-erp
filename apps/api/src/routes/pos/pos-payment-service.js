import { amount, decimal, fail, json, money, sum } from './pos-contracts.js';
import {createPosAllocationsService} from './pos-allocations-service.js';
import { createPosCustomerService } from './pos-customer-service.js';
import { createLayawayHold } from './pos-layaway-hold.js';
import { createPosPaymentReviewService } from './pos-payment-review-service.js';
import { createPosCardTerminalService } from './pos-card-terminal-service.js';

export function createPosPaymentService({ commands, store }) {
  const allocations=createPosAllocationsService({commands,store});
  const customers=createPosCustomerService({prisma:null});
  const layawayHold=createLayawayHold({commands});
  const reviews=createPosPaymentReviewService({prisma:null});
  const cards=createPosCardTerminalService({prisma:null});
  async function payment(tx, ctx, data, { orderId }) {
    const initial = await store.row(tx, 'posOrder', ctx.companyId, orderId);
    if(initial.experience==='RETAIL'&&!data.sessionId)fail('VALIDATION_ERROR','Tienda requiere una sesión de caja explícita; no utiliza un turno de mesero.',400);
    const container = data.sessionId
      ? await store.session(tx, ctx.companyId, data.sessionId, initial.outletId, initial.experience==='RESTAURANT'?undefined:initial.terminalId)
      : await store.shift(tx, ctx.companyId, ctx.actorId, initial.outletId);
    const value = await store.order(tx, ctx.companyId, orderId, data.expectedVersion);
    store.knownCurrency(value);
    if (data.sessionId) {
      store.knownCurrency(container);
      if (container.currency !== value.currency) fail('CURRENCY_MISMATCH', 'La caja y la orden usan monedas diferentes.');
    }
    if (['PAID','CANCELLED','REFUNDED'].includes(value.status)) fail('INVALID_TRANSITION', 'La orden no admite pagos.');
    await allocations.validate(tx,value,data.allocations,data.amount);
    const method = await store.row(tx, 'posPaymentMethod', ctx.companyId, data.paymentMethodId, { enabled: true });
    const onAccount = ['CREDIT', 'POINTS'].includes(method.kind);
    if (!['CASH','CARD','TRANSFER'].includes(method.kind) && !onAccount) fail('VALIDATION_ERROR', 'Método de pago no admitido.', 400);
    if (onAccount && !value.customerId) fail('CUSTOMER_REQUIRED', 'Asigna un cliente a la orden para pagar con crédito o puntos.', 409);
    if (method.requiresReference && !onAccount && method.kind !== 'TRANSFER' && !data.reference && !data.cardChargeId) fail('VALIDATION_ERROR', 'El método requiere referencia.', 400);
    // A transfer is never "received" because a reference was typed: it applies only with a request another person confirmed.
    if (method.kind === 'TRANSFER' && !data.transferReviewId) fail('TRANSFER_UNVERIFIED', 'Registra la transferencia y espera a que otra persona la confirme en Conciliación.', 409);
    if (method.kind !== 'TRANSFER' && data.transferReviewId) fail('VALIDATION_ERROR', 'Solo una transferencia lleva confirmación.', 400);
    if (method.kind !== 'CARD' && data.cardChargeId) fail('VALIDATION_ERROR', 'Solo una tarjeta lleva cobro de terminal.', 400);
    const applied = money(data.amount);
    const remaining = decimal(value.totalAmount).minus(value.paidAmount).plus(value.refundedAmount);
    if (applied.gt(remaining)) fail('VALIDATION_ERROR', 'El pago excede el saldo pendiente.', 400);
    const captured = await tx.posPayment.findMany({ where: { companyId: ctx.companyId, orderId, status: 'CAPTURED' } });
    if (!sum(captured, 'amount').eq(value.paidAmount)) fail('RECONCILIATION_REQUIRED', 'El saldo histórico no coincide con sus pagos.');
    const cash = method.kind === 'CASH';
    if (!cash && data.tenderedAmount !== undefined) fail('VALIDATION_ERROR', 'Este método no admite efectivo recibido.', 400);
    const tendered = cash ? money(data.tenderedAmount ?? data.amount) : null;
    if (tendered?.lt(applied)) fail('VALIDATION_ERROR', 'El efectivo recibido es menor al pago aplicado.', 400);
    // No capture, including an advance, may bypass the branch-stock gate.
    await layawayHold.assertHold(tx, value);
    await store.stockGate(tx, value);
    const paidAmount = decimal(value.paidAmount).plus(applied);
    const fullyPaid = paidAmount.minus(value.refundedAmount).eq(value.totalAmount);
    if (fullyPaid) await store.stockSale(tx, value, ctx.actorId);
    const created = await tx.posPayment.create({ data: { companyId: ctx.companyId, orderId, paymentMethodId: method.id,
      amount: amount(applied), tenderedAmount: tendered ? amount(tendered) : null,
      changeAmount: tendered ? amount(tendered.minus(applied)) : null, reference: data.reference,
      sessionId: data.sessionId ?? null, waiterShiftId: data.sessionId ? null : container.id,
      status: 'CAPTURED', createdById: ctx.actorId,
    } });
    if (method.kind === 'CREDIT') await customers.charge(tx, ctx, { contactId: value.customerId, orderId, amount: applied, key: `charge:${created.id}` });
    if (method.kind === 'POINTS') await customers.redeem(tx, ctx, { contactId: value.customerId, orderId, amount: applied, paymentKey: `redeem:${created.id}` });
    // AirFlow closure: a card starts por conciliar; a transfer consumes its confirmed request exactly once.
    // One the terminal approved arrives reconciled by the provider, with its own reference.
    if (method.kind === 'CARD') {
      const charge = data.cardChargeId ? await cards.consume(tx, { companyId: ctx.companyId, chargeId: data.cardChargeId, orderId, amount: applied, paymentId: created.id }) : null;
      if (data.cardChargeId && !charge) fail('CARD_CHARGE_INVALID', 'Ese cobro de la terminal no está aprobado, ya se aplicó o es de otro importe.', 409);
      if (charge) Object.assign(created, await tx.posPayment.update({ where: { id: created.id }, data: { reference: charge.reference } }));
      await reviews.cardCaptured(tx, { companyId: ctx.companyId, paymentId: created.id, amount: applied, reference: charge?.reference ?? data.reference, batch: charge?.batch });
    }
    if (method.kind === 'TRANSFER' && !await reviews.consumeTransfer(tx, { companyId: ctx.companyId, deviceId: null, reviewId: data.transferReviewId, amount: applied, paymentId: created.id, orderId }))
      fail('TRANSFER_UNVERIFIED', 'La transferencia no está confirmada, ya se aplicó o es de otro importe u orden.', 409);
    if(data.allocations.length)await allocations.save(tx,value,created.id,data.allocations);
    if (!data.sessionId && cash) await tx.posWaiterShift.update({ where: { id: container.id }, data: { expectedCashAmount: { increment: amount(applied) } } });
    await store.advanceOrder(tx, value, { paidAmount: amount(paidAmount),
      ...(fullyPaid ? { status: 'PAID', paidAt: new Date(), stockStatus: 'APPLIED' } : {}),
    });
    if (fullyPaid) await customers.earn(tx, ctx, value);
    if (fullyPaid) await tx.posLayaway.updateMany({ where: { orderId, companyId: ctx.companyId, status: 'ACTIVE' }, data: { status: 'SETTLED' } });
    if (fullyPaid) await store.releaseTable(tx, value, 'DIRTY');
    const receipt = fullyPaid ? await store.receipt(tx, value, 'SALE') : null;
    const order = await store.dto(tx, ctx.companyId, orderId);
    const result = { payment: json({ ...created, currency: value.currency }), order, receiptId: receipt?.id ?? null };
    await commands.audit(tx, { ...ctx, entityType: 'PosPayment', entityId: created.id, action: 'pos.payment.create', before: value, after: result });
    return result;
  }

  return { payment };
}
