// /website/sites/:siteId/commerce/* and /requests* — store settings, coupons, shipping methods and the customer requests inbox (W6).
import { Hono } from 'hono'
import { encryptPassword } from '../../services/smtp-service.js'
import { stripeModeOf } from '../../services/website-payments-service.js'
import { requireWebsitePermission, websiteErrorHandler } from '../../services/website-authorization-service.js'
import { WebsiteServiceError } from './service-helpers.js'

const fail = (message, status = 422, code = 'validation_failed') => new WebsiteServiceError(message, status, code)
const notFound = () => fail('Recurso no encontrado.', 404, 'resource_not_found')
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const text = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const num = (v, { min = 0, max = 1e9 } = {}) => { const n = Number(v); if (!Number.isFinite(n) || n < min || n > max) throw fail('Importe fuera de rango.'); return Math.round(n * 100) / 100 }
const date = (v) => { if (v == null || v === '') return null; const d = new Date(v); if (Number.isNaN(d.getTime())) throw fail('Fecha no válida.'); return d }
const REQUEST_STATUSES = ['open', 'in_review', 'approved', 'rejected', 'resolved', 'closed']

const couponView = (c) => ({ id: c.id, code: c.code, kind: c.kind, value: Number(c.value), minSubtotal: Number(c.minSubtotal), maxRedemptions: c.maxRedemptions, redeemedCount: c.redeemedCount, validFrom: c.validFrom, validTo: c.validTo, active: c.active })
const shippingView = (m) => ({ id: m.id, name: m.name, description: m.description, kind: m.kind, price: Number(m.price), freeOver: m.freeOver != null ? Number(m.freeOver) : null, outletId: m.outletId, position: m.position, active: m.active })

