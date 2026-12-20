// W6 lab store on the disposable stack: Aurum as a real store with the 0.14.0 candidate blocks (cart, checkout, receipt,
// customer portal), simulated Stripe (scripts/fixtures/website-w6/stripe-simulator.mjs), stock in the shared Catalog engine,
// a coupon, a delivery method and customer accounts. Writes results/w6-store.json. No real keys, no money.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { aurum, themes } from './fixtures/website-w3/demos.mjs'

const privateDir = process.env.RUNLY_WEBSITE_PRIVATE_DIR ?? '.git/agent-sessions/website-w6-private'
const output = process.env.RUNLY_WEBSITE_REVIEW_DIR ?? '.artifacts/website-w6-review'
const lab = JSON.parse(readFileSync(`${privateDir}/lab.json`, 'utf8'))
const webhookSecret = readFileSync(`${privateDir}/whsec.txt`, 'utf8').trim()
const login = await fetch(`${lab.urls.api}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: lab.admin.email, password: lab.admin.password }) }).then((r) => r.json())
const token = login.data.access_token
const headers = () => ({ Authorization: `Bearer ${token}`, 'X-Runly-Company-Id': lab.company, 'Idempotency-Key': `website-w6-${randomBytes(16).toString('hex')}` })
async function call(method, path, body) {
  const response = await fetch(`${lab.urls.api}${path}`, { method, headers: { ...headers(), ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) })
  const json = await response.json(); assert.ok(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(json).slice(0, 400)}`); return json.data ?? json
}

// One-block-per-section page documents for the W6 pages.
function page(title, slug, sections) {
  const blocks = {}, main = []
  sections.forEach(([type, props], i) => { const id = `w6-${i + 1}`; blocks[id] = { id, type, props }; main.push(id) })
  return { schemaVersion: 1, id: `w6-${slug.replace(/\W/g, '') || 'home'}`, title, slug, visibility: 'public', regions: { main: { id: 'main', children: main } }, blocks, seo: {} }
}
const nav = ['TextElementBlock', { text: 'AURUM · tienda de laboratorio. Pagos simulados, sin cobros reales.', textStyle: 'auxiliary', widthMode: 'fill' }]

const stamp = Date.now().toString(36)
const image = new FormData()
image.set('file', new File([readFileSync('scripts/fixtures/website-w3/aurum-synthetic.png')], 'aurum-synthetic.png', { type: 'image/png' })); image.set('moduleKey', 'runly.catalog'); image.set('entityType', 'Company'); image.set('entityId', lab.company); image.set('visibility', 'public')
const uploaded = await fetch(`${lab.urls.api}/files/upload`, { method: 'POST', headers: headers(), body: image })
const asset = (await uploaded.json()).data
assert.ok(asset?.id, 'image upload')

const created = await call('POST', '/website/sites', { name: 'Aurum · tienda W6', siteType: 'ecommerce' })
const host = await call('POST', `/website/sites/${created.id}/domains`, { slug: `aurum-w6-${stamp}` })
await call('POST', `/website/sites/${created.id}/domains/${host.hostname}/activate`, {})
const theme = await call('POST', '/website/theme', { siteId: created.id, name: 'Tema Aurum', tokens: themes.aurum })
let current = await call('GET', `/website/sites/${created.id}`)
await call('PATCH', `/website/sites/${created.id}`, { identity: { themeId: theme.id }, expectedRevision: current.draftRevision })
current = await call('GET', `/website/sites/${created.id}`)
await call('PATCH', `/website/site/${created.id}`, { stripePublishableKey: 'pk_test_lab_simulator_only', stripeSecretKey: 'sk_test_lab_simulator_only' })
await call('PUT', `/website/sites/${created.id}/commerce/settings`, { reservationMinutes: 30, pickupEnabled: false, supportEnabled: true, bookingPageIds: [], stockOutletId: null, liveEnabled: false, webhookSecret })
await call('PUT', `/website/sites/${created.id}/account-settings`, { enabled: true, allowSignup: true, requireEmailVerification: false, sessionDays: 30 })
const coupon = await call('POST', `/website/sites/${created.id}/commerce/coupons`, { code: 'AURUM10', kind: 'percent', value: 10, active: true })
const shipping = await call('POST', `/website/sites/${created.id}/commerce/shipping-methods`, { name: 'Envío estándar', kind: 'delivery', price: 99, freeOver: 3000, position: 0, active: true })

