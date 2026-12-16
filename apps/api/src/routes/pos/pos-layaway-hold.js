// Layaway stock holds. A hold exists only while its layaway is ACTIVE and not past due (committedQuota joins the layaway), so
// cancel, settle and expiry release it with no sweeper. Used by the layaway service and by every payment on a layaway order.
import { CommerceError, decimal } from './pos-contracts.js';
import { committedQuota } from './pos-quota-service.js';

const bad = (code, message, status = 409) => new CommerceError(code, message, status);

export function createLayawayHold({ commands }) {
  // Quantity per tracked item of the order's live lines (custom items carry no stock).
  async function trackedLines(tx, order) {
    const lines = await tx.posOrderLine.findMany({ where: { orderId: order.id, voided: false, customItem: false } });
    const products = await tx.catalogProduct.findMany({ where: { companyId: order.companyId, id: { in: [...new Set(lines.map((l) => l.productId).filter(Boolean))] }, trackStock: true }, select: { id: true } });
    const tracked = new Set(products.map((p) => p.id)), totals = new Map();
    for (const l of lines) {
      if (!tracked.has(l.productId)) continue;
      const key = `${l.productId}:${l.variantId ?? 'base'}`;
      totals.set(key, { productId: l.productId, variantId: l.variantId ?? null, quantity: (totals.get(key)?.quantity ?? decimal(0)).plus(l.quantity) });
    }
    return [...totals.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, v]) => v);
  }
  // Replaces the order's hold with its current lines; fails when the outlet does not have that much free stock (balance minus quotas,
  // delegations and other holds). Item locks are the same ones the stock ledger takes, so a concurrent sale and a hold serialize.
  async function hold(tx, order) {
    const items = await trackedLines(tx, order);
    for (const i of items) await commands.lock(tx, `catalog:item:${order.companyId}:${i.productId}:${i.variantId ?? 'base'}`);
    await tx.posLayawayReservation.deleteMany({ where: { orderId: order.id } });
    for (const i of items) {
      const bal = await tx.catalogStockBalance.findFirst({ where: { companyId: order.companyId, productId: i.productId, variantId: i.variantId, outletId: order.outletId } });
      const free = decimal(bal?.quantity ?? 0).minus(await committedQuota(tx, order.companyId, order.outletId, i.productId, i.variantId, order.id));
      if (free.lt(i.quantity)) throw bad('INSUFFICIENT_STOCK', 'No hay existencias libres suficientes para apartar esta mercancía.');
      await tx.posLayawayReservation.create({ data: { companyId: order.companyId, orderId: order.id, outletId: order.outletId, productId: i.productId, variantId: i.variantId, quantity: i.quantity.toFixed(3) } });
    }
  }
  // Called before every payment on a layaway order: the hold must be live and still match the lines.
  async function assertHold(tx, order) {
    const l = await tx.posLayaway.findFirst({ where: { orderId: order.id, companyId: order.companyId, status: 'ACTIVE' } });
    if (!l) return;
    if (l.dueDate.getTime() <= Date.now()) throw bad('LAYAWAY_EXPIRED', 'El apartado venció: su mercancía ya no está reservada. Extiéndelo para volver a reservarla.');
    const held = await tx.posLayawayReservation.findMany({ where: { orderId: order.id } });
    const want = await trackedLines(tx, order), key = (x) => `${x.productId}:${x.variantId ?? 'base'}`;
    const same = held.length === want.length && want.every((w) => decimal(held.find((h) => key(h) === key(w))?.quantity ?? -1).eq(w.quantity));
    if (!same) throw bad('LAYAWAY_LINES_CHANGED', 'Las partidas cambiaron después de apartar: actualiza la reserva del apartado.');
  }
  return { trackedLines, hold, assertHold };
}
