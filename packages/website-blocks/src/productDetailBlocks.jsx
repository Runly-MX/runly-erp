// Customizable product page (W5). `ProductDetailTemplateBlock` loads ONE real product (public catalog on the site, the
// authorized site preview in the editor) and provides its scope to a free `layout` composition: any Atlas element can be
// bound to name, price, promotion, availability... The interactive pieces (gallery, variant picker, quantity, related
// products, additional information) are blocks that read the same scope, so they can be placed and styled anywhere.
// Price, variant and availability come from the catalog contract; checkout re-derives every price on the server.
import { useContext, useEffect, useMemo, useState } from 'react'
import * as atlas from '@raulbellosom/atlas-web-builder'
import { fetchPublicCatalog, readAtlasConfig } from './catalogPublicClient.js'
import { productDetailScope, productScope, variantLabel } from './dataScopes.js'
import { addToCart } from './storeCart.js'
import { ImageLightbox } from './imageLightbox.jsx'
import { clampInt, createCollectionBlock } from './collectionEngine.jsx'
import { loadProducts } from './productCollectionBlock.jsx'

const enabled = Boolean(atlas.DataScopeContext && atlas.useScopePreview)
const muted = { margin: 0, font: '14px var(--atlas-font-sans, system-ui)', color: 'var(--atlas-color-muted, #64748b)' }
const chip = (active, radius) => ({ minHeight: 44, minWidth: 44, padding: '0 16px', borderRadius: radius, border: `1.5px solid ${active ? 'var(--atlas-color-text, #0f172a)' : 'var(--atlas-color-border, #d4d4d8)'}`, background: active ? 'var(--atlas-color-text, #0f172a)' : 'transparent', color: active ? 'var(--atlas-color-background, #fff)' : 'inherit', font: '600 14px var(--atlas-font-sans, system-ui)', cursor: 'pointer' })
const firstAvailable = (product) => (product?.variants ?? []).find((v) => !product.track_stock || Number(v.stock) > 0)?.id ?? product?.variants?.[0]?.id ?? ''
// Only rendered when the pin provides the binding contract (the blocks are not registered otherwise).
const useControls = () => useContext(atlas.DataScopeContext)?.controls ?? null

// Tiny builder for the starter layout (same shape as Atlas composed sections: fresh ids are assigned on insert).
function starterLayout() {
  const blocks = {}
  const node = (type, props, children = []) => { const id = `s${Object.keys(blocks).length}`; blocks[id] = { id, type, props, children: children.length ? { children } : {} }; return id }
  const box = (props, ...children) => node('BoxBlock', { widthMode: 'fill', layout: 'column', gap: 16, mobileLayout: 'column', ...props }, children)
  const text = (value, props) => node('TextElementBlock', { text: value, tag: 'p', widthMode: 'fill', ...props })
  const related = node('RelatedProductsBlock', { limit: 4, columns: 4, tabletColumns: 2, mobileColumns: 1, gap: 20 })
  const compact = atlas.composedSections?.find((s) => s.id === 'atlas-composed-product-card-compact')
  if (compact) { const built = compact.build(); const map = {}; for (const key of Object.keys(built.blocks)) map[key] = `r${key}`; for (const [key, b] of Object.entries(built.blocks)) blocks[map[key]] = { ...b, id: map[key], children: Object.fromEntries(Object.entries(b.children ?? {}).map(([slot, ids]) => [slot, ids.map((id) => map[id])])) }; blocks[related].children = { card: built.rootIds.map((id) => map[id]) } }
  const root = box({ fullBleed: true, containerPreset: 'xl', paddingTop: 48, paddingBottom: 72, paddingLeft: 24, paddingRight: 24, mobilePaddingLeft: 16, mobilePaddingRight: 16, gap: 56 },
    box({ layout: 'grid', columns: 2, tabletColumns: 1, mobileLayout: 'column', gap: 56, mobileGap: 28 },
      node('ProductGalleryBlock', { aspectRatio: '0.8', thumbnails: 'below', radius: 20, zoom: true }),
      box({ gap: 14, alignSelf: 'center' },
        text('Categoría', { fontSize: 12, fontWeight: '600', letterSpacing: 1.6, textTransform: 'uppercase', textColor: '#b45309', _bind: { field: 'category' } }),
        text('Nombre del producto', { tag: 'h1', fontSize: 44, tabletFontSize: 38, mobileFontSize: 30, fontWeight: '500', lineHeight: 1.08, fontFamily: 'var(--atlas-font-serif)', _bind: { field: 'title' } }),
        text('Marca', { fontSize: 14, textColor: '#64748b', _bind: { field: 'brand' } }),
        box({ layout: 'row', mobileLayout: 'row', gap: 12, align: 'center', wrap: 'wrap' },
          text('$0.00', { widthMode: 'auto', fontSize: 26, fontWeight: '700', _bind: { field: 'price' } }),
          text('$0.00', { widthMode: 'auto', fontSize: 17, textColor: '#94a3b8', textDecoration: 'line-through', _bind: { field: 'compareAtPrice' } }),
          text('-0 %', { widthMode: 'auto', fontSize: 12, fontWeight: '700', textColor: '#ffffff', backgroundColor: '#be123c', cornerRadius: 200, paddingTop: 4, paddingBottom: 4, paddingLeft: 10, paddingRight: 10, _bind: { field: 'discount' }, _showIf: { flag: 'onSale' } })),
        text('Disponible', { fontSize: 14, fontWeight: '600', textColor: '#15803d', _bind: { field: 'availability' } }),
        text('Descripción del producto.', { fontSize: 16, lineHeight: 1.7, textColor: '#475569', _bind: { field: 'description' } }),
        node('ProductVariantPickerBlock', { showLabel: true, radius: 999 }),
        box({ layout: 'row', mobileLayout: 'row', gap: 12, align: 'center', wrap: 'wrap' },
          node('ProductQuantityBlock', { radius: 999 }),
          node('ButtonElementBlock', { label: 'Agregar al carrito', href: '#', stylePreset: 'pill', fontWeight: '600', widthMode: 'fill', _bind: { field: 'addToCart' } })),
        node('LinkElementBlock', { label: 'Ver carrito', href: '/carrito', fontWeight: '600' }),
        node('ProductInfoBlock', { title: 'Información adicional' }))),
    box({ gap: 20 }, text('También te puede gustar', { tag: 'h2', fontSize: 28, fontWeight: '600' }), related))
  return { rootIds: [root], blocks }
}

