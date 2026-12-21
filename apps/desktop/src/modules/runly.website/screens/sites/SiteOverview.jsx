import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Alert, AlertDescription, AlertTitle, Button, EmptyState, StatusPill } from '@runly/ui'
import { AlertTriangle, ExternalLink, FileText, Globe } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { draftType } from '../../lib/websiteMode.js'
import { describeSite } from '../../lib/siteModel.js'
import { editorPath, sitePath } from '../../lib/pageRoute.js'
import { useDomains, useWebsiteScope, websiteKeys } from '../../hooks/useWebsite.js'
import { useFormsCount, useReadiness, useSiteGrowth, useSiteSales } from '../../hooks/useSiteDashboard.js'
import { SiteSectionHeader } from '../../components/SiteSectionHeader.jsx'
import { SitePanel } from '../../components/SitePanel.jsx'
import { SiteReadiness } from '../../components/dashboard/SiteReadiness.jsx'
import { SiteTraffic } from '../../components/dashboard/SiteTraffic.jsx'
import { SiteSales } from '../../components/dashboard/SiteSales.jsx'

const GROWTH_PATH = '/app/m/runly.growth'

function formatDate(value) {
  if (!value) return ''
  try { return new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) } catch { return '' }
}

function ContentList({ pages, siteId, caps }) {
  const navigate = useNavigate()
  const recent = [...pages].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, 5)
  return (
    <SitePanel id="recent-title" title="Contenido reciente" description="Las páginas que editaste últimamente."
      action={<Button size="sm" variant="ghost" onClick={() => navigate(sitePath(siteId, 'pages'))}>Ver todas</Button>}>
      {recent.length === 0 ? (
        <EmptyState icon={FileText} title="Todavía no hay páginas" description="Crea la primera página desde Páginas, con una plantilla o en blanco." action={caps.pagesCreate?.allowed ? { label: 'Ir a Páginas', onClick: () => navigate(sitePath(siteId, 'pages')) } : undefined} />
      ) : (
        <ul className="divide-y divide-[hsl(var(--border))]">
          {recent.map((page) => (
            <li key={page.id}>
              <button type="button" onClick={() => navigate(editorPath(siteId, page.id))} className="flex w-full min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-md px-1 py-2.5 text-left hover:bg-[hsl(var(--muted))]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]">
                <span className="min-w-0"><span className="block break-words text-sm font-medium">{page.title}</span><span className="block break-all text-xs text-[hsl(var(--muted-foreground))]">{page.routePath}</span></span>
                <span className="text-xs text-[hsl(var(--muted-foreground))]">{formatDate(page.updatedAt)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </SitePanel>
  )
}

function PublicationPanel({ site, release, state, domains, siteId }) {
  const navigate = useNavigate()
  const info = describeSite(site, release)
  const live = (domains.data ?? []).find((domain) => domain.ready)
  const rows = [
    ['Fuente publicada', info.publicationLabel],
    ['Versión actual', release ? formatDate(release.createdAt) : site.activeReleaseId ? '—' : 'Sin publicar'],
    ['Publicaciones', String(site.publicationRevision ?? 0)],
    ['Dirección', live ? live.hostname : (domains.data ?? [])[0]?.hostname ? `${domains.data[0].hostname} (pendiente)` : 'Sin dirección pública'],
  ]
  return (
    <SitePanel id="publication-title" title="Publicación" action={<Button size="sm" variant="ghost" onClick={() => navigate(sitePath(siteId, 'publishing'))}>Historial</Button>}>
      <dl className="space-y-2.5 text-sm">
        {rows.map(([label, value]) => <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-4"><dt className="text-[hsl(var(--muted-foreground))]">{label}</dt><dd className="min-w-0 break-all text-right font-medium">{value}</dd></div>)}
      </dl>
      {state.hasPending === true && (
        <Alert variant="warning" className="mt-4" role="status">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          <div><AlertTitle>Hay cambios sin publicar</AlertTitle><AlertDescription>Los visitantes siguen viendo la versión publicada.</AlertDescription></div>
        </Alert>
      )}
    </SitePanel>
  )
}

export default function SiteOverview({ site, siteId, state, release, caps, pages, resolved }) {
  const navigate = useNavigate()
  const domains = useDomains(siteId)
  const [days, setDays] = useState(30)
  const published = Boolean(site.activeReleaseId)
  const pageList = pages.data ?? []
  const publicPages = pageList.filter((page) => page.visibility === 'public')
  const growth = useSiteGrowth(siteId, days)
  const readiness = useReadiness(siteId, { enabled: !published && publicPages.length > 0 && caps.publish.allowed, pageIds: publicPages.map((page) => page.id) })
  const forms = useFormsCount(siteId, !published && Boolean(caps.formsRead?.allowed))
  const { api, companyId, ready } = useWebsiteScope()
  const store = draftType(site) === 'ecommerce' && resolved?.catalog?.status === 'available'
  const products = useQuery({
    queryKey: [...websiteKeys.site(companyId, siteId), 'catalog-count'],
    queryFn: async ({ signal }) => (await api.listCatalogProducts(siteId, { pageSize: 1 }, { signal })),
    enabled: ready && !published && store,
    staleTime: 30_000,
    retry: false,
  })
  const hasDomain = (domains.data ?? []).length > 0
  const sales = useSiteSales(siteId, days, published && store)

  const items = [
    { id: 'pages', label: 'Páginas públicas', hint: publicPages.length ? `${publicPages.length} lista${publicPages.length === 1 ? '' : 's'} para publicar.` : 'Crea al menos una página pública.', done: publicPages.length > 0, cta: 'Ir a Páginas', action: () => navigate(sitePath(siteId, 'pages')) },
    { id: 'review', label: 'Revisión de publicación', hint: 'La valida el servidor antes de publicar.', done: readiness.data?.canPublish === true, loading: readiness.isFetching && !readiness.data, cta: 'Revisar páginas', action: () => navigate(sitePath(siteId, 'pages')), disabled: publicPages.length === 0 },
    { id: 'domain', label: 'Dirección del sitio', hint: 'El nombre con el que te encuentran.', done: hasDomain, optional: true, loading: domains.isPending, cta: 'Ir a Dominios', action: () => navigate(sitePath(siteId, 'domains')) },
    ...(caps.formsRead?.allowed ? [{ id: 'forms', label: 'Formulario de contacto', hint: 'Recibe mensajes de tus visitantes.', done: (forms.data ?? 0) > 0, optional: true, loading: forms.isPending, cta: 'Ir a Formularios', action: () => navigate(sitePath(siteId, 'forms')) }] : []),
    ...(store ? [{ id: 'catalog', label: 'Productos en el Catálogo', hint: 'Elige qué productos muestra el sitio.', done: Number((products.data?.meta?.total ?? products.data?.data?.length) ?? 0) > 0, optional: true, loading: products.isPending, cta: 'Abrir Catálogo', action: () => navigate(sitePath(siteId, 'catalog')) }] : []),
    { id: 'analytics', label: 'Medición de visitas', hint: 'Activa la analítica para ver estadísticas.', done: site.analyticsMode && site.analyticsMode !== 'off', optional: true, cta: 'Abrir configuración', action: () => navigate(sitePath(siteId, 'advanced')) },
  ]
  const live = (domains.data ?? []).find((domain) => domain.ready)

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 p-4 md:p-6">
      <SiteSectionHeader
        title="Vista general"
        description={published ? (live ? 'Cómo le va a tu sitio y qué hay pendiente.' : 'Hay una versión activa; falta una dirección lista para que alguien pueda entrar.') : 'Tu borrador es privado hasta que lo publiques.'}
        meta={live ? (<a className="inline-flex items-center gap-1 text-sm text-sky-700 underline-offset-2 hover:underline dark:text-sky-400" href={`https://${live.hostname}`} target="_blank" rel="noreferrer noopener"><Globe className="h-3.5 w-3.5" aria-hidden />{live.hostname}<ExternalLink className="h-3 w-3" aria-hidden /></a>) : published ? <StatusPill tone="warning" size="sm">Publicado, sin dirección lista</StatusPill> : null}
      />
      {published && domains.isSuccess && !live && (
        <Alert variant="warning" role="status">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1"><AlertTitle>Hay una versión activa, pero el sitio todavía no es accesible</AlertTitle><AlertDescription>Publicar activa la versión; los visitantes solo pueden entrar cuando hay una dirección lista. {hasDomain ? 'Tu dirección aún se está preparando.' : 'Este sitio no tiene dirección.'} Hasta entonces no habrá visitas que medir.</AlertDescription></div>
            <Button size="sm" variant="outline" onClick={() => navigate(sitePath(siteId, 'domains'))}>Ir a Dominios</Button>
          </div>
        </Alert>
      )}
      {published ? (
        <>
          <SiteTraffic growth={growth} days={days} onDays={setDays} analyticsMode={site.analyticsMode} onOpenSettings={() => navigate(sitePath(siteId, 'advanced'))} onOpenGrowth={() => navigate(`${GROWTH_PATH}?${growth.property ? `siteId=${growth.property.id}&` : ''}range=${days}`)} />
          {store && <SiteSales sales={sales} days={days} onOpenOrders={() => navigate(sitePath(siteId, 'orders'))} onOpenRequests={() => navigate(sitePath(siteId, 'requests'))} />}
          <div className="grid gap-6 lg:grid-cols-2">
            <PublicationPanel site={site} release={release} state={state} domains={domains} siteId={siteId} />
            <ContentList pages={pageList} siteId={siteId} caps={caps} />
          </div>
        </>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <SiteReadiness items={items} preflight={readiness.data} preflightLoading={readiness.isFetching && !readiness.data} onPreflightAction={() => navigate(sitePath(siteId, 'pages'))} />
          <div className="min-w-0 space-y-6">
            <ContentList pages={pageList} siteId={siteId} caps={caps} />
          </div>
        </div>
      )}
    </div>
  )
}
