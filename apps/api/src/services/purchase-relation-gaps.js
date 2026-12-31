// Missing invoice -> order relations: suggestions, preview and relating several
// invoices at once. Deterministic rules; nothing is related without confirmation.
import { Prisma } from '@prisma/client'
import { MODULE_KEY, PurchasesServiceError, dateKey, notFound, num, supplierNames } from './purchases-shared.js'
import { createPurchaseEconomicMode } from './purchase-economic-mode.js'
import { invoiceItemIds, orderSummaryOfInvoice } from './purchase-relation-cascade.js'
import { itemsWithOtherDocument } from './inventory-purchase-uniqueness.js'

const MAX_SUGGESTIONS = 50
const MAX_INVOICES = 50
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const totalKey = row => (row.supplierId && Number(row.total) > 0 ? `${row.supplierId}|${row.currency}|${Number(row.total)}` : null)
const groupBy = (rows, keyOf) => {
  const out = new Map()
  for (const row of rows) {
    const key = keyOf(row)
    if (!key) continue
    if (!out.has(key)) out.set(key, [])
    out.get(key).push(row)
  }
  return out
}

// invoices: live ones [{ id, caseId, supplierId, currency, total, orderId, items, willTake }]
// orders: live ones [{ id, caseId, supplierId, currency, total, invoiced }]
// shared: [{ invoiceId, orderId, count }] for invoices without order.
export function matchSuggestions({ invoices = [], orders = [], shared = [] }) {
  const orderById = new Map(orders.map(order => [order.id, order]))
  const sharedByInvoice = groupBy(shared.filter(row => orderById.has(row.orderId)), row => row.invoiceId)
  const byCase = groupBy(orders, order => order.caseId)
  const free = groupBy(orders.filter(order => !order.invoiced), totalKey)
  const pendingByTotal = groupBy(invoices.filter(invoice => !invoice.orderId), totalKey)
  const out = []
  const push = (kind, invoice, orderId, reasons) => {
    const order = orderById.get(orderId)
    out.push({
      key: `${kind}:${invoice.id}:${orderId}`, kind, invoiceId: invoice.id, orderId, reasons,
      items: invoice.items ?? 0, willTake: invoice.willTake ?? 0,
      differentSupplier: Boolean(order && invoice.supplierId && order.supplierId && invoice.supplierId !== order.supplierId),
    })
  }
  for (const invoice of invoices) {
    if (invoice.orderId) {
      if (invoice.willTake > 0 && orderById.has(invoice.orderId)) push('COMPLETE', invoice, invoice.orderId, [{ code: 'MISSING_ITEMS', count: invoice.willTake }])
      continue
    }
    const matches = []
    const items = [...(sharedByInvoice.get(invoice.id) ?? [])].sort((a, b) => b.count - a.count)
    if (items.length) {
      if (items[1]?.count === items[0].count) continue
      matches.push({ code: 'SHARED_ITEMS', orderId: items[0].orderId, count: items[0].count })
    }
    const sameCase = byCase.get(invoice.caseId) ?? []
    if (sameCase.length === 1) matches.push({ code: 'SAME_CASE', orderId: sameCase[0].id })
    const key = totalKey(invoice)
    if (key && free.get(key)?.length === 1 && pendingByTotal.get(key).length === 1) matches.push({ code: 'SAME_SUPPLIER_TOTAL', orderId: free.get(key)[0].id })
    if (!matches.length) continue
    const { orderId } = matches[0]
    push('RELATE', invoice, orderId, matches.filter(match => match.orderId === orderId).map(({ orderId: _orderId, ...reason }) => reason))
  }
  return out
}

// What billing `orderId` does to the invoice's items. Items whose order is cancelled take the new one.
export async function invoiceItemPlan(client, companyId, invoiceId, orderId) {
  const ids = await invoiceItemIds(client, companyId, invoiceId)
  const kept = new Set(await itemsWithOtherDocument(client, companyId, 'PURCHASED_IN', ids, orderId))
  const already = new Set((ids.length ? await client.entityRelation.findMany({
    where: { companyId, sourceType: 'purchase_order', sourceId: orderId, targetType: 'inventory_item', relationType: 'PURCHASED_IN', targetId: { in: ids } },
    select: { targetId: true },
  }) : []).map(row => row.targetId))
  return { items: ids.length, willTake: ids.filter(id => !kept.has(id) && !already.has(id)).length, keepOther: kept.size }
}

