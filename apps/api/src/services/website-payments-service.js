// W6: the Stripe boundary of Website (one module, so another provider can be added beside it). Keys are per site and encrypted at rest.
// Test vs live comes from the key prefix; a live key is refused unless the site explicitly enables production.
// Lab only: RUNLY_STRIPE_API_BASE points the official SDK at a local simulator (refused when NODE_ENV=production).
import Stripe from 'stripe'
import { decryptPassword } from './smtp-service.js'
import { WebsiteServiceError } from '../routes/website/service-helpers.js'

const API_VERSION = '2024-12-18.acacia'
const fail = (message, status = 409, code = 'payment_unavailable') => new WebsiteServiceError(message, status, code)

export function stripeModeOf(secretKey) {
  if (/^(sk|rk)_test_/.test(secretKey ?? '')) return 'test'
  if (/^(sk|rk)_live_/.test(secretKey ?? '')) return 'live'
  return null
}

function sdkOptions(env) {
  const base = env.RUNLY_STRIPE_API_BASE
  if (!base) return { apiVersion: API_VERSION }
  if (env.NODE_ENV === 'production') throw Error('RUNLY_STRIPE_API_BASE_LAB_ONLY')
  const url = new URL(base)
  return { apiVersion: API_VERSION, host: url.hostname, port: Number(url.port) || (url.protocol === 'https:' ? 443 : 80), protocol: url.protocol.replace(':', ''), maxNetworkRetries: 0 }
}

export function createWebsitePaymentsService({ StripeImpl = Stripe, decryptPasswordImpl = decryptPassword, env = process.env } = {}) {
  /** site: { stripeSecretKey, stripeLiveEnabled }. */
  function clientFor(site) {
    if (!site?.stripeSecretKey) throw fail('Stripe no está configurado para este sitio.', 409, 'stripe_not_configured')
    const key = decryptPasswordImpl(site.stripeSecretKey)
    const mode = stripeModeOf(key)
    if (!mode) throw fail('La clave de Stripe no es válida.', 409, 'stripe_not_configured')
    if (mode === 'live' && !site.stripeLiveEnabled) throw fail('El sitio está en modo de pruebas: habilita producción para usar una clave real.', 409, 'stripe_live_disabled')
    return { stripe: new StripeImpl(key, sdkOptions(env)), mode }
  }

  /**
   * Creates the payment page for an order. Amounts are exact: each line at its unit price, rule and coupon discounts as one
   * single-use coupon, shipping as its own line. Provider promotion codes stay off so the charge always equals the recorded total.
   */
  async function createSession(site, { order, lines, discountCents, shippingCents, shippingName, successUrl, cancelUrl, customerEmail, expiresAt }) {
    const { stripe } = clientFor(site)
    const currency = order.currency
    const lineItems = lines.map((l) => ({ quantity: l.quantity, price_data: { currency, unit_amount: Math.round(Number(l.unitPrice) * 100), product_data: { name: l.variantLabel ? `${l.name} (${l.variantLabel})` : l.name } } }))
    if (shippingCents > 0) lineItems.push({ quantity: 1, price_data: { currency, unit_amount: shippingCents, product_data: { name: `Envío: ${shippingName ?? 'envío'}` } } })
    let discounts
    if (discountCents > 0) {
      const coupon = await stripe.coupons.create({ amount_off: discountCents, currency, duration: 'once', max_redemptions: 1, name: `Descuento pedido ${order.orderNumber}`.slice(0, 40), metadata: { orderId: order.id } }, { idempotencyKey: `website-coupon-${order.id}` })
      discounts = [{ coupon: coupon.id }]
    }
    return stripe.checkout.sessions.create({
      mode: 'payment', client_reference_id: order.id, line_items: lineItems, ...(discounts ? { discounts } : {}),
      ...(customerEmail ? { customer_email: customerEmail } : {}),
      success_url: successUrl, cancel_url: cancelUrl, expires_at: Math.floor(expiresAt.getTime() / 1000),
      metadata: { orderId: order.id, siteId: order.siteId }, payment_intent_data: { metadata: { orderId: order.id, siteId: order.siteId } },
    }, { idempotencyKey: `website-session-${order.id}` })
  }

  async function retrieveSession(site, sessionId) {
    const { stripe } = clientFor(site)
    try { return await stripe.checkout.sessions.retrieve(sessionId) } catch { throw fail('No se pudo consultar el pago. Inténtalo de nuevo.', 409, 'payment_unconfirmed') }
  }

  async function expireSession(site, sessionId) {
    const { stripe } = clientFor(site)
    try { return await stripe.checkout.sessions.expire(sessionId) } catch { return null }
  }

  async function refund(site, { paymentIntentId, amountCents, idempotencyKey, orderId }) {
    const { stripe } = clientFor(site)
    if (!paymentIntentId) throw fail('El pago no tiene un identificador del proveedor para reembolsar.', 409, 'refund_unavailable')
    try { return await stripe.refunds.create({ payment_intent: paymentIntentId, amount: amountCents, metadata: { orderId } }, { idempotencyKey }) }
    catch (error) { throw fail(error?.type === 'StripeInvalidRequestError' ? 'El proveedor rechazó el reembolso.' : 'No se pudo emitir el reembolso. Inténtalo de nuevo.', 409, 'refund_failed') }
  }

  /** Verifies the provider signature with the site's signing secret; throws 400 on any mismatch. */
  function verifyWebhook(site, rawBody, signature) {
    if (!site?.stripeWebhookSecret) throw fail('Webhook no configurado.', 400, 'webhook_not_configured')
    const secret = decryptPasswordImpl(site.stripeWebhookSecret)
    try { return StripeImpl.webhooks.constructEvent(rawBody, signature ?? '', secret) } catch { throw fail('Firma no válida.', 400, 'webhook_signature_invalid') }
  }

  return { clientFor, createSession, retrieveSession, expireSession, refund, verifyWebhook, modeOf: stripeModeOf }
}
