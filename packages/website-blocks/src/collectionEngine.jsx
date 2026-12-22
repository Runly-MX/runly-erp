// One collection engine for every dynamic source (W5): products, blog posts and booking services share loading,
// pagination, search, filters, loading/empty/error states, responsive grid and the editor preview. A source adapter
// only says how to load a page of real records and how a record becomes an Atlas scope. Atlas renders the free `card`
// composition once per record with `DataScopeContext`; nothing here invents data.
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import * as atlas from '@raulbellosom/atlas-web-builder'
import { readAtlasConfig } from './catalogPublicClient.js'
import { readUrlFilters, writeUrlFilters } from './urlFilters.js'
export { readUrlFilters, writeUrlFilters }

export const clampInt = (value, min, max, fallback) => { const n = Number.parseInt(String(value), 10); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback }

const GRID_CSS = '.rdc{--rdc-c:var(--rdc-cols)}@container atlas-page (max-width:1023.98px){.rdc{--rdc-c:var(--rdc-tcols)}}@container atlas-page (max-width:639.98px){.rdc{--rdc-c:var(--rdc-mcols)}}'
  + '.rdc-skel{border-radius:var(--atlas-radius-lg,16px);background:linear-gradient(90deg,rgba(148,163,184,.14),rgba(148,163,184,.28),rgba(148,163,184,.14));background-size:200% 100%;animation:rdc-shine 1.4s ease-in-out infinite}'
  + '@keyframes rdc-shine{to{background-position:-200% 0}}@media (prefers-reduced-motion:reduce){.rdc-skel{animation:none}}'
  + '.rdc-ctl{font:inherit;font-size:14px;min-height:40px;padding:0 12px;border-radius:var(--atlas-radius-md,8px);border:1px solid var(--atlas-color-border,#d4d4d8);background:var(--atlas-color-surface,#fff);color:inherit}'
  + '.rdc-ctl:focus-visible{outline:2px solid var(--atlas-color-primary,#2563eb);outline-offset:2px}'
  + '.rdc-chip[aria-pressed=true]{background:var(--atlas-color-fg,#0f172a);color:var(--atlas-color-bg,#fff);border-color:transparent}'
const muted = { margin: 0, font: '14px var(--atlas-font-sans, system-ui)', color: 'var(--atlas-color-muted, #64748b)' }

/**
 * @param {{
 *   type: string, label: string, category: string, source: 'product'|'post'|'service', group?: string,
 *   starterCardId?: string, fields: object, groups: object[], defaultProps: object,
 *   load: (args: { props: object, query: object, ctx: object, parentScope: object|null, edit: boolean }) => Promise<{ items: any[], total: number }>|null,
 *   toScope: (item: any, args: { props: object, onAdd?: Function, added?: boolean }) => object,
 *   itemLabel: (item: any) => string,
 *   facets?: (args: { props: object, edit: boolean, ctx: object }) => Promise<{ categories?: Array<{ value: string, label: string }>, brands?: Array<{ value: string, label: string }> }>,
 *   sorts?: Array<{ value: string, label: string }>,
 *   onAdd?: (item: any) => void,
 *   search?: false, designNote: string, emptyText: string,
 * }} config
 */
