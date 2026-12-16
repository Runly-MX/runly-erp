// F05-C order commands for customers: assign / clear the customer of an open order (reprices with the customer's price group).
import { fail } from './pos-contracts.js';
import { createPosCustomerService } from './pos-customer-service.js';

export function createPosCustomerCommands({ commands, store }) {
  const customers = createPosCustomerService({ prisma: null });
  async function orderCustomer(tx, ctx, data, { orderId }) {
    const value = await store.order(tx, ctx.companyId, orderId, data.expectedVersion);
    if (['PAID', 'CANCELLED', 'REFUNDED'].includes(value.status)) fail('INVALID_TRANSITION', 'La orden ya no admite cambiar el cliente.');
    const used = await tx.posPayment.count({ where: { companyId: ctx.companyId, orderId, status: 'CAPTURED', paymentMethod: { kind: { in: ['CREDIT', 'POINTS'] } } } });
    if (used > 0 && data.contactId !== value.customerId) fail('CUSTOMER_LOCKED', 'La orden ya tiene pagos a crédito o con puntos de este cliente.');
    if (data.contactId) await customers.contactOf(tx, ctx.companyId, data.contactId);
    await tx.posOrder.update({ where: { id: orderId }, data: { customerId: data.contactId ?? null } });
    await store.recalculate(tx, value);
    const after = await store.dto(tx, ctx.companyId, orderId);
    await commands.audit(tx, { ...ctx, entityType: 'PosOrder', entityId: orderId, action: 'pos.order.customer', before: value, after });
    return after;
  }
  return { orderCustomer };
}
