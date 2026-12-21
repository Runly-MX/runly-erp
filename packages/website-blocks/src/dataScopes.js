// Data scopes for Atlas binding (W5). The ONLY place where shopper-facing records (public catalog rows, sealed blog
// routes, published booking services) become bindable values. Values are typed ({ amount, currency }, { iso }, { value })
// and also carry `text`, so a 0.13 renderer still shows a correct string. Nothing here invents data: an absent value is
// null and its element hides (or shows its fallback). Never map cost, company ids, SKUs, internal SEO or stock numbers.
import { formatCatalogPrice } from './catalogPublicClient.js'

const safePath = (href, fallback) => (typeof href === 'string' && /^\/(?!\/)/.test(href) ? href : fallback)
const num = (value) => { const n = Number(value); return Number.isFinite(n) ? n : null }
const money = (amount, currency) => (amount === null ? null : { amount, currency: currency || 'USD', text: formatCatalogPrice(amount, currency) })
const image = (src, alt) => (typeof src === 'string' && src ? { src, alt: alt ?? '' } : null)
const text = (value, max = 2000) => (typeof value === 'string' && value.trim() ? value.slice(0, max) : null)
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

/** Shared commercial facts for a product (or the selected variant). */
function commerce(product, variant) {
  const price = num(variant?.price ?? product.price) ?? 0
  const compare = num(variant ? variant.compare_price : product.compare_price)
  const tracked = product.track_stock === true
  const stock = num(variant?.stock ?? product.stock) ?? 0
  const out = tracked && stock <= 0
  const onSale = compare !== null && compare > price
  return { price, compare, out, onSale, tracked }
}

/**
 * Catalog row (public list or detail) -> card scope.
 * @param {object} product public catalog row
 * @param {{ detailHref?: string, added?: boolean, onAdd?: Function, short?: boolean }} [options]
 */
export function productScope(product, { detailHref = '/producto', added = false, onAdd, short = true } = {}) {
  const variants = num(product.variant_count) ?? (Array.isArray(product.variants) ? product.variants.length : 0)
  const fromPrice = variants > 0 && num(product.price_min) !== null ? num(product.price_min) : null
  const base = commerce(product, fromPrice !== null ? { price: fromPrice, compare_price: product.compare_price, stock: product.stock } : null)
  // With variants the stock lives in each variant (the product row stays at 0): the catalog sends `variant_in_stock`.
  // Without that fact (older API) availability is unknown and is not shown, never guessed as "Agotado".
  const variantFact = typeof product.variant_in_stock === 'boolean' ? product.variant_in_stock : null
  const out = variants > 0 ? base.tracked && variantFact === false : base.out
  const tracked = variants > 0 ? base.tracked && variantFact !== null : base.tracked
  const { price, compare, onSale } = base
  const href = `${safePath(detailHref, '/producto')}?p=${encodeURIComponent(product.slug || product.id)}`
  const optionNames = text(product.option_names, 120)
  const gallery = (Array.isArray(product.gallery) ? product.gallery : []).map((src, i) => image(src, `${product.name ?? ''} (${i + 2})`)).filter(Boolean)
  // A product with variants is chosen on its page: the card action opens the detail instead of adding a guess.
  const addToCart = variants > 0
    ? { href, label: 'Elegir opción' }
    : { action: onAdd, disabled: out, label: out ? 'Agotado' : added ? 'Agregado al carrito' : undefined }
  return {
    source: 'product',
    locale: 'es-MX',
    values: {
      image: image(product.image_url, product.name),
      gallery,
      title: product.name ?? '',
      description: text(product.description, short ? 180 : 4000),
      brand: text(product.brand, 120),
      category: text(product.category_name, 120),
      price: money(price, product.currency),
      compareAtPrice: onSale ? money(compare, product.currency) : null,
      discount: onSale ? { value: Math.round((1 - price / compare) * 100), text: `-${Math.round((1 - price / compare) * 100)} %` } : null,
      availability: tracked ? (out ? 'Agotado' : 'Disponible') : null,
      variants: variants > 0 ? `${plural(variants, 'presentación', 'presentaciones')}${optionNames ? ` · ${optionNames}` : ''}` : null,
      detailLink: { href },
      addToCart,
    },
    flags: { onSale, inStock: !out, outOfStock: out, hasVariants: variants > 0 },
  }
}

export const variantLabel = (variant) => Object.values(variant?.option_values ?? {}).join(' / ') || 'Opción'

/**
 * Product detail scope: the selected variant drives price, promotion and availability. `controls` is read by the
 * ERP interactive blocks (gallery, variant picker, quantity); Atlas ignores it.
 */
export function productDetailScope(product, { variantId = '', qty = 1, added = false, onAdd, select, setQty, detailHref = '/producto' } = {}) {
  const variants = Array.isArray(product.variants) ? product.variants : []
  const variant = variants.find((v) => v.id === variantId) ?? null
  const needsChoice = variants.length > 0 && !variant
  const base = productScope({ ...product, variant_count: 0 }, { detailHref, short: false })
  const { price, compare, out, onSale, tracked } = commerce(product, variant)
  const disabled = out || needsChoice
  return {
    ...base,
    values: {
      ...base.values,
      price: money(price, product.currency),
      compareAtPrice: onSale ? money(compare, product.currency) : null,
      discount: onSale ? { value: Math.round((1 - price / compare) * 100), text: `-${Math.round((1 - price / compare) * 100)} %` } : null,
      availability: tracked ? (out ? 'Agotado' : 'Disponible') : null,
      variants: variant ? variantLabel(variant) : variants.length ? plural(variants.length, 'presentación', 'presentaciones') : null,
      addToCart: { action: onAdd, disabled, label: out ? 'Agotado' : needsChoice ? 'Elige una opción' : added ? 'Agregado al carrito' : undefined },
    },
    flags: { onSale, inStock: !out, outOfStock: out, hasVariants: variants.length > 0 },
    controls: { product, variants, variant, select, qty, setQty },
  }
}

/** Sealed blog card (from /public/website/blog) -> post scope. */
export function postScope(post, { detailHref = '' } = {}) {
  const href = detailHref ? `${safePath(detailHref, '/articulo')}?a=${encodeURIComponent(post.slug)}` : safePath(post.path, `/blog/${encodeURIComponent(post.slug ?? '')}`)
  const date = typeof post.publishedAt === 'string' && !Number.isNaN(Date.parse(post.publishedAt)) ? post.publishedAt : null
  return {
    source: 'post',
    locale: 'es-MX',
    values: {
      image: image(post.image, post.title),
      title: post.title ?? '',
      excerpt: text(post.excerpt, 500),
      category: text(post.category?.name, 120),
      date: date ? { iso: date, text: new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(date)) } : null,
      detailLink: { href },
    },
    flags: {},
  }
}

/** Published booking service -> service scope. The booking link opens the real booking page. */
export function serviceScope(service, { bookingHref = '' } = {}) {
  const minutes = num(service.durationMinutes ?? service.duration_minutes ?? service.duration)
  const amount = num(service.price)
  return {
    source: 'service',
    locale: 'es-MX',
    values: {
      image: image(service.imageUrl ?? service.image_url, service.name),
      title: service.name ?? '',
      description: text(service.description, 400),
      duration: minutes ? (minutes % 60 === 0 ? plural(minutes / 60, 'hora', 'horas') : `${minutes} min`) : null,
      price: amount !== null && amount > 0 ? money(amount, service.currency) : null,
      detailLink: bookingHref ? { href: bookingHref } : null,
    },
    flags: {},
  }
}