export function createCollectionBlock(config) {
  if (!atlas.DataScopeContext) return null // pins without the binding contract (0.11/0.12) keep the block off

  function Item({ item, props, slot }) {
    const [added, setAdded] = useState(false)
    const onAdd = config.onAdd ? () => { config.onAdd(item); setAdded(true); setTimeout(() => setAdded(false), 1800) } : undefined
    const scope = useMemo(() => config.toScope(item, { props, onAdd, added }), [item, props, added]) // eslint-disable-line react-hooks/exhaustive-deps
    return <li style={{ minWidth: 0 }}><atlas.DataScopeContext.Provider value={scope}>{slot}</atlas.DataScopeContext.Provider></li>
  }

  function Collection(allProps) {
    const { ctx, ...props } = allProps
    const edit = ctx?.mode === 'edit'
    const cfg = readAtlasConfig()
    const parentScope = useContext(atlas.DataScopeContext)
    const live = !edit && Boolean(cfg?.apiUrl && (cfg?.company || cfg?.siteId))
    const pageSize = clampInt(props.limit, 1, 48, 8)
    const urlSync = live && props.ignoreUrl !== true && typeof window !== 'undefined'
    const [query, setQuery] = useState(() => ({ page: 1, search: '', category: '', brand: '', inStock: false, sort: props.sort || '', ...(urlSync ? readUrlFilters(window.location.search, config) : {}) }))
    const [draft, setDraft] = useState(() => query.search)
    const touched = useRef(false)
    const [hydrated, setHydrated] = useState(false)
    useEffect(() => { setHydrated(true) }, [])
    useEffect(() => {
      if (!urlSync || !touched.current) return
      const next = writeUrlFilters(window.location.search, query)
      if (next !== window.location.search) window.history.replaceState(window.history.state, '', `${window.location.pathname}${next}${window.location.hash}`)
    }, [urlSync, query])
    const [state, setState] = useState({ status: live || edit ? 'loading' : 'design', items: [], total: 0 })
    const [facets, setFacets] = useState({})
    const [attempt, setAttempt] = useState(0)
    const key = JSON.stringify([props.categorySlug, props.brand, props.sort, props.onSale, pageSize, props.detailHref, props.bookingPage, query, parentScope?.values?.detailLink?.href ?? null])

    useEffect(() => {
      if (!live && !edit) return undefined
      let cancelled = false
      setState((s) => ({ ...s, status: 'loading' }))
      Promise.resolve(config.load({ props: { ...props, limit: pageSize }, query, ctx, parentScope, edit }))
        .then((result) => { if (!cancelled) setState(result ? { status: 'ready', items: result.items ?? [], total: result.total ?? (result.items ?? []).length } : { status: 'design', items: [], total: 0 }) })
        .catch(() => { if (!cancelled) setState({ status: 'error', items: [], total: 0 }) })
      return () => { cancelled = true }
    }, [live, edit, key, attempt]) // eslint-disable-line react-hooks/exhaustive-deps

    const wantsFacets = props.showCategoryFilter || props.showBrandFilter
    useEffect(() => {
      if (!config.facets || !wantsFacets || (!live && !edit)) return undefined
      let cancelled = false
      config.facets({ props, edit, ctx }).then((f) => { if (!cancelled) setFacets(f ?? {}) }).catch(() => {})
      return () => { cancelled = true }
    }, [live, edit, wantsFacets]) // eslint-disable-line react-hooks/exhaustive-deps

    // Editor: the selected real record (inspector previous/next) fills the designed card; its scope is published for the inspector.
    const { scope: previewScope } = atlas.useScopePreview(ctx, state.items, { label: config.itemLabel, scopeOf: (item) => config.toScope(item, { props, onAdd: () => {} }) })

    const vars = { '--rdc-cols': clampInt(props.columns, 1, 6, 4), '--rdc-tcols': clampInt(props.tabletColumns, 1, 4, 2), '--rdc-mcols': clampInt(props.mobileColumns, 1, 2, 1), '--rdc-gap': `${clampInt(props.gap, 0, 96, 24)}px`, '--rdc-mgap': `${clampInt(props.mobileGap ?? props.gap, 0, 96, 16)}px` }
    const grid = { display: 'grid', gridTemplateColumns: 'repeat(var(--rdc-c), minmax(0, 1fr))', gap: 'var(--rdc-gap)', listStyle: 'none', margin: 0, padding: 0 }
    const pages = Math.max(1, Math.ceil(state.total / pageSize))
    const set = (patch) => { touched.current = true; setQuery((q) => ({ ...q, page: 1, ...patch })) }
    const go = (delta) => { touched.current = true; setQuery((q) => ({ ...q, page: q.page + delta })) }
    const hasEmptyDesign = (ctx.childIds?.('empty') ?? []).length > 0
    // ?oferta=1 (links to an offers page) has no field of its own: a removable chip says the list only shows discounts.
    // The server cannot see the address filter, so the chip appears after hydration (an extra node would break it).
    // A collection set to offers only has no chip: that filter is part of its design, not of the address.
    const saleChip = hydrated && config.source === 'product' && query.onSale && props.onSale !== true && <button type="button" className="rdc-ctl rdc-chip" aria-pressed="true" onClick={() => set({ onSale: false })}>Solo ofertas ×</button>
    const toolbar = ((props.showSearch && config.search !== false) || props.showSort || wantsFacets || (config.source === 'product' && props.showStockFilter) || saleChip) && (
      <div role="group" aria-label="Buscar y filtrar" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 20 }}>
        {props.showSearch && config.search !== false && <form role="search" onSubmit={(e) => { e.preventDefault(); set({ search: draft.trim().slice(0, 100) }) }} style={{ display: 'flex', gap: 8, flex: '1 1 220px' }}>
          <input className="rdc-ctl" type="search" aria-label="Buscar" placeholder="Buscar…" value={draft} disabled={edit} onChange={(e) => setDraft(e.target.value)} style={{ flex: 1, minWidth: 0 }} />
          <button className="rdc-ctl" type="submit" disabled={edit}>Buscar</button>
        </form>}
        {props.showCategoryFilter && facets.categories?.length > 0 && <div role="group" aria-label="Categorías" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {[{ value: '', label: 'Todas' }, ...facets.categories].map((c) => <button key={c.value || 'all'} type="button" className="rdc-ctl rdc-chip" aria-pressed={query.category === c.value} disabled={edit} onClick={() => set({ category: c.value })}>{c.label}</button>)}
        </div>}
        {props.showBrandFilter && facets.brands?.length > 0 && <select className="rdc-ctl" aria-label="Marca" value={query.brand} disabled={edit} onChange={(e) => set({ brand: e.target.value })}>
          <option value="">Todas las marcas</option>{facets.brands.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
        </select>}
        {config.source === 'product' && props.showStockFilter && <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 14 }}>
          <input type="checkbox" checked={query.inStock} disabled={edit} onChange={(e) => set({ inStock: e.target.checked })} />Solo disponibles</label>}
        {saleChip}
        {props.showSort && config.sorts && <select className="rdc-ctl" aria-label="Ordenar" value={query.sort} disabled={edit} onChange={(e) => set({ sort: e.target.value })}>
          {config.sorts.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>}
      </div>
    )

    if (state.status === 'design') {
      return <section aria-label={`${config.label} (diseño)`} style={vars} className="rdc"><style>{GRID_CSS}</style>
        <p style={{ ...muted, marginBottom: 12 }}>{config.designNote}</p>
        <div style={grid}><div>{ctx.slot('card')}</div></div>
      </section>
    }
    if (edit) {
      // The card is designed once (with the selected real record); the other cells only show the grid rhythm.
      const ghosts = Math.max(0, Math.min(pageSize, clampInt(props.columns, 1, 6, 4)) - 1)
      return <section aria-label={config.label} style={vars} className="rdc"><style>{GRID_CSS}</style>
        {toolbar}
        <p style={{ ...muted, marginBottom: 12 }}>{state.status === 'loading' ? 'Cargando registros reales para la vista previa…' : state.status === 'error' ? 'No se pudieron cargar registros para la vista previa; se muestra el diseño.' : state.items.length ? `Vista previa con ${state.total} registro${state.total === 1 ? '' : 's'} real${state.total === 1 ? '' : 'es'}. La tarjeta se repite por cada uno al publicar.` : 'Sin registros que coincidan; en el sitio se mostrará el estado sin resultados.'}</p>
        <div style={grid}>
          <div style={{ minWidth: 0 }}><atlas.DataScopeContext.Provider value={previewScope}>{ctx.slot('card')}</atlas.DataScopeContext.Provider></div>
          {Array.from({ length: ghosts }, (_, i) => <div key={i} aria-hidden="true" style={{ minHeight: 160, border: '1px dashed var(--atlas-color-border, #cbd5e1)', borderRadius: 'var(--atlas-radius-lg, 16px)' }} />)}
        </div>
        <div style={{ marginTop: 16 }}><p style={{ ...muted, fontSize: 12 }}>Sin resultados (diseño opcional):</p>{ctx.slot('empty')}</div>
      </section>
    }
    return <section aria-label={config.label} aria-busy={state.status === 'loading'} style={vars} className="rdc"><style>{GRID_CSS}</style>
      <noscript><p>Activa JavaScript para consultar el contenido actualizado.</p></noscript>
      {toolbar}
      {state.status === 'error' && <div role="alert" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <p style={muted}>No se pudo cargar el contenido. Intenta de nuevo en un momento.</p>
        <button type="button" className="rdc-ctl" onClick={() => setAttempt((n) => n + 1)}>Reintentar</button>
      </div>}
      {state.status === 'loading' && <ul style={grid} aria-hidden="true">{Array.from({ length: Math.min(pageSize, clampInt(props.columns, 1, 6, 4) * 2) }, (_, i) => <li key={i} className="rdc-skel" style={{ minHeight: 260 }} />)}</ul>}
      {state.status === 'ready' && state.items.length === 0 && (hasEmptyDesign ? ctx.slot('empty') : <p role="status" style={muted}>{config.emptyText}</p>)}
      {state.status === 'ready' && state.items.length > 0 && <ul style={grid}>{state.items.map((item) => <Item key={item.id ?? item.slug} item={item} props={props} slot={ctx.slot('card')} />)}</ul>}
      {props.pagination !== false && state.status === 'ready' && pages > 1 && <nav aria-label="Paginación" style={{ display: 'flex', gap: 12, justifyContent: 'center', alignItems: 'center', marginTop: 24 }}>
        <button type="button" className="rdc-ctl" disabled={query.page <= 1} onClick={() => go(-1)}>Anterior</button>
        <span aria-current="page" style={{ fontSize: 14 }}>Página {query.page} de {pages}</span>
        <button type="button" className="rdc-ctl" disabled={query.page >= pages} onClick={() => go(1)}>Siguiente</button>
      </nav>}
    </section>
  }

  const starter = config.starterCardId && atlas.composedSections?.find((section) => section.id === config.starterCardId)
  return atlas.defineBlock({
    type: config.type,
    label: config.label,
    category: config.category,
    dataScope: config.source,
    slots: { card: {}, empty: {} },
    defaultSlots: starter ? { card: () => starter.build() } : undefined,
    defaultProps: { limit: 8, columns: 4, tabletColumns: 2, mobileColumns: 1, gap: 24, pagination: true, showSearch: false, showSort: false, showCategoryFilter: false, ...config.defaultProps },
    fields: {
      ...config.fields,
      limit: { type: 'number', label: 'Registros por página', min: 1, max: 48 },
      pagination: { type: 'toggle', label: 'Paginación' },
      ...(config.search === false ? {} : { showSearch: { type: 'toggle', label: 'Mostrar búsqueda' } }),
      ...(config.sorts ? { showSort: { type: 'toggle', label: 'Mostrar orden' } } : {}),
      ...(config.facets ? { showCategoryFilter: { type: 'toggle', label: 'Filtro por categoría' } } : {}),
      ignoreUrl: { type: 'toggle', label: 'Ignorar filtros de la dirección (?category=…)' },
      columns: { type: 'number', label: 'Columnas en escritorio', min: 1, max: 6 },
      tabletColumns: { type: 'number', label: 'Columnas en tableta', min: 1, max: 4 },
      mobileColumns: { type: 'number', label: 'Columnas en teléfono', min: 1, max: 2 },
      gap: { type: 'number', label: 'Separación (px)', min: 0, max: 96 },
    },
    groups: [...config.groups, { label: 'Dirección del navegador', fields: ['ignoreUrl'] }, { label: 'Distribución', fields: ['columns', 'tabletColumns', 'mobileColumns', 'gap'] }],
    render: (props) => <Collection {...props} />,
  })
}
