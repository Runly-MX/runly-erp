// Website orders: admin and customer views and staff operations (spec 2026-11-24 commerce-accounts, extended by W6 2026-12-20).
// Payment transitions live in website-checkout-service.js (`settle`); this module never marks an order paid on its own.
import { createWebsiteCheckoutService } from './website-checkout-service.js'
import { createWebsiteCommerceStock } from './website-commerce-stock.js'
import { createWebsitePaymentsService } from './website-payments-service.js'
import { WebsiteServiceError } from '../routes/website/service-helpers.js'

const fail = (message, status, code) => new WebsiteServiceError(message, status, code)
const money = (value) => Math.round(Number(value) * 100) / 100
export const ORDER_STATUSES = ['pending', 'paid', 'failed', 'expired', 'cancelled', 'review', 'refunded', 'partially_refunded']
export const FULFILLMENT = ['unfulfilled', 'preparing', 'ready_for_pickup', 'shipped', 'delivered', 'picked_up', 'cancelled']
// Allowed fulfillment moves; delivery and pickup paths meet at their terminal states.
const MOVES = {
  unfulfilled: ['preparing', 'shipped', 'ready_for_pickup', 'cancelled'],
  preparing: ['shipped', 'ready_for_pickup', 'cancelled'],
  shipped: ['delivered'],
  ready_for_pickup: ['picked_up'],
  delivered: [], picked_up: [], cancelled: [],
}
const FULFILLABLE = new Set(['paid', 'partially_refunded'])

const line = (l) => ({ id: l.id, productId: l.productId, variantId: l.variantId ?? null, name: l.name, variantLabel: l.variantLabel ?? null, unitPrice: Number(l.unitPrice), quantity: l.quantity,
  discount: Number(l.discountAmount ?? 0), lineTotal: l.lineTotal != null ? Number(l.lineTotal) : money(Number(l.unitPrice) * l.quantity), currency: l.currency, refundedQuantity: l.refundedQuantity ?? 0 })

export const publicOrder = (order, { customer = true } = {}) => ({
  id: order.id, number: order.orderNumber, status: order.status, fulfillmentStatus: order.fulfillmentStatus ?? 'unfulfilled', currency: order.currency,
  subtotal: Number(order.subtotalAmount), discount: Number(order.discountAmount ?? 0), shipping: Number(order.shippingAmount ?? 0), total: Number(order.totalAmount),
  refunded: Number(order.refundedAmount ?? 0), couponCode: order.couponCode ?? null, shippingMethod: order.shippingMethod ?? null, tracking: order.tracking ?? null,
  paidAt: order.paidAt ?? null, createdAt: order.createdAt,
  ...(customer ? { customer: { email: order.customerEmail ?? null, name: order.customerName ?? null, phone: order.customerPhone ?? null, contactId: order.contactId ?? null, accountId: order.externalAccountId ?? null } } : {}),
  ...(order.shippingAddress !== undefined ? { shippingAddress: order.shippingAddress ?? null, billingAddress: order.billingAddress ?? null } : {}),
  ...(order.lines ? { lines: order.lines.map(line) } : {}),
  ...(order.events ? { events: order.events.map((e) => ({ kind: e.kind, actorKind: e.actorKind, data: e.public ? publicEventData(e) : e.data, at: e.createdAt })) } : {}),
})
// Customers see what happened, never staff notes or internal amounts.
const publicEventData = (e) => (e.kind === 'note.added' ? {} : { ...(e.data?.tracking ? { tracking: e.data.tracking } : {}), ...(e.data?.to ? { to: e.data.to } : {}), ...(e.data?.amount != null && e.kind.startsWith('refund') ? { amount: e.data.amount } : {}) })

