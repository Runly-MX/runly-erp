import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@runly/ui'
import { ChevronDown, ExternalLink, Eye, PencilLine, Rocket } from 'lucide-react'
import { SiteStatusChip } from './SiteStatusChip.jsx'
import { CapabilityButton } from './CapabilityButton.jsx'
import { PendingChangesDialog } from './PendingChangesDialog.jsx'
import { PUBLIC_ROUTE_ROOT, editorPath, sitePath } from '../lib/pageRoute.js'

// Persistent context of every section of a site: which site, what state it is in and the four contextual actions
// (preview, editor, public visit, publish). Sections below never repeat them. The shell breadcrumb already names the
// module and section, and why an action is disabled lives in a popover, so this bar keeps a stable height.
export function SiteContextBar({ site, sites = [], state, caps, onPublish, onPreview, publishing, publicHost = null, editorPageId = null }) {
  const navigate = useNavigate()
  const [pendingOpen, setPendingOpen] = useState(false)
  const others = sites.filter((item) => item.id !== site?.id)
  const archived = state?.key === 'archived'
  const chip = <SiteStatusChip state={state} />
  return (
    <div className="flex flex-col gap-1.5 border-b border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-2 md:flex-row md:flex-wrap md:items-center md:gap-x-3 md:gap-y-2 md:px-6 md:py-2.5">
      <div className="min-w-0 md:flex-1 md:basis-72">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              title={site?.name}
              className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-md px-1.5 py-1 text-left text-base font-semibold hover:bg-[hsl(var(--muted))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
              aria-label={`Sitio actual: ${site?.name ?? ''}. Cambiar de sitio`}
            >
              <span className="line-clamp-1 break-words md:line-clamp-2">{site?.name ?? 'Cargando…'}</span>
              <ChevronDown className="h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-w-[min(20rem,90vw)] min-w-[14rem]">
            <div className="px-2 py-1.5"><p className="text-[11px] uppercase tracking-wide text-[hsl(var(--muted-foreground))]">Sitio actual</p><p className="break-words text-sm font-medium">{site?.name}</p></div>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Cambiar de sitio</DropdownMenuLabel>
            {others.length === 0 && <div className="px-2 py-1.5 text-xs text-[hsl(var(--muted-foreground))]">No hay otros sitios.</div>}
            {others.map((item) => (
              <DropdownMenuItem key={item.id} onSelect={() => navigate(sitePath(item.id, 'overview'))}>
                <span className="truncate">{item.name}{item.defaultForCompany ? ' · predeterminado' : ''}</span>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => navigate(PUBLIC_ROUTE_ROOT)}>Ver todos los sitios</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="flex items-center justify-between gap-2 md:contents">
        <div className="min-w-0 shrink-0">
          {state?.hasPending && site?.changes?.length ? (<>
            <button type="button" onClick={() => setPendingOpen(true)} className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]" aria-label="Ver qué cambios faltan por publicar">{chip}</button>
            <PendingChangesDialog open={pendingOpen} onOpenChange={setPendingOpen} site={site} caps={caps} onPublish={onPublish} />
          </>) : chip}
        </div>
      <div className="flex shrink-0 items-center gap-2">
        {publicHost && (
          <Button variant="ghost" size="sm" onClick={() => window.open(`https://${publicHost}`, '_blank', 'noopener,noreferrer')} aria-label="Ver el sitio público" title={publicHost}>
            <ExternalLink className="h-4 w-4" aria-hidden /><span className="ml-1.5 hidden xl:inline">Ver sitio</span>
          </Button>
        )}
        <CapabilityButton capability={caps?.previewSite} variant="outline" size="sm" onClick={onPreview} disabled={archived} aria-label="Vista previa">
          <Eye className="h-4 w-4" aria-hidden /><span className="ml-1.5 hidden md:inline">Vista previa</span>
        </CapabilityButton>
        <CapabilityButton capability={editorPageId ? caps?.pagesUpdate : { allowed: false, reason: { code: 'feature_unavailable' } }} disabledReason={editorPageId ? undefined : 'Crea una página para abrir el editor.'} variant="outline" size="sm" onClick={() => navigate(editorPath(site.id, editorPageId))} disabled={archived} aria-label="Abrir el editor">
          <PencilLine className="h-4 w-4" aria-hidden /><span className="ml-1.5 hidden md:inline">Editor</span>
        </CapabilityButton>
        <CapabilityButton capability={caps?.publish} size="sm" onClick={onPublish} disabled={archived || publishing} aria-label="Publicar">
          <Rocket className="h-4 w-4" aria-hidden /><span className="ml-1.5">Publicar</span>
        </CapabilityButton>
      </div>
      </div>
    </div>
  )
}
