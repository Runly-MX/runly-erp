import { formatCatalogPrice } from './catalogPublicClient.js'

/** Catalog row -> scope values. Exported for tests: the only place product fields are mapped. */
export function productScope(product, { detailHref = '/producto', added = false, onAdd } = {}) {
  const out = product.track_stock === true && Number(product.stock) <= 0
  const compare = Number(product.compare_price), price = Number(product.price)
  const href = `${typeof detailHref === 'string' && /^\/(?!\/)/.test(detailHref) ? detailHref : '/producto'}?p=${encodeURIComponent(product.slug || product.id)}`
  return {
    values: {
      image: product.image_url ? { src: product.image_url, alt: product.name ?? '' } : null,
      title: product.name ?? '',
      description: product.description ? String(product.description).slice(0, 180) : null,
      price: formatCatalogPrice(price, product.currency),
      compareAtPrice: Number.isFinite(compare) && compare > price ? formatCatalogPrice(compare, product.currency) : null,
      availability: product.track_stock === true ? (out ? 'Agotado' : 'Disponible') : null,
      brand: null,
      variants: null,
      detailLink: { href },
      addToCart: { action: onAdd, disabled: out, label: out ? 'Agotado' : added ? 'Agregado al carrito' : undefined },
    },
  }
}