const form = await call('POST', '/website/forms', { siteId: created.id, name: 'Solicitud de cita de laboratorio', createsLead: false, submitLabel: 'Enviar solicitud', successMessage: 'Solicitud de prueba recibida.' })
for (const [name, label, type] of [['name', 'Nombre', 'text'], ['email', 'Correo', 'email'], ['message', 'Solicitud', 'textarea']]) await call('POST', `/website/forms/${form.id}/fields`, { name, label, fieldType: type, semanticKey: name, required: true })
await call('POST', `/website/sites/${created.id}/forms/${form.id}/scope`, { expectedLegacySiteId: created.id, resolveAmbiguous: false })

const documents = aurum({ imageRef: `file:${asset.id}`, ecommerce: true, formId: form.id }).filter((d) => d.slug !== '/carrito')
documents.push(
  page('Carrito', '/carrito', [nav, ['CartPageBlock', { shopHref: '/productos' }]]),
  page('Gracias', '/gracias', [nav, ['OrderReceiptBlock', { shopHref: '/productos', accountHref: '/cuenta' }]]),
  page('Mi cuenta', '/cuenta', [nav, ['AccountPortalBlock', {}], ['CustomerOrdersBlock', {}], ['CustomerRequestsBlock', {}], ['CustomerAddressesBlock', {}], ['CustomerFavoritesBlock', { detailHref: '/producto' }]]),
)
const pages = []
for (const [index, document] of documents.entries()) {
  const p = await call('POST', `/website/sites/${created.id}/pages`, { title: document.title, slug: index === 0 ? 'inicio' : document.slug.slice(1), routePath: document.slug })
  const draft = await call('GET', `/website/sites/${created.id}/pages/${p.id}/draft`)
  await call('PUT', `/website/sites/${created.id}/pages/${p.id}/draft`, { document, expectedRevision: draft.revision })
  pages.push({ id: p.id, routePath: document.slug })
}

const product = async (name, price, stock, extra = {}) => {
  const row = await call('POST', '/catalog/products', { name, slug: `w6-${name.toLowerCase().replace(/\W+/g, '-')}-${stamp}`, description: 'Producto ficticio de laboratorio.', product_type: 'SIMPLE', price, currency: 'MXN', published: true, cover_asset_id: asset.id, images: [asset.id], track_stock: true, ...extra })
  if (stock) await call('POST', `/catalog/products/${row.id}/stock-movements`, { variantId: null, outletId: null, quantityDelta: String(stock), reason: 'Existencia inicial de laboratorio' })
  const site = await call('GET', `/website/sites/${created.id}`)
  await call('PUT', `/website/sites/${created.id}/catalog/products/${row.id}`, { included: true, expectedRevision: site.draftRevision })
  return row
}
const lastPiece = await product('Broche Único', 1800, 1)
const earrings = await product('Aretes Arco', 500, 20)
const necklace = await product('Collar Umbral', 850, 20)

current = await call('GET', `/website/sites/${created.id}`)
const release = await call('POST', `/website/sites/${created.id}/releases`, { kind: 'builder', baseReleaseId: current.activeReleaseId ?? null, expectedDraftRevision: current.draftRevision, expectedPublicationRevision: current.publicationRevision, changes: { publishPageIds: pages.map((p) => p.id) } })
await call('POST', `/website/sites/${created.id}/publication/activate`, { releaseId: release.id, expectedDraftRevision: release.draftRevision, expectedPublicationRevision: release.publicationRevision, manifestHash: release.manifestHash })
assert.equal(release.manifest.runtime.rendererVersion, '0.14.0', 'the store runs the 0.14.0 candidate runtime')

mkdirSync(`${output}/results`, { recursive: true })
const out = { siteId: created.id, hostname: host.hostname, pages, products: Object.fromEntries(Object.entries({ lastPiece, earrings, necklace }).map(([k, p]) => [k, { id: p.id, slug: p.slug, name: p.name, price: Number(p.price) }])), couponId: coupon.id, shippingId: shipping.id, releaseId: release.id, rendererVersion: release.manifest.runtime.rendererVersion, payments: 'simulated' }
writeFileSync(`${output}/results/w6-store.json`, JSON.stringify(out, null, 2))
console.log('W6 store ready', host.hostname, out.rendererVersion)