// Orders or invoices whose internal number or documentary reference is `folio`
// (case-insensitive). Live ones win over cancelled ones.
export async function documentsByFolio(prisma, companyId, kind, folio) {
  const wanted = String(folio ?? '').trim().toLowerCase()
  if (!wanted) return []
  const economics = createPurchaseEconomicMode({ prisma })
  const model = prisma[kind === 'invoice' ? 'purchaseInvoice' : 'purchaseOrder']
  const referenceIds = await economics.matchingIds(companyId, wanted, `purchase_${kind}`)
  const rows = await model.findMany({
    where: { companyId, OR: [{ number: { equals: wanted, mode: 'insensitive' } }, ...(referenceIds.length ? [{ id: { in: referenceIds } }] : [])] },
    select: { id: true, number: true, status: true, supplierId: true },
    take: 50,
  })
  const references = referenceIds.length ? await economics.references(companyId, rows.map(row => row.id)) : new Map()
  const exact = rows.map(row => ({ ...row, reference: references.get(row.id) ?? null }))
    .filter(row => [row.number, row.reference].some(value => String(value ?? '').toLowerCase() === wanted))
  const live = exact.filter(row => row.status !== 'CANCELLED')
  return live.length ? live : exact
}

export function createPurchaseRelationGaps({ prisma, relations }) {
  const economics = createPurchaseEconomicMode({ prisma })

  // id -> the document shape of a suggestion or preview.
  async function documents(companyId, model, ids) {
    if (!ids.length) return new Map()
    const rows = await prisma[model].findMany({ where: { companyId, id: { in: ids } } })
    const names = await supplierNames(prisma, companyId, rows.map(row => row.supplierId))
    const projected = await economics.projectMany(companyId, rows)
    return new Map(projected.map(row => [row.id, {
      id: row.id, number: row.number, reference: row.reference ?? null, economicMode: row.economicMode,
      supplierName: names.get(row.supplierId) ?? null, total: row.total == null ? null : num(row.total),
      currency: row.currency ?? null, date: row.issueDate ? dateKey(row.issueDate) : null,
    }]))
  }

  async function suggestions(companyId, canRead = () => true) {
    const empty = { counts: { invoicesWithoutOrder: 0, itemsWithoutOrder: 0 }, total: 0, suggestions: [] }
    if (!canRead('purchase_invoice') || !canRead('purchase_order')) return empty
    const billed = Prisma.sql`SELECT DISTINCT ON (r.source_id) r.source_id AS invoice_id, r.target_id AS order_id
      FROM entity_relation r JOIN purchase_order o ON o.id = r.target_id AND o.company_id = r.company_id AND o.status <> 'CANCELLED'
      WHERE r.company_id = ${companyId}::uuid AND r.source_module = ${MODULE_KEY} AND r.source_type = 'purchase_invoice' AND r.target_type = 'purchase_order' AND r.relation_type = 'BILLED_FROM'
      ORDER BY r.source_id, r.created_at DESC`
    // Items of live invoices, flagged when they already have a live order.
    const invoiced = Prisma.sql`SELECT r.source_id AS invoice_id, r.target_id AS item_id, EXISTS (
        SELECT 1 FROM entity_relation p JOIN purchase_order o ON o.id = p.source_id AND o.company_id = p.company_id AND o.status <> 'CANCELLED'
        WHERE p.company_id = r.company_id AND p.source_module = ${MODULE_KEY} AND p.source_type = 'purchase_order' AND p.relation_type = 'PURCHASED_IN'
          AND p.target_type = 'inventory_item' AND p.target_id = r.target_id) AS has_order
      FROM entity_relation r
      JOIN purchase_invoice i ON i.id = r.source_id AND i.company_id = r.company_id AND i.status <> 'CANCELLED'
      JOIN inv_item it ON it.id = r.target_id AND it.company_id = r.company_id AND it.enabled
      WHERE r.company_id = ${companyId}::uuid AND r.source_module = ${MODULE_KEY} AND r.source_type = 'purchase_invoice' AND r.target_type = 'inventory_item' AND r.relation_type = 'INVOICED_ITEM'`
    const [invoices, orders, shared, orphans] = await Promise.all([
      prisma.$queryRaw`WITH billed AS (${billed}), stats AS (
          SELECT invoice_id, COUNT(*)::int AS items, (COUNT(*) FILTER (WHERE NOT has_order))::int AS will_take FROM (${invoiced}) x GROUP BY invoice_id)
        SELECT i.id, i.case_id AS "caseId", i.supplier_id AS "supplierId", i.currency, i.total, b.order_id AS "orderId",
          COALESCE(s.items, 0) AS items, COALESCE(s.will_take, 0) AS "willTake"
        FROM purchase_invoice i LEFT JOIN billed b ON b.invoice_id = i.id LEFT JOIN stats s ON s.invoice_id = i.id
        WHERE i.company_id = ${companyId}::uuid AND i.status <> 'CANCELLED' ORDER BY i.created_at DESC`,
      prisma.$queryRaw`WITH billed AS (${billed})
        SELECT o.id, o.case_id AS "caseId", o.supplier_id AS "supplierId", o.currency, o.total, EXISTS (
            SELECT 1 FROM billed b JOIN purchase_invoice i ON i.id = b.invoice_id AND i.company_id = o.company_id AND i.status <> 'CANCELLED' WHERE b.order_id = o.id) AS invoiced
        FROM purchase_order o WHERE o.company_id = ${companyId}::uuid AND o.status <> 'CANCELLED'`,
      prisma.$queryRaw`WITH billed AS (${billed})
        SELECT x.invoice_id AS "invoiceId", p.source_id AS "orderId", COUNT(DISTINCT x.item_id)::int AS count
        FROM (${invoiced}) x
        JOIN entity_relation p ON p.company_id = ${companyId}::uuid AND p.source_module = ${MODULE_KEY} AND p.source_type = 'purchase_order' AND p.relation_type = 'PURCHASED_IN'
          AND p.target_type = 'inventory_item' AND p.target_id = x.item_id
        WHERE x.invoice_id NOT IN (SELECT invoice_id FROM billed)
        GROUP BY x.invoice_id, p.source_id`,
      prisma.$queryRaw`SELECT COUNT(DISTINCT item_id)::int AS n FROM (${invoiced}) x WHERE NOT has_order`,
    ])
    const all = matchSuggestions({ invoices, orders, shared })
    const page = all.slice(0, MAX_SUGGESTIONS)
    const [invoiceDocs, orderDocs] = await Promise.all([
      documents(companyId, 'purchaseInvoice', page.map(entry => entry.invoiceId)),
      documents(companyId, 'purchaseOrder', [...new Set(page.map(entry => entry.orderId))]),
    ])
    return {
      counts: { invoicesWithoutOrder: invoices.filter(invoice => !invoice.orderId).length, itemsWithoutOrder: orphans[0]?.n ?? 0 },
      total: all.length,
      suggestions: page.map(({ invoiceId, orderId, ...entry }) => ({ ...entry, invoice: invoiceDocs.get(invoiceId), order: orderDocs.get(orderId) })),
    }
  }

  async function validate(companyId, { orderId, invoiceIds } = {}) {
    const ids = Array.isArray(invoiceIds) ? [...new Set(invoiceIds)] : []
    if (!UUID.test(String(orderId ?? '')) || !ids.length || ids.length > MAX_INVOICES || ids.some(id => !UUID.test(String(id)))) {
      throw new PurchasesServiceError(`Indica la orden y de 1 a ${MAX_INVOICES} facturas.`, 400, 'VALIDATION')
    }
    const order = await prisma.purchaseOrder.findFirst({ where: { id: orderId, companyId }, select: { id: true, status: true } })
    if (!order) throw notFound('La orden no existe o pertenece a otra empresa.')
    if (order.status === 'CANCELLED') throw new PurchasesServiceError('La orden está cancelada: no admite nuevas relaciones.', 409, 'DOCUMENT_CANCELLED')
    return { orderId, ids }
  }

  async function previewInvoices(companyId, input) {
    const { orderId, ids } = await validate(companyId, input)
    const [orderDocs, invoiceDocs] = await Promise.all([documents(companyId, 'purchaseOrder', [orderId]), documents(companyId, 'purchaseInvoice', ids)])
    if (invoiceDocs.size !== ids.length) throw notFound('Una o más facturas no existen o pertenecen a otra empresa.')
    const invoices = []
    for (const id of ids) {
      const { number, reference, supplierName } = invoiceDocs.get(id)
      const current = await orderSummaryOfInvoice(prisma, companyId, id)
      invoices.push({ id, number, reference, supplierName, order: current && { id: current.id, number: current.number }, ...await invoiceItemPlan(prisma, companyId, id, orderId) })
    }
    const sum = key => invoices.reduce((acc, row) => acc + row[key], 0)
    return { order: orderDocs.get(orderId), invoices, willTake: sum('willTake'), keepOther: sum('keepOther') }
  }

  async function relateInvoices(companyId, actorId, input) {
    const { orderId, ids } = await validate(companyId, input)
    const rows = await prisma.purchaseInvoice.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, number: true } })
    const numbers = new Map(rows.map(row => [row.id, row.number]))
    const related = [], failed = []
    for (const id of ids) {
      try {
        const relation = await relations.createRelation(companyId, actorId, { sourceType: 'purchase_invoice', sourceId: id, targetType: 'purchase_order', targetId: orderId })
        related.push({ id, number: numbers.get(id) ?? null, linked: relation.cascade?.linked ?? 0, skipped: relation.cascade?.skipped ?? 0 })
      } catch (error) {
        if (!(error instanceof PurchasesServiceError)) throw error
        failed.push({ id, number: numbers.get(id) ?? null, message: error.message })
      }
    }
    const sum = key => related.reduce((acc, row) => acc + row[key], 0)
    return { related, failed, linked: sum('linked'), skipped: sum('skipped') }
  }

  return { suggestions, previewInvoices, relateInvoices }
}
