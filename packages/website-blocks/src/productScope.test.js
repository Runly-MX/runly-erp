import test from 'node:test'
import assert from 'node:assert/strict'
import { productScope } from './productScope.js'
import { productDetailScope, postScope, serviceScope } from './dataScopes.js'

test('maps a real catalog row onto typed bindable values without inventing data', () => {
  const add = () => {}
  const { values, flags } = productScope({ id: 'p1', slug: 'anillo', name: 'Anillo', brand: 'Aurum', category_name: 'Anillos', price: 1200, compare_price: 1500, currency: 'MXN', image_url: 'https://cdn.example.test/a.jpg', gallery: ['https://cdn.example.test/b.jpg'], track_stock: true, stock: 3, description: 'x'.repeat(400) }, { detailHref: '/joyas', onAdd: add })
  assert.equal(values.title, 'Anillo')
  assert.deepEqual(values.image, { src: 'https://cdn.example.test/a.jpg', alt: 'Anillo' })
  assert.deepEqual(values.gallery, [{ src: 'https://cdn.example.test/b.jpg', alt: 'Anillo (2)' }])
  assert.equal(values.price.amount, 1200); assert.equal(values.price.currency, 'MXN'); assert.match(values.price.text, /1,200/)
  assert.equal(values.compareAtPrice.amount, 1500)
  assert.deepEqual(values.discount, { value: 20, text: '-20 %' })
  assert.equal(values.brand, 'Aurum'); assert.equal(values.category, 'Anillos')
  assert.equal(values.availability, 'Disponible')
  assert.equal(values.description.length, 180)
  assert.deepEqual(values.detailLink, { href: '/joyas?p=anillo' })
  assert.equal(values.addToCart.action, add)
  assert.equal(values.variants, null)
  assert.deepEqual(flags, { onSale: true, inStock: true, outOfStock: false, hasVariants: false })
})

test('hides absent promotion, image, brand and stock state; sold out disables; unsafe links fall back; variants open the detail', () => {
  const { values, flags } = productScope({ id: 'p2', name: 'Collar', price: 900, compare_price: 900, currency: 'MXN', track_stock: true, stock: 0 }, { detailHref: 'javascript:alert(1)' })
  assert.equal(values.compareAtPrice, null); assert.equal(values.discount, null)
  assert.equal(values.image, null); assert.equal(values.brand, null)
  assert.equal(values.availability, 'Agotado')
  assert.equal(values.addToCart.disabled, true); assert.equal(values.addToCart.label, 'Agotado')
  assert.equal(values.detailLink.href, '/producto?p=p2')
  assert.equal(flags.outOfStock, true)
  assert.equal(productScope({ id: 'p3', name: 'Libre', price: 1, currency: 'MXN', track_stock: false }).values.availability, null)
  const variable = productScope({ id: 'p4', slug: 'aro', name: 'Aro', price: 500, price_min: 450, variant_count: 3, option_names: 'Talla', currency: 'MXN' })
  assert.equal(variable.values.variants, '3 presentaciones · Talla')
  assert.equal(variable.values.price.amount, 450)
  assert.deepEqual(variable.values.addToCart, { href: '/producto?p=aro', label: 'Elegir opción' })
})

test('detail scope follows the selected variant and asks for a choice first', () => {
  const product = { id: 'p5', slug: 'anillo-sol', name: 'Anillo Sol', price: 1000, compare_price: null, currency: 'MXN', track_stock: true, stock: 5, variants: [{ id: 'v1', option_values: { Talla: '6' }, price: 1000, compare_price: 1300, stock: 2 }, { id: 'v2', option_values: { Talla: '7' }, price: 1100, compare_price: null, stock: 0 }] }
  const none = productDetailScope(product)
  assert.equal(none.values.addToCart.disabled, true); assert.equal(none.values.addToCart.label, 'Elige una opción')
  const v1 = productDetailScope(product, { variantId: 'v1' })
  assert.equal(v1.values.price.amount, 1000); assert.equal(v1.values.compareAtPrice.amount, 1300); assert.equal(v1.flags.onSale, true)
  assert.equal(v1.values.variants, '6'); assert.equal(v1.values.addToCart.disabled, false)
  const v2 = productDetailScope(product, { variantId: 'v2' })
  assert.equal(v2.values.availability, 'Agotado'); assert.equal(v2.values.addToCart.disabled, true); assert.equal(v2.flags.outOfStock, true)
  assert.equal(v2.controls.variant.id, 'v2')
})

test('posts and services map only published, shopper-facing fields', () => {
  const post = postScope({ title: 'Cuidado del oro', slug: 'cuidado-oro', path: '/blog/cuidado-oro', excerpt: 'Consejos', image: '/public/website/releases/r/assets/h', category: { name: 'Guías', slug: 'guias' }, publishedAt: '2026-03-05T12:00:00.000Z' })
  assert.equal(post.values.date.iso, '2026-03-05T12:00:00.000Z'); assert.equal(post.values.date.text, '5 de marzo de 2026')
  assert.deepEqual(post.values.detailLink, { href: '/blog/cuidado-oro' })
  assert.deepEqual(postScope({ title: 'X', slug: 'x y' }, { detailHref: '/articulo' }).values.detailLink, { href: '/articulo?a=x%20y' })
  assert.equal(postScope({ title: 'X', slug: 'x', publishedAt: 'nope' }).values.date, null)
  const service = serviceScope({ name: 'Limpieza', durationMinutes: 90 }, { bookingHref: '/citas' })
  assert.equal(service.values.duration, '90 min'); assert.equal(service.values.price, null)
  assert.equal(serviceScope({ name: 'Asesoría', durationMinutes: 60 }).values.duration, '1 hora')
})

test('a product with variants is available when a variant has stock, even with product stock 0', () => {
  const row = { id: 'p6', slug: 'anillo-v', name: 'Anillo V', price: 900, price_min: 900, variant_count: 2, currency: 'MXN', track_stock: true, stock: 0 }
  const inStock = productScope({ ...row, variant_in_stock: true })
  assert.equal(inStock.values.availability, 'Disponible'); assert.equal(inStock.flags.outOfStock, false); assert.equal(inStock.flags.inStock, true)
  const soldOut = productScope({ ...row, variant_in_stock: false })
  assert.equal(soldOut.values.availability, 'Agotado'); assert.equal(soldOut.flags.outOfStock, true)
  // Older API without the fact: unknown, never guessed as sold out.
  const unknown = productScope(row)
  assert.equal(unknown.values.availability, null); assert.equal(unknown.flags.outOfStock, false)
})