export function createWebsiteCommerceAdminRouter({ prisma, requirePermission, encryptImpl = encryptPassword }) {
  const app = new Hono()
  const read = requireWebsitePermission(requirePermission, 'website.orders.read')
  const configure = requireWebsitePermission(requirePermission, 'website.commerce.manage')
  const manage = requireWebsitePermission(requirePermission, 'website.orders.manage')
  app.use('*', async (c, next) => { c.header('Cache-Control', 'no-store'); await next() })
  const run = (fn) => async (c) => { try { return c.json({ data: await fn(c) }) } catch (error) { return websiteErrorHandler(error, c) } }
  const body = (c) => c.req.json().catch(() => ({}))
  async function site(c) {
    const row = await prisma.websiteSite.findFirst({ where: { id: c.req.param('siteId'), companyId: c.get('companyId'), enabled: true } })
    if (!row) throw notFound()
    return row
  }
  const audit = (c, s, action, entityId, after) => prisma.auditLog.create({ data: { companyId: s.companyId, actorId: c.get('userId') ?? null, moduleKey: 'runly.website', entityType: 'website.commerce', entityId, action, after: after ?? undefined, metadata: { siteId: s.id } } })
  async function outletOf(companyId, outletId) {
    if (outletId == null) return null
    if (!UUID.test(outletId) || !(await prisma.posOutlet.findFirst({ where: { id: outletId, companyId, enabled: true } }))) throw fail('La sucursal no existe en esta empresa.')
    return outletId
  }

  // ---- settings
  const settingsView = (s) => ({
    stockOutletId: s.stockOutletId, reservationMinutes: s.reservationMinutes, pickupEnabled: s.commerceSettings?.pickupEnabled !== false,
    bookingPageIds: s.commerceSettings?.bookingPageIds ?? [], supportEnabled: s.commerceSettings?.supportEnabled !== false,
    stripe: { configured: Boolean(s.stripeSecretKey), mode: null, webhookConfigured: Boolean(s.stripeWebhookSecret), liveEnabled: s.stripeLiveEnabled, webhookPath: `/public/website/payments/stripe/${s.id}` },
  })
  app.get('/sites/:siteId/commerce/settings', read, run(async (c) => settingsView(await site(c))))
  app.put('/sites/:siteId/commerce/settings', configure, run(async (c) => {
    const s = await site(c), b = await body(c)
    const data = {}
    if ('stockOutletId' in b) data.stockOutletId = await outletOf(s.companyId, b.stockOutletId)
    if ('reservationMinutes' in b) { const m = Number(b.reservationMinutes); if (!Number.isInteger(m) || m < 30 || m > 1440) throw fail('La reserva dura de 30 a 1440 minutos.'); data.reservationMinutes = m }
    if ('liveEnabled' in b) data.stripeLiveEnabled = b.liveEnabled === true
    if ('webhookSecret' in b) {
      const secret = text(b.webhookSecret, 200)
      if (secret && !/^whsec_[A-Za-z0-9]+$/.test(secret)) throw fail('El secreto de firma debe empezar con whsec_.')
      data.stripeWebhookSecret = secret ? encryptImpl(secret) : null
    }
    const settings = { ...(s.commerceSettings ?? {}) }
    if ('pickupEnabled' in b) settings.pickupEnabled = b.pickupEnabled !== false
    if ('supportEnabled' in b) settings.supportEnabled = b.supportEnabled !== false
    if ('bookingPageIds' in b) {
      const ids = Array.isArray(b.bookingPageIds) ? [...new Set(b.bookingPageIds.filter((id) => UUID.test(String(id))))].slice(0, 20) : []
      const found = ids.length ? await prisma.bookingPage.findMany({ where: { id: { in: ids }, companyId: s.companyId, enabled: true }, select: { id: true } }) : []
      if (found.length !== ids.length) throw fail('Una página de reservas no pertenece a esta empresa.')
      settings.bookingPageIds = ids
    }
    data.commerceSettings = settings
    const next = await prisma.websiteSite.update({ where: { id: s.id }, data })
    await audit(c, s, 'website.commerce.settings_update', s.id, { ...settingsView(next), stripe: { webhookConfigured: Boolean(next.stripeWebhookSecret), liveEnabled: next.stripeLiveEnabled } })
    return settingsView(next)
  }))
  app.get('/sites/:siteId/commerce/options', read, run(async (c) => {
    const s = await site(c)
    const [outlets, pages] = await Promise.all([
      prisma.posOutlet.findMany({ where: { companyId: s.companyId, enabled: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      prisma.bookingPage.findMany({ where: { companyId: s.companyId, enabled: true }, select: { id: true, title: true, slug: true, published: true }, orderBy: { title: 'asc' } }),
    ])
    return { outlets, bookingPages: pages }
  }))

  // ---- coupons
  function couponData(b) {
    const code = text(b.code, 40)?.toUpperCase()
    if (!code || !/^[A-Z0-9_-]{3,40}$/.test(code)) throw fail('El código usa de 3 a 40 letras, números, guiones o guiones bajos.')
    if (!['percent', 'amount'].includes(b.kind)) throw fail('Elige porcentaje o importe.')
    const value = num(b.value, { min: 0.01, max: b.kind === 'percent' ? 100 : 1e7 })
    const validFrom = date(b.validFrom), validTo = date(b.validTo)
    if (validFrom && validTo && validFrom >= validTo) throw fail('La vigencia termina antes de empezar.')
    const max = b.maxRedemptions == null || b.maxRedemptions === '' ? null : Number(b.maxRedemptions)
    if (max != null && (!Number.isInteger(max) || max < 1)) throw fail('El límite de usos debe ser un entero positivo.')
    return { code, kind: b.kind, value, minSubtotal: b.minSubtotal == null || b.minSubtotal === '' ? 0 : num(b.minSubtotal), maxRedemptions: max, validFrom, validTo, active: b.active !== false }
  }
  app.get('/sites/:siteId/commerce/coupons', read, run(async (c) => { const s = await site(c); return (await prisma.websiteCoupon.findMany({ where: { siteId: s.id, companyId: s.companyId }, orderBy: { createdAt: 'desc' } })).map(couponView) }))
  app.post('/sites/:siteId/commerce/coupons', configure, run(async (c) => {
    const s = await site(c), data = couponData(await body(c))
    if (await prisma.websiteCoupon.findFirst({ where: { siteId: s.id, code: data.code } })) throw fail('Ya existe un cupón con ese código.', 409, 'conflict')
    const row = await prisma.websiteCoupon.create({ data: { ...data, companyId: s.companyId, siteId: s.id } })
    await audit(c, s, 'website.coupon.create', row.id, couponView(row)); return couponView(row)
  }))
  app.patch('/sites/:siteId/commerce/coupons/:id', configure, run(async (c) => {
    const s = await site(c), found = UUID.test(c.req.param('id')) && await prisma.websiteCoupon.findFirst({ where: { id: c.req.param('id'), siteId: s.id, companyId: s.companyId } })
    if (!found) throw notFound()
    const data = couponData({ ...couponView(found), ...(await body(c)) })
    if (data.maxRedemptions != null && data.maxRedemptions < found.redeemedCount) throw fail('El límite no puede ser menor que los usos registrados.')
    const row = await prisma.websiteCoupon.update({ where: { id: found.id }, data })
    await audit(c, s, 'website.coupon.update', row.id, couponView(row)); return couponView(row)
  }))

  // ---- shipping methods
  async function shippingData(s, b) {
    const name = text(b.name, 80)
    if (!name) throw fail('Escribe el nombre del método de envío.')
    if (!['delivery', 'pickup'].includes(b.kind)) throw fail('Elige envío a domicilio o recoger en tienda.')
    const outletId = b.kind === 'pickup' ? await outletOf(s.companyId, b.outletId ?? null) : null
    if (b.kind === 'pickup' && !outletId) throw fail('Elige la sucursal de recogida.')
    return { name, description: text(b.description, 300), kind: b.kind, price: b.kind === 'pickup' ? 0 : num(b.price ?? 0), freeOver: b.freeOver == null || b.freeOver === '' ? null : num(b.freeOver), outletId, position: Number.isInteger(b.position) ? b.position : 0, active: b.active !== false }
  }
  app.get('/sites/:siteId/commerce/shipping-methods', read, run(async (c) => { const s = await site(c); return (await prisma.websiteShippingMethod.findMany({ where: { siteId: s.id, companyId: s.companyId }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] })).map(shippingView) }))
  app.post('/sites/:siteId/commerce/shipping-methods', configure, run(async (c) => {
    const s = await site(c)
    if (await prisma.websiteShippingMethod.count({ where: { siteId: s.id } }) >= 30) throw fail('Puedes tener hasta 30 métodos de envío.')
    const row = await prisma.websiteShippingMethod.create({ data: { ...(await shippingData(s, await body(c))), companyId: s.companyId, siteId: s.id } })
    await audit(c, s, 'website.shipping.create', row.id, shippingView(row)); return shippingView(row)
  }))
  app.patch('/sites/:siteId/commerce/shipping-methods/:id', configure, run(async (c) => {
    const s = await site(c), found = UUID.test(c.req.param('id')) && await prisma.websiteShippingMethod.findFirst({ where: { id: c.req.param('id'), siteId: s.id, companyId: s.companyId } })
    if (!found) throw notFound()
    const row = await prisma.websiteShippingMethod.update({ where: { id: found.id }, data: await shippingData(s, { ...shippingView(found), ...(await body(c)) }) })
    await audit(c, s, 'website.shipping.update', row.id, shippingView(row)); return shippingView(row)
  }))

  // ---- customer requests inbox
  const requestRow = (r) => ({ id: r.id, number: r.requestNumber, kind: r.kind, status: r.status, subject: r.subject, lines: r.lines, orderId: r.orderId, contactId: r.contactId, customer: { email: r.customerEmail, name: r.customerName }, createdAt: r.createdAt, updatedAt: r.updatedAt })
  app.get('/sites/:siteId/requests', read, run(async (c) => {
    const s = await site(c), status = c.req.query('status'), kind = c.req.query('kind')
    const rows = await prisma.websiteCustomerRequest.findMany({ where: { siteId: s.id, companyId: s.companyId, ...(REQUEST_STATUSES.includes(status) ? { status } : {}), ...(['return', 'cancellation', 'support'].includes(kind) ? { kind } : {}) }, orderBy: { createdAt: 'desc' }, take: 100 })
    return rows.map(requestRow)
  }))
  async function request(c, s) {
    const r = UUID.test(c.req.param('id')) && await prisma.websiteCustomerRequest.findFirst({ where: { id: c.req.param('id'), siteId: s.id, companyId: s.companyId }, include: { messages: { orderBy: { createdAt: 'asc' } } } })
    if (!r) throw notFound()
    return r
  }
  app.get('/sites/:siteId/requests/:id', read, run(async (c) => {
    const s = await site(c), r = await request(c, s)
    const order = r.orderId ? await prisma.websiteOrder.findFirst({ where: { id: r.orderId, companyId: s.companyId }, select: { id: true, orderNumber: true, status: true, fulfillmentStatus: true, totalAmount: true, currency: true } }) : null
    return { ...requestRow(r), order: order && { ...order, number: order.orderNumber, total: Number(order.totalAmount) }, messages: r.messages.map((m) => ({ author: m.authorKind, authorId: m.authorId, body: m.body, internal: m.internal, at: m.createdAt })) }
  }))
  app.post('/sites/:siteId/requests/:id/messages', manage, run(async (c) => {
    const s = await site(c), r = await request(c, s), b = await body(c)
    const message = text(b.body, 4000)
    if (!message) throw fail('Escribe la respuesta.')
    await prisma.websiteCustomerRequestMessage.create({ data: { companyId: s.companyId, requestId: r.id, authorKind: 'staff', authorId: c.get('userId') ?? null, body: message, internal: b.internal === true } })
    if (r.status === 'open' && b.internal !== true) await prisma.websiteCustomerRequest.update({ where: { id: r.id }, data: { status: 'in_review' } })
    return { ok: true }
  }))
  app.post('/sites/:siteId/requests/:id/status', manage, run(async (c) => {
    const s = await site(c), r = await request(c, s), { status } = await body(c)
    if (!REQUEST_STATUSES.includes(status)) throw fail('Estado no válido.')
    const next = await prisma.websiteCustomerRequest.update({ where: { id: r.id }, data: { status } })
    if (r.orderId) await prisma.websiteOrderEvent.create({ data: { companyId: s.companyId, orderId: r.orderId, kind: 'request.status', actorKind: 'staff', actorId: c.get('userId') ?? null, data: { requestNumber: r.requestNumber, to: status }, public: true } })
    await audit(c, s, 'website.request.status', r.id, { from: r.status, to: status })
    return requestRow(next)
  }))
  return app
}

export { stripeModeOf }
