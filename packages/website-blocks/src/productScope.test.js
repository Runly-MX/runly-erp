import test from 'node:test'
import assert from 'node:assert/strict'
import { productScope } from './productScope.js'

test('maps a real catalog row onto bindable values without inventing data', () => {
  const add = () => {}
  const { values } = productScope({ id: 'p1', slug: 'anillo', name: 'Anillo', price: 1200, compare_price: 1400, currency: 'MXN', image_url: 'https://cdn.example.test/a.jpg', track_stock: true, stock: 3, description: 'x'.repeat(400) }, { detailHref: '/joyas', onAdd: add })
  assert.equal(values.title, 'Anillo')
  assert.deepEqual(values.image, { src: 'https://cdn.example.test/a.jpg', alt: 'Anillo' })
  assert.match(values.price, /1,200/)
  assert.match(values.compareAtPrice, /1,400/)
  assert.equal(values.availability, 'Disponible')
  assert.equal(values.description.length, 180)
  assert.deepEqual(values.detailLink, { href: '/joyas?p=anillo' })
  assert.equal(values.addToCart.action, add)
  assert.equal(values.brand, null); assert.equal(values.variants, null)
})

test('hides absent promotion, image and stock state; sold out disables the action; unsafe detail links fall back', () => {
  const { values } = productScope({ id: 'p2', name: 'Collar', price: 900, compare_price: 900, currency: 'MXN', track_stock: true, stock: 0 }, { detailHref: 'javascript:alert(1)' })
  assert.equal(values.compareAtPrice, null)
  assert.equal(values.image, null)
  assert.equal(values.availability, 'Agotado')
  assert.equal(values.addToCart.disabled, true)
  assert.equal(values.addToCart.label, 'Agotado')
  assert.equal(values.detailLink.href, '/producto?p=p2')
  assert.equal(productScope({ id: 'p3', name: 'Libre', price: 1, currency: 'MXN', track_stock: false }).values.availability, null)
})
