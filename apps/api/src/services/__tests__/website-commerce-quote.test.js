import test from 'node:test'
import assert from 'node:assert/strict'
import { createWebsiteCommerceQuote, parseCartInput, publicQuote } from '../website-commerce-quote.js'
import { cleanCartLines } from '../website-customer-service.js'
import { stripeModeOf } from '../website-payments-service.js'

const companyId = '00000000-0000-4000-8000-000000000001', siteId = '00000000-0000-4000-8000-000000000002'
const shirt = '00000000-0000-4000-8000-0000000000a1', cap = '00000000-0000-4000-8000-0000000000a2'
const red = '00000000-0000-4000-8000-0000000000b1', blue = '00000000-0000-4000-8000-0000000000b2'
const site = { id: siteId, companyId, stockOutletId: null, commerceSettings: {} }

function fakeDb({ stock = {}, coupon = null, methods = [] } = {}) {
  const products = [
    { id: shirt, name: 'Playera', slug: 'playera', price: '200.00', currency: 'MXN', product_type: 'VARIABLE', track_stock: true },
    { id: cap, name: 'Gorra', slug: 'gorra', price: '100.00', currency: 'MXN', product_type: 'SIMPLE', track_stock: true },
  ]
  const variants = [
    { id: red, product_id: shirt, price: '250.00', price_inherited: false, option_values: { color: 'Rojo' }, sku: 'P-R' },
    { id: blue, product_id: shirt, price: '999.00', price_inherited: true, option_values: { color: 'Azul' }, sku: 'P-A' },
  ]
  return {
    $queryRaw: async (strings) => (strings.join('').includes('catalog_product_variant') ? variants : products),
    catalogStockBalance: { findFirst: async ({ where }) => ({ quantity: stock[`${where.productId}:${where.variantId ?? ''}`] ?? 0 }) },
    websiteCoupon: { findFirst: async ({ where }) => (coupon && coupon.code === where.code ? coupon : null) },
    websiteShippingMethod: { findMany: async () => methods },
  }
}
const quoteWith = (db) => createWebsiteCommerceQuote({ prisma: db, priceRules: { ruleSet: async () => ({ version: 7, rules: [] }) } }).quote

test('variant prices: an own price wins, an inherited one uses the product price; a variable product needs a variant', async () => {
  const db = fakeDb({ stock: { [`${shirt}:${red}`]: 5, [`${shirt}:${blue}`]: 5 } })
  const q = await quoteWith(db)({ site, db, lines: [{ productId: shirt, variantId: red, qty: 1 }, { productId: shirt, variantId: blue, qty: 2 }] })
  assert.deepEqual(q.lines.map((l) => [l.unitPrice, l.variantLabel]), [[250, 'Rojo'], [200, 'Azul']])
  assert.equal(q.total, 650); assert.equal(q.payable, true); assert.equal(q.ruleSetVersion, 7)
  const bare = await quoteWith(db)({ site, db, lines: [{ productId: shirt, variantId: null, qty: 1 }] })
  assert.equal(bare.lines[0].issues[0].code, 'variant_required'); assert.equal(bare.payable, false)
})

test('a changed price and short stock block payment and say why', async () => {
  const db = fakeDb({ stock: { [`${cap}:`]: 1 } })
  const q = await quoteWith(db)({ site, db, lines: [{ productId: cap, variantId: null, qty: 3, expectedUnitPrice: 90 }] })
  assert.deepEqual(q.lines[0].issues.map((i) => i.code), ['price_changed', 'insufficient_stock'])
  assert.equal(q.lines[0].available, 1); assert.equal(q.payable, false)
  const none = await quoteWith(db)({ site, db, checkStock: false, lines: [{ productId: cap, variantId: null, qty: 3, expectedUnitPrice: 100 }] })
  assert.equal(none.payable, true)
})

test('a coupon is spread over lines so line totals add up to the charged total, shipping on top', async () => {
  const coupon = { id: 'c1', code: 'TRES', active: true, kind: 'percent', value: '33.33', minSubtotal: '0', maxRedemptions: null, redeemedCount: 0 }
  const methods = [{ id: '00000000-0000-4000-8000-0000000000d1', name: 'Envío', kind: 'delivery', price: '99.00', freeOver: null }]
  const db = fakeDb({ stock: { [`${cap}:`]: 10, [`${shirt}:${red}`]: 10 }, coupon, methods })
  const q = await quoteWith(db)({ site, db, couponCode: 'TRES', shippingMethodId: methods[0].id, lines: [{ productId: cap, variantId: null, qty: 1 }, { productId: shirt, variantId: red, qty: 1 }] })
  const lineSum = Math.round(q.lines.reduce((s, l) => s + l.lineTotal * 100, 0))
  assert.equal(q.couponDiscount, 116.66)
  assert.equal(lineSum + 9900, Math.round(q.total * 100))
  assert.equal(q._internal.totalCents, Math.round(q.total * 100))
  assert.equal('_internal' in publicQuote(q), false)
  const capped = await quoteWith(db)({ site, db, couponCode: 'TRES', lines: [{ productId: cap, variantId: null, qty: 1 }] })
  assert.equal(capped.payable, false, 'a delivery method exists, so one must be chosen')
  coupon.redeemedCount = 1; coupon.maxRedemptions = 1
  const used = await quoteWith(db)({ site, db, couponCode: 'TRES', shippingMethodId: methods[0].id, lines: [{ productId: cap, variantId: null, qty: 1 }] })
  assert.equal(used.issues[0].code, 'coupon_invalid'); assert.equal(used.payable, false)
})

test('untrusted input: lines merge and cap, bad ids or quantities are refused; saved carts drop junk', () => {
  const p = parseCartInput({ items: [{ productId: cap, qty: 60 }, { productId: cap, qty: 60 }], couponCode: ' tres ' })
  assert.deepEqual([p.lines.length, p.lines[0].qty, p.couponCode], [1, 99, 'TRES'])
  assert.throws(() => parseCartInput({ items: [{ productId: 'x', qty: 1 }] }))
  assert.throws(() => parseCartInput({ items: [{ productId: cap, qty: 0 }] }))
  assert.throws(() => parseCartInput({ items: [] }))
  assert.deepEqual(cleanCartLines([{ productId: cap, qty: 2 }, { productId: 'bad', qty: 1 }, { productId: cap, qty: -3 }]), [{ productId: cap, variantId: null, qty: 2 }])
  assert.deepEqual(['sk_test_1', 'rk_live_2', 'nope'].map(stripeModeOf), ['test', 'live', null])
})
