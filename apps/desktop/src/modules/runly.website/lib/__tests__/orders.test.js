import test from 'node:test'
import assert from 'node:assert/strict'
import { eventLabel, formatMoney, nextFulfillment, orderStatus, ORDER_STATUS_OPTIONS } from '../orders.js'
import { readFileSync } from 'node:fs'

test('order statuses have Spanish labels and unknown ones degrade safely', () => {
  assert.deepEqual([orderStatus('paid').label, orderStatus('pending').tone, orderStatus('cancelled').label], ['Pagado', 'warning', 'Cancelado'])
  assert.equal(orderStatus('hacked').label, 'En proceso')
  assert.equal(ORDER_STATUS_OPTIONS[0].value, 'all') // SelectField cannot select an empty value
  assert.ok(['review', 'partially_refunded', 'refunded', 'expired'].every((s) => ORDER_STATUS_OPTIONS.some((o) => o.value === s)))
})

test('fulfillment moves mirror the server table and respect delivery vs pickup', () => {
  assert.deepEqual(nextFulfillment({ status: 'paid', fulfillmentStatus: 'unfulfilled', shippingMethod: { kind: 'pickup' } }), ['preparing', 'ready_for_pickup', 'cancelled'])
  assert.deepEqual(nextFulfillment({ status: 'paid', fulfillmentStatus: 'preparing', shippingMethod: { kind: 'delivery' } }), ['shipped', 'cancelled'])
  assert.deepEqual(nextFulfillment({ status: 'review', fulfillmentStatus: 'unfulfilled' }), [])
  assert.deepEqual(nextFulfillment({ status: 'paid', fulfillmentStatus: 'delivered' }), [])
  assert.match(eventLabel({ kind: 'order.cancelled', data: { released: true } }), /inventario liberado/)
})

test('money formatting never throws on odd currencies', () => {
  assert.match(formatMoney(1200, 'mxn'), /1,200/)
  assert.doesNotThrow(() => formatMoney(1, 'not-a-currency'))
  assert.doesNotThrow(() => formatMoney(1, undefined))
})

test('the Pedidos tab is a site section and its screen is wired in the workspace (sources, since they import React hooks)', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
  for (const id of ['orders', 'requests', 'commerce']) assert.match(read('../siteSections.js'), new RegExp(`id: '${id}'`))
  assert.match(read('../../screens/sites/SiteWorkspace.jsx'), /orders: <Lazy><OrdersScreen siteId=\{siteId\} \/><\/Lazy>/)
  // The shell refuses a site path the manifest does not authorize, even when the menu shows it.
  const manifest = read('../../../../../../api/src/manifests/official/feature-modules.js')
  for (const [, id] of read('../siteSections.js').matchAll(/id: '([a-z]+)'/g)) assert.ok(manifest.includes(`'/sites/:siteId/${id}'`), `${id} has an authorized route`)
})
