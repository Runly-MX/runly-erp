import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ConfirmDialog, FileUploader, ProgressBar, SelectField, StatusPill } from '@runly/ui'
import { Check, CheckCircle2, Clock, ExternalLink, Eye, FileArchive, FileCode2, Fingerprint, FolderTree, Globe, ListChecks, Loader2, PackageCheck, Rocket, ShieldOff, UploadCloud } from 'lucide-react'
import { publicationKind } from '../../lib/siteModel.js'
import { newIdempotencyKey } from '../../lib/websiteApi.js'
import { toast } from 'sonner'
import { describeError } from '../../lib/websiteErrors.js'
import { useDomains, useWebsiteScope, websiteKeys } from '../../hooks/useWebsite.js'
import { CapabilityButton } from '../../components/CapabilityButton.jsx'
import { ErrorNotice } from '../../components/ErrorNotice.jsx'
import { AddressRequirement } from '../../components/AddressRequirement.jsx'
import { PreviewDialog } from '../../components/PreviewDialog.jsx'
import { SiteSectionHeader } from '../../components/SiteSectionHeader.jsx'
import { SitePanel } from '../../components/SitePanel.jsx'

const ROUTING = [
  { value: 'mpa', label: 'Varias páginas (cada ruta es un archivo HTML)' },
  { value: 'spa', label: 'Una sola aplicación (todas las rutas abren index.html)' },
]
const CONTENT_MODES = [
  { value: 'sandboxed', label: 'Sitio HTML, CSS y JavaScript' },
  { value: 'static', label: 'Plantilla HTML y CSS (sin JavaScript)' },
  { value: 'isolated', label: 'Sitio con almacenamiento y sesión (dominio independiente)' },
]

const POLL_MS = 1500
const POLL_MAX = 80

const GUIDE = [
  { icon: FolderTree, text: <>Debe tener un <code>index.html</code> en la raíz, o dentro de una única carpeta.</> },
  { icon: FileArchive, text: 'Incluye las imágenes, estilos y scripts del sitio. Google Fonts puede cargarse desde sus dominios oficiales; los demás recursos deben venir en el ZIP.' },
  { icon: Fingerprint, text: 'Usa nombres con huella (hash) en los archivos que cambian: si un archivo cambia pero conserva su nombre, la publicación se rechaza.' },
  { icon: ShieldOff, text: <>No incluyas archivos privados (<code>.env</code>, llaves, copias de seguridad), código fuente ni carpetas de servidor.</> },
  { icon: FileCode2, text: 'La compatibilidad con cada herramienta de desarrollo no está certificada; solo se aceptan sitios estáticos.' },
]

const NEXT_STATE = {
  imported: { label: 'Importado', tone: 'neutral', icon: PackageCheck },
  preparing: { label: 'Preparando…', tone: 'neutral', icon: Loader2 },
  prepared: { label: 'Preparado para publicar', tone: 'warning', icon: Clock },
  activating: { label: 'Publicando…', tone: 'warning', icon: Loader2 },
  done: { label: 'Publicado', tone: 'success', icon: CheckCircle2 },
}

// Index of the step in progress for each phase (5 = everything done).
function currentStep(phase, requirementsMet) {
  if (phase === 'done') return 5
  if (phase === 'prepared' || phase === 'activating') return requirementsMet ? 4 : 3
  if (phase === 'imported' || phase === 'preparing') return 2
  if (phase === 'validating' || phase === 'rejected') return 1
  return 0
}

const STEP_TONE = { done: 'success', current: 'brand', pending: 'neutral', blocked: 'warning' }
const STEP_LABEL = { done: 'Hecho', current: 'En curso', pending: 'Pendiente', blocked: 'Falta algo' }

function StepCard({ n, title, status, summary, children }) {
  const active = status === 'current' || status === 'blocked'
  return (
    <li className={`rounded-lg border bg-[hsl(var(--card))] p-4 md:p-5 ${active ? 'border-[hsl(var(--ring))]/50' : 'border-[hsl(var(--border))]'}`} aria-current={status === 'current' ? 'step' : undefined}>
      <div className="flex flex-wrap items-center gap-3">
        <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-semibold tabular-nums ${status === 'done' ? 'bg-emerald-500 text-white' : active ? 'bg-[hsl(var(--ring))] text-white' : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]'}`}>{status === 'done' ? <Check className="h-4 w-4" aria-hidden /> : n}</span>
        <h2 className="min-w-0 flex-1 text-base font-semibold">{title}</h2>
        <StatusPill tone={STEP_TONE[status]} size="sm">{STEP_LABEL[status]}</StatusPill>
      </div>
      {summary && <p className="mt-2 text-sm text-[hsl(var(--muted-foreground))] md:pl-10">{summary}</p>}
      {children && <div className="mt-4 space-y-4 md:pl-10">{children}</div>}
    </li>
  )
}

