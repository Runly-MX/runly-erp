import { randomBytes } from 'node:crypto'
// Public commerce routes of a published site (W6): quote, idempotent checkout and the per-site Stripe webhook.
// Prices, discounts, stock and totals are always recomputed on the server; the browser return is never the only confirmation.
import { Hono } from 'hono'
import { createWebsiteCheckoutService } from '../../services/website-checkout-service.js'
import { createWebsiteCommerceQuote, parseCartInput, publicQuote } from '../../services/website-commerce-quote.js'
import { websiteErrorHandler } from '../../services/website-authorization-service.js'
import { accountOfRequest } from './orders-routes.js'

const noStore = (c) => { c.header('Cache-Control', 'no-store'); c.header('X-Content-Type-Options', 'nosniff') }
const originOf = (c) => { const o = c.req.header('Origin') ?? ''; return /^https:\/\/[^/\s]+$|^http:\/\/([a-z0-9.-]+\.)?(localhost|127\.0\.0\.1)(:\d+)?$/i.test(o) ? o : '' }
const failure = (error, c) => {
  if (error?.details) return c.json({ error: error.message, code: error.code, quote: error.details }, error.status)
  if (error?.name === 'WebsiteServiceError' || error?.status) return websiteErrorHandler(error, c)
  // Provider errors can contain private configuration; keep them off the wire.
  return c.json({ error: 'No se pudo completar el pago.', code: 'checkout_failed' }, 500)
}

export function createPublicCheckoutRouter({ prisma, checkout = createWebsiteCheckoutService({ prisma }), quotes = createWebsiteCommerceQuote({ prisma }), identity = null }) {
  const app = new Hono()

  app.post('/cart/quote', async (c) => {
    noStore(c)
    const siteId = c.req.header('X-Site-Id')
    if (!siteId) return c.json({ error: 'Falta siteId' }, 400)
    try {
      const site = await checkout.storeSite(siteId)
      const input = parseCartInput(await c.req.json().catch(() => ({})))
      return c.json({ data: publicQuote(await quotes.quote({ site, ...input })) })
    } catch (error) { return failure(error, c) }
  })

  app.post('/checkout', async (c) => {
    noStore(c)
    const siteId = c.req.header('X-Site-Id')
    const body = await c.req.json().catch(() => ({}))
    if (!siteId) return c.json({ error: 'Faltan siteId o items' }, 400)
    // Without a usable origin the provider would get relative return URLs and the buyer could never come back.
    if (!originOf(c)) return c.json({ error: 'No se pudo identificar la tienda de origen.', code: 'origin_required' }, 400)
    try {
      const input = parseCartInput(body)
      const account = identity ? await accountOfRequest({ c, identity, siteId }) : null
      // Releases published before W6 pin a runtime that sends no key: each such call gets its own key (no retry dedupe, as before).
      const key = c.req.header('Idempotency-Key') ?? body.idempotencyKey ?? `legacy-${randomBytes(16).toString('hex')}`
      const out = await checkout.checkout({ siteId, input, key, accountId: account?.id ?? null, origin: originOf(c),
        customer: { email: body.customer?.email ?? account?.email, name: body.customer?.name ?? account?.displayName, phone: body.customer?.phone ?? account?.phone },
        shippingAddress: body.shippingAddress, billingAddress: body.billingAddress })
      return c.json(out.url ? { url: out.url, orderNumber: out.orderNumber, accessToken: out.accessToken, reservedUntil: out.reservedUntil, replayed: Boolean(out.replayed) }
        : { status: out.status, orderNumber: out.orderNumber, replayed: true })
    } catch (error) { return failure(error, c) }
  })

  // Stripe → site. The signature is checked with this site's signing secret over the raw body; the payload is only a hint.
  app.post('/payments/stripe/:siteId', async (c) => {
    noStore(c)
    const siteId = c.req.param('siteId')
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(siteId)) return c.json({ error: 'Recurso no encontrado.' }, 404)
    const raw = await c.req.text()
    try {
      const result = await checkout.handleWebhook({ siteId, rawBody: raw, signature: c.req.header('stripe-signature') })
      return c.json({ received: true, replayed: result.replayed })
    } catch (error) {
      if (error?.status && error.status < 500) return c.json({ error: error.message, code: error.code }, error.status)
      // 5xx makes the provider retry later; nothing was recorded for this event.
      console.error('[website.payments] webhook', error?.message ?? 'error')
      return c.json({ error: 'Inténtalo más tarde.' }, 503)
    }
  })

  return app
}
