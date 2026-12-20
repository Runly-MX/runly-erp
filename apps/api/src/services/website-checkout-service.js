// W6 checkout: idempotent per attempt key, stock held in the same transaction as the order, the charge equals the recorded total,
// and one `settle` decides every payment transition whoever asks (provider webhook, worker sweep, thanks page, staff).
import { createHash, randomBytes } from 'node:crypto'
import { createWebsiteCommerceQuote, publicQuote, money } from './website-commerce-quote.js'
import { createWebsiteCommerceStock } from './website-commerce-stock.js'
import { createWebsitePaymentsService } from './website-payments-service.js'
import { WebsiteServiceError } from '../routes/website/service-helpers.js'

const fail = (message, status, code, extra = {}) => Object.assign(new WebsiteServiceError(message, status, code), extra)
const hash = (value) => createHash('sha256').update(String(value)).digest('hex')
const KEY = /^[A-Za-z0-9_-]{16,80}$/
const SESSION = /^cs_[A-Za-z0-9_]{8,200}$/
const TERMINAL = new Set(['paid', 'refunded', 'partially_refunded', 'review'])
const text = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

export function cleanAddress(value) {
  if (!value || typeof value !== 'object') return null
  const a = { recipient: text(value.recipient, 120), phone: text(value.phone, 40), line1: text(value.line1, 200), line2: text(value.line2, 200), city: text(value.city, 120), region: text(value.region, 120), postalCode: text(value.postalCode, 20), country: text(value.country, 2)?.toUpperCase() ?? 'MX', taxId: text(value.taxId, 20) }
  return a.recipient && a.line1 && a.city && a.postalCode ? a : null
}