function ZipHistory({ siteId, activeId }) {
  const { api, companyId } = useWebsiteScope()
  const releases = useQuery({
    queryKey: [...websiteKeys.releases(companyId, siteId), 'zip-history'],
    queryFn: async ({ signal }) => (await api.listReleases(siteId, {}, { signal })).data ?? [],
    enabled: Boolean(api && companyId),
  })
  const rows = (releases.data ?? []).filter((row) => (row.kind ?? row.manifest?.kind) === 'dist' && !row.manifest?.previewOnly)
  return (
    <SitePanel id="zip-history-title" title="Historial de ZIP" description="Versiones importadas. Para volver a una, usa Publicaciones.">
      {releases.isPending ? <p className="text-sm text-[hsl(var(--muted-foreground))]">Cargando…</p> : rows.length === 0 ? <p className="text-sm text-[hsl(var(--muted-foreground))]">Todavía no hay ZIP preparados para este sitio.</p> : (
        <ul className="divide-y divide-[hsl(var(--border))]">
          {rows.slice(0, 6).map((row) => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span className="tabular-nums">{row.createdAt ? new Date(row.createdAt).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' }) : '—'}</span>
              {row.id === activeId ? <StatusPill tone="success" size="sm" icon={CheckCircle2}>Activa</StatusPill> : <StatusPill tone="neutral" size="sm">{row.state === 'ready' ? 'Lista' : row.state}</StatusPill>}
            </li>
          ))}
        </ul>
      )}
    </SitePanel>
  )
}

