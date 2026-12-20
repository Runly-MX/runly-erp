// Visual blog (W5): automatic index and article template on the same binding and collection engine as the catalog.
// Data comes from the active release (articles are sealed when the site is published); the editor previews the site's
// own articles through the authenticated host resource `blogPreview`. The article body is the post's own sealed document.
import { useContext, useEffect, useMemo, useState } from 'react'
import * as atlas from '@raulbellosom/atlas-web-builder'
import { readAtlasConfig } from './catalogPublicClient.js'
import { postScope } from './dataScopes.js'
import { createCollectionBlock } from './collectionEngine.jsx'

const enabled = Boolean(atlas.DataScopeContext && atlas.useScopePreview)
const muted = { margin: 0, font: '14px var(--atlas-font-sans, system-ui)', color: 'var(--atlas-color-muted, #64748b)' }

async function publicBlog(path, params = {}) {
  const cfg = readAtlasConfig()
  if (!cfg?.apiUrl) throw new Error('config-missing')
  const query = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''))
  const res = await fetch(`${cfg.apiUrl}/public/website/blog${path}${query.size ? `?${query}` : ''}`, { credentials: 'same-origin' })
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status })
  return res.json()
}

export const PostCollectionBlock = !enabled ? null : createCollectionBlock({
  type: 'PostCollectionBlock',
  label: 'Índice de blog personalizable',
  category: 'atlas',
  source: 'post',
  starterCardId: 'atlas-composed-post-card',
  defaultProps: { limit: 6, columns: 3, tabletColumns: 2, category: '', detailHref: '' },
  fields: {
    category: { type: 'text', label: 'Slug de categoría (opcional)' },
    detailHref: { type: 'link', label: 'Plantilla de artículo (vacío: página propia de cada artículo)' },
  },
  groups: [{ label: 'Contenido', fields: ['category', 'limit', 'detailHref'] }, { label: 'Búsqueda y filtros', fields: ['showCategoryFilter', 'pagination'] }],
  load: async ({ props, query, ctx, edit }) => {
    const params = { category: query.category || props.category || undefined, limit: props.limit, offset: (query.page - 1) * props.limit }
    if (edit) {
      const preview = ctx?.resources?.blogPreview
      if (typeof preview?.list !== 'function') return null
      const json = await preview.list(params)
      return { items: json?.data ?? [], total: json?.total ?? 0 }
    }
    const json = await publicBlog('', params)
    return { items: json?.data ?? [], total: json?.total ?? 0 }
  },
  facets: async ({ edit, ctx }) => {
    const json = edit ? await ctx?.resources?.blogPreview?.list?.({ limit: 1 }) : await publicBlog('', { limit: 1 })
    return { categories: (json?.categories ?? []).map((c) => ({ value: c.slug, label: c.name })) }
  },
  toScope: (post, { props }) => postScope(post, { detailHref: props.detailHref }),
  itemLabel: (post) => post.title,
  search: false,
  designNote: 'Vista de diseño: en el sitio publicado esta tarjeta se repite por cada artículo publicado.',
  emptyText: 'Todavía no hay artículos publicados.',
})

function PostDetailTemplate({ ctx, backHref = '/blog' }) {
  const edit = ctx?.mode === 'edit'
  const live = !edit && Boolean(readAtlasConfig()?.apiUrl)
  const [list, setList] = useState([])
  const [state, setState] = useState({ status: live || edit ? 'loading' : 'design', post: null })
  const preview = atlas.useScopePreview(ctx, list, { label: (p) => p.title })
  useEffect(() => {
    if (!edit) return undefined
    const source = ctx?.resources?.blogPreview
    if (typeof source?.list !== 'function') { setState({ status: 'design', post: null }); return undefined }
    let cancelled = false
    source.list({ limit: 12 }).then((json) => { if (!cancelled) { setList(json?.data ?? []); if (!(json?.data ?? []).length) setState({ status: 'missing', post: null }) } }).catch(() => { if (!cancelled) setState({ status: 'error', post: null }) })
    return () => { cancelled = true }
  }, [edit]) // eslint-disable-line react-hooks/exhaustive-deps
  const slug = edit ? (preview.item?.slug ?? '') : (typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('a') ?? '')
  useEffect(() => {
    if (!slug) { if (live) setState({ status: 'missing', post: null }); return undefined }
    let cancelled = false
    const request = edit ? ctx.resources.blogPreview.post(slug) : publicBlog(`/${encodeURIComponent(slug)}`)
    request.then((json) => { if (!cancelled) setState({ status: json?.data ? 'ready' : 'missing', post: json?.data ?? null }) })
      .catch(() => { if (!cancelled) setState({ status: live ? 'missing' : 'error', post: null }) })
    return () => { cancelled = true }
  }, [slug, live, edit]) // eslint-disable-line react-hooks/exhaustive-deps
  const scope = useMemo(() => (state.post ? { ...postScope(state.post), controls: { document: state.post.document ?? null } } : null), [state.post])
  if (state.status === 'design') return <div><p style={{ ...muted, marginBottom: 8 }}>Vista de diseño: en el sitio esta plantilla muestra el artículo indicado en la dirección (?a=).</p>{ctx.slot('layout')}</div>
  if (!state.post) {
    if (state.status === 'loading') return <section aria-busy="true" style={{ padding: 24 }}><div className="rdc-skel" style={{ minHeight: 320, borderRadius: 16, background: 'rgba(148,163,184,.18)' }} /></section>
    if (edit) return <div><p style={{ ...muted, marginBottom: 8 }}>{state.status === 'error' ? 'No se pudieron cargar artículos para la vista previa.' : 'Sin artículos en este sitio para la vista previa.'}</p>{ctx.slot('layout')}</div>
    return <section style={{ padding: '64px 24px', textAlign: 'center' }}>
      <h1 style={{ margin: 0, font: '700 30px var(--atlas-font-sans, system-ui)' }}>Artículo no disponible</h1>
      <p style={{ ...muted, margin: '12px 0 20px' }}>Puede que ya no esté publicado.</p>
      <a href={/^\/(?!\/)/.test(backHref) ? backHref : '/'} style={{ fontWeight: 600 }}>Ver todos los artículos</a>
    </section>
  }
  return <atlas.DataScopeContext.Provider value={scope}>
    {edit && <p style={{ ...muted, marginBottom: 8 }}>Vista previa con «{state.post.title}».</p>}
    {ctx.slot('layout')}
  </atlas.DataScopeContext.Provider>
}

