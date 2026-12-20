// W6 customer portal: saved cart, addresses, favorites and purchase requests of a signed-in site account.
// Every query carries siteId + accountId from the session; ids of other customers, sites or companies answer 404.
import { WebsiteServiceError } from '../routes/website/service-helpers.js'
import { cleanAddress } from './website-checkout-service.js'
import { MAX_LINES, MAX_QTY } from './website-commerce-quote.js'

const fail = (message, status = 400, code = 'validation_failed') => new WebsiteServiceError(message, status, code)
const notFound = () => fail('Recurso no encontrado.', 404, 'resource_not_found')
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const text = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const MAX_ADDRESSES = 20, MAX_FAVORITES = 200, MAX_OPEN_REQUESTS = 10

export function cleanCartLines(lines) {
  if (!Array.isArray(lines)) throw fail('Carrito no válido.')
  const merged = new Map()
  for (const l of lines.slice(0, MAX_LINES)) {
    if (!UUID.test(String(l?.productId ?? '')) || (l?.variantId && !UUID.test(String(l.variantId)))) continue
    const qty = Math.min(MAX_QTY, Math.max(0, Math.floor(Number(l.qty))))
    if (!qty) continue
    const key = `${l.productId}:${l.variantId ?? ''}`
    merged.set(key, { productId: String(l.productId), variantId: l.variantId ? String(l.variantId) : null, qty: Math.min(MAX_QTY, (merged.get(key)?.qty ?? 0) + qty) })
  }
  return [...merged.values()]
}

const addressView = (a) => ({ id: a.id, label: a.label, kind: a.kind, isDefault: a.isDefault, recipient: a.recipient, phone: a.phone, line1: a.line1, line2: a.line2, city: a.city, region: a.region, postalCode: a.postalCode, country: a.country, taxId: a.taxId })
const requestView = (r, messages = null) => ({ number: r.requestNumber, kind: r.kind, status: r.status, subject: r.subject, lines: r.lines, orderId: r.orderId ?? null, createdAt: r.createdAt, updatedAt: r.updatedAt,
  ...(messages ? { messages: messages.map((m) => ({ author: m.authorKind, body: m.body, at: m.createdAt })) } : {}) })

