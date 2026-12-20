// W6: Website orders hold and release stock through the shared Catalog stock engine (same balances, locks and movement ledger as POS).
// A reservation is a real exit (`WEBSITE_ORDER`), so the register and other buyers see it at once; payment consumes it, expiry/failure/
// cancellation writes the reversal (`WEBSITE_RELEASE`) exactly once (operation keys), refunds may restock part of it (`WEBSITE_RESTOCK`).
import { createCatalogCommerceStock } from '../routes/catalog/catalog-commerce-stock.js'
import { WebsiteServiceError } from '../routes/website/service-helpers.js'

export function createWebsiteCommerceStock({ prisma }) {
  const stock = createCatalogCommerceStock({ prisma })

  /**
   * lines: website_order_line rows (id, productId, variantId, quantity, trackStock). Throws `out_of_stock` with the failing line.
   * `late`: a payment that arrived after the hold was released takes the units again under its own operation keys.
   */
  async function reserve(tx, order, lines, { late = false } = {}) {
    const tracked = lines.filter((l) => l.trackStock)
    if (!tracked.length) return false
    await stock.lockItems(tx, order.companyId, tracked)
    for (const line of [...tracked].sort((a, b) => `${a.productId}:${a.variantId ?? ''}`.localeCompare(`${b.productId}:${b.variantId ?? ''}`))) {
      try {
        await stock.move(tx, { companyId: order.companyId, actorId: null, productId: line.productId, variantId: line.variantId ?? null, outletId: order.stockOutletId ?? null,
          delta: -line.quantity, operationKey: `website:${order.id}:${line.id}${late ? ':late' : ''}`, sourceType: 'WEBSITE_ORDER', sourceId: order.id, sourceLineId: line.id, reason: `Pedido web #${order.orderNumber}` })
      } catch (error) {
        if (error?.code === 'INSUFFICIENT_STOCK') throw Object.assign(new WebsiteServiceError('No hay existencias suficientes.', 409, 'out_of_stock'), { productId: line.productId, variantId: line.variantId ?? null })
        throw error
      }
    }
    return true
  }

  async function heldMovements(tx, order) {
    return tx.catalogStockMovement.findMany({ where: { companyId: order.companyId, sourceType: 'WEBSITE_ORDER', sourceId: order.id }, orderBy: { id: 'asc' } })
  }

  /** Returns every unit still held by the order (expiry, failed payment, cancellation). Idempotent. */
  async function release(tx, order, reason = 'Liberación de reserva web') {
    const held = await heldMovements(tx, order)
    if (!held.length) return 0
    await stock.lockItems(tx, order.companyId, held)
    let released = 0
    for (const original of held) {
      const back = await tx.catalogStockMovement.aggregate({ where: { companyId: order.companyId, reversalOfId: original.id }, _sum: { quantityDelta: true } })
      const remaining = -Number(original.quantityDelta) - Number(back._sum.quantityDelta ?? 0)
      if (remaining <= 0) continue
      await stock.move(tx, { companyId: order.companyId, actorId: null, productId: original.productId, variantId: original.variantId, outletId: original.outletId,
        delta: remaining, operationKey: `website-release:${order.id}:${original.sourceLineId}${original.operationKey?.endsWith(':late') ? ':late' : ''}`, sourceType: 'WEBSITE_RELEASE', sourceId: order.id, sourceLineId: original.sourceLineId,
        reversalOfId: original.id, reason: `${reason} #${order.orderNumber}` })
      released += remaining
    }
    return released
  }

  /** Puts back `quantity` units of one order line after a refund; bounded by what that line took out. */
  async function restock(tx, order, line, quantity, refundKey, actorId = null) {
    const taken = (await heldMovements(tx, order)).filter((m) => m.sourceLineId === line.id)
    if (!taken.length) return false
    await stock.lockItems(tx, order.companyId, taken)
    // After a late payment the line has a released exit and a live one: restock against the one with units still out.
    let original = null
    for (const m of taken) {
      const back = await tx.catalogStockMovement.aggregate({ where: { companyId: order.companyId, reversalOfId: m.id }, _sum: { quantityDelta: true } })
      if (Number(back._sum.quantityDelta ?? 0) + quantity <= -Number(m.quantityDelta)) { original = m; break }
    }
    if (!original) throw new WebsiteServiceError('La reposición excede lo que salió del inventario.', 409, 'restock_exceeds')
    await stock.move(tx, { companyId: order.companyId, actorId, productId: original.productId, variantId: original.variantId, outletId: original.outletId,
      delta: quantity, operationKey: `website-restock:${refundKey}:${line.id}`, sourceType: 'WEBSITE_RESTOCK', sourceId: order.id, sourceLineId: line.id,
      reversalOfId: original.id, reason: `Devolución pedido web #${order.orderNumber}` })
    return true
  }

  return { reserve, release, restock }
}
