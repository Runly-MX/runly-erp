// W6 store checkout against a disposable PostgreSQL (explicit WEBSITE_COMMERCE_TEST_DATABASE_URL only;
// the database is wiped). Stripe is an in-memory simulator: no network, no money.
// Covers the six checkout risks: inherited variant prices, last piece vs another channel, charged = recorded
// total, webhook (not the return URL) confirms, repeated attempts, and when the saved cart empties.
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import pg from 'pg'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { createWebsiteCheckoutService } from '../website-checkout-service.js'
import { createWebsiteOrdersService } from '../website-orders-service.js'
import { createCatalogCommerceStock } from '../../routes/catalog/catalog-commerce-stock.js'

const url = process.env.WEBSITE_COMMERCE_TEST_DATABASE_URL
if (url && new URL(url).pathname !== '/runly_website_commerce_test') throw new Error('Commerce tests require a disposable runly_website_commerce_test database')

function stripeSimulator() {
  const sessions = new Map(), refunds = new Map()
  let seq = 0
  return {
    sessions,
    clientFor: () => ({}),
    async createSession(site, { order }) {
      const id = `cs_test_${String(++seq).padStart(8, '0')}`
      const s = { id, url: `https://pay.example.test/${id}`, status: 'open', payment_status: 'unpaid', amount_total: Math.round(Number(order.totalAmount) * 100), metadata: { orderId: order.id }, payment_intent: null }
      sessions.set(id, s); return { ...s }
    },
    async retrieveSession(site, id) { const s = sessions.get(id); return s ? { ...s } : null },
    async expireSession(site, id) { const s = sessions.get(id); if (s?.status === 'open') s.status = 'expired'; return s ? { ...s } : null },
    async refund(site, { amountCents, idempotencyKey }) {
      if (!refunds.has(idempotencyKey)) refunds.set(idempotencyKey, { id: `re_${refunds.size + 1}`, amount: amountCents, status: 'succeeded' })
      return refunds.get(idempotencyKey)
    },
    refundsFor: (orderId) => [...refunds.keys()].filter((k) => k.includes(orderId)).length,
    verifyWebhook(site, rawBody, signature) { if (signature !== 'signed') throw Object.assign(new Error('bad signature'), { status: 400 }); return JSON.parse(rawBody) },
    pay(id, amount) { const s = sessions.get(id); Object.assign(s, { status: 'complete', payment_status: 'paid', payment_intent: `pi_${id}`, ...(amount != null ? { amount_total: amount } : {}) }) },
  }
}