// The sealed document of the article, rendered with the site's own registry and theme (no HTML strings).
function PostBody({ ctx }) {
  const controls = useContext(atlas.DataScopeContext)?.controls
  const doc = controls?.document
  if (!doc) return <p data-atlas-block={ctx?.blockId} style={muted}>Cuerpo del artículo (el contenido que escribiste en el artículo).</p>
  return <div data-atlas-block={ctx?.blockId} className="rw-post-body"><atlas.DataScopeContext.Provider value={null}><atlas.AtlasWebRenderer page={doc} /></atlas.DataScopeContext.Provider></div>
}

function starterArticle() {
  const blocks = {}
  const node = (type, props, children = []) => { const id = `s${Object.keys(blocks).length}`; blocks[id] = { id, type, props, children: children.length ? { children } : {} }; return id }
  const text = (value, props) => node('TextElementBlock', { text: value, tag: 'p', widthMode: 'fill', ...props })
  const post = (field, extra = {}) => ({ _bind: { source: 'post', field, ...extra } })
  const root = node('BoxBlock', { widthMode: 'fill', layout: 'column', mobileLayout: 'column', gap: 20, fullBleed: true, containerPreset: 'md', paddingTop: 56, paddingBottom: 72, paddingLeft: 24, paddingRight: 24, mobilePaddingLeft: 16, mobilePaddingRight: 16 }, [
    node('LinkElementBlock', { label: '← Todos los artículos', href: '/blog', fontWeight: '600' }),
    node('BoxBlock', { widthMode: 'fill', layout: 'row', mobileLayout: 'row', gap: 12, wrap: 'wrap' }, [
      text('Categoría', { widthMode: 'auto', fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 1.4, textColor: '#b45309', ...post('category') }),
      text('Fecha', { widthMode: 'auto', fontSize: 12, textColor: '#64748b', ...post('date', { format: 'date-long' }) })]),
    text('Título del artículo', { tag: 'h1', fontSize: 44, tabletFontSize: 38, mobileFontSize: 30, fontWeight: '700', lineHeight: 1.12, ...post('title') }),
    text('Resumen del artículo.', { fontSize: 19, lineHeight: 1.6, textColor: '#475569', ...post('excerpt') }),
    node('ImageElementBlock', { src: '', alt: 'Imagen destacada', widthMode: 'fill', fit: 'cover', aspectRatio: '1.777778', cornerRadius: 20, ...post('image') }),
    node('PostBodyBlock', {}),
  ])
  return { rootIds: [root], blocks }
}

export const PostDetailTemplateBlock = !enabled ? null : atlas.defineBlock({
  type: 'PostDetailTemplateBlock',
  label: 'Plantilla de artículo',
  category: 'atlas',
  dataScope: 'post',
  slots: { layout: {} },
  defaultSlots: { layout: () => starterArticle() },
  defaultProps: { backHref: '/blog' },
  fields: { backHref: { type: 'link', label: 'Índice del blog (artículo no disponible)' } },
  groups: [{ label: 'Contenido', fields: ['backHref'] }],
  render: (props) => <PostDetailTemplate {...props} />,
})

export const PostBodyBlock = !enabled ? null : atlas.defineBlock({
  type: 'PostBodyBlock', label: 'Cuerpo del artículo', category: 'atlas', defaultProps: {}, fields: {}, groups: [],
  render: (props) => <PostBody {...props} />,
})

export const postBlocks = [PostCollectionBlock, PostDetailTemplateBlock, PostBodyBlock].filter(Boolean)
