import test from 'node:test'
import assert from 'node:assert/strict'
import { createWebsiteOriginGuard } from '../website-origin-guard.js'
import { BLOCK_CATALOG } from '../../routes/website/page-document.js'
import { componentCatalogErrors } from '@runly/studio-interchange/website-components'
import { isValidEffect } from '../website-block-effects.js'

const gateway = {
  authority: async () => 'shop.example.test',
  resolve: async () => ({ site: { id: 'shop' } }),
}
async function request(path, method = 'GET', id = 'shop') {
  const guard = createWebsiteOriginGuard({ gateway })
  const req = { path, method, header: key => key === 'X-Site-Id' ? id : undefined }
  return guard({ req, get: () => false, json: (_, status) => status }, async () => 200)
}

for (const path of ['/public/website/checkout/confirm', '/public/website/orders/mine']) {
  test('public customer GET matches the published host for ' + path, async () => {
    assert.equal(await request(path), 200)
    assert.equal(await request(path, 'GET', 'other'), 404)
    assert.equal(await request(path, 'GET', ''), 404)
    assert.equal(await request(path, 'POST'), 404)
    assert.equal(await request(path + '/other'), 404)
  })
}

test('W6 store, portal and services routes answer on their own host only', async () => {
  for (const [path, method] of [['/public/website/cart/quote', 'POST'], ['/public/website/orders/receipt', 'GET'], ['/public/website/orders/mine/12', 'GET'], ['/public/website/customer/cart/merge', 'POST'],
    ['/public/website/customer/requests/3/messages', 'POST'], ['/public/website/customer/favorites/01a294ab-42f7-7f36-b31b-de465eb3e13c', 'DELETE'], ['/public/website/services/corte/reservations', 'POST'], ['/public/website/services/booking/cancel', 'POST']]) {
    assert.equal(await request(path, method), 200, path)
    assert.equal(await request(path, method, 'other'), 404, path + ' with another site id')
    assert.equal(await request(path, method, ''), 404, path + ' without site id')
  }
  assert.equal(await request('/public/website/cart/quote', 'GET'), 404)
  assert.equal(await request('/public/website/payments/stripe/shop', 'POST'), 404)
})

test('admin and other order routes remain private on website hosts', async () => {
  assert.equal(await request('/website/sites/shop/orders'), 404)
  assert.equal(await request('/public/website/orders'), 404)
})

test('component effects use the same bounded values as publishing, with strict defaults elsewhere', () => {
  const components = props => ({ feature: { name: 'Tarjeta', section: { type: 'BoxBlock', props } } })
  const data = components({ _stagger: 100, _hover: { scale: '1.02', duration: 180, shadow: 'sm', easing: 'ease-out' } })
  assert.equal(componentCatalogErrors(data, BLOCK_CATALOG).length, 2)
  assert.deepEqual(componentCatalogErrors(data, BLOCK_CATALOG, isValidEffect), [])
  for (const props of [{ _hover: { duration: 99999 } }, { _stagger: -1 }, { _css: 'unsupported' }]) {
    assert.equal(componentCatalogErrors(components(props), BLOCK_CATALOG, isValidEffect)[0]?.code, 'prop_unknown')
  }
})
