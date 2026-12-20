// W6 SEO for dynamic records on builder releases: a product (?p=slug on the page holding ProductDetailTemplateBlock or the
// store's ProductDetailBlock) or an
// article (?a=slug on the page holding PostDetailTemplateBlock) gets its own title, description, canonical, social image,
// JSON-LD and a plain-text <noscript> summary; an unknown or withdrawn record answers 404 with noindex. Only public data
// is used (published catalog products the site includes, articles sealed in the release); responses stay no-store.

const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))
const plain = (v, max = 300) => String(v ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
const absolute = (url, origin) => (typeof url === 'string' && /^https:\/\//.test(url) ? url : typeof url === 'string' && url.startsWith('/') && !url.startsWith('//') ? `${origin}${url}` : null)
export const jsonLdTag = (value) => `<script type="application/ld+json">${JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}</script>`

function hasBlock(value, type, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 40) return false
  if (value.type === type) return true
  return Object.values(value).some((child) => hasBlock(child, type, depth + 1))
}
export function detailKind(document) {
  if (hasBlock(document, 'ProductDetailTemplateBlock') || hasBlock(document, 'ProductDetailBlock')) return 'product'
  if (hasBlock(document, 'PostDetailTemplateBlock')) return 'article'
  return null
}

export function productSeo({ page, product, origin }) {
  const url = `${origin}${page.routePath}?p=${encodeURIComponent(product.slug)}`
  const description = plain(product.description, 160) || plain(product.name)
  const image = absolute(product.image_url, origin)
  const currency = String(product.currency ?? 'MXN').toUpperCase()
  const prices = (product.variants?.length ? product.variants.map((v) => Number(v.price)) : [Number(product.price)]).filter(Number.isFinite)
  const low = Math.min(...prices), high = Math.max(...prices)
  const availability = product.track_stock ? (Number(product.stock) > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock') : 'https://schema.org/InStock'
  const offers = prices.length > 1 && low !== high
    ? { '@type': 'AggregateOffer', lowPrice: low.toFixed(2), highPrice: high.toFixed(2), priceCurrency: currency, offerCount: prices.length, availability }
    : { '@type': 'Offer', price: (prices[0] ?? 0).toFixed(2), priceCurrency: currency, availability, url }
  const jsonLd = { '@context': 'https://schema.org', '@type': 'Product', name: product.name, description, url, ...(image ? { image: [image] } : {}), ...(product.brand ? { brand: { '@type': 'Brand', name: product.brand } } : {}), ...(product.category_name ? { category: product.category_name } : {}), offers }
  return {
    page: { ...page, title: product.name, seo: { ...(page.seo ?? {}), title: product.name, description, canonical: url, ...(image ? { ogImage: image } : {}), noindex: false } },
    extraHead: jsonLdTag(jsonLd),
    noscript: `<noscript><article><h1>${escapeHtml(product.name)}</h1><p>${escapeHtml(description)}</p><p>${escapeHtml(low.toFixed(2))} ${escapeHtml(currency)}</p></article></noscript>`,
  }
}

export function articleSeo({ page, route, origin }) {
  // An article with its own page is canonical there; the template URL only mirrors it.
  const url = route.path ? `${origin}${route.path}` : `${origin}${page.routePath}?a=${encodeURIComponent(route.slug)}`
  const description = plain(route.seo?.description ?? route.meta?.excerpt, 160) || plain(route.title)
  const image = absolute(route.seo?.ogImage ?? route.meta?.image, origin)
  const jsonLd = { '@context': 'https://schema.org', '@type': 'BlogPosting', headline: plain(route.title, 110), description, mainEntityOfPage: url, ...(image ? { image: [image] } : {}), ...(route.meta?.publishedAt ? { datePublished: route.meta.publishedAt } : {}) }
  return {
    page: { ...page, title: route.title, seo: { ...(page.seo ?? {}), title: route.seo?.title ?? route.title, description, canonical: url, ...(image ? { ogImage: image } : {}), noindex: false } },
    extraHead: jsonLdTag(jsonLd),
    noscript: `<noscript><article><h1>${escapeHtml(route.title)}</h1><p>${escapeHtml(description)}</p></article></noscript>`,
  }
}

export const missingRecord = (page) => ({ page: { ...page, seo: { ...(page.seo ?? {}), noindex: true } }, extraHead: '', noscript: '', status: 404 })

/** Resolves the SEO variant of a release page for the current query, or null when the page is not a record template. */
export async function recordSeoFor({ page, manifest, query, origin, records, site }) {
  const kind = detailKind(page.publishedBuilderData)
  if (kind === 'product') {
    const slug = query.get('p')
    if (!slug || !records) return null
    if (slug.length > 200) return missingRecord(page)
    const product = await records.product({ companyId: site.companyId, siteId: site.id, slug })
    return product ? productSeo({ page, product, origin }) : missingRecord(page)
  }
  if (kind === 'article') {
    const slug = query.get('a')
    if (!slug) return null
    const route = manifest.routes.find((r) => r.sourceKind === 'blog' && r.slug === slug)
    return route ? articleSeo({ page, route, origin }) : missingRecord(page)
  }
  return null
}

export async function sitemapXml({ manifest, origin, records, site }) {
  const urls = []
  const add = (loc, lastmod) => urls.push(`<url><loc>${escapeHtml(loc)}</loc>${lastmod ? `<lastmod>${escapeHtml(new Date(lastmod).toISOString())}</lastmod>` : ''}</url>`)
  let productPage = null
  for (const r of manifest.routes) {
    if (r.seo?.noindex || r.visibility === 'private') continue
    if (!productPage && detailKind(r.document) === 'product') { productPage = r.path; continue }
    if (detailKind(r.document) === 'article') continue
    add(`${origin}${r.path}`, r.meta?.publishedAt ?? null)
  }
  if (productPage && records) for (const p of await records.productSlugs({ companyId: site.companyId, siteId: site.id })) add(`${origin}${productPage}?p=${encodeURIComponent(p.slug)}`, p.updated_at)
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`
}
