// /public/website/customer/* — the signed-in customer's portal data on the site's own host (W6).
// The session cookie is validated against this site's realm, so a token of another site, or no token, answers 401.
import { Hono } from 'hono'
import { createWebsiteCustomerService } from '../../services/website-customer-service.js'
import { websiteErrorHandler } from '../../services/website-authorization-service.js'
import { accountOfRequest } from './orders-routes.js'
import { WebsiteServiceError } from './service-helpers.js'

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export function createPublicCustomerRouter({ prisma, identity, customers = createWebsiteCustomerService({ prisma }), bookings = null }) {
  const app = new Hono()
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store'); c.header('X-Content-Type-Options', 'nosniff')
    // Same CSRF rule as the account API: a cross-site form cannot send application/json without a CORS preflight.
    if (!['GET', 'HEAD'].includes(c.req.method) && !(c.req.header('content-type') ?? '').includes('application/json')) return c.json({ error: 'Solicitud no válida.', code: 'VALIDATION_ERROR' }, 415)
    const siteId = c.req.header('X-Site-Id')
    try {
      if (!UUID.test(siteId ?? '')) throw new WebsiteServiceError('Falta siteId', 400, 'validation_failed')
      const site = await prisma.websiteSite.findFirst({ where: { id: siteId, enabled: true, status: 'published' }, select: { id: true, companyId: true, commerceSettings: true } })
      const account = site ? await accountOfRequest({ c, identity, siteId }) : null
      if (!account || account.companyId !== site.companyId) throw new WebsiteServiceError('Inicia sesión para continuar.', 401, 'UNAUTHENTICATED')
      c.set('customerCtx', { site, account })
    } catch (error) { return websiteErrorHandler(error, c) }
    await next()
  })
  const run = (fn) => async (c) => { try { return c.json({ data: await fn(c.get('customerCtx'), c) }) } catch (error) { return websiteErrorHandler(error, c) } }
  const body = (c) => c.req.json().catch(() => ({}))

  app.get('/cart', run((ctx) => customers.getCart(ctx)))
  app.put('/cart', run(async (ctx, c) => customers.putCart(ctx, await body(c))))
  app.post('/cart/merge', run(async (ctx, c) => customers.mergeCart(ctx, await body(c))))

  app.get('/addresses', run((ctx) => customers.listAddresses(ctx)))
  app.post('/addresses', run(async (ctx, c) => customers.saveAddress(ctx, null, await body(c))))
  app.patch('/addresses/:id', run(async (ctx, c) => { if (!UUID.test(c.req.param('id'))) throw new WebsiteServiceError('Recurso no encontrado.', 404, 'resource_not_found'); return customers.saveAddress(ctx, c.req.param('id'), await body(c)) }))
  app.delete('/addresses/:id', run(async (ctx, c) => { await customers.deleteAddress(ctx, c.req.param('id')); return { ok: true } }))

  app.get('/favorites', run((ctx) => customers.listFavorites(ctx)))
  app.put('/favorites/:productId', run((ctx, c) => customers.addFavorite(ctx, c.req.param('productId'))))
  app.delete('/favorites/:productId', run((ctx, c) => customers.removeFavorite(ctx, c.req.param('productId'))))

  app.get('/requests', run((ctx) => customers.listRequests(ctx)))
  app.post('/requests', run(async (ctx, c) => customers.createRequest(ctx, await body(c))))
  app.get('/requests/:number', run((ctx, c) => customers.getRequest(ctx, c.req.param('number'))))
  app.post('/requests/:number/messages', run(async (ctx, c) => customers.replyRequest(ctx, c.req.param('number'), await body(c))))

  if (bookings) app.get('/bookings', run((ctx) => bookings.mine(ctx)))
  return app
}
