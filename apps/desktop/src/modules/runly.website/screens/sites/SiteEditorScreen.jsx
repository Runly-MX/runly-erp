import { resolveSiteTheme } from '../../../../website/siteTheme.js'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, AlertDescription, AlertTitle, Button, ErrorState, LoadingState } from '@runly/ui'
import { AlertTriangle } from 'lucide-react'
import { toast } from 'sonner'
import {
  AtlasWebBuilderEditor,
  ComponentRefBlock,
  pageFromComponent,
  sectionFromComponentPage,
  baseBlocks,
  defaultTheme,
  defineTheme,
  parsePage,
  serializePage,
} from '@raulbellosom/atlas-web-builder'
import '@raulbellosom/atlas-web-builder/styles'
import '../../../../website/runlySite.css'
import { useAuth } from '../../../../auth/AuthProvider.jsx'
import { getApiUrl } from '../../../../lib/runtimeConfig.js'
import { companyFetch } from '../../../../lib/companyFetch.js'
import { buildRunlyBlocks, buildRunlyTemplates, ecommerceRunlyBlocks } from '../../../../website/runlyBlocks/index.js'
import { usePrivateWebsiteAssets, markFileUrl } from '../../../../website/usePrivateWebsiteAssets.js'
import { draftType, SITE_TYPES } from '../../lib/websiteMode.js'
import { editableSections } from '../../lib/editableSections.js'
import { newIdempotencyKey } from '../../lib/websiteApi.js'
import { withBookingFields, withTicketingFields } from '../../lib/bookingBlockFields.js'
import { describeError, isRevisionConflict } from '../../lib/websiteErrors.js'
import { deriveEditorStatus } from '../../lib/siteState.js'
import { clearBackup, writeBackup } from '../../lib/localBackup.js'
import { editorPath, sitePath, slugify, standaloneEditorPath } from '../../lib/pageRoute.js'

import { describeCode } from '../../lib/websiteErrors.js'
import { useDomains, usePages, useSiteContext, useWebsiteCapabilities, useWebsiteScope, websiteKeys } from '../../hooks/useWebsite.js'
import { ConflictDialog } from '../../components/ConflictDialog.jsx'
import { EditorTopBar } from '../../components/EditorTopBar.jsx'
import { ErrorNotice } from '../../components/ErrorNotice.jsx'
import { PreviewDialog } from '../../components/PreviewDialog.jsx'
import { PublishSheet } from '../../components/PublishSheet.jsx'

function createAssetSource(token) {
  const apiUrl = getApiUrl()
  const authed = (path, options = {}) => companyFetch(`${apiUrl}${path}`, { ...options, headers: { Authorization: `Bearer ${token}`, ...(options.headers ?? {}) } })
  return {
    async list() {
      try {
        // Only PUBLIC images: their URLs are permanent (signed URLs expire).
        const res = await authed('/files?pageSize=100&visibility=PUBLIC&mime=image/')
        const files = ((await res.json()).data ?? []).filter((f) => f.mimeType?.startsWith('image/'))
        if (!files.length) return []
        const urlRes = await authed('/files/batch-signed-urls', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileIds: files.map((f) => f.id) }) })
        const urlMap = (await urlRes.json()).data ?? {}
        return files.filter((f) => urlMap[f.id]).map((f) => ({ id: f.id, name: f.originalName ?? f.id, kind: 'image', url: markFileUrl(f.id, urlMap[f.id]) }))
      } catch { return [] }
    },
    async upload(file) {
      const form = new FormData()
      form.append('file', file); form.append('visibility', 'PUBLIC'); form.append('moduleKey', 'runly.website')
      const res = await authed('/files/upload', { method: 'POST', body: form })
      if (!res.ok) throw new Error('Upload failed')
      const f = (await res.json()).data
      return { id: f.id, name: f.originalName ?? f.id, kind: 'image', url: markFileUrl(f.id, f.url ?? "") }
    },
    async remove(id) { await authed(`/files/${id}`, { method: 'DELETE' }) },
  }
}

// Resolve private URLs only for the canvas. Keep stable file references in each stored definition.
function mapDefinitions(definitions, mapPage) {
  return Object.fromEntries(Object.entries(definitions).map(([id, def]) => [
    id, { ...def, section: sectionFromComponentPage(mapPage(pageFromComponent(id, def))) },
  ]))
}

