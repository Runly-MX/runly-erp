// Product collection (W4 prototype, W5 engine). The card is a free composition of Atlas elements bound to the real public
// catalog; the editor previews real, authorized products of this site (host `resources.catalogPreview`). Atlas never
// fetches or invents commerce data; cart lines go to the existing browser cart and checkout re-derives prices server side.
import { useEffect, useState } from 'react'
// Namespace import: older pins have no binding exports; each version below only registers when the package provides them.
import * as atlas from '@raulbellosom/atlas-web-builder'
import { fetchPublicCatalog, readAtlasConfig } from './catalogPublicClient.js'
import { productScope } from './dataScopes.js'
import { addToCart } from './storeCart.js'
import { clampInt, createCollectionBlock } from './collectionEngine.jsx'
export { productScope }

export const PRODUCT_SORTS = [{ value: '', label: 'Más recientes' }, { value: 'price-asc', label: 'Precio: menor a mayor' }, { value: 'price-desc', label: 'Precio: mayor a menor' }, { value: 'name', label: 'Nombre (A-Z)' }]
const cartLine = (product) => ({ productId: product.id, name: product.name, slug: product.slug, price: product.price, currency: product.currency })

/** Page of real products: public catalog on the site, authenticated site preview in the editor. */
export async function loadProducts({ props, query, ctx, edit, related }) {
  const params = {
    categorySlug: query.category || props.categorySlug || undefined,
    brand: query.brand || props.brand || undefined,
    sort: query.sort || props.sort || undefined,
    search: query.search || undefined,
    inStock: query.inStock ? 'true' : undefined,
    // A collection set to offers only (an offers page opened directly) and the ?oferta=1 address filter both ask for real discounts.
    onSale: query.onSale || props.onSale === true ? 'true' : undefined,
    limit: props.limit,
    offset: (query.page - 1) * props.limit,
  }
  if (edit) {
    const preview = ctx?.resources?.catalogPreview
    if (typeof preview?.list !== 'function') return null // no authorized preview source: design view
    const json = await preview.list(related ? { relatedTo: related, limit: props.limit } : params)
    return { items: json?.data ?? [], total: json?.total ?? (json?.data ?? []).length }
  }
  if (related) {
    const json = await fetchPublicCatalog(`products/${encodeURIComponent(related)}/related`, { limit: props.limit })
    return { items: json?.data ?? [], total: (json?.data ?? []).length }
  }
  const json = await fetchPublicCatalog('products', params)
  return { items: json?.data ?? [], total: json?.total ?? 0 }
}

async function productFacets({ edit }) {
  if (edit) return {}
  const [categories, brands] = await Promise.all([fetchPublicCatalog('categories').catch(() => null), fetchPublicCatalog('brands').catch(() => null)])
  const flat = (categories?.data ?? []).flatMap((c) => [c, ...(c.children ?? [])]).filter((c) => c.product_count > 0)
  return { categories: flat.map((c) => ({ value: c.slug, label: c.name })), brands: (brands?.data ?? []).map((b) => ({ value: b.name, label: b.name })) }
}

const engineCollection = atlas.useScopePreview ? createCollectionBlock({
  type: 'ProductCollectionBlock',
  label: 'Colección de productos personalizable',
  category: 'atlas-ecommerce',
  source: 'product',
  starterCardId: 'atlas-composed-product-card',
  defaultProps: { categorySlug: '', brand: '', sort: '', detailHref: '/producto', showBrandFilter: false, showStockFilter: false, onSale: false },
  fields: {
    categorySlug: { type: 'text', label: 'Slug de categoría (opcional)' },
    brand: { type: 'text', label: 'Marca (opcional)' },
    sort: { type: 'select', label: 'Orden inicial', options: PRODUCT_SORTS },
    onSale: { type: 'toggle', label: 'Solo productos en oferta' },
    detailHref: { type: 'link', label: 'Página de detalle del producto' },
    showBrandFilter: { type: 'toggle', label: 'Filtro por marca' },
    showStockFilter: { type: 'toggle', label: 'Filtro «solo disponibles»' },
  },
  groups: [
    { label: 'Catálogo', fields: ['categorySlug', 'brand', 'onSale', 'sort', 'limit', 'detailHref'] },
    { label: 'Búsqueda y filtros', fields: ['showSearch', 'showSort', 'showCategoryFilter', 'showBrandFilter', 'showStockFilter', 'pagination'] },
  ],
  sorts: PRODUCT_SORTS,
  load: (args) => loadProducts(args),
  facets: productFacets,
  toScope: (product, { props, onAdd, added }) => productScope(product, { detailHref: props.detailHref, onAdd, added }),
  itemLabel: (product) => product.name,
  onAdd: (product) => addToCart(cartLine(product)),
  designNote: 'Vista de diseño: en el sitio publicado esta tarjeta se repite por cada producto del catálogo.',
  emptyText: 'No hay productos que coincidan.',
}) : null

