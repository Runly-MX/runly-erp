import { StatusPill } from '@runly/ui'
import { SITE_TYPES } from '../lib/websiteMode.js'
import { GROUP_LABEL, STATUS, STATUS_LABEL, describeSite } from '../lib/siteModel.js'
import { SECTIONS } from '../lib/siteSections.js'
import { SitePanel } from './SitePanel.jsx'

const TONE = { [STATUS.available]: 'success', [STATUS.blocked]: 'danger', [STATUS.needsConfig]: 'warning', [STATUS.needsIntegration]: 'warning' }

// Read-only explanation of how this site works: the four axes (type, draft source, publication source, template)
// kept apart, and what each section offers today. Everything comes from siteModel.js, the same resolver the sidebar uses.
export function SiteModelPanel({ site, release, resolved }) {
  const info = describeSite(site, release)
  const zip = info.publicationKind === 'dist'
  const rows = [
    ['Tipo de sitio', SITE_TYPES.find((item) => item.value === info.type)?.label ?? info.type, 'Para qué sirve el borrador. Se cambia en Identidad y no borra contenido.'],
    ['Fuente del borrador', 'Atlas', 'Páginas, blog, diseño y menús se editan siempre en Atlas.'],
    ['Fuente de lo publicado', info.publicationLabel, zip ? 'Los visitantes ven el ZIP. El borrador de Atlas se conserva, pero no llega al sitio hasta publicar desde Atlas.' : 'Lo que ven hoy tus visitantes.'],
    ['Plantilla inicial', 'Solo punto de partida', 'Aplicarla copia páginas y diseño al borrador; no crea otra fuente ni se vuelve a aplicar sola.'],
  ]
  const limited = SECTIONS.filter((item) => resolved?.[item.id] && resolved[item.id].status !== STATUS.available)
  return (
    <SitePanel id="model-title" title="Cómo funciona este sitio" description="Tipo, fuentes y funciones disponibles, por separado.">
      <dl className="divide-y divide-[hsl(var(--border))]">
        {rows.map(([label, value, hint]) => (
          <div key={label} className="grid gap-x-6 gap-y-0.5 py-2.5 sm:grid-cols-[12rem_1fr]">
            <dt className="text-sm text-[hsl(var(--muted-foreground))]">{label}</dt>
            <dd className="min-w-0"><span className="text-sm font-medium">{value}</span><span className="block text-xs text-[hsl(var(--muted-foreground))]">{hint}</span></dd>
          </div>
        ))}
      </dl>
      {limited.length > 0 && (
        <div className="mt-4 border-t border-[hsl(var(--border))] pt-4">
          <h3 className="mb-2 text-sm font-semibold">Funciones con alguna condición</h3>
          <ul className="space-y-2">
            {limited.map((item) => (
              <li key={item.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 text-sm">
                <span className="w-44 shrink-0 font-medium">{item.label}</span>
                <StatusPill size="sm" tone={TONE[resolved[item.id].status] ?? 'neutral'}>{STATUS_LABEL[resolved[item.id].status]}</StatusPill>
                <span className="min-w-0 flex-1 basis-48 text-xs text-[hsl(var(--muted-foreground))]">{resolved[item.id].reason}{resolved[item.id].group === 'draft' ? ` (${GROUP_LABEL.draft})` : ''}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </SitePanel>
  )
}