function blankPage(page) {
  return emptyWebsitePage(page)
}

function toInitialPage(document, pageMeta) {
  if (document && typeof document === 'object' && Object.keys(document).length === 0) return blankPage(pageMeta)
  try { return parsePage(JSON.stringify(document)) } catch { return null }
}

// Admin-only editor route (design 15.1). The builder owns its canvas, undo/redo
// and its own "Guardar borrador"/"Publicar" buttons; we only provide the
// callbacks it exposes. Saves are revisioned (PUT .../draft + expectedRevision).
export default function SiteEditorScreen({ siteId, pageId, standalone = false }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { session } = useAuth()
  const token = session?.access_token
  const { api, companyId, ready } = useWebsiteScope()
  const caps = useWebsiteCapabilities(siteId)
  const { site, release, state } = useSiteContext(siteId)
  const pages = usePages(siteId)
  const domains = useDomains(siteId)
  // The SEO panel previews and canonical URLs use the site's live hostname when it has one.
  const liveHost = (domains.data ?? []).find((domain) => domain.state === 'assigned' && domain.ready)?.hostname
  const seoContext = useMemo(() => ({
    site: { name: site.data?.name, settings: { defaultSeo: site.data?.seoDefaults ?? {} } },
    baseUrl: liveHost ? `https://${liveHost}` : '',
  }), [site.data?.name, site.data?.seoDefaults, liveHost])
  const pageMeta = (pages.data ?? []).find((page) => page.id === pageId) ?? null

  const draftQuery = useQuery({
    queryKey: websiteKeys.draft(companyId, siteId, pageId),
    queryFn: async ({ signal }) => (await api.getDraft(siteId, pageId, { signal })).data,
    enabled: ready,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: (count, error) => error?.status >= 500 && count < 2,
  })
  const themeQuery = useQuery({
    queryKey: ['website', companyId, 'site', siteId, 'theme'],
    queryFn: async ({ signal }) => (await api.getTheme(siteId, { signal })).data,
    enabled: ready,
    staleTime: 60_000,
  })

  const revisionRef = useRef(null)
  const pendingRef = useRef(null)
  const [saveState, setSaveState] = useState('idle')
  const [savedAt, setSavedAt] = useState(null)
  const [saveError, setSaveError] = useState(null)
  const [conflict, setConflict] = useState(false)
  const [conflictBusy, setConflictBusy] = useState(false)
  const [conflictError, setConflictError] = useState('')
  const [editorKey, setEditorKey] = useState(0)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [publishOpen, setPublishOpen] = useState(false)

  const draft = draftQuery.data
  useEffect(() => {
    if (draft && revisionRef.current === null) revisionRef.current = draft.revision
  }, [draft])

  // Private site images (file:<id>: Marketplace templates, Studio → Website) are shown from
  // authorized bytes while editing and stored again as file:<id>.
  const siteType = draftType(site.data)
  const catalogAllowed = siteType === 'ecommerce' && Boolean(caps.sections?.catalog?.allowed)
  // Editor-only data for dynamic blocks: real authorized records of THIS site (W5 preview). The server checks every read.
  const editorResources = useMemo(() => ({
    ...(catalogAllowed && {
      // Only products marked visible on the web (published) can render publicly.
      products: async ({ categoryId, limit }) => {
        try {
          const response = await api.listCatalogProducts(siteId, { published: 'true', limit: limit ?? 20, ...(categoryId && { categoryId }) })
          return (response.data ?? []).filter(product => product.includedInSite)
        } catch { return [] }
      },
      catalogPreview: {
        list: (options = {}) => api.catalogPreview(siteId, Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined && v !== ''))),
        product: (slug) => api.catalogPreviewProduct(siteId, slug),
      },
    }),
    blogPreview: {
      list: (options = {}) => api.blogPreview(siteId, Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined && v !== ''))),
      post: (slug) => api.blogPreviewPost(siteId, slug),
    },
  }), [api, siteId, catalogAllowed])
  const privateBlocks = useMemo(() => [
    ...baseBlocks, ComponentRefBlock, ...buildRunlyBlocks(siteType),
    // Old content remains visible and removable after switching types.
    ...(siteType === 'ecommerce' ? [] : ecommerceRunlyBlocks.map(block => ({ ...block, hidden: true }))),
  ], [siteType])
  const privateAssets = usePrivateWebsiteAssets({ token, siteId, blocks: privateBlocks, document: draft?.document })
  const componentKey = useMemo(() => [...websiteKeys.site(companyId, siteId), 'components'], [companyId, siteId])
  const componentQuery = useQuery({
    queryKey: componentKey,
    queryFn: async ({ signal }) => (await api.getComponents(siteId, { signal })).data,
    enabled: ready && Boolean(siteId),
    refetchOnWindowFocus: false,
    retry: false,
  })
  const { toView, toStored } = privateAssets
  const syncedComponents = useMemo(() => {
    const snapshot = componentQuery.data
    if (!snapshot || privateAssets.query.isPending) return undefined
    return {
      definitions: mapDefinitions(snapshot.components ?? {}, toView),
      async save(next) {
        if (!caps.siteEdit.allowed) throw new Error('Necesitas permiso para editar el sitio y guardar componentes.')
        try {
          const body = { components: mapDefinitions(next, toStored), expectedRevision: snapshot.draftRevision }
          const saved = await api.saveComponents(siteId, body, newIdempotencyKey())
          queryClient.setQueryData(componentKey, saved.data)
          queryClient.invalidateQueries({ queryKey: websiteKeys.site(companyId, siteId), exact: true })
          queryClient.invalidateQueries({ queryKey: [...websiteKeys.site(companyId, siteId), 'state'] })
        } catch (error) {
          if (error.code === 'component_in_use') throw new Error('Desvincula el componente de las páginas que todavía lo utilizan.')
          if (isRevisionConflict(error)) throw new Error('Cambió el borrador del sitio. Conserva tus cambios y vuelve a abrir el editor.')
          throw error
        }
      },
    }
  }, [componentQuery.data, privateAssets.query.isPending, toView, toStored, caps.siteEdit.allowed, api, siteId, companyId, queryClient, componentKey])
  // "Mis diseños": independent copies saved per site. Private images travel as file:<id> like page drafts.
  const compositions = useMemo(() => {
    const mapFragment = (fragment, mapPage) => {
      const page = mapPage({ schemaVersion: 1, regions: { main: { children: fragment.rootIds } }, blocks: fragment.blocks })
      return { rootIds: fragment.rootIds, blocks: page.blocks }
    }
    const conflict = error => {
      if (isRevisionConflict(error)) throw new Error('El diseño cambió en otra sesión. Actualiza la lista.')
      throw error
    }
    return {
      list: async () => (await api.listCompositions(siteId)).data,
      get: async id => {
        const item = (await api.getComposition(siteId, id)).data
        return { ...item, fragment: mapFragment(item.fragment, toView) }
      },
      ...(caps.pagesUpdate.allowed && {
        save: async ({ id, expectedRevision, name, kind = 'section', fragment }) => {
          const body = { name, kind, fragment: mapFragment(fragment, toStored) }
          return (await (id ? api.replaceComposition(siteId, id, { ...body, expectedRevision }) : api.createComposition(siteId, body)).catch(conflict)).data
        },
        rename: async (id, name, expectedRevision) => (await api.renameComposition(siteId, id, { name, expectedRevision }).catch(conflict)).data,
        duplicate: async id => (await api.duplicateComposition(siteId, id)).data,
        remove: async (id, revision) => { await api.removeComposition(siteId, id, revision).catch(conflict) },
      }),
    }
  }, [api, siteId, toView, toStored, caps.pagesUpdate.allowed])
  const initialPage = useMemo(
    () => (draft && !privateAssets.query.isPending ? (page => (page ? privateAssets.toView(page) : page))(toInitialPage(draft.document, pageMeta)) : null),
    // editorKey remounts with fresh server content after "discard".
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [draft, editorKey, privateAssets.query.isPending],
  )
  const headingWeight = useMemo(() => resolveSiteTheme({ baseTokens: defaultTheme.tokens, siteTheme: themeQuery.data }).headingWeight, [themeQuery.data])
  const theme = useMemo(() => {
    if (!themeQuery.data?.tokens) return defaultTheme
    return defineTheme({ ...defaultTheme, id: 'site-theme', name: 'Tema del sitio', tokens: resolveSiteTheme({ baseTokens: defaultTheme.tokens, siteTheme: themeQuery.data }).tokens })
  }, [themeQuery.data])
  const formsQuery = useQuery({
    queryKey: ['website', companyId, 'site', siteId, 'forms'],
    queryFn: async ({ signal }) => (await api.listForms(siteId, { signal })).data,
    enabled: ready,
  })
  // Live booking pages for the Reservaciones block (empty without access: the block keeps its saved value).
  const bookingPagesQuery = useQuery({
    queryKey: ['website', companyId, 'booking-pages'],
    queryFn: async ({ signal }) => {
      const res = await companyFetch(`${getApiUrl()}/bookings/pages/published`, { headers: { Authorization: `Bearer ${token}` }, signal })
      return res.ok ? (await res.json()).data ?? [] : []
    },
    enabled: ready && Boolean(token),
    staleTime: 60_000,
  })
  // Published events for the Boletos block (same rule: a saved reference stays visible).
  const ticketEventsQuery = useQuery({
    queryKey: ['website', companyId, 'ticket-events'],
    queryFn: async ({ signal }) => {
      const res = await companyFetch(`${getApiUrl()}/ticketing/events-published`, { headers: { Authorization: `Bearer ${token}` }, signal })
      return res.ok ? (await res.json()).data ?? [] : []
    },
    enabled: ready && Boolean(token),
    staleTime: 60_000,
  })
  const blocks = useMemo(() => privateBlocks.map((block) => {
    if (block.type === 'BookingPortalBlock') return withBookingFields(block, bookingPagesQuery.data, Object.values(draft?.document?.blocks ?? {}))
    if (block.type === 'TicketingEventBlock') return withTicketingFields(block, ticketEventsQuery.data, Object.values(draft?.document?.blocks ?? {}))
    if (block.type !== 'ContactFormBlock') return block
    const forms = formsQuery.data ?? []
    const options = forms.map((form) => ({ value: form.id, label: `${form.name} (${form.publishability?.state ?? 'pendiente'})` }))
    for (const saved of Object.values(draft?.document?.blocks ?? {})) {
      const id = saved.type === 'ContactFormBlock' && saved.props?.formId
      if (id && !options.some((option) => option.value === id)) options.push({ value: id, label: 'Referencia no disponible' })
    }
    return { ...block, fields: { ...block.fields, formId: { type: 'select', label: 'Formulario del sitio', allowEmpty: true, options } } }
  }), [privateBlocks, formsQuery.data, bookingPagesQuery.data, ticketEventsQuery.data, draft])
  const templates = useMemo(() => {
    const paths = (pages.data ?? []).filter(p => p.visibility === 'public' && p.id !== pageId).map(p => p.routePath)
    return [...editableSections(siteType, paths), ...buildRunlyTemplates(siteType)]
  }, [siteType, pages.data, pageId])
  const assets = useMemo(() => createAssetSource(token), [token])

  const status = deriveEditorStatus({ saveState, savedAt, siteState: state })

  const refreshSiteQueries = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: websiteKeys.all(companyId), predicate: (query) => query.queryKey[4] !== 'draft' })
    queryClient.invalidateQueries({ queryKey: websiteKeys.sites(companyId) })
    queryClient.invalidateQueries({ queryKey: websiteKeys.pages(companyId, siteId) })
  }, [queryClient, companyId, siteId])

  const persist = useCallback(async (page, expectedRevision) => {
    const document = privateAssets.toStored(JSON.parse(serializePage(page)))
    const saved = (await api.saveDraft(siteId, pageId, { document, expectedRevision }, newIdempotencyKey())).data
    revisionRef.current = saved.revision
    return { saved, document }
  }, [api, siteId, pageId, privateAssets])

  // Builder callback. The page object is the only source of the user's edits,
  // so it is kept in memory + a per-tab backup until the save is confirmed.
  const handleSave = useCallback(async (page) => {
    if (!caps.pagesUpdate.allowed || !ready) return false
    setSaveState('saving'); setSaveError(null)
    pendingRef.current = page
    try {
      writeBackup(companyId, siteId, pageId, { page: privateAssets.toStored(page) })
      await persist(page, revisionRef.current)
      pendingRef.current = null
      clearBackup(companyId, siteId, pageId)
      setSaveState('saved'); setSavedAt(Date.now())
      refreshSiteQueries()
      return true
    } catch (error) {
      if (isRevisionConflict(error)) { setSaveState('conflict'); setConflict(true) }
      else { setSaveState(error?.code === 'network' ? 'offline' : 'error'); setSaveError(error) }
      return false
    }
  }, [caps.pagesUpdate.allowed, ready, companyId, siteId, pageId, persist, refreshSiteQueries, privateAssets])

  async function resolveConflict(kind) {
    setConflictBusy(true); setConflictError('')
    try {
      const page = pendingRef.current
      if (kind === 'copy') {
        const document = privateAssets.toStored(JSON.parse(serializePage(page)))
        const baseSlug = slugify(pageMeta?.slug ?? 'pagina') || 'pagina'
        const suffix = Math.random().toString(36).slice(2, 6)
        const slug = `${baseSlug}-copia-${suffix}`
        const created = (await api.createPage(siteId, { title: `${pageMeta?.title ?? 'Página'} (mi versión)`, slug, routePath: `/${slug}`, pageType: 'page', visibility: 'private' }, newIdempotencyKey())).data
        await api.saveDraft(siteId, created.id, { document, expectedRevision: created.revision ?? 0 }, newIdempotencyKey())
        clearBackup(companyId, siteId, pageId)
        refreshSiteQueries()
        toast.success('Tu versión se guardó como una página nueva (privada).')
        navigate(standalone ? standaloneEditorPath(siteId, created.id) : editorPath(siteId, created.id))
        return
      }
      if (kind === 'discard') {
        clearBackup(companyId, siteId, pageId); pendingRef.current = null
        revisionRef.current = null
        await queryClient.invalidateQueries({ queryKey: websiteKeys.draft(companyId, siteId, pageId) })
        await draftQuery.refetch()
        setEditorKey((value) => value + 1); setConflict(false); setSaveState('idle')
        return
      }
      if (kind === 'overwrite') {
        const latest = (await api.getDraft(siteId, pageId)).data
        await persist(page, latest.revision)
        clearBackup(companyId, siteId, pageId); pendingRef.current = null
        setConflict(false); setSaveState('saved'); setSavedAt(Date.now()); refreshSiteQueries()
      }
    } catch (error) {
      setConflictError(describeError(error).message)
    } finally {
      setConflictBusy(false)
    }
  }

  // The builder keeps canvas links from navigating and reports them here. Offer to open the linked page in the
  // editor instead of jumping (the builder does not warn about unsaved edits).
  const handleLinkClick = (href) => {
    if (!href.startsWith('/')) return
    const path = href.split(/[?#]/)[0].replace(/\/+$/, '') || '/'
    const target = (pages.data ?? []).find((page) => ((page.routePath ?? '').replace(/\/+$/, '') || '/') === path)
    if (!target || target.id === pageId) return
    toast(`Enlace a "${target.title}"`, {
      id: 'website-editor-link',
      description: 'Guarda el borrador antes de cambiar de página.',
      action: { label: 'Abrir página', onClick: () => navigate(standalone ? standaloneEditorPath(siteId, target.id) : editorPath(siteId, target.id)) },
    })
  }

  const back = () => navigate(sitePath(siteId, 'pages'))
  const loadError = draftQuery.error ?? site.error
  const draftIssues = draft?.issues ?? []
  const emptyDraft = draft?.document && Object.keys(draft.document).length === 0
  const schemaBlocked = !emptyDraft && (draftIssues.includes('schema_unsupported') || (draft && !initialPage))
  const incompatibleDraft = siteType !== 'ecommerce' && saveState === 'idle'
    && Object.values(draft?.document?.blocks ?? {}).some(row => ecommerceRunlyBlocks.some(block => block.type === row?.type))
  const canEdit = caps.pagesUpdate.allowed

  let body
  if (loadError) {
    body = <div className="p-6"><ErrorState title={describeError(loadError).title} description={describeError(loadError).message} onRetry={() => draftQuery.refetch()} /></div>
  } else if (privateAssets.query.isError) {
    body = <div className="p-6"><ErrorState title="No se pudieron cargar las imágenes privadas" description="Vuelve a abrir el editor." onRetry={() => privateAssets.query.refetch()} /></div>
  } else if (componentQuery.isError && !componentQuery.data) {
    body = <ErrorState title="No se pudieron cargar los componentes" description="Reintenta para abrir la página con sus componentes guardados." onRetry={() => componentQuery.refetch()} />
  } else if (!draft || site.isPending || privateAssets.query.isPending || componentQuery.isPending) {
    body = <LoadingState variant="page" message="Cargando editor…" />
  } else if (schemaBlocked) {
    body = <div className="p-6"><ErrorNotice error={{ code: 'schema_unsupported', status: 422 }} /></div>
  } else if(!canEdit){
    body=<ErrorState title="Solo lectura" description="No tienes permiso para editar esta página. Consulta su vista previa autorizada." />
  } else {
    body = (
      <>
        {!canEdit && (
          <Alert variant="warning" className="m-3 w-auto" role="alert">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <div><AlertTitle>Solo lectura</AlertTitle><AlertDescription>No tienes permiso para guardar cambios en esta página. Puedes mirarla, pero el editor no guardará.</AlertDescription></div>
          </Alert>
        )}
        {['unknown_block_type', 'component_unresolved'].filter((code) => draftIssues.includes(code)).map((code) => (
          <Alert key={code} variant="warning" className="m-3 w-auto" role="status">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <div><AlertTitle>{describeCode(code).title}</AlertTitle><AlertDescription>{describeCode(code).message}</AlertDescription></div>
          </Alert>
        ))}
        {incompatibleDraft && (
          <Alert variant="warning" className="m-3 w-auto" role="status">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <div>
              <AlertTitle>El borrador contiene bloques de tienda</AlertTitle>
              <AlertDescription>{describeCode('store_block_requires_ecommerce').message}</AlertDescription>
            </div>
          </Alert>
        )}
        {saveError && <div className="m-3"><ErrorNotice error={saveError} /></div>}
        <div className="relative min-h-0 flex-1" data-runly-heading-weight={headingWeight ?? undefined} style={headingWeight ? { '--runly-heading-weight': headingWeight } : undefined}>
          <AtlasWebBuilderEditor
            key={editorKey}
            blocks={blocks}
            syncedComponents={syncedComponents}
            compositions={compositions}
            clipboardScope={siteId}
            templates={templates}
            initialPage={initialPage}
            theme={theme}
            assets={assets}
            brandName={site.data?.draftIdentity?.name ?? site.data?.name ?? 'Sitio'}
            seo={seoContext}
            onSaveDraft={handleSave}
            onLinkClick={handleLinkClick}
            resources={editorResources}
          />
        </div>
      </>
    )
  }

  const publicPageIds = (pages.data ?? []).filter((page) => page.visibility === 'public').map((page) => page.id)
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 flex flex-col bg-[hsl(var(--background))]" style={{ top: standalone ? 0 : 'calc(var(--topbar-height, 3.5rem) + var(--sat, 0px))' }} data-testid="website-editor">
      <EditorTopBar
        title={pageMeta?.title ?? 'Página'}
        siteName={site.data?.name ?? ''}
        status={status}
        caps={caps}
        saveState={saveState}
        onBack={back}
        onOpenFull={standalone ? undefined : () => window.open(standaloneEditorPath(siteId, pageId), '_blank', 'noopener')}
        onPreview={() => setPreviewOpen(true)}
        onPublish={() => setPublishOpen(true)}
        readOnlyReason={canEdit ? '' : 'Solo lectura'}
      />
      {saveState === 'idle' && draft && canEdit && (
        <p className="px-4 py-1 text-xs text-[hsl(var(--muted-foreground))]">
          <strong>{SITE_TYPES.find(item => item.value === siteType)?.label ?? 'Sitio web'} · Borrador</strong>
          {' '}Guarda antes de salir. En Plantillas puedes insertar secciones editables y ajustar cada elemento.
        </p>
      )}
      <div className="flex min-h-0 flex-1 flex-col">{body}</div>
      <ConflictDialog
        open={conflict}
        busy={conflictBusy}
        error={conflictError}
        onKeepEditing={() => { setConflict(false); setSaveState('idle') }}
        onSaveAsCopy={() => resolveConflict('copy')}
        onDiscard={() => resolveConflict('discard')}
        onOverwrite={() => resolveConflict('overwrite')}
      />
      <PreviewDialog open={previewOpen} onOpenChange={setPreviewOpen} siteId={siteId} draftPageIds={publicPageIds} title="Vista previa del borrador guardado" />
      <PublishSheet
        open={publishOpen}
        onOpenChange={setPublishOpen}
        site={site.data}
        pages={pages.data ?? []}
        activeRelease={release.data ?? null}
      />
    </div>
  )
}
import { emptyWebsitePage } from '../../../../../../shared/website/empty-page.js'