export function createWebsiteOrdersService({ prisma, payments = createWebsitePaymentsService(), checkout = createWebsiteCheckoutService({ prisma, payments }), stock = createWebsiteCommerceStock({ prisma }) }) {
  const scoped = async ({ companyId, siteId, orderId }, include = { lines: true }) => {
    const order = await prisma.websiteOrder.findFirst({ where: { id: orderId, companyId, siteId }, include })
    if (!order) throw fail('Recurso no encontrado.', 404, 'order_not_found')
    return order
  }
  const audit = (tx, order, actorId, action, metadata) => tx.auditLog.create({ data: { actorId, companyId: order.companyId, moduleKey: 'runly.website', entityType: 'website.order', entityId: order.id, action, metadata: { siteId: order.siteId, number: order.orderNumber, ...metadata } } })

  async function list({ companyId, siteId, status, fulfillment, search, limit = 25, cursor }) {
    const take = Math.min(Math.max(Number(limit) || 25, 1), 100)
    if (status && !ORDER_STATUSES.includes(status)) throw fail('Estado no válido.', 422, 'validation_failed')
    if (fulfillment && !FULFILLMENT.includes(fulfillment)) throw fail('Estado de entrega no válido.', 422, 'validation_failed')
    const before = Number.isSafeInteger(Number(cursor)) && Number(cursor) > 0 ? { orderNumber: { lt: Number(cursor) } } : {}
    const q = typeof search === 'string' ? search.trim().slice(0, 120) : ''
    const searchWhere = q ? (/^\d+$/.test(q) ? { orderNumber: Number(q) } : { OR: [{ customerEmail: { contains: q, mode: 'insensitive' } }, { customerName: { contains: q, mode: 'insensitive' } }] }) : {}
    const rows = await prisma.websiteOrder.findMany({ where: { companyId, siteId, ...(status ? { status } : {}), ...(fulfillment ? { fulfillmentStatus: fulfillment } : {}), ...searchWhere, ...before }, orderBy: [{ orderNumber: 'desc' }], take: take + 1 })
    const items = rows.slice(0, take)
    return { items: items.map((o) => publicOrder(o)), next: rows.length > take ? items.at(-1).orderNumber : null }
  }

  // Sales read for the site dashboard. Same table as the Pedidos tab, no new analytics: orders PAID in the window
  // (by paidAt) grouped by currency, with the refunds recorded on those orders, plus what needs attention right now.
  // Refunds are the amount refunded on orders paid in the window (the order keeps no refund date), so it is not a
  // "refunded during the window" figure.
  async function summary({ companyId, siteId, days = 30 }) {
    const window = Math.min(Math.max(Number(days) || 30, 1), 365)
    const from = new Date(Date.now() - window * 86_400_000)
    const base = { companyId, siteId }
    const [paid, toFulfill, inReview, awaitingPayment] = await Promise.all([
      prisma.websiteOrder.groupBy({ by: ['currency'], where: { ...base, paidAt: { gte: from }, status: { in: ['paid', 'partially_refunded', 'refunded'] } }, _count: { _all: true }, _sum: { totalAmount: true, refundedAmount: true } }),
      prisma.websiteOrder.count({ where: { ...base, status: { in: ['paid', 'partially_refunded'] }, fulfillmentStatus: { in: ['unfulfilled', 'preparing'] } } }),
      prisma.websiteOrder.count({ where: { ...base, status: 'review' } }),
      prisma.websiteOrder.count({ where: { ...base, status: 'pending' } }),
    ])
    return {
      days: window, from, currencies: paid.map((row) => ({ currency: row.currency, orders: row._count._all, revenue: money(row._sum.totalAmount ?? 0), refunded: money(row._sum.refundedAmount ?? 0) })),
      toFulfill, inReview, awaitingPayment,
    }
  }

  async function get(scope) {
    const order = await scoped(scope, { lines: true, events: { orderBy: { createdAt: 'asc' } } })
    const requests = await prisma.websiteCustomerRequest.findMany({ where: { companyId: scope.companyId, siteId: scope.siteId, orderId: order.id }, orderBy: { createdAt: 'desc' }, select: { id: true, requestNumber: true, kind: true, status: true, subject: true, createdAt: true } })
    return { ...publicOrder(order), events: order.events.map((e) => ({ kind: e.kind, actorKind: e.actorKind, actorId: e.actorId, data: e.data, public: e.public, at: e.createdAt })),
      requests, payment: { provider: 'stripe', sessionId: order.stripeSessionId ?? null, paymentIntentId: order.stripePaymentIntentId ?? null, paidAmount: order.paidAmount != null ? Number(order.paidAmount) : null }, reservation: { state: order.reservationState, until: order.reservedUntil } }
  }

  async function mine({ siteId, accountId, limit = 50 }) {
    const rows = await prisma.websiteOrder.findMany({ where: { siteId, externalAccountId: accountId, status: { notIn: ['cancelled', 'expired', 'failed'] } }, orderBy: [{ orderNumber: 'desc' }], take: Math.min(Math.max(Number(limit) || 50, 1), 100), include: { lines: true } })
    return rows.map((row) => publicOrder(row, { customer: false }))
  }

  async function mineDetail({ siteId, accountId, number }) {
    const order = await prisma.websiteOrder.findFirst({ where: { siteId, externalAccountId: accountId, orderNumber: Number(number) || -1 }, include: { lines: true, events: { where: { public: true }, orderBy: { createdAt: 'asc' } } } })
    if (!order) throw fail('Recurso no encontrado.', 404, 'order_not_found')
    return publicOrder(order, { customer: false })
  }

  async function verify({ companyId, siteId, orderId, actorId = null }) {
    const order = await scoped({ companyId, siteId, orderId })
    const settled = order.stripeSessionId ? await checkout.settleFromProvider(order, { source: 'admin', actorId }) : order
    await prisma.auditLog.create({ data: { actorId, companyId, moduleKey: 'runly.website', entityType: 'website.order', entityId: orderId, action: 'website.order.verify', metadata: { siteId, status: settled.status } } })
    return settled
  }

  /** Staff fulfillment move with optional tracking (carrier, number, url). */
  async function fulfill({ companyId, siteId, orderId, to, tracking = null, actorId }) {
    if (!FULFILLMENT.includes(to)) throw fail('Estado de entrega no válido.', 422, 'validation_failed')
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM website_order WHERE id = ${orderId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`
      const order = await tx.websiteOrder.findFirst({ where: { id: orderId, companyId, siteId } })
      if (!order) throw fail('Recurso no encontrado.', 404, 'order_not_found')
      if (to !== 'cancelled' && !FULFILLABLE.has(order.status)) throw fail('Solo se preparan pedidos pagados.', 409, 'order_not_paid')
      if (!MOVES[order.fulfillmentStatus]?.includes(to)) throw fail('Ese cambio de entrega no está permitido.', 409, 'invalid_transition')
      const kind = order.shippingMethod?.kind
      if (kind === 'pickup' && ['shipped', 'delivered'].includes(to)) throw fail('Este pedido se recoge en tienda.', 409, 'invalid_transition')
      if (kind === 'delivery' && ['ready_for_pickup', 'picked_up'].includes(to)) throw fail('Este pedido se entrega a domicilio.', 409, 'invalid_transition')
      const track = to === 'shipped' && tracking ? { carrier: String(tracking.carrier ?? '').slice(0, 80) || null, number: String(tracking.number ?? '').slice(0, 120) || null, url: /^https:\/\//.test(tracking.url ?? '') ? String(tracking.url).slice(0, 500) : null } : order.tracking
      const next = await tx.websiteOrder.update({ where: { id: order.id }, data: { fulfillmentStatus: to, tracking: track ?? undefined } })
      await checkout.event(tx, order, 'fulfillment.changed', { actorKind: 'staff', actorId, data: { from: order.fulfillmentStatus, to, ...(to === 'shipped' && track ? { tracking: track } : {}) }, isPublic: true })
      await audit(tx, order, actorId, 'website.order.fulfillment', { from: order.fulfillmentStatus, to })
      return next
    })
  }
  function replayOf(event, cents) {
    if (Math.round(Number(event.data?.amount) * 100) !== cents) throw fail('Esta clave ya se usó para un reembolso distinto.', 409, 'idempotency_conflict')
    // Events written before the key was recorded carry no result: the order's state is the best answer then.
    const result = event.data?.result
    return { id: event.orderId, status: result?.status ?? null, refundedAmount: result?.refunded ?? null, refundId: event.data?.refundId ?? null, replayed: true }
  }

  async function note({ companyId, siteId, orderId, body, actorId }) {
    const text = typeof body === 'string' ? body.trim().slice(0, 2000) : ''
    if (!text) throw fail('Escribe la nota.', 422, 'validation_failed')
    const order = await scoped({ companyId, siteId, orderId }, {})
    await checkout.event(prisma, order, 'note.added', { actorKind: 'staff', actorId, data: { body: text } })
    return { ok: true }
  }

  /** Pending orders close (stock returns); paid ones need a refund (permission checked by the route). */
  async function cancel({ companyId, siteId, orderId, actorId, reason }) {
    const order = await scoped({ companyId, siteId, orderId })
    if (order.status !== 'pending') throw fail('Un pedido pagado se cancela con un reembolso.', 409, 'refund_required')
    const site = await prisma.websiteSite.findFirst({ where: { id: siteId, companyId } })
    if (order.stripeSessionId) await payments.expireSession(site, order.stripeSessionId)
    const settled = order.stripeSessionId ? await checkout.settleFromProvider(order, { source: 'admin', actorId }).catch(() => order) : order
    if (settled.status !== 'pending') return settled
    return checkout.abandon(order.id, String(reason ?? 'staff').slice(0, 200), { actorKind: 'staff', actorId })
  }

  /**
   * Total or partial refund through the provider (idempotent by the caller's key). restock: [{ lineId, quantity }] puts units back.
   * A full refund of an unfulfilled order also closes its fulfillment.
   */
  async function refund({ companyId, siteId, orderId, amount, restock = [], reason = null, key, actorId }) {
    if (!/^[A-Za-z0-9_-]{16,80}$/.test(key ?? '')) throw fail('Falta la clave de la operación.', 400, 'validation_failed')
    const order = await scoped({ companyId, siteId, orderId })
    const cents = Math.round(Number(amount) * 100)
    // A repeated key answers what the first call answered, before any check that the first call may have changed (status, remaining).
    const prior = await prisma.websiteOrderEvent.findFirst({ where: { orderId: order.id, kind: 'refund.issued', data: { path: ['key'], equals: key } } })
    if (prior) return replayOf(prior, cents)
    if (!['paid', 'partially_refunded', 'review'].includes(order.status)) throw fail('Este pedido no admite reembolsos.', 409, 'refund_unavailable')
    const remainingCents = Math.round(Number(order.paidAmount ?? order.totalAmount) * 100) - Math.round(Number(order.refundedAmount) * 100)
    if (!Number.isInteger(cents) || cents <= 0 || cents > remainingCents) throw fail(`El reembolso debe estar entre 0.01 y ${(remainingCents / 100).toFixed(2)}.`, 422, 'validation_failed')
    for (const r of restock) {
      const l = order.lines.find((x) => x.id === r.lineId)
      if (!l || !Number.isInteger(r.quantity) || r.quantity < 1 || r.quantity + l.refundedQuantity > l.quantity) throw fail('Cantidad a reponer no válida.', 422, 'validation_failed')
    }
    const site = await prisma.websiteSite.findFirst({ where: { id: siteId, companyId } })
    const provider = await payments.refund(site, { paymentIntentId: order.stripePaymentIntentId, amountCents: cents, idempotencyKey: `website-refund-${order.id}-${key}`, orderId: order.id })
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM website_order WHERE id = ${order.id}::uuid FOR UPDATE`
      const current = await tx.websiteOrder.findUnique({ where: { id: order.id }, include: { lines: true } })
      const already = await tx.websiteOrderEvent.findFirst({ where: { orderId: order.id, kind: 'refund.issued', data: { path: ['refundId'], equals: provider.id } } })
      if (already) return replayOf(already, cents)
      const refunded = money(Number(current.refundedAmount) + cents / 100)
      const full = Math.round(refunded * 100) >= Math.round(Number(current.paidAmount ?? current.totalAmount) * 100)
      for (const r of restock) {
        const l = current.lines.find((x) => x.id === r.lineId)
        if (l.trackStock) await stock.restock(tx, current, l, r.quantity, key, actorId)
        await tx.websiteOrderLine.update({ where: { id: l.id }, data: { refundedQuantity: { increment: r.quantity } } })
      }
      const next = await tx.websiteOrder.update({ where: { id: order.id }, data: { refundedAmount: refunded, status: full ? 'refunded' : 'partially_refunded',
        ...(full && current.fulfillmentStatus === 'unfulfilled' ? { fulfillmentStatus: 'cancelled' } : {}) } })
      await checkout.event(tx, current, 'refund.issued', { actorKind: 'staff', actorId, data: { amount: cents / 100, refundId: provider.id, key, result: { status: next.status, refunded: Number(next.refundedAmount) }, restock, reason: reason ? String(reason).slice(0, 300) : null }, isPublic: true })
      await audit(tx, current, actorId, 'website.order.refund', { amount: cents / 100, full })
      return { id: next.id, status: next.status, refundedAmount: next.refundedAmount, refundId: provider.id, replayed: false }
    })
  }

  return { list, summary, get, mine, mineDetail, verify, fulfill, note, cancel, refund, checkout }
}