describe('website store on isolated PostgreSQL', { skip: !url }, () => {
  let pool, prisma, stripe, checkout, orders, A, B, siteA, siteB, piece, shirt, variantInherited, variantOwn
  const keyOf = (label) => `${label}-${'k'.repeat(20)}`.slice(0, 60)
  const cart = (lines, extra = {}) => ({ lines, ...extra })
  const balance = async (productId, variantId = null) => Number((await prisma.catalogStockBalance.findFirst({ where: { productId, variantId, outletId: null } }))?.quantity ?? 0)
  const webhook = (site, evt) => checkout.handleWebhook({ siteId: site.id, rawBody: JSON.stringify(evt), signature: 'signed' })

  before(async () => {
    pool = new pg.Pool({ connectionString: url, max: 12 })
    await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; CREATE FUNCTION public.uuidv7() RETURNS uuid LANGUAGE sql AS $$ SELECT gen_random_uuid() $$')
    const require = createRequire(import.meta.url)
    const ddl = execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'diff', '--from-empty', '--to-schema', 'prisma/schema.prisma', '--script'], { cwd: new URL('../../../../..', import.meta.url), encoding: 'utf8', maxBuffer: 8e6 })
    await pool.query(ddl)
    prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    stripe = stripeSimulator()
    checkout = createWebsiteCheckoutService({ prisma, payments: stripe })
    orders = createWebsiteOrdersService({ prisma, payments: stripe, checkout })
    A = await prisma.company.create({ data: { name: 'Tienda A', slug: 'tienda-a' } })
    B = await prisma.company.create({ data: { name: 'Tienda B', slug: 'tienda-b' } })
    const site = (company, slug) => prisma.websiteSite.create({ data: { companyId: company.id, name: slug, status: 'published', siteType: 'ecommerce', sourceType: 'builder', catalogMode: 'legacy_all', stripeSecretKey: 'sk_test_simulated' } })
    siteA = await site(A, 'tienda-a'); siteB = await site(B, 'tienda-b')
    piece = await prisma.catalogProduct.create({ data: { companyId: A.id, name: 'Pieza única', slug: 'pieza', price: 100, currency: 'MXN', trackStock: true, published: true, stock: 1 } })
    await prisma.catalogStockBalance.create({ data: { companyId: A.id, productId: piece.id, scope: 'LEGACY_UNALLOCATED', quantity: 1 } })
    shirt = await prisma.catalogProduct.create({ data: { companyId: A.id, name: 'Playera', slug: 'playera', price: 250, currency: 'MXN', productType: 'VARIABLE', published: true } })
    variantInherited = await prisma.catalogProductVariant.create({ data: { companyId: A.id, productId: shirt.id, sku: 'P-M', price: 999, priceInherited: true, optionValues: { talla: 'M' } } })
    variantOwn = await prisma.catalogProductVariant.create({ data: { companyId: A.id, productId: shirt.id, sku: 'P-XL', price: 300, priceInherited: false, optionValues: { talla: 'XL' } } })
    await prisma.websiteCoupon.create({ data: { companyId: A.id, siteId: siteA.id, code: 'DIEZ', kind: 'percent', value: 10 } })
  })
  after(async () => { await prisma?.$disconnect(); await pool?.end() })

  it('variant prices: inherited uses the product price, own uses its own; the charge equals the recorded total with a coupon', async () => {
    const r = await checkout.checkout({ siteId: siteA.id, key: keyOf('variants'), origin: 'https://a.example.test',
      input: cart([{ productId: shirt.id, variantId: variantInherited.id, qty: 1 }, { productId: shirt.id, variantId: variantOwn.id, qty: 2 }], { couponCode: 'DIEZ' }) })
    const order = await prisma.websiteOrder.findFirst({ where: { siteId: siteA.id, orderNumber: r.orderNumber }, include: { lines: true } })
    assert.deepEqual(order.lines.map((l) => Number(l.unitPrice)).sort(), [250, 300])
    assert.equal(Number(order.subtotalAmount), 850)
    assert.equal(Number(order.discountAmount), 85)
    assert.equal(Number(order.totalAmount), 765)
    assert.equal(order.lines.reduce((s, l) => s + Number(l.lineTotal), 0), 765, 'line totals add up to the recorded total')
    assert.equal(stripe.sessions.get(order.stripeSessionId).amount_total, 76500, 'the provider is asked for exactly the recorded total')
  })

  it('a stale price in the cart creates nothing and answers with a fresh quote', async () => {
    const before = await prisma.websiteOrder.count()
    await assert.rejects(checkout.checkout({ siteId: siteA.id, key: keyOf('stale'), origin: 'https://a.example.test', input: cart([{ productId: shirt.id, variantId: variantOwn.id, qty: 1, expectedUnitPrice: 280 }]) }),
      (e) => e.code === 'quote_changed' && e.details.lines[0].issues[0].code === 'price_changed')
    assert.equal(await prisma.websiteOrder.count(), before)
  })

  it('last piece: two buyers and a register sale race; exactly one wins and stock never goes negative', async () => {
    const pos = createCatalogCommerceStock({ prisma })
    const register = prisma.$transaction(async (tx) => {
      await pos.lockItems(tx, A.id, [{ productId: piece.id }])
      return pos.move(tx, { companyId: A.id, actorId: null, productId: piece.id, variantId: null, outletId: null, delta: -1, operationKey: 'sale:lab:1', sourceType: 'POS_SALE', sourceId: piece.id, sourceLineId: null, reason: 'Venta POS lab' })
    })
    const buyer = (k) => checkout.checkout({ siteId: siteA.id, key: keyOf(k), origin: 'https://a.example.test', input: cart([{ productId: piece.id, qty: 1 }]) })
    const results = await Promise.allSettled([buyer('buyer-one'), buyer('buyer-two'), register])
    const won = results.filter((r) => r.status === 'fulfilled')
    assert.equal(won.length, 1, JSON.stringify(results.map((r) => r.reason?.code ?? r.status)))
    for (const r of results.filter((x) => x.status === 'rejected')) assert.match(String(r.reason.code), /out_of_stock|INSUFFICIENT_STOCK/)
    assert.equal(await balance(piece.id), 0)
  })

  it('repeated attempts with one key never create a second order', async () => {
    const product = await prisma.catalogProduct.create({ data: { companyId: A.id, name: 'Taza', slug: 'taza', price: 50, currency: 'MXN', published: true } })
    const go = () => checkout.checkout({ siteId: siteA.id, key: keyOf('same-key'), origin: 'https://a.example.test', input: cart([{ productId: product.id, qty: 1 }]) })
    const first = await go()
    const [again, third] = await Promise.all([go(), go()])
    assert.equal(again.orderNumber, first.orderNumber); assert.equal(third.orderNumber, first.orderNumber)
    assert.equal(again.url, first.url)
    assert.equal(await prisma.websiteOrder.count({ where: { siteId: siteA.id, idempotencyKey: keyOf('same-key') } }), 1)
  })

  it('the return URL alone never marks paid; a signed webhook does, replays and late expiry events change nothing', async () => {
    const product = await prisma.catalogProduct.create({ data: { companyId: A.id, name: 'Libro', slug: 'libro', price: 80, currency: 'MXN', trackStock: true, published: true, stock: 3 } })
    await prisma.catalogStockBalance.create({ data: { companyId: A.id, productId: product.id, scope: 'LEGACY_UNALLOCATED', quantity: 3 } })
    const r = await checkout.checkout({ siteId: siteA.id, key: keyOf('webhook'), origin: 'https://a.example.test', customer: { email: 'lector@example.test', name: 'Lectora' }, input: cart([{ productId: product.id, qty: 2 }]) })
    const order = await prisma.websiteOrder.findFirst({ where: { siteId: siteA.id, orderNumber: r.orderNumber } })
    assert.equal((await checkout.confirm({ siteId: siteA.id, sessionId: order.stripeSessionId })).status, 'pending', 'thanks page before payment')
    await assert.rejects(checkout.handleWebhook({ siteId: siteA.id, rawBody: '{}', signature: 'forged' }))
    stripe.pay(order.stripeSessionId)
    const evt = { id: 'evt_paid_1', type: 'checkout.session.completed', data: { object: { id: order.stripeSessionId, metadata: { orderId: order.id } } } }
    assert.deepEqual(await webhook(siteA, evt), { replayed: false, result: 'paid' })
    assert.deepEqual(await webhook(siteA, evt), { replayed: true })
    stripe.sessions.get(order.stripeSessionId).status = 'expired' // provider-side noise after payment
    await webhook(siteA, { id: 'evt_late_expired', type: 'checkout.session.expired', data: { object: { id: order.stripeSessionId, metadata: { orderId: order.id } } } })
    const paid = await prisma.websiteOrder.findUnique({ where: { id: order.id } })
    assert.equal(paid.status, 'paid'); assert.equal(paid.reservationState, 'consumed')
    assert.equal(await balance(product.id), 1, 'the paid units stay out; nothing was released')
    assert.ok(paid.contactId, 'the buyer lands in Contactos')
  })

  it('a charge that differs from the recorded total goes to review, not paid', async () => {
    const product = await prisma.catalogProduct.create({ data: { companyId: A.id, name: 'Lámpara', slug: 'lampara', price: 400, currency: 'MXN', published: true } })
    const r = await checkout.checkout({ siteId: siteA.id, key: keyOf('mismatch'), origin: 'https://a.example.test', input: cart([{ productId: product.id, qty: 1 }]) })
    const order = await prisma.websiteOrder.findFirst({ where: { siteId: siteA.id, orderNumber: r.orderNumber } })
    stripe.pay(order.stripeSessionId, 100)
    assert.equal((await checkout.confirm({ siteId: siteA.id, sessionId: order.stripeSessionId })).status, 'review')
  })

  it('an expired hold returns stock exactly once; a payment after that re-reserves or goes to review', async () => {
    const product = await prisma.catalogProduct.create({ data: { companyId: A.id, name: 'Reloj', slug: 'reloj', price: 900, currency: 'MXN', trackStock: true, published: true, stock: 1 } })
    await prisma.catalogStockBalance.create({ data: { companyId: A.id, productId: product.id, scope: 'LEGACY_UNALLOCATED', quantity: 1 } })
    const late = createWebsiteCheckoutService({ prisma, payments: stripe, now: () => new Date(Date.now() + 3 * 3600_000) })
    const r = await checkout.checkout({ siteId: siteA.id, key: keyOf('expiry'), origin: 'https://a.example.test', input: cart([{ productId: product.id, qty: 1 }]) })
    assert.equal(await balance(product.id), 0)
    await late.sweep(); await late.sweep()
    const order = await prisma.websiteOrder.findFirst({ where: { siteId: siteA.id, orderNumber: r.orderNumber } })
    assert.equal(order.status, 'expired'); assert.equal(await balance(product.id), 1, 'released once, not twice')
    stripe.pay(order.stripeSessionId) // an async method that completes after expiry
    assert.equal((await checkout.settleFromProvider(order, { source: 'webhook' })).status, 'paid', 'units still free: re-reserved')
    assert.equal(await balance(product.id), 0, 'the late payment really took the unit again')
    const line = (await prisma.websiteOrderLine.findFirst({ where: { orderId: order.id } })).id
    await orders.refund({ companyId: A.id, siteId: siteA.id, orderId: order.id, actorId: null, amount: 900, restock: [{ lineId: line, quantity: 1 }], key: keyOf('late-refund') })
    assert.equal(await balance(product.id), 1, 'restock after a late payment returns the live unit')
  })

  it('refunds: partial then total, restock bounded, the same key never refunds twice', async () => {
    const product = await prisma.catalogProduct.create({ data: { companyId: A.id, name: 'Silla', slug: 'silla', price: 100, currency: 'MXN', trackStock: true, published: true, stock: 5 } })
    await prisma.catalogStockBalance.create({ data: { companyId: A.id, productId: product.id, scope: 'LEGACY_UNALLOCATED', quantity: 5 } })
    const r = await checkout.checkout({ siteId: siteA.id, key: keyOf('refund'), origin: 'https://a.example.test', input: cart([{ productId: product.id, qty: 2 }]) })
    let order = await prisma.websiteOrder.findFirst({ where: { siteId: siteA.id, orderNumber: r.orderNumber }, include: { lines: true } })
    stripe.pay(order.stripeSessionId); await checkout.confirm({ siteId: siteA.id, sessionId: order.stripeSessionId })
    const scope = { companyId: A.id, siteId: siteA.id, orderId: order.id, actorId: null }
    const line = order.lines[0].id
    assert.equal((await orders.fulfill({ ...scope, to: 'preparing' })).fulfillmentStatus, 'preparing', 'fulfillment answers the updated order')
    assert.equal((await orders.refund({ ...scope, amount: 100, restock: [{ lineId: line, quantity: 1 }], key: keyOf('refund-1') })).status, 'partially_refunded')
    assert.equal(await balance(product.id), 4)
    const replay = await orders.refund({ ...scope, amount: 100, restock: [{ lineId: line, quantity: 1 }], key: keyOf('refund-1') })
    assert.deepEqual([replay.replayed, replay.status, Number(replay.refundedAmount)], [true, 'partially_refunded', 100], 'a replay answers the original result')
    await assert.rejects(orders.refund({ ...scope, amount: 50, key: keyOf('refund-1') }), (e) => e.code === 'idempotency_conflict')
    order = await prisma.websiteOrder.findUnique({ where: { id: order.id } })
    assert.equal(Number(order.refundedAmount), 100, 'a replayed key does not refund again'); assert.equal(await balance(product.id), 4)
    await assert.rejects(orders.refund({ ...scope, amount: 100.01, key: keyOf('refund-big') }), (e) => e.code === 'validation_failed')
    assert.equal((await orders.refund({ ...scope, amount: 100, key: keyOf('refund-2') })).status, 'refunded')
    const late = await orders.refund({ ...scope, amount: 100, key: keyOf('refund-2') })
    assert.deepEqual([late.replayed, late.status], [true, 'refunded'], 'replaying the closing refund still answers, though the order no longer admits refunds')
    assert.equal(stripe.refundsFor(order.id), 2, 'the provider saw two refunds')
  })

  it('isolation: another site or a wrong token sees no order, and webhooks cannot cross sites', async () => {
    const order = await prisma.websiteOrder.findFirst({ where: { siteId: siteA.id, status: 'paid' } })
    await assert.rejects(checkout.receipt({ siteId: siteA.id, number: order.orderNumber, token: 'x'.repeat(32) }), (e) => e.code === 'order_not_found')
    await assert.rejects(checkout.receipt({ siteId: siteB.id, number: order.orderNumber, token: 'x'.repeat(32) }), (e) => e.code === 'order_not_found')
    await assert.rejects(checkout.confirm({ siteId: siteB.id, sessionId: order.stripeSessionId }), (e) => e.code === 'order_not_found')
    assert.equal((await webhook(siteB, { id: 'evt_cross', type: 'checkout.session.completed', data: { object: { id: order.stripeSessionId, metadata: { orderId: order.id } } } })).result, 'unknown_order')
    await assert.rejects(orders.get({ companyId: B.id, siteId: siteA.id, orderId: order.id }))
    await assert.rejects(checkout.checkout({ siteId: siteB.id, key: keyOf('cross'), origin: 'https://b.example.test', input: cart([{ productId: piece.id, qty: 1 }]) }), (e) => e.code === 'quote_changed')
  })

  it('the saved cart empties on payment only if the buyer did not change it after checkout started', async () => {
    const realm = await prisma.externalRealm.create({ data: { companyId: A.id, moduleKey: 'runly.website', ownerId: siteA.id, enabled: true } })
    const account = await prisma.externalAccount.create({ data: { realmId: realm.id, companyId: A.id, email: 'comprador@example.test', passwordHash: 'x', displayName: 'Comprador' } })
    const product = await prisma.catalogProduct.create({ data: { companyId: A.id, name: 'Vela', slug: 'vela', price: 30, currency: 'MXN', published: true } })
    await prisma.websiteCart.create({ data: { companyId: A.id, siteId: siteA.id, externalAccountId: account.id, lines: [{ productId: product.id, qty: 1 }], updatedAt: new Date(Date.now() - 60_000) } })
    const r = await checkout.checkout({ siteId: siteA.id, key: keyOf('cart'), accountId: account.id, origin: 'https://a.example.test', input: cart([{ productId: product.id, qty: 1 }]) })
    const order = await prisma.websiteOrder.findFirst({ where: { siteId: siteA.id, orderNumber: r.orderNumber } })
    await prisma.websiteCart.updateMany({ where: { externalAccountId: account.id }, data: { lines: [{ productId: product.id, qty: 3 }], updatedAt: new Date(Date.now() + 1000) } })
    stripe.pay(order.stripeSessionId); await checkout.confirm({ siteId: siteA.id, sessionId: order.stripeSessionId })
    assert.equal(await prisma.websiteCart.count({ where: { externalAccountId: account.id } }), 1, 'a cart edited after checkout survives')
    const other = await prisma.externalAccount.create({ data: { realmId: realm.id, companyId: A.id, email: 'otra@example.test', passwordHash: 'x', displayName: 'Otra' } })
    await prisma.websiteCart.create({ data: { companyId: A.id, siteId: siteA.id, externalAccountId: other.id, lines: [{ productId: product.id, qty: 1 }], updatedAt: new Date(Date.now() - 60_000) } })
    const r2 = await checkout.checkout({ siteId: siteA.id, key: keyOf('cart-two'), accountId: other.id, origin: 'https://a.example.test', input: cart([{ productId: product.id, qty: 1 }]) })
    const o2 = await prisma.websiteOrder.findFirst({ where: { siteId: siteA.id, orderNumber: r2.orderNumber } })
    stripe.pay(o2.stripeSessionId); await checkout.confirm({ siteId: siteA.id, sessionId: o2.stripeSessionId })
    assert.equal(await prisma.websiteCart.count({ where: { externalAccountId: other.id } }), 0, 'an untouched cart empties once paid')
  })
})
