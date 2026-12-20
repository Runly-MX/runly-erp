import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { websiteCandidateCatalogs } from '../candidate-catalogs.js'
import { describeRequirements } from '../../../../../../packages/studio-interchange/src/website-requirements.js'

const run = (source, version) => {
  const env = { ...process.env, NODE_ENV: 'test' }
  if (version) env.RUNLY_WEBSITE_CANDIDATE_VERSION = version; else delete env.RUNLY_WEBSITE_CANDIDATE_VERSION
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', source], { cwd: process.cwd(), encoding: 'utf8', env }))
}

test('W5 candidate catalogs: dynamic content blocks are ERP-only and binding v2 is declared', () => {
  const { canonical, erp } = websiteCandidateCatalogs({ NODE_ENV: 'test', RUNLY_WEBSITE_CANDIDATE_VERSION: '0.14.0' })
  const erpOnly = erp.blocks.filter((block) => !canonical.blocks.some((other) => other.type === block.type)).map((block) => block.type).sort()
  // W5 dynamic blocks plus the W6 store, portal and services blocks (all read this ERP's data).
  const w6 = ['BookingManageBlock', 'CartCouponBlock', 'CartLinesBlock', 'CartShippingBlock', 'CartSummaryBlock', 'CheckoutDetailsBlock', 'CustomerAddressesBlock', 'CustomerBookingsBlock', 'CustomerFavoritesBlock', 'CustomerOrdersBlock', 'CustomerRequestsBlock', 'FavoriteToggleBlock', 'OrderReceiptBlock', 'ServiceBookingBlock', 'ServicesCollectionBlock']
  assert.deepEqual(erpOnly, [...['PostBodyBlock', 'PostCollectionBlock', 'PostDetailTemplateBlock', 'ProductCollectionBlock', 'ProductDetailTemplateBlock', 'ProductGalleryBlock', 'ProductInfoBlock', 'ProductQuantityBlock', 'ProductVariantPickerBlock', 'RelatedProductsBlock', 'TicketingEventBlock'], ...w6].sort())
  assert.deepEqual(erp.blocks.find((block) => block.type === 'ProductDetailTemplateBlock').slots, ['layout', 'missing'])
  assert.equal(erp.capabilities.binding, 2)
  assert.ok(erp.universalProps._showIf && erp.universalProps._bind.keys.fallback.type === 'text')
  // Earlier candidates stay available.
  assert.equal(websiteCandidateCatalogs({ NODE_ENV: 'test', RUNLY_WEBSITE_CANDIDATE_VERSION: '0.13.0' }).erp.capabilities.binding, 1)
})

test('publication validates binding v2 strictly under the 0.14.0 catalog', () => {
  const cases = [
    ['_bind', { source: 'product', field: 'gallery', index: 2, format: 'currency', fallback: 'Consultar precio' }],
    ['_bind', { source: 'post', field: 'date', format: 'date-long' }],
    ['_showIf', { flag: 'onSale' }],
    ['_bind', { field: 'cost' }],
    ['_bind', { field: 'title', fallback: 'x'.repeat(121) }],
    ['_bind', { field: 'title', fallback: 'a\u0000b' }],
    ['_bind', { field: 'title', query: 'SELECT 1' }],
  ]
  const source = `import{isValidEffect}from'./apps/api/src/services/website-block-effects.js';console.log(JSON.stringify(${JSON.stringify(cases)}.map(([k,v])=>isValidEffect(k,v))))`
  assert.deepEqual(run(source, '0.14.0'), [true, true, true, false, false, false, false])
  // The normal pin does not know the W5 keys.
  assert.deepEqual(run(source).slice(0, 3), [false, false, false])
})

test('product detail and related products require commerce', () => {
  const requirements = describeRequirements({ manifest: {}, pages: [[{ type: 'ProductDetailTemplateBlock', props: {}, children: { layout: [{ type: 'RelatedProductsBlock', props: {} }] } }]] })
  assert.ok(JSON.stringify(requirements).includes('commerce'))
})
