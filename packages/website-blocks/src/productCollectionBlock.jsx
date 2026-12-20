// Repeatable product composition (W4 prototype). The card is a free composition of Atlas elements in the `card` slot;
// elements bound with `_bind` receive values formatted HERE from the real public catalog (fetchPublicCatalog) and the
// existing browser cart (storeCart.js). Atlas never fetches or invents commerce data. Without a configured site (editor,
// template preview) the card is shown once as designed. The list endpoint has no brand or variants: those bindings are
// absent (null) and their elements hide until W5 brings the detail contract.
import { useEffect, useState } from 'react'
// Namespace import: the normal pin (0.11.x) has no binding exports; the block only registers when the package provides them.
import * as atlas from '@raulbellosom/atlas-web-builder'
import { fetchPublicCatalog, readAtlasConfig } from './catalogPublicClient.js'
import { productScope } from './productScope.js'
export { productScope }
import { addToCart } from './storeCart.js'

const clampInt = (value, min, max, fallback) => { const n = Number.parseInt(String(value), 10); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback }

function Item({ product, detailHref, slot }) {
  const [added, setAdded] = useState(false)
  const onAdd = () => {
    addToCart({ productId: product.id, name: product.name, slug: product.slug, price: product.price, currency: product.currency })
    setAdded(true); setTimeout(() => setAdded(false), 1800)
  }
  const Scope = atlas.DataScopeContext
  return <li><Scope.Provider value={productScope(product, { detailHref, added, onAdd })}>{slot}</Scope.Provider></li>
}

function ProductCollection({ ctx, detailHref = '/producto', categorySlug = '', limit = 8, columns = 4, tabletColumns = 2, mobileColumns = 1, gap = 24 }) {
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
  if (state.status === 'design') {
    return <section aria-label="Colección de productos (diseño)" style={vars} className="rpc">
      <style>{css}</style>
      <p style={{ margin: '0 0 12px', font: '13px var(--atlas-font-sans, system-ui)', color: '#64748b' }}>Vista de diseño: en el sitio publicado esta tarjeta se repite por cada producto del catálogo.</p>
      <div style={{ ...grid, gridTemplateColumns: 'repeat(var(--rpc-c), minmax(0, 1fr))' }}><div>{ctx.slot('card')}</div></div>
    </section>
  }
  return <section aria-label="Colección de productos" aria-busy={state.status === 'loading'} style={vars} className="rpc">
    <style>{css}</style>
    <noscript><p>Activa JavaScript para consultar los productos y sus precios actuales del catálogo.</p></noscript>
    {state.status === 'error' && <p role="alert">No se pudo cargar el catálogo. Intenta de nuevo en un momento.</p>}
    {state.status === 'ready' && state.products.length === 0 && <p>No hay productos publicados en esta colección.</p>}
    <ul style={grid}>{state.products.map((product) => <Item key={product.id} product={product} detailHref={detailHref} slot={ctx.slot('card')} />)}</ul>
  </section>
}

const starterCard = atlas.composedSections?.find((section) => section.id === 'atlas-composed-product-card')

export const ProductCollectionBlock = !atlas.DataScopeContext ? null : atlas.defineBlock({
  type: 'ProductCollectionBlock',
  label: 'Colección de productos personalizable',
  category: 'atlas-ecommerce',
  dataScope: true,
  slots: { card: {} },
  defaultSlots: starterCard ? { card: () => starterCard.build() } : undefined,
  defaultProps: { categorySlug: '', limit: 8, columns: 4, tabletColumns: 2, mobileColumns: 1, gap: 24, detailHref: '/producto' },
  fields: {
    categorySlug: { type: 'text', label: 'Slug de categoría (opcional)' },
    limit: { type: 'number', label: 'Máximo de productos', min: 1, max: 48 },
    columns: { type: 'number', label: 'Columnas en escritorio', min: 1, max: 6 },
    tabletColumns: { type: 'number', label: 'Columnas en tableta', min: 1, max: 4 },
    mobileColumns: { type: 'number', label: 'Columnas en teléfono', min: 1, max: 2 },
    gap: { type: 'number', label: 'Separación (px)', min: 0, max: 96 },
    detailHref: { type: 'link', label: 'Página de detalle del producto' },
  },
  groups: [{ label: 'Catálogo', fields: ['categorySlug', 'limit', 'detailHref'] }, { label: 'Distribución', fields: ['columns', 'tabletColumns', 'mobileColumns', 'gap'] }],
  render: (props) => <ProductCollection {...props} />,
})
