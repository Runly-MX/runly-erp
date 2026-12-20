import test from 'node:test'
import assert from 'node:assert/strict'
import { recordSeoFor, sitemapXml } from '../website-record-seo.js'

const origin = 'https://tienda.example.com', site = { id: 's1', companyId: 'c1' }
const productPage = { id: 'p1', title: 'Producto', routePath: '/producto', seo: { title: 'Producto' }, publishedBuilderData: { content: [{ type: 'ProductDetailTemplateBlock', props: {} }] } }
const articlePage = { id: 'p2', title: 'Artículo', routePath: '/articulo', publishedBuilderData: { content: [{ type: 'PostDetailTemplateBlock', props: {} }] } }
const manifest = { routes: [
  { path: '/', title: 'Inicio', document: { content: [] } },
  { path: '/producto', document: productPage.publishedBuilderData },
  { path: '/articulo', document: articlePage.publishedBuilderData },
  { path: '/blog/hola', sourceKind: 'blog', slug: 'hola', title: 'Hola', meta: { excerpt: 'Primer artículo', publishedAt: '2026-12-01T00:00:00.000Z' } },
  { path: '/oculta', title: 'Oculta', seo: { noindex: true }, document: {} },
] }
const records = {
  product: async ({ slug, siteId }) => (slug === 'gorra' && siteId === 's1' ? { name: 'Gorra </script><script>x()</script>', slug: 'gorra', description: '<p>Gorra de algodón</p>', price: '100', currency: 'mxn', track_stock: true, stock: 0, image_url: 'https://cdn.example.com/g.jpg' } : null),
  productSlugs: async () => [{ slug: 'gorra', updated_at: '2026-12-10T00:00:00Z' }],
}
const q = (s) => new URLSearchParams(s)

test('a product template URL carries the product SEO, safe JSON-LD and stock state', async () => {
  const r = await recordSeoFor({ page: productPage, manifest, query: q('p=gorra'), origin, records, site })
  assert.equal(r.page.seo.canonical, 'https://tienda.example.com/producto?p=gorra')
  assert.equal(r.page.seo.description, 'Gorra de algodón')
  assert.equal(r.page.seo.ogImage, 'https://cdn.example.com/g.jpg')
  assert.equal(r.extraHead.includes('</script><script>'), false, 'record text cannot close the JSON-LD script')
  const ld = JSON.parse(r.extraHead.replace(/^<script[^>]*>|<\/script>$/g, ''))
  assert.deepEqual([ld['@type'], ld.offers.price, ld.offers.priceCurrency, ld.offers.availability], ['Product', '100.00', 'MXN', 'https://schema.org/OutOfStock'])
  assert.equal(r.noscript.includes('<script>'), false)
  assert.equal(r.status, undefined)
  const storePage = { ...productPage, publishedBuilderData: { content: [{ type: 'ProductDetailBlock', props: {} }] } }
  assert.equal((await recordSeoFor({ page: storePage, manifest, query: q('p=gorra'), origin, records, site })).page.title.startsWith('Gorra'), true, 'the store detail block is a product page too')
})

test('unknown or withdrawn records are 404 noindex; a template page without a query keeps its own SEO', async () => {
  const missing = await recordSeoFor({ page: productPage, manifest, query: q('p=otra'), origin, records, site })
  assert.deepEqual([missing.status, missing.page.seo.noindex], [404, true])
  assert.equal((await recordSeoFor({ page: articlePage, manifest, query: q('a=nada'), origin, records, site })).status, 404)
  assert.equal(await recordSeoFor({ page: productPage, manifest, query: q(''), origin, records, site }), null)
  const article = await recordSeoFor({ page: articlePage, manifest, query: q('a=hola'), origin, records, site })
  assert.equal(article.page.seo.canonical, 'https://tienda.example.com/blog/hola', 'an article with its own page is canonical there')
})

test('the sitemap lists public pages, articles and the site products, never noindex or template pages', async () => {
  const xml = await sitemapXml({ manifest, origin, records, site })
  for (const loc of ['/', '/blog/hola', '/producto?p=gorra']) assert.ok(xml.includes(`<loc>${origin}${loc}</loc>`), loc)
  for (const loc of ['/oculta</loc>', '/articulo</loc>', '/producto</loc>']) assert.equal(xml.includes(loc), false, loc)
})