function ProductDetailTemplate({ ctx, detailHref = '/producto', backHref = '/' }) {
  const edit = ctx?.mode === 'edit'
  const cfg = readAtlasConfig()
  const live = !edit && Boolean(cfg?.apiUrl && (cfg?.company || cfg?.siteId))
  const [list, setList] = useState([])
  const [state, setState] = useState({ status: live || edit ? 'loading' : 'design', product: null })
  const [variantId, setVariantId] = useState('')
  const [qty, setQty] = useState(1)
  const [added, setAdded] = useState(false)
  const preview = atlas.useScopePreview(ctx, list, { label: (p) => p.name })
  const previewSlug = preview.item?.slug ?? preview.item?.id ?? ''

  useEffect(() => { // editor: real products of this site to choose the preview record from
    if (!edit) return undefined
    const source = ctx?.resources?.catalogPreview
    if (typeof source?.list !== 'function') { setState({ status: 'design', product: null }); return undefined }
    let cancelled = false
    source.list({ limit: 12 }).then((json) => { if (!cancelled) { setList(json?.data ?? []); if (!(json?.data ?? []).length) setState({ status: 'missing', product: null }) } }).catch(() => { if (!cancelled) setState({ status: 'error', product: null }) })
    return () => { cancelled = true }
  }, [edit]) // eslint-disable-line react-hooks/exhaustive-deps

  const slug = edit ? previewSlug : (typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('p') ?? '')
  useEffect(() => {
    if (!slug) { if (live) setState({ status: 'missing', product: null }); return undefined }
    let cancelled = false
    setState((s) => ({ ...s, status: 'loading' }))
    const request = edit ? ctx.resources.catalogPreview.product(slug) : fetchPublicCatalog(`products/${encodeURIComponent(slug)}`)
    request.then((json) => { if (cancelled) return; const product = json?.data ?? null; setState({ status: product ? 'ready' : 'missing', product }); setVariantId(firstAvailable(product)); setQty(1) })
      .catch(() => { if (!cancelled) setState({ status: live ? 'missing' : 'error', product: null }) })
    return () => { cancelled = true }
  }, [slug, live, edit]) // eslint-disable-line react-hooks/exhaustive-deps

  const product = state.product
  const scope = useMemo(() => {
    if (!product) return null
    const onAdd = () => {
      const variant = product.variants?.find((v) => v.id === variantId)
      if (edit || (product.variants?.length && !variant)) return
      addToCart({ productId: product.id, variantId: variant?.id, variantLabel: variant ? variantLabel(variant) : '', name: product.name, slug: product.slug, price: variant?.price ?? product.price, currency: product.currency }, qty)
      setAdded(true); setTimeout(() => setAdded(false), 2200)
    }
    return productDetailScope(product, { variantId, qty, added, onAdd, select: setVariantId, setQty, detailHref })
  }, [product, variantId, qty, added, edit, detailHref])

  if (state.status === 'design') return <div><p style={{ ...muted, marginBottom: 8 }}>Vista de diseño: en el sitio esta ficha muestra el producto indicado en la dirección (?p=).</p>{ctx.slot('layout')}</div>
  if (state.status === 'loading' && !product) return <section aria-busy="true" style={{ padding: 24 }}><noscript><p>Activa JavaScript para consultar el precio y las variantes de este producto.</p></noscript><div className="rdc-skel" style={{ minHeight: 420, borderRadius: 20, background: 'rgba(148,163,184,.18)' }} /></section>
  if (!product) {
    if (edit) return <div><p style={{ ...muted, marginBottom: 8 }}>{state.status === 'error' ? 'No se pudieron cargar productos para la vista previa.' : 'Sin productos publicados en este sitio para la vista previa.'}</p>{ctx.slot('layout')}</div>
    return (ctx.childIds?.('missing') ?? []).length ? ctx.slot('missing') : <section style={{ padding: '64px 24px', textAlign: 'center' }}>
      <h1 style={{ margin: 0, font: '500 32px var(--atlas-font-serif, serif)' }}>Producto no disponible</h1>
      <p style={{ ...muted, margin: '12px 0 20px' }}>Puede que ya no esté publicado.</p>
      <a href={/^\/(?!\/)/.test(backHref) ? backHref : '/'} style={{ fontWeight: 600 }}>Volver a la tienda</a>
    </section>
  }
  return <atlas.DataScopeContext.Provider value={scope}>
    {edit && <p style={{ ...muted, marginBottom: 8 }}>Vista previa con «{product.name}». Cámbialo desde el panel Datos de cualquier elemento vinculado.</p>}
    {ctx.slot('layout')}
  </atlas.DataScopeContext.Provider>
}