// ZIP import (S4). The server validates privately and never executes anything;
// this screen only drives: select -> validate -> (rejected | ready) -> prepare
// -> preview -> activate. Limits are the server's (policy static-v1), not ours.
export default function SiteImport({ site, siteId, caps, release: activeRelease = null }) {
  const queryClient = useQueryClient()
  const { api, companyId } = useWebsiteScope()
  const [file, setFile] = useState(null)
  const [routingMode, setRoutingMode] = useState('mpa')
  const [contentMode, setContentMode] = useState('sandboxed')
  const [phase, setPhase] = useState('idle') // idle | uploading | validating | rejected | imported | preparing | prepared | activating | done
  const [imported, setImported] = useState(null)
  const [release, setRelease] = useState(null)
  const [error, setError] = useState(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [activateOpen, setActivateOpen] = useState(false)
  const keys = useRef({})
  const domains = useDomains(siteId)

  async function upload() {
    setError(null); setPhase('uploading')
    try {
      keys.current.import = newIdempotencyKey()
      let current = (await api.createImport(siteId, file, { routingMode, contentMode }, keys.current.import)).data
      setPhase('validating')
      for (let i = 0; i < POLL_MAX && !['ready', 'rejected', 'failed', 'expired'].includes(current.phase); i += 1) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS))
        current = (await api.getImport(siteId, current.id)).data
      }
      setImported(current)
      setPhase(current.phase === 'ready' ? 'imported' : 'rejected')
    } catch (e) { setError(e); setPhase('idle') }
  }

  async function prepare() {
    setError(null); setPhase('preparing')
    try {
      const fresh = (await api.getSite(siteId)).data
      keys.current.prepare ??= newIdempotencyKey()
      let current = (await api.prepareRelease(siteId, {
        kind: 'dist',
        importId: imported.id,
        baseReleaseId: fresh.activeReleaseId ?? null,
        expectedDraftRevision: String(fresh.draftRevision),
        expectedPublicationRevision: String(fresh.publicationRevision),
      }, keys.current.prepare)).data
      for (let i = 0; i < POLL_MAX && current.state === 'preparing'; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS))
        current = (await api.getRelease(siteId, current.id)).data
      }
      keys.current.prepare = null
      if (current.state !== 'ready') { setRelease(current); setError({ code: current.failureCode ?? 'preparation_failed', status: 422 }); setPhase('imported'); return }
      setRelease(current); setPhase('prepared')
    } catch (e) { keys.current.prepare = null; setError(e); setPhase('imported') }
  }

  async function activate() {
    setError(null); setPhase('activating')
    try {
      keys.current.activate ??= newIdempotencyKey()
      await api.activateRelease(siteId, {
        releaseId: release.id,
        manifestHash: release.manifestHash,
        expectedDraftRevision: String(release.draftRevision),
        expectedPublicationRevision: String(release.publicationRevision),
      }, keys.current.activate)
      keys.current.activate = null
      await queryClient.invalidateQueries({ queryKey: websiteKeys.all(companyId) })
      setActivateOpen(false); setPhase('done')
    } catch (e) {
      keys.current.activate = null; setError(e); setActivateOpen(false); setPhase('prepared')
      const info = describeError(e)
      toast.error(`${info.title}. ${info.message}`)
      if (e?.code === 'isolation_required') domains.refetch()
    }
  }
  const readyDomain = (domains.data ?? []).find((domain) => domain.ready && domain.isPrimary) ?? (domains.data ?? []).find((domain) => domain.ready)
  const needsAddress = domains.isSuccess && !readyDomain

  const busy = ['uploading', 'validating', 'preparing', 'activating'].includes(phase)
  const visibleError = error ?? (phase === 'rejected' ? { code: imported?.errorCode ?? imported?.errorCodes?.[0] ?? 'import_rejected', status: 422 } : null)
  const nextState = NEXT_STATE[phase]

  const zipActive = publicationKind(site, activeRelease) === 'dist'
  const step = currentStep(phase, !needsAddress)
  const st = (i) => (i < step ? 'done' : i === step ? 'current' : 'pending')
  const reqStatus = phase === 'prepared' || phase === 'activating' || phase === 'done' ? (needsAddress ? 'blocked' : 'done') : needsAddress ? 'pending' : 'pending'
  const showUpload = ['idle', 'uploading', 'validating', 'rejected'].includes(phase)

  return (
    <div className="space-y-5 p-4 md:p-6">
      <SiteSectionHeader title="Importar un sitio (ZIP)" description="Sube un sitio estático ya compilado. No se instala ni se ejecuta código del servidor." meta={<StatusPill tone={zipActive ? 'success' : 'neutral'} size="sm">{zipActive ? 'Hoy el sitio público es un ZIP' : site.activeReleaseId ? 'Hoy el sitio público es Atlas: activar un ZIP lo reemplaza' : 'Todavía no hay sitio publicado'}</StatusPill>} />
      <ErrorNotice error={visibleError?.code === 'isolation_required' && needsAddress ? null : visibleError} onDismiss={() => { setError(null); if (phase === 'rejected') setPhase('idle') }} />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
        <ol className="space-y-3" aria-label="Pasos de la importación">
          <StepCard n={1} title="Elegir el archivo" status={st(0)} summary={step > 0 && file ? `${file.name} · ${Math.max(1, Math.round(file.size / 1024))} KB` : 'El ZIP y cómo se navega el sitio.'}>
            {showUpload && (<>
              <FileUploader value={file} accept=".zip" maxSizeMB={1024} emptyLabel="Elegir archivo ZIP" hint="Arrastra un archivo .zip o elígelo manualmente. El servidor valida el tamaño máximo." disabled={busy} onChange={(selected) => { setFile(selected ?? null); setPhase('idle'); setImported(null); setError(null) }} />
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField label="Tipo de sitio" value={contentMode} onChange={setContentMode} options={CONTENT_MODES} disabled={busy} />
                <SelectField label="Cómo se navega el sitio" value={routingMode} onChange={setRoutingMode} options={ROUTING} disabled={busy} />
              </div>
              <p className="text-sm text-[hsl(var(--muted-foreground))]">
                {contentMode === 'static'
                  ? 'Publica HTML, CSS, imágenes y fuentes. Se rechazan scripts; los formularios no envían datos. No se convierte en páginas editables.'
                  : contentMode === 'sandboxed'
                    ? 'Publica también JavaScript para menús e interacciones, sin cookies, almacenamiento, llamadas a APIs ni envío de formularios. No se convierte en páginas editables.'
                    : 'Para sitios que necesitan almacenamiento o sesión propios. Requiere un dominio independiente del ERP; no ejecuta código de servidor.'}
              </p>
              <div className="flex justify-end">
                <CapabilityButton capability={caps.importZip} onClick={upload} disabled={!file || busy}><UploadCloud className="h-4 w-4" aria-hidden /> Subir y validar</CapabilityButton>
              </div>
            </>)}
          </StepCard>

          <StepCard n={2} title="Validación" status={phase === 'rejected' ? 'blocked' : st(1)} summary={phase === 'rejected' ? 'El servidor rechazó el archivo. Corrige el ZIP y vuelve a subirlo.' : step > 1 ? 'El ZIP es válido: el servidor lo revisó sin ejecutar nada.' : 'El servidor revisa los archivos en privado.'}>
            {(phase === 'uploading' || phase === 'validating') && (
              <div role="status" aria-live="polite" className="space-y-2">
                <ProgressBar value={null} />
                <p className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />{phase === 'uploading' ? 'Subiendo el archivo…' : 'Validando los archivos…'}</p>
              </div>
            )}
          </StepCard>

          <StepCard n={3} title="Preparar la versión" status={st(2)} summary={step > 2 ? 'Versión sellada, lista para activar.' : 'Se crea una versión privada. Tu sitio público no cambia todavía.'}>
            {nextState && step === 2 && <div><StatusPill tone={nextState.tone} size="sm" icon={nextState.icon}>{nextState.label}</StatusPill></div>}
            {(phase === 'preparing') && <div role="status" aria-live="polite"><ProgressBar value={null} /></div>}
            {phase === 'imported' && <CapabilityButton capability={caps.publish} onClick={prepare}><PackageCheck className="h-4 w-4" aria-hidden /> Preparar versión</CapabilityButton>}
          </StepCard>

          <StepCard n={4} title="Requisitos de la instalación" status={reqStatus} summary={readyDomain ? `Dirección lista: ${readyDomain.hostname}.` : 'Activar un ZIP exige una dirección propia lista y el dominio aislado de la instalación.'}>
            {needsAddress && <AddressRequirement siteId={siteId} caps={caps} domains={domains} required />}
          </StepCard>

          <StepCard n={5} title="Activar" status={st(4)} summary={phase === 'done' ? 'La versión está activa. El historial está en Publicaciones.' : zipActive || site.activeReleaseId ? 'Reemplaza lo que ven hoy tus visitantes. La versión anterior se conserva y puedes volver a ella.' : 'Publica el ZIP en la dirección del sitio.'}>
            {(phase === 'prepared' || phase === 'activating') && (
              <div className="flex flex-wrap gap-2">
                <CapabilityButton capability={caps.previewSite} variant="outline" onClick={() => setPreviewOpen(true)}><Eye className="h-4 w-4" aria-hidden /> Ver vista previa</CapabilityButton>
                <CapabilityButton capability={caps.publish} onClick={() => setActivateOpen(true)} disabled={needsAddress || phase === 'activating'}><Rocket className="h-4 w-4" aria-hidden /> Activar versión</CapabilityButton>
              </div>
            )}
            {phase === 'activating' && <div role="status" aria-live="polite"><ProgressBar value={null} /></div>}
            {phase === 'done' && readyDomain && <a className="flex items-center gap-2 rounded-lg bg-[hsl(var(--muted))]/50 p-3 text-sm font-medium hover:underline" href={`https://${readyDomain.hostname}`} target="_blank" rel="noreferrer"><Globe className="h-4 w-4 text-emerald-600" aria-hidden /> {readyDomain.hostname} <ExternalLink className="ml-auto h-3.5 w-3.5" aria-hidden /></a>}
          </StepCard>
        </ol>

        <div className="space-y-5">
          <ZipHistory siteId={siteId} activeId={site.activeReleaseId} />
          <SitePanel id="guide-title" title="Cómo preparar tu ZIP">
            <ul className="space-y-3">
              {GUIDE.map(({ icon: Icon, text }, i) => (
                <li key={i} className="flex gap-3 text-sm">
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" aria-hidden />
                  <span className="text-[hsl(var(--muted-foreground))] [&_code]:rounded [&_code]:bg-[hsl(var(--muted))] [&_code]:px-1 [&_code]:text-[hsl(var(--foreground))]">{text}</span>
                </li>
              ))}
            </ul>
          </SitePanel>
        </div>
      </div>

      <PreviewDialog open={previewOpen} onOpenChange={setPreviewOpen} siteId={siteId} releaseId={release?.id ?? null} title="Vista previa del ZIP" />
      <ConfirmDialog
        open={activateOpen}
        onOpenChange={(open) => { if (!open && phase !== 'activating') setActivateOpen(false) }}
        tone="warning"
        title="Cambiar la fuente pública a este ZIP"
        description={`El sitio público “${site.name}” dejará de servir ${site.activeReleaseId && !zipActive ? 'el borrador publicado desde Atlas' : zipActive ? 'el ZIP anterior' : 'nada'} y pasará a este ZIP. Tu borrador de Atlas, las páginas y las versiones anteriores se conservan; puedes volver desde Publicaciones.`}
        confirmLabel="Cambiar a este ZIP"
        loading={phase === 'activating'}
        onConfirm={activate}
      />
    </div>
  )
}
