// An invoice that bills an order pulls its inventory items into that order:
// relating an item to the invoice also relates it to the invoice's order, and
// billing an invoice from an order does the same for the items it already has.
// Items that already carry another order are left alone and counted as skipped.
// Receives the transaction client explicitly.
import { MODULE_KEY, supplierNames, writeAudit } from './purchases-shared.js'
import { liveDocumentIds, lockItemLinks } from './inventory-purchase-uniqueness.js'

// The invoice's order is the newest BILLED_FROM to a live order; links to cancelled ones are history.
export async function orderOfInvoice(client, companyId, invoiceId) {
  const relations = await client.entityRelation.findMany({
    where: { companyId, sourceModule: MODULE_KEY, sourceType: 'purchase_invoice', sourceId: invoiceId, targetType: 'purchase_order', relationType: 'BILLED_FROM' },
    orderBy: { createdAt: 'desc' },
    select: { targetId: true },
  })
  if (!relations.length) return null
  const live = await liveDocumentIds(client, companyId, 'PURCHASED_IN', relations.map(row => row.targetId))
  return relations.find(row => live.has(row.targetId))?.targetId ?? null
}

// Ids of invoices with a live order ('invoices') or of orders with a live invoice ('orders').
// shortcut: callers pass these to NOT IN; fine for tens of thousands, move to NOT EXISTS past that.
export async function documentsWithCounterpart(client, companyId, kind) {
  const rows = kind === 'invoices'
    ? await client.$queryRaw`SELECT DISTINCT r.source_id AS id FROM entity_relation r
        JOIN purchase_order o ON o.id = r.target_id AND o.company_id = r.company_id AND o.status <> 'CANCELLED'
        WHERE r.company_id = ${companyId}::uuid AND r.source_module = ${MODULE_KEY} AND r.source_type = 'purchase_invoice' AND r.target_type = 'purchase_order' AND r.relation_type = 'BILLED_FROM'`
    : await client.$queryRaw`SELECT DISTINCT r.target_id AS id FROM entity_relation r
        JOIN purchase_invoice i ON i.id = r.source_id AND i.company_id = r.company_id AND i.status <> 'CANCELLED'
        WHERE r.company_id = ${companyId}::uuid AND r.source_module = ${MODULE_KEY} AND r.source_type = 'purchase_invoice' AND r.target_type = 'purchase_order' AND r.relation_type = 'BILLED_FROM'`
  return rows.map(row => row.id)
}

// { id, number, status, supplierName } of the order the invoice bills, or null.
export async function orderSummaryOfInvoice(client, companyId, invoiceId) {
  const orderId = await orderOfInvoice(client, companyId, invoiceId)
  if (!orderId) return null
  const order = await client.purchaseOrder.findFirst({ where: { id: orderId, companyId }, select: { id: true, number: true, status: true, supplierId: true } })
  if (!order) return null
  const names = await supplierNames(client, companyId, [order.supplierId])
  return { id: order.id, number: order.number, status: order.status, supplierName: names.get(order.supplierId) ?? null }
}

export async function invoiceItemIds(client, companyId, invoiceId) {
  const rows = await client.entityRelation.findMany({
    where: { companyId, sourceModule: MODULE_KEY, sourceType: 'purchase_invoice', sourceId: invoiceId, targetType: 'inventory_item', relationType: 'INVOICED_ITEM' },
    select: { targetId: true },
  })
  return rows.map(row => row.targetId)
}

// Returns { orderId, linked, skipped } (orderId null when the invoice has no order).
export async function linkItemsToInvoiceOrder(tx, { companyId, actorId, invoiceId, itemIds, orderId = null }) {
  const targetOrderId = orderId ?? await orderOfInvoice(tx, companyId, invoiceId)
  const ids = [...new Set(itemIds ?? [])]
  if (!targetOrderId || !ids.length) return { orderId: targetOrderId, linked: 0, skipped: 0 }
  await lockItemLinks(tx, companyId, 'PURCHASED_IN', ids)
  const existing = await tx.entityRelation.findMany({
    where: { companyId, sourceModule: MODULE_KEY, sourceType: 'purchase_order', targetType: 'inventory_item', relationType: 'PURCHASED_IN', targetId: { in: ids } },
    select: { targetId: true, sourceId: true },
  })
  // Only live orders count: an item whose order was cancelled can take the invoice's order.
  const live = await liveDocumentIds(tx, companyId, 'PURCHASED_IN', existing.map(row => row.sourceId))
  const withOrder = new Map(existing.filter(row => live.has(row.sourceId)).map(row => [row.targetId, row.sourceId]))
  const pending = ids.filter(id => !withOrder.has(id))
  const skipped = ids.filter(id => withOrder.has(id) && withOrder.get(id) !== targetOrderId).length
  if (pending.length) {
    await tx.entityRelation.createMany({
      data: pending.map(targetId => ({
        companyId, sourceModule: MODULE_KEY, sourceType: 'purchase_order', sourceId: targetOrderId,
        targetModule: 'runly.inventory', targetType: 'inventory_item', targetId,
        relationType: 'PURCHASED_IN', origin: 'AUTOMATIC', createdById: actorId || null,
      })),
      skipDuplicates: true,
    })
    await writeAudit(tx, {
      companyId, actorId, entityType: 'purchase_invoice', entityId: invoiceId, action: 'purchase.relation.order_from_invoice',
      metadata: { orderId: targetOrderId, itemIds: pending },
    })
  }
  return { orderId: targetOrderId, linked: pending.length, skipped }
}