export function createWebsiteCustomerService({ prisma }) {
  const who = ({ site, account }) => ({ companyId: site.companyId, siteId: site.id, externalAccountId: account.id })

  // ---- cart
  async function getCart(ctx) {
    const cart = await prisma.websiteCart.findFirst({ where: { siteId: ctx.site.id, externalAccountId: ctx.account.id } })
    return { lines: cart?.lines ?? [], couponCode: cart?.couponCode ?? null, shippingMethodId: cart?.shippingMethodId ?? null, updatedAt: cart?.updatedAt ?? null }
  }
  async function putCart(ctx, { lines, couponCode = null, shippingMethodId = null }) {
    const data = { lines: cleanCartLines(lines), couponCode: text(couponCode, 40)?.toUpperCase() ?? null, shippingMethodId: UUID.test(String(shippingMethodId ?? '')) ? shippingMethodId : null, updatedAt: new Date() }
    const existing = await prisma.websiteCart.findFirst({ where: { siteId: ctx.site.id, externalAccountId: ctx.account.id } })
    const row = existing ? await prisma.websiteCart.update({ where: { id: existing.id }, data }) : await prisma.websiteCart.create({ data: { ...who(ctx), ...data } })
    return { lines: row.lines, couponCode: row.couponCode, shippingMethodId: row.shippingMethodId, updatedAt: row.updatedAt }
  }
  /** After signing in: the browser cart joins the saved one (quantities add up, capped); the result is saved and returned. */
  async function mergeCart(ctx, { lines }) {
    const saved = await getCart(ctx)
    return putCart(ctx, { lines: [...saved.lines, ...cleanCartLines(lines ?? [])], couponCode: saved.couponCode, shippingMethodId: saved.shippingMethodId })
  }

  // ---- addresses
  const listAddresses = async (ctx) => (await prisma.websiteCustomerAddress.findMany({ where: { siteId: ctx.site.id, externalAccountId: ctx.account.id }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] })).map(addressView)
  function addressData(input) {
    const a = cleanAddress(input)
    if (!a) throw fail('Completa destinatario, calle, ciudad y código postal.')
    return { ...a, label: text(input.label, 60), kind: input.kind === 'billing' ? 'billing' : 'shipping', isDefault: input.isDefault === true }
  }
  async function saveAddress(ctx, id, input) {
    const data = addressData(input)
    return prisma.$transaction(async (tx) => {
      if (id) { const found = await tx.websiteCustomerAddress.findFirst({ where: { id, siteId: ctx.site.id, externalAccountId: ctx.account.id } }); if (!found) throw notFound() }
      else if (await tx.websiteCustomerAddress.count({ where: { siteId: ctx.site.id, externalAccountId: ctx.account.id } }) >= MAX_ADDRESSES) throw fail(`Puedes guardar hasta ${MAX_ADDRESSES} direcciones.`)
      if (data.isDefault) await tx.websiteCustomerAddress.updateMany({ where: { siteId: ctx.site.id, externalAccountId: ctx.account.id, kind: data.kind }, data: { isDefault: false } })
      const row = id ? await tx.websiteCustomerAddress.update({ where: { id }, data }) : await tx.websiteCustomerAddress.create({ data: { ...who(ctx), ...data } })
      return addressView(row)
    })
  }
  async function deleteAddress(ctx, id) {
    const r = await prisma.websiteCustomerAddress.deleteMany({ where: { id: UUID.test(id) ? id : undefined, siteId: ctx.site.id, externalAccountId: ctx.account.id } })
    if (!r.count) throw notFound()
  }

  // ---- favorites (only products this site exposes)
  async function visibleProduct(ctx, productId) {
    if (!UUID.test(productId ?? '')) return false
    const rows = await prisma.$queryRaw`SELECT 1 FROM catalog_product p WHERE p.id = ${productId}::uuid AND p.company_id = ${ctx.site.companyId}::uuid AND p.enabled AND p.published
      AND COALESCE((SELECT l.included FROM website_catalog_product l WHERE l.company_id = p.company_id AND l.site_id = ${ctx.site.id}::uuid AND l.product_id = p.id),
        (SELECT s.catalog_mode = 'legacy_all' FROM website_site s WHERE s.id = ${ctx.site.id}::uuid))`
    return rows.length > 0
  }
  async function listFavorites(ctx) {
    const rows = await prisma.$queryRaw`SELECT f.product_id::text AS "productId", p.name, p.slug, p.price, p.currency, f.created_at AS "addedAt"
      FROM website_favorite f JOIN catalog_product p ON p.id = f.product_id AND p.company_id = f.company_id AND p.enabled AND p.published
      WHERE f.site_id = ${ctx.site.id}::uuid AND f.external_account_id = ${ctx.account.id}::uuid ORDER BY f.created_at DESC`
    return rows.map((r) => ({ ...r, price: Number(r.price), currency: String(r.currency).toLowerCase() }))
  }
  async function addFavorite(ctx, productId) {
    if (!(await visibleProduct(ctx, productId))) throw notFound()
    if (await prisma.websiteFavorite.count({ where: { siteId: ctx.site.id, externalAccountId: ctx.account.id } }) >= MAX_FAVORITES) throw fail(`Puedes guardar hasta ${MAX_FAVORITES} favoritos.`)
    await prisma.websiteFavorite.upsert({ where: { externalAccountId_productId: { externalAccountId: ctx.account.id, productId } }, update: {}, create: { ...who(ctx), productId } })
    return { productId, favorite: true }
  }
  async function removeFavorite(ctx, productId) {
    await prisma.websiteFavorite.deleteMany({ where: { siteId: ctx.site.id, externalAccountId: ctx.account.id, productId: UUID.test(productId) ? productId : undefined } })
    return { productId, favorite: false }
  }

  // ---- requests (return, cancellation, support)
  async function listRequests(ctx) {
    return (await prisma.websiteCustomerRequest.findMany({ where: { siteId: ctx.site.id, externalAccountId: ctx.account.id }, orderBy: { createdAt: 'desc' }, take: 100 })).map((r) => requestView(r))
  }
  async function getRequest(ctx, number) {
    const r = await prisma.websiteCustomerRequest.findFirst({ where: { siteId: ctx.site.id, externalAccountId: ctx.account.id, requestNumber: Number(number) || -1 },
      include: { messages: { where: { internal: false }, orderBy: { createdAt: 'asc' } } } })
    if (!r) throw notFound()
    return requestView(r, r.messages)
  }
  async function createRequest(ctx, input) {
    const kind = ['return', 'cancellation', 'support'].includes(input.kind) ? input.kind : null
    const body = text(input.message, 4000)
    if (!kind || !body) throw fail('Elige el tipo de solicitud y escribe el mensaje.')
    let order = null, lines = []
    if (input.orderNumber != null) {
      order = await prisma.websiteOrder.findFirst({ where: { siteId: ctx.site.id, externalAccountId: ctx.account.id, orderNumber: Number(input.orderNumber) || -1 }, include: { lines: true } })
      if (!order) throw notFound()
    }
    if (kind !== 'support' && !order) throw fail('Elige el pedido.')
    if (kind === 'cancellation' && !(['paid', 'partially_refunded'].includes(order.status) && ['unfulfilled', 'preparing'].includes(order.fulfillmentStatus))) throw fail('Este pedido ya no se puede cancelar; puedes solicitar una devolución.', 409, 'request_not_allowed')
    if (kind === 'return') {
      if (!['paid', 'partially_refunded'].includes(order.status) || !['shipped', 'delivered', 'picked_up'].includes(order.fulfillmentStatus)) throw fail('Las devoluciones se solicitan cuando el pedido ya se entregó.', 409, 'request_not_allowed')
      for (const l of Array.isArray(input.lines) ? input.lines.slice(0, 50) : []) {
        const line = order.lines.find((x) => x.id === l.lineId), qty = Number(l.quantity)
        if (!line || !Number.isInteger(qty) || qty < 1 || qty > line.quantity - line.refundedQuantity) throw fail('Cantidad a devolver no válida.')
        lines.push({ lineId: line.id, name: line.name, quantity: qty })
      }
      if (!lines.length) throw fail('Elige los productos a devolver.')
    }
    if (await prisma.websiteCustomerRequest.count({ where: { siteId: ctx.site.id, externalAccountId: ctx.account.id, status: { in: ['open', 'in_review'] } } }) >= MAX_OPEN_REQUESTS) throw fail('Tienes demasiadas solicitudes abiertas.', 429, 'rate_limited')
    const subject = text(input.subject, 160) ?? { return: 'Devolución', cancellation: 'Cancelación', support: 'Soporte' }[kind] + (order ? ` del pedido ${order.orderNumber}` : '')
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${ctx.site.id}::text, 3))::text`
      const last = await tx.websiteCustomerRequest.aggregate({ where: { siteId: ctx.site.id }, _max: { requestNumber: true } })
      const account = await tx.externalAccount.findFirst({ where: { id: ctx.account.id }, select: { contactId: true, email: true, displayName: true } })
      const r = await tx.websiteCustomerRequest.create({ data: { ...who(ctx), requestNumber: (last._max.requestNumber ?? 0) + 1, orderId: order?.id ?? null, contactId: account?.contactId ?? order?.contactId ?? null,
        kind, subject, lines, customerEmail: account?.email ?? null, customerName: account?.displayName ?? null, messages: { create: { companyId: ctx.site.companyId, authorKind: 'customer', authorId: ctx.account.id, body } } } })
      if (order) await tx.websiteOrderEvent.create({ data: { companyId: order.companyId, orderId: order.id, kind: `request.${kind}`, actorKind: 'customer', actorId: ctx.account.id, data: { requestNumber: r.requestNumber }, public: true } })
      return requestView(r)
    })
  }
  async function replyRequest(ctx, number, input) {
    const body = text(input.message, 4000)
    if (!body) throw fail('Escribe el mensaje.')
    const r = await prisma.websiteCustomerRequest.findFirst({ where: { siteId: ctx.site.id, externalAccountId: ctx.account.id, requestNumber: Number(number) || -1 } })
    if (!r) throw notFound()
    if (['resolved', 'closed', 'rejected'].includes(r.status)) throw fail('Esta solicitud está cerrada.', 409, 'request_closed')
    await prisma.websiteCustomerRequestMessage.create({ data: { companyId: r.companyId, requestId: r.id, authorKind: 'customer', authorId: ctx.account.id, body } })
    await prisma.websiteCustomerRequest.update({ where: { id: r.id }, data: { status: r.status === 'approved' ? r.status : 'open' } })
    return getRequest(ctx, number)
  }

  return { getCart, putCart, mergeCart, listAddresses, saveAddress, deleteAddress, listFavorites, addFavorite, removeFavorite, listRequests, getRequest, createRequest, replyRequest }
}