function ProductGallery({ ctx, aspectRatio = '0.8', thumbnails = 'below', radius = 20, zoom = true }) {
  const controls = useControls()
  const product = controls?.product
  const images = product ? [product.image_url, ...(product.gallery ?? [])].filter(Boolean).map((src, i) => ({ src, alt: i ? `${product.name} (${i + 1})` : product.name })) : []
  const [active, setActive] = useState(0)
  const [open, setOpen] = useState(null)
  useEffect(() => setActive(0), [product?.id])
  const r = clampInt(radius, 0, 64, 20)
  const ratio = { '1': '1 / 1', '0.8': '4 / 5', '1.25': '5 / 4', '0.75': '3 / 4' }[aspectRatio] ?? '4 / 5'
  const frame = { position: 'relative', width: '100%', aspectRatio: ratio, borderRadius: r, overflow: 'hidden', background: 'rgba(148,163,184,.16)' }
  const main = images[active]
  const side = thumbnails === 'side'
  return <div data-atlas-block={ctx?.blockId} style={{ display: 'flex', flexDirection: side ? 'row-reverse' : 'column', gap: 12 }}>
    <div style={{ ...frame, flex: 1 }}>
      {main ? (zoom && ctx?.mode !== 'edit'
        ? <button type="button" aria-label={`Ampliar imagen: ${main.alt}`} onClick={() => setOpen(active)} style={{ all: 'unset', cursor: 'zoom-in', display: 'block', width: '100%', height: '100%' }}><img src={main.src} alt={main.alt} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} /></button>
        : <img src={main.src} alt={main.alt} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />)
        : <span style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', ...muted }}>{product ? 'Sin fotografía' : 'Galería de fotografías del producto'}</span>}
    </div>
    {images.length > 1 && thumbnails !== 'none' && <div role="list" aria-label="Fotografías" style={{ display: 'flex', flexDirection: side ? 'column' : 'row', gap: 8, flexWrap: 'wrap' }}>
      {images.map((image, i) => <button key={image.src} role="listitem" type="button" aria-label={`Ver fotografía ${i + 1}`} aria-current={i === active} onClick={() => setActive(i)} style={{ width: 64, height: 64, padding: 0, borderRadius: Math.min(r, 12), overflow: 'hidden', border: `2px solid ${i === active ? 'var(--atlas-color-text, #0f172a)' : 'transparent'}`, cursor: 'pointer', background: 'none' }}><img src={image.src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} /></button>)}
    </div>}
    {zoom && <ImageLightbox images={images} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
  </div>
}

function VariantPicker({ ctx, showLabel = true, radius = 999 }) {
  const controls = useControls()
  const variants = controls?.variants ?? []
  if (!controls) return <p data-atlas-block={ctx?.blockId} style={muted}>Selector de variantes (se llena con las opciones reales del producto).</p>
  if (!variants.length) return ctx?.mode === 'edit' ? <p data-atlas-block={ctx?.blockId} style={muted}>Este producto no tiene variantes.</p> : null
  const names = controls.product.options?.length ? controls.product.options.map((o) => o.name) : [...new Set(variants.flatMap((v) => Object.keys(v.option_values ?? {})))]
  const current = controls.variant?.option_values ?? {}
  const pick = (name, value) => {
    const wanted = { ...current, [name]: value }
    const match = variants.find((v) => names.every((n) => (v.option_values ?? {})[n] === wanted[n])) ?? variants.find((v) => (v.option_values ?? {})[name] === value)
    if (match) controls.select(match.id)
  }
  const tracked = controls.product.track_stock === true
  return <div data-atlas-block={ctx?.blockId} style={{ display: 'grid', gap: 14 }}>
    {names.map((name) => {
      const values = [...new Set(variants.map((v) => (v.option_values ?? {})[name]).filter(Boolean))]
      return <fieldset key={name} style={{ margin: 0, padding: 0, border: 0 }}>
        {showLabel && <legend style={{ font: '700 13px var(--atlas-font-sans, system-ui)', letterSpacing: '.08em', textTransform: 'uppercase', marginBottom: 8 }}>{name}</legend>}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {values.map((value) => {
            const available = variants.some((v) => (v.option_values ?? {})[name] === value && (!tracked || Number(v.stock) > 0))
            const active = current[name] === value
            return <button key={value} type="button" aria-pressed={active} onClick={() => pick(name, value)} style={{ ...chip(active, clampInt(radius, 0, 999, 999)), opacity: available ? 1 : 0.45, textDecoration: available ? 'none' : 'line-through' }} aria-label={`${name}: ${value}${available ? '' : ' (agotado)'}`}>{value}</button>
          })}
        </div>
      </fieldset>
    })}
  </div>
}

function QuantityPicker({ ctx, radius = 999 }) {
  const controls = useControls()
  const qty = controls?.qty ?? 1
  const set = (n) => controls?.setQty?.(Math.max(1, Math.min(99, n)))
  const btn = { width: 44, height: 44, border: 0, background: 'transparent', fontSize: 20, color: 'inherit', cursor: controls ? 'pointer' : 'default' }
  return <div data-atlas-block={ctx?.blockId} role="group" aria-label="Cantidad" style={{ display: 'inline-flex', alignItems: 'center', border: '1.5px solid var(--atlas-color-border, #d4d4d8)', borderRadius: clampInt(radius, 0, 999, 999) }}>
    <button type="button" aria-label="Menos" disabled={!controls || qty <= 1} onClick={() => set(qty - 1)} style={btn}>−</button>
    <output aria-live="polite" style={{ minWidth: 28, textAlign: 'center', fontWeight: 700 }}>{qty}</output>
    <button type="button" aria-label="Más" disabled={!controls || qty >= 99} onClick={() => set(qty + 1)} style={btn}>+</button>
  </div>
}

function ProductInfo({ ctx, title = 'Información adicional' }) {
  const controls = useControls()
  const rows = (controls?.product?.attributes ?? []).filter((a) => a && typeof a.key === 'string' && typeof a.value === 'string' && a.value.trim()).slice(0, 30)
  if (!controls) return <p data-atlas-block={ctx?.blockId} style={muted}>Información adicional (atributos públicos del producto).</p>
  if (!rows.length) return null
  return <section data-atlas-block={ctx?.blockId} aria-label={title}>
    {title && <h2 style={{ margin: '0 0 10px', font: '700 15px var(--atlas-font-sans, system-ui)' }}>{title}</h2>}
    <dl style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 2fr)', gap: '8px 16px', margin: 0, fontSize: 14 }}>
      {rows.map((row) => [<dt key={`k${row.key}`} style={{ color: 'var(--atlas-color-muted, #64748b)' }}>{row.key}</dt>, <dd key={`v${row.key}`} style={{ margin: 0 }}>{row.value}</dd>])}
    </dl>
  </section>
}

