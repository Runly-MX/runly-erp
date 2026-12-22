// apps/desktop/src/modules/runly.website/screens/WebsiteTemplatesScreen.jsx
import { useNavigate } from 'react-router-dom'
import { LayoutTemplate } from 'lucide-react'
import { Button } from '@runly/ui'
import { templatesForType } from '../lib/compatibleTemplates.js'
import { SiteSectionHeader } from '../components/SiteSectionHeader.jsx'
import { TemplatesCard } from '../components/TemplatesCard.jsx'

export default function WebsiteTemplatesScreen({siteId, siteType}) {
  const navigate = useNavigate()
  const available = templatesForType(siteType)
  // Store templates (Aurum, Mercado...) need catalog blocks: shown apart on other site types, with the way to switch.
  const storeOnly = siteType === 'ecommerce' ? [] : templatesForType('ecommerce').filter((tpl) => !available.some((item) => item.id === tpl.id))
  const preview = (tpl, withSite) => navigate(`/app/m/runly.website/templates/${tpl.id}/preview${withSite && siteId ? `?siteId=${encodeURIComponent(siteId)}` : ''}`)

  return (
    <div className="space-y-5 p-4 md:p-6">
      <SiteSectionHeader
        icon={LayoutTemplate}
        tone="amber"
        title="Plantillas"
        description="Elige un punto de partida: previsualiza una plantilla y decide qué páginas crear."
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {available.map((tpl) => <TemplatesCard key={tpl.id} template={tpl} onPreview={() => preview(tpl, true)} />)}
      </div>
      {storeOnly.length > 0 && (
        <section aria-labelledby="store-templates" className="space-y-4 border-t border-[hsl(var(--border))] pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="store-templates" className="text-base font-semibold">Plantillas de tienda</h2>
              <p className="text-sm text-[hsl(var(--muted-foreground))]">Usan catálogo, carrito y cuenta de cliente: se aplican en un Sitio con Catálogo. Cambiar el tipo no borra contenido.</p>
            </div>
            {siteId && <Button type="button" variant="outline" onClick={() => navigate(`/app/m/runly.website/sites/${siteId}/settings`)}>Cambiar a Sitio con Catálogo</Button>}
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {storeOnly.map((tpl) => <TemplatesCard key={tpl.id} template={tpl} onPreview={() => preview(tpl, false)} />)}
          </div>
        </section>
      )}
    </div>
  )
}