// ---- W4 fallback (pin 0.13.x: binding without the preview hook) ----------------------------------------------------
function LegacyItem({ product, detailHref, slot }) {
  const [added, setAdded] = useState(false)
  const onAdd = () => { addToCart(cartLine(product)); setAdded(true); setTimeout(() => setAdded(false), 1800) }
  const Scope = atlas.DataScopeContext
  return <li><Scope.Provider value={productScope(product, { detailHref, added, onAdd })}>{slot}</Scope.Provider></li>
}
function LegacyCollection({ ctx, detailHref = '/producto', categorySlug = '', limit = 8, columns = 4, tabletColumns = 2, mobileColumns = 1, gap = 24 }) {
  const cfg = readAtlasConfig()
  const configured = Boolean(cfg?.apiUrl && cfg?.company) && ctx?.mode !== 'edit'
  const [state, setState] = useState({ status: configured ? 'loading' : 'design', products: [] })
  useEffect(() => {
    if (!configured) return undefined
    let cancelled = false
    fetchPublicCatalog('products', { categorySlug, limit: clampInt(limit, 1, 48, 8) })
      .then((json) => { if (!cancelled) setState({ status: 'ready', products: json?.data ?? [] }) })
      .catch(() => { if (!cancelled) setState({ status: 'error', products: [] }) })
    return () => { cancelled = true }
  }, [configured, categorySlug, limit])
  const vars = { '--rpc-cols': clampInt(columns, 1, 6, 4), '--rpc-tcols': clampInt(tabletColumns, 1, 4, 2), '--rpc-mcols': clampInt(mobileColumns, 1, 2, 1), '--rpc-gap': `${clampInt(gap, 0, 96, 24)}px` }
  const grid = { display: 'grid', gridTemplateColumns: 'repeat(var(--rpc-c), minmax(0, 1fr))', gap: 'var(--rpc-gap)', listStyle: 'none', margin: 0, padding: 0 }
  const css = '.rpc{--rpc-c:var(--rpc-cols)}@container atlas-page (max-width:1023.98px){.rpc{--rpc-c:var(--rpc-tcols)}}@container atlas-page (max-width:639.98px){.rpc{--rpc-c:var(--rpc-mcols)}}'
  if (state.status === 'design') return <section aria-label="Colección de productos (diseño)" style={vars} className="rpc"><style>{css}</style><div style={grid}><div>{ctx.slot('card')}</div></div></section>
  return <section aria-label="Colección de productos" aria-busy={state.status === 'loading'} style={vars} className="rpc">
    <style>{css}</style>
    {state.status === 'error' && <p role="alert">No se pudo cargar el catálogo. Intenta de nuevo en un momento.</p>}
    {state.status === 'ready' && state.products.length === 0 && <p>No hay productos publicados en esta colección.</p>}
    <ul style={grid}>{state.products.map((product) => <LegacyItem key={product.id} product={product} detailHref={detailHref} slot={ctx.slot('card')} />)}</ul>
  </section>
}
const legacyStarter = atlas.composedSections?.find((section) => section.id === 'atlas-composed-product-card')
const legacyCollection = !atlas.DataScopeContext || engineCollection ? null : atlas.defineBlock({
  type: 'ProductCollectionBlock', label: 'Colección de productos personalizable', category: 'atlas-ecommerce', dataScope: true, slots: { card: {} },
  defaultSlots: legacyStarter ? { card: () => legacyStarter.build() } : undefined,
  defaultProps: { categorySlug: '', limit: 8, columns: 4, tabletColumns: 2, mobileColumns: 1, gap: 24, detailHref: '/producto' },
  fields: { categorySlug: { type: 'text', label: 'Slug de categoría (opcional)' }, limit: { type: 'number', label: 'Máximo de productos', min: 1, max: 48 }, columns: { type: 'number', label: 'Columnas en escritorio', min: 1, max: 6 }, tabletColumns: { type: 'number', label: 'Columnas en tableta', min: 1, max: 4 }, mobileColumns: { type: 'number', label: 'Columnas en teléfono', min: 1, max: 2 }, gap: { type: 'number', label: 'Separación (px)', min: 0, max: 96 }, detailHref: { type: 'link', label: 'Página de detalle del producto' } },
  groups: [{ label: 'Catálogo', fields: ['categorySlug', 'limit', 'detailHref'] }, { label: 'Distribución', fields: ['columns', 'tabletColumns', 'mobileColumns', 'gap'] }],
  render: (props) => <LegacyCollection {...props} />,
})

export const ProductCollectionBlock = engineCollection ?? legacyCollection