export const ProductDetailTemplateBlock = !enabled ? null : atlas.defineBlock({
  type: 'ProductDetailTemplateBlock',
  label: 'Ficha de producto personalizable',
  category: 'atlas-ecommerce',
  dataScope: 'product',
  slots: { layout: {}, missing: {} },
  defaultSlots: { layout: () => starterLayout() },
  defaultProps: { detailHref: '/producto', backHref: '/' },
  fields: { detailHref: { type: 'link', label: 'Página de esta ficha (para productos relacionados)' }, backHref: { type: 'link', label: 'Volver a la tienda (producto no disponible)' } },
  groups: [{ label: 'Catálogo', fields: ['detailHref', 'backHref'] }],
  render: (props) => <ProductDetailTemplate {...props} />,
})

const select = (label, options) => ({ type: 'select', label, options })
export const ProductGalleryBlock = !enabled ? null : atlas.defineBlock({
  type: 'ProductGalleryBlock', label: 'Galería del producto', category: 'atlas-ecommerce',
  defaultProps: { aspectRatio: '0.8', thumbnails: 'below', radius: 20, zoom: true },
  fields: { aspectRatio: select('Proporción', [{ value: '0.8', label: '4:5' }, { value: '1', label: '1:1' }, { value: '0.75', label: '3:4' }, { value: '1.25', label: '5:4' }]), thumbnails: select('Miniaturas', [{ value: 'below', label: 'Debajo' }, { value: 'side', label: 'Al lado' }, { value: 'none', label: 'Ocultas' }]), radius: { type: 'number', label: 'Radio de esquinas', min: 0, max: 64 }, zoom: { type: 'toggle', label: 'Ampliar al pulsar' } },
  groups: [{ label: 'Apariencia', fields: ['aspectRatio', 'thumbnails', 'radius', 'zoom'] }],
  render: (props) => <ProductGallery {...props} />,
})
export const ProductVariantPickerBlock = !enabled ? null : atlas.defineBlock({
  type: 'ProductVariantPickerBlock', label: 'Selector de variantes', category: 'atlas-ecommerce',
  defaultProps: { showLabel: true, radius: 999 },
  fields: { showLabel: { type: 'toggle', label: 'Mostrar nombre de la opción' }, radius: { type: 'number', label: 'Radio de las opciones', min: 0, max: 999 } },
  groups: [{ label: 'Apariencia', fields: ['showLabel', 'radius'] }],
  render: (props) => <VariantPicker {...props} />,
})
export const ProductQuantityBlock = !enabled ? null : atlas.defineBlock({
  type: 'ProductQuantityBlock', label: 'Selector de cantidad', category: 'atlas-ecommerce',
  defaultProps: { radius: 999 }, fields: { radius: { type: 'number', label: 'Radio', min: 0, max: 999 } }, groups: [{ label: 'Apariencia', fields: ['radius'] }],
  render: (props) => <QuantityPicker {...props} />,
})
export const ProductInfoBlock = !enabled ? null : atlas.defineBlock({
  type: 'ProductInfoBlock', label: 'Información adicional del producto', category: 'atlas-ecommerce',
  defaultProps: { title: 'Información adicional' }, fields: { title: { type: 'text', label: 'Título' } }, groups: [{ label: 'Contenido', fields: ['title'] }],
  render: (props) => <ProductInfo {...props} />,
})