export function createWebsiteCheckoutService({ prisma, quotes = createWebsiteCommerceQuote({ prisma }), stock = createWebsiteCommerceStock({ prisma }), payments = createWebsitePaymentsService(), now = () => new Date() }) {
  async function event(tx, order, kind, { actorKind = 'system', actorId = null, data = {}, isPublic = false } = {}) {
    await tx.websiteOrderEvent.create({ data: { companyId: order.companyId, orderId: order.id, kind, actorKind, actorId, data, public: isPublic } })
  }

  async function storeSite(siteId) {
    const rows = await prisma.$queryRaw`
      SELECT id::text, company_id::text AS "companyId", stripe_secret_key AS "stripeSecretKey", stripe_live_enabled AS "stripeLiveEnabled",
        stock_outlet_id::text AS "stockOutletId", reservation_minutes AS "reservationMinutes", commerce_settings AS "commerceSettings",
        CASE WHEN NOT release_managed THEN site_type::text
          ELSE (SELECT r.manifest->'identity'->>'siteType' FROM website_release r WHERE r.id = website_site.active_release_id AND r.site_id = website_site.id
            AND r.company_id = website_site.company_id AND r.state = 'ready' AND r.manifest->>'kind' = 'builder') END AS "publishedType"
      FROM website_site WHERE id = ${siteId}::uuid AND enabled = true AND status = 'published' AND source_type = 'builder' LIMIT 1`
    const site = rows[0]
    if (site?.publishedType !== 'ecommerce') throw fail('Este sitio no tiene una tienda publicada.', 409, 'store_unavailable')
    return site
  }

  async function nextNumber(tx, siteId) {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${siteId}::text, 2))::text`
    const last = await tx.websiteOrder.aggregate({ where: { siteId }, _max: { orderNumber: true } })
    return (last._max.orderNumber ?? 0) + 1
  }

  async function existingAttempt(site, key) {
    const order = await prisma.websiteOrder.findFirst({ where: { siteId: site.id, idempotencyKey: key } })
    if (!order) return null
    if (TERMINAL.has(order.status)) return { replayed: true, status: order.status, orderNumber: order.orderNumber }
    if (order.status !== 'pending') throw fail('Este intento de pago ya terminó. Vuelve a intentarlo desde el carrito.', 409, 'attempt_closed')
    if (!order.stripeSessionId) throw fail('Estamos preparando tu pago. Inténtalo en unos segundos.', 409, 'attempt_in_progress')
    const session = await payments.retrieveSession(site, order.stripeSessionId)
    if (session?.status === 'open' && session.url) return { replayed: true, url: session.url, orderNumber: order.orderNumber }
    const settled = await settle(order.id, { session, source: 'checkout_retry' })
    return { replayed: true, status: settled.status, orderNumber: order.orderNumber }
  }

  /**
   * input: parsed cart ({ lines, couponCode, shippingMethodId }) plus customer/addresses; key: client attempt key.
   * Price changes, invalid coupon/shipping or missing stock answer 409 with a fresh quote and create nothing.
   */
  async function checkout({ siteId, input, key, customer = {}, shippingAddress = null, billingAddress = null, accountId = null, origin }) {
    if (!KEY.test(key ?? '')) throw fail('Falta la clave del intento de pago.', 400, 'validation_failed')
    const site = await storeSite(siteId)
    payments.clientFor(site)
    const again = await existingAttempt(site, key)
    if (again) return again

    const email = text(customer.email, 254)
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw fail('Escribe un correo válido.', 400, 'validation_failed')
    const quote = await quotes.quote({ site, ...input, checkStock: false })
    const blocking = quote.issues.length || quote.lines.some((l) => l.issues.length) || !quote.payable
    if (blocking) throw fail('Revisa tu carrito: hubo cambios antes de pagar.', 409, 'quote_changed', { details: publicQuote(quote) })
    const shipping = quote.shippingMethod
    const ship = shipping?.kind === 'delivery' ? cleanAddress(shippingAddress) : null
    if (shipping?.kind === 'delivery' && !ship) throw fail('Completa la dirección de entrega.', 400, 'address_required')

    const { priced, couponId, totalCents, subtotalCents, discountCents, shippingCents } = quote._internal
    const accessToken = randomBytes(24).toString('base64url')
    const reservedUntil = new Date(now().getTime() + Math.max(30, site.reservationMinutes ?? 30) * 60_000)
    let order
    try {
      order = await prisma.$transaction(async (tx) => {
        const created = await tx.websiteOrder.create({
          data: {
            companyId: site.companyId, siteId: site.id, orderNumber: await nextNumber(tx, site.id), currency: quote.currency,
            subtotalAmount: money(subtotalCents), discountAmount: money(discountCents), shippingAmount: money(shippingCents), totalAmount: money(totalCents),
            idempotencyKey: key, externalAccountId: accountId, customerEmail: email, customerName: text(customer.name, 120), customerPhone: text(customer.phone, 40),
            couponCode: couponId ? quote.coupon.code : null, shippingMethod: shipping ? { id: shipping.id, name: shipping.name, kind: shipping.kind, outletId: shipping.outletId, price: shipping.price } : null,
            shippingAddress: ship, billingAddress: cleanAddress(billingAddress), priceRuleVersion: quote.ruleSetVersion, accessTokenHash: hash(accessToken),
            stockOutletId: site.stockOutletId ?? null, reservedUntil,
            lines: { create: priced.map((l) => ({ companyId: site.companyId, productId: l.productId, variantId: l.variantId ?? null, name: String(l.name).slice(0, 200), variantLabel: l.variantLabel,
              unitPrice: money(l.unitCents), quantity: l.qty, currency: quote.currency, discountAmount: money(l.discountCents + (l.couponCents ?? 0)), lineTotal: money(l.lineCents), trackStock: l.trackStock })) },
          },
          include: { lines: true },
        })
        const held = await stock.reserve(tx, created, created.lines)
        const final = held ? await tx.websiteOrder.update({ where: { id: created.id }, data: { reservationState: 'held' }, include: { lines: true } }) : created
        await event(tx, final, 'order.created', { actorKind: accountId ? 'customer' : 'system', data: { total: money(totalCents), lines: created.lines.length, held }, isPublic: true })
        return final
      }, { maxWait: 10_000, timeout: 20_000 })
    } catch (error) {
      if (error?.code === 'out_of_stock') {
        const fresh = await quotes.quote({ site, ...input })
        throw fail('Uno o más productos se agotaron mientras comprabas.', 409, 'out_of_stock', { details: publicQuote(fresh) })
      }
      if (error?.code === 'P2002') return existingAttempt(site, key)
      throw error
    }

    const receipt = `pedido=${order.orderNumber}&t=${accessToken}`
    let session
    try {
      session = await payments.createSession(site, { order, lines: order.lines, discountCents, shippingCents, shippingName: shipping?.name, customerEmail: email,
        successUrl: `${origin}/gracias?session_id={CHECKOUT_SESSION_ID}&${receipt}`, cancelUrl: `${origin}/carrito?${receipt}`, expiresAt: reservedUntil })
    } catch (error) {
      await abandon(order.id, 'payment_session_failed')
      throw error instanceof WebsiteServiceError ? error : fail('No se pudo iniciar el pago. Inténtalo de nuevo.', 502, 'payment_unavailable')
    }
    await prisma.websiteOrder.update({ where: { id: order.id }, data: { stripeSessionId: session.id } })
    return { url: session.url, orderNumber: order.orderNumber, accessToken, reservedUntil }
  }

  /** Closes a pending order and returns its stock (session creation failed, buyer or staff cancelled, sweep). Idempotent. */
  async function abandon(orderId, reason, { status = 'cancelled', actorKind = 'system', actorId = null } = {}) {
    return prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw`SELECT id FROM website_order WHERE id = ${orderId}::uuid FOR UPDATE`
      if (!locked) return null
      const order = await tx.websiteOrder.findUnique({ where: { id: orderId } })
      if (order.status !== 'pending') return order
      const released = order.reservationState === 'held' ? await stock.release(tx, order) : 0
      const next = await tx.websiteOrder.update({ where: { id: orderId }, data: { status, reservationState: order.reservationState === 'held' ? 'released' : order.reservationState } })
      await event(tx, order, `order.${status}`, { actorKind, actorId, data: { reason, released }, isPublic: true })
      return next
    }, { maxWait: 10_000, timeout: 20_000 })
  }

  async function contactFor(tx, { companyId, accountId, email, name }) {
    if (accountId) {
      const account = await tx.externalAccount.findFirst({ where: { id: accountId, companyId }, select: { contactId: true } })
      if (account?.contactId) return account.contactId
    }
    if (!email) return null
    const found = await tx.contact.findFirst({ where: { companyId, enabled: true, email: { equals: email, mode: 'insensitive' } }, select: { id: true } })
    if (found) return found.id
    return (await tx.contact.create({ data: { companyId, type: 'customer', name: name || email, email, tags: ['cliente-web'] }, select: { id: true } })).id
  }

  /**
   * The single payment transition. `session` is the provider's current view (retrieved fresh, never taken from a request body).
   * Paid never regresses; a payment that arrives after the hold expired re-reserves stock or goes to review; amount mismatches go to review.
   */
  async function settle(orderId, { session, source, failed = false, actorId = null }) {
    return prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw`SELECT id FROM website_order WHERE id = ${orderId}::uuid FOR UPDATE`
      if (!locked) throw fail('Recurso no encontrado.', 404, 'order_not_found')
      const order = await tx.websiteOrder.findUnique({ where: { id: orderId }, include: { lines: true } })
      if (session?.id && order.stripeSessionId && session.id !== order.stripeSessionId) throw fail('El pago no corresponde a este pedido.', 409, 'payment_mismatch')
      const paid = session && ['paid', 'no_payment_required'].includes(session.payment_status)
      if (paid) {
        if (TERMINAL.has(order.status)) return order
        const amount = Number(session.amount_total ?? -1)
        const expectedCents = Math.round(Number(order.totalAmount) * 100)
        let reservationState = order.reservationState
        const notes = []
        if (order.reservationState === 'released') {
          try { await stock.reserve(tx, order, order.lines, { late: true }); reservationState = 'consumed'; notes.push('re_reserved') }
          catch (error) { if (error?.code !== 'out_of_stock') throw error; notes.push('stock_conflict') }
        } else if (order.reservationState === 'held') reservationState = 'consumed'
        const mismatch = amount !== expectedCents
        const status = mismatch || notes.includes('stock_conflict') ? 'review' : 'paid'
        const email = session.customer_details?.email ?? session.customer_email ?? order.customerEmail ?? null
        const name = session.customer_details?.name ?? order.customerName ?? null
        const contactId = await contactFor(tx, { companyId: order.companyId, accountId: order.externalAccountId, email, name })
        const next = await tx.websiteOrder.update({ where: { id: order.id }, data: {
          status, paidAt: now(), paidAmount: amount >= 0 ? amount / 100 : null, reservationState, customerEmail: email, customerName: name, contactId: contactId ?? order.contactId,
          stripePaymentIntentId: typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id ?? null } })
        if (order.couponCode) {
          const coupon = await tx.websiteCoupon.findFirst({ where: { siteId: order.siteId, code: order.couponCode } })
          if (coupon && !(await tx.websiteCouponRedemption.findUnique({ where: { orderId: order.id } }))) {
            await tx.websiteCouponRedemption.create({ data: { companyId: order.companyId, couponId: coupon.id, orderId: order.id } })
            await tx.$executeRaw`UPDATE website_coupon SET redeemed_count = redeemed_count + 1, updated_at = now() WHERE id = ${coupon.id}::uuid AND (max_redemptions IS NULL OR redeemed_count < max_redemptions)`
          }
        }
        // The signed-in buyer's saved cart empties only if it was not changed after this checkout started.
        if (order.externalAccountId) await tx.websiteCart.deleteMany({ where: { siteId: order.siteId, externalAccountId: order.externalAccountId, updatedAt: { lte: order.createdAt } } })
        await event(tx, order, status === 'paid' ? 'payment.paid' : 'payment.review', { actorKind: source === 'admin' ? 'staff' : 'provider', actorId, isPublic: status === 'paid',
          data: { source, amount: amount / 100, expected: expectedCents / 100, notes, mismatch } })
        await tx.auditLog.create({ data: { actorId, companyId: order.companyId, moduleKey: 'runly.website', entityType: 'website.order', entityId: order.id, action: `website.order.${status}`, metadata: { siteId: order.siteId, number: order.orderNumber, total: Number(order.totalAmount), source } } })
        return next
      }
      if (order.status !== 'pending') return order
      const expired = session?.status === 'expired'
      if (!expired && !failed) return order
      const released = order.reservationState === 'held' ? await stock.release(tx, order) : 0
      const status = failed ? 'failed' : 'expired'
      const next = await tx.websiteOrder.update({ where: { id: order.id }, data: { status, reservationState: order.reservationState === 'held' ? 'released' : order.reservationState } })
      await event(tx, order, `payment.${status}`, { actorKind: 'provider', data: { source, released }, isPublic: true })
      return next
    }, { maxWait: 10_000, timeout: 20_000 })
  }

  async function settleFromProvider(order, { source, failed = false, actorId = null }) {
    if (!order.stripeSessionId) return order
    const site = await prisma.websiteSite.findFirst({ where: { id: order.siteId, companyId: order.companyId } })
    const session = await payments.retrieveSession(site, order.stripeSessionId)
    return settle(order.id, { session, source, failed, actorId })
  }

  /** Thanks page: Stripe (asked with the site key), not the return URL, decides the state. */
  async function confirm({ siteId, sessionId }) {
    if (!SESSION.test(sessionId ?? '')) throw fail('Recurso no encontrado.', 404, 'order_not_found')
    const order = await prisma.websiteOrder.findFirst({ where: { siteId, stripeSessionId: sessionId } })
    if (!order) throw fail('Recurso no encontrado.', 404, 'order_not_found')
    return settleFromProvider(order, { source: 'return' })
  }

  /** Guest receipt: order number + access token from the return URL; a wrong token looks like a missing order. */
  async function receipt({ siteId, number, token }) {
    const n = Number(number)
    if (!Number.isSafeInteger(n) || n < 1 || typeof token !== 'string' || token.length < 20) throw fail('Recurso no encontrado.', 404, 'order_not_found')
    const order = await prisma.websiteOrder.findFirst({ where: { siteId, orderNumber: n }, include: { lines: true, events: { where: { public: true }, orderBy: { createdAt: 'asc' } } } })
    if (!order || order.accessTokenHash !== hash(token)) throw fail('Recurso no encontrado.', 404, 'order_not_found')
    return order
  }

  /** Worker: pending orders whose hold ended are asked to the provider; open sessions are expired first, then stock returns. */
  async function sweep({ limit = 50 } = {}) {
    const due = await prisma.websiteOrder.findMany({ where: { status: 'pending', OR: [{ reservedUntil: { lt: now() } }, { stripeSessionId: null, createdAt: { lt: new Date(now().getTime() - 15 * 60_000) } }] }, take: limit, orderBy: { createdAt: 'asc' } })
    const out = { checked: due.length, paid: 0, expired: 0, cancelled: 0, errors: 0 }
    for (const order of due) {
      try {
        if (!order.stripeSessionId) { await abandon(order.id, 'no_payment_session'); out.cancelled++; continue }
        const site = await prisma.websiteSite.findFirst({ where: { id: order.siteId, companyId: order.companyId } })
        let session = await payments.retrieveSession(site, order.stripeSessionId)
        if (session?.status === 'open') session = (await payments.expireSession(site, order.stripeSessionId)) ?? await payments.retrieveSession(site, order.stripeSessionId)
        const next = await settle(order.id, { session, source: 'sweep' })
        if (next.status === 'paid' || next.status === 'review') out.paid++
        else if (next.status === 'expired') out.expired++
      } catch { out.errors++ }
    }
    return out
  }

  /** Authenticated provider notification. Replays are no-ops; the state always comes from a fresh retrieve, so order does not matter. */
  async function handleWebhook({ siteId, rawBody, signature }) {
    const site = await prisma.websiteSite.findFirst({ where: { id: siteId, enabled: true } })
    if (!site) throw fail('Recurso no encontrado.', 404, 'site_not_found')
    const evt = payments.verifyWebhook(site, rawBody, signature)
    if (await prisma.websitePaymentEvent.findUnique({ where: { siteId_provider_providerEventId: { siteId, provider: 'stripe', providerEventId: evt.id } } })) return { replayed: true }
    const object = evt.data?.object ?? {}
    let orderId = object.metadata?.orderId ?? object.client_reference_id ?? null
    let result = 'ignored'
    if (evt.type.startsWith('checkout.session.')) {
      const order = orderId ? await prisma.websiteOrder.findFirst({ where: { id: orderId, siteId } }) : await prisma.websiteOrder.findFirst({ where: { siteId, stripeSessionId: object.id } })
      if (order) {
        orderId = order.id
        const next = await settleFromProvider(order, { source: 'webhook', failed: evt.type === 'checkout.session.async_payment_failed' })
        result = next.status
      } else result = 'unknown_order'
    } else if (evt.type === 'charge.refunded') {
      const order = orderId ? await prisma.websiteOrder.findFirst({ where: { id: orderId, siteId } }) : await prisma.websiteOrder.findFirst({ where: { siteId, stripePaymentIntentId: String(object.payment_intent ?? '') } })
      if (order) { orderId = order.id; result = await syncRefunded(order, Number(object.amount_refunded ?? 0)) } else result = 'unknown_order'
    }
    try {
      await prisma.websitePaymentEvent.create({ data: { companyId: site.companyId, siteId, providerEventId: evt.id, type: evt.type, orderId: orderId && /^[0-9a-f-]{36}$/i.test(orderId) ? orderId : null, result } })
    } catch (error) { if (error?.code !== 'P2002') throw error }
    return { replayed: false, result }
  }

  /** Refunds issued outside Runly (provider dashboard) are mirrored; amounts only grow. */
  async function syncRefunded(order, amountRefundedCents) {
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM website_order WHERE id = ${order.id}::uuid FOR UPDATE`
      const current = await tx.websiteOrder.findUnique({ where: { id: order.id } })
      const amount = Math.min(amountRefundedCents / 100, Number(current.totalAmount))
      if (amount <= Number(current.refundedAmount)) return 'in_sync'
      const status = amount >= Number(current.totalAmount) ? 'refunded' : 'partially_refunded'
      await tx.websiteOrder.update({ where: { id: order.id }, data: { refundedAmount: amount, status } })
      await event(tx, current, 'refund.synced', { actorKind: 'provider', data: { amount }, isPublic: true })
      return status
    })
  }

  return { checkout, abandon, settle, settleFromProvider, confirm, receipt, sweep, handleWebhook, storeSite, event }
}
