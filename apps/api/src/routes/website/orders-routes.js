// Website orders: public confirmation, guest receipt and customer views (site host), and the admin side (/website/sites/:siteId/orders*).
import { Hono } from 'hono'
import { readSessionCookie } from '../../services/external-identity/index.js'
import { publicOrder } from '../../services/website-orders-service.js'
import { requireWebsitePermission, websiteErrorHandler } from '../../services/website-authorization-service.js'
import { WEBSITE_REALM } from './accounts-routes.js'
import { WebsiteServiceError } from './service-helpers.js'

const noStore = (c) => { c.header('Cache-Control', 'no-store'); c.header('X-Content-Type-Options', 'nosniff') }
const handle = (fn) => async (c) => { try { return await fn(c) } catch (error) { return websiteErrorHandler(error, c) } }

/** The signed-in account of a site (cookie), or null. Never throws: a guest checkout is valid. */
export async function accountOfRequest({ c, identity, siteId }) {
  const token = readSessionCookie(c)
  if (!token) return null
  const realm = await identity.findRealm({ moduleKey: WEBSITE_REALM, ownerId: siteId }).catch(() => null)
  // Accounts switched off for the site: no customer is signed in, whatever the cookie says.
  if (!realm || realm.enabled === false) return null
  const found = await identity.sessionFromToken({ realm, token }).catch(() => null)
  return found?.account ?? null
}

const receiptView = (order) => ({ number: order.orderNumber, status: order.status, total: Number(order.totalAmount), currency: order.currency })

export function createPublicOrdersRouter({ orders, identity }) {
  const app = new Hono()
  app.use('*', async (c, next) => { noStore(c); await next() })
  const site = (c) => { const id = c.req.header('X-Site-Id'); if (!id) throw new WebsiteServiceError('Falta siteId', 400, 'validation_failed'); return id }
  const signedIn = async (c) => {
    const account = await accountOfRequest({ c, identity, siteId: site(c) })
    if (!account) throw new WebsiteServiceError('Inicia sesión para continuar.', 401, 'UNAUTHENTICATED')
    return account
  }
  // The thanks page asks here, with the Stripe session id of the return URL. Stripe, not the URL, decides whether it was paid.
  app.get('/checkout/confirm', handle(async (c) => c.json({ data: receiptView(await orders.checkout.confirm({ siteId: site(c), sessionId: c.req.query('session_id') })) })))
  // Guest receipt (number + access token of the return URL): what was bought and where the order is, nothing else.
  app.get('/orders/receipt', handle(async (c) => c.json({ data: publicOrder(await orders.checkout.receipt({ siteId: site(c), number: c.req.query('pedido'), token: c.req.query('t') }), { customer: false }) })))
  app.get('/orders/mine', handle(async (c) => { const account = await signedIn(c); return c.json({ data: await orders.mine({ siteId: site(c), accountId: account.id }) }) }))
  app.get('/orders/mine/:number', handle(async (c) => { const account = await signedIn(c); return c.json({ data: await orders.mineDetail({ siteId: site(c), accountId: account.id, number: c.req.param('number') }) }) }))
  return app
}

export function createWebsiteOrdersAdminRouter({ orders, requirePermission }) {
  const app = new Hono()
  const read = requireWebsitePermission(requirePermission, 'website.orders.read')
  const manage = requireWebsitePermission(requirePermission, 'website.orders.manage')
  const refund = requireWebsitePermission(requirePermission, 'website.orders.refund')
  app.use('*', async (c, next) => { noStore(c); await next() })
  const scope = (c) => ({ companyId: c.get('companyId'), siteId: c.req.param('siteId') })
  const body = (c) => c.req.json().catch(() => ({}))
  app.get('/sites/:siteId/orders', read, handle(async (c) => c.json({ data: await orders.list({ ...scope(c), status: c.req.query('status') || undefined, fulfillment: c.req.query('fulfillment') || undefined, search: c.req.query('search'), limit: c.req.query('limit'), cursor: c.req.query('cursor') }) })))
  app.get('/sites/:siteId/orders-summary', read, handle(async (c) => c.json({ data: await orders.summary({ ...scope(c), days: c.req.query('days') }) })))
  app.get('/sites/:siteId/orders/:orderId', read, handle(async (c) => c.json({ data: await orders.get({ ...scope(c), orderId: c.req.param('orderId') }) })))
  app.post('/sites/:siteId/orders/:orderId/verify', manage, handle(async (c) => {
    const order = await orders.verify({ ...scope(c), orderId: c.req.param('orderId'), actorId: c.get('userId') ?? null })
    return c.json({ data: { id: order.id, number: order.orderNumber, status: order.status } })
  }))
  app.post('/sites/:siteId/orders/:orderId/fulfillment', manage, handle(async (c) => {
    const b = await body(c)
    const order = await orders.fulfill({ ...scope(c), orderId: c.req.param('orderId'), to: b.status, tracking: b.tracking ?? null, actorId: c.get('userId') ?? null })
    return c.json({ data: { id: order.id, fulfillmentStatus: order.fulfillmentStatus, tracking: order.tracking ?? null } })
  }))
  app.post('/sites/:siteId/orders/:orderId/notes', manage, handle(async (c) => c.json({ data: await orders.note({ ...scope(c), orderId: c.req.param('orderId'), body: (await body(c)).body, actorId: c.get('userId') ?? null }) })))
  app.post('/sites/:siteId/orders/:orderId/cancel', manage, handle(async (c) => {
    const order = await orders.cancel({ ...scope(c), orderId: c.req.param('orderId'), reason: (await body(c)).reason, actorId: c.get('userId') ?? null })
    return c.json({ data: { id: order.id, status: order.status } })
  }))
  app.post('/sites/:siteId/orders/:orderId/refunds', refund, handle(async (c) => {
    const b = await body(c)
    const order = await orders.refund({ ...scope(c), orderId: c.req.param('orderId'), amount: b.amount, restock: Array.isArray(b.restock) ? b.restock.slice(0, 50) : [], reason: b.reason,
      key: c.req.header('Idempotency-Key') ?? b.idempotencyKey, actorId: c.get('userId') ?? null })
    return c.json({ data: { id: order.id, status: order.status, refunded: order.refundedAmount == null ? null : Number(order.refundedAmount), refundId: order.refundId, replayed: order.replayed } })
  }))
  return app
}