// Related products: a nested collection that reads the product of the enclosing detail scope.
export const RelatedProductsBlock = !enabled ? null : createCollectionBlock({
  type: 'RelatedProductsBlock',
  label: 'Productos relacionados',
  category: 'atlas-ecommerce',
  source: 'product',
  starterCardId: 'atlas-composed-product-card-compact',
  defaultProps: { limit: 4, pagination: false, detailHref: '/producto' },
  fields: { detailHref: { type: 'link', label: 'Página de detalle del producto' } },
  groups: [{ label: 'Catálogo', fields: ['limit', 'detailHref'] }],
  load: ({ props, query, ctx, edit, parentScope }) => {
    const slug = parentScope?.controls?.product?.slug ?? parentScope?.controls?.product?.id
    if (!slug) return Promise.resolve(edit ? null : { items: [], total: 0 }) // outside a product page: design view in the editor
    return loadProducts({ props, query, ctx, edit, related: slug })
  },
  toScope: (product, { props, onAdd, added }) => productScope(product, { detailHref: props.detailHref, onAdd, added }),
  itemLabel: (product) => product.name,
  onAdd: (product) => addToCart({ productId: product.id, name: product.name, slug: product.slug, price: product.price, currency: product.currency }),
  search: false,
  designNote: 'Vista de diseño: en la ficha publicada se muestran productos de la misma categoría.',
  emptyText: 'Sin productos relacionados.',
})

export const productDetailBlocks = [ProductDetailTemplateBlock, ProductGalleryBlock, ProductVariantPickerBlock, ProductQuantityBlock, ProductInfoBlock, RelatedProductsBlock].filter(Boolean)
