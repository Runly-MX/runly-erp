import { GROUP_LABEL, resolveSections, visibleSections } from './siteModel.js'
import { useMemo } from 'react'
import { PUBLIC_ROUTE_ROOT } from './pageRoute.js'
import { useSiteContext, useWebsiteCapabilities } from '../hooks/useWebsite.js'

// Sections of one site, in sidebar order. `icon` is a lucide name resolved by the shell sidebar; groups and
// availability come from siteModel.js.
export const SECTIONS = [
  { id: 'overview', label: 'Vista general', icon: 'LayoutDashboard' },
  { id: 'pages', label: 'Páginas', icon: 'FileText' },
  { id: 'blog', label: 'Blog', icon: 'BookOpen' },
  { id: 'appearance', label: 'Diseño', icon: 'Palette' },
  { id: 'forms', label: 'Formularios', icon: 'FormInput' },
  { id: 'catalog', label: 'Catálogo', icon: 'ShoppingBag' },
  { id: 'orders', label: 'Pedidos', icon: 'ClipboardList' },
  { id: 'payments', label: 'Pagos', icon: 'CreditCard' },
  { id: 'requests', label: 'Solicitudes', icon: 'LifeBuoy' },
  { id: 'commerce', label: 'Tienda y servicios', icon: 'Store' },
  { id: 'publishing', label: 'Publicaciones', icon: 'History' },
  { id: 'domains', label: 'Dominios', icon: 'Globe' },
  { id: 'import', label: 'Importar ZIP', icon: 'UploadCloud' },
  { id: 'advanced', label: 'Correo y analítica', icon: 'SlidersHorizontal' },
  { id: 'settings', label: 'Configuración', icon: 'Settings' },
]

// Website accent (see screens/sites/website-accent.css); the shell sidebar reads it from the module.
const WEBSITE_COLOR = '#2563eb'
const SITE_PATH = new RegExp(`^${PUBLIC_ROUTE_ROOT}/sites/((?!new(?:/|$))[^/]+)`)
const TEMPLATE_PATH = new RegExp(`^${PUBLIC_ROUTE_ROOT}/templates/`)

// While a site is open the shell sidebar belongs to that site: its name on top, a way back to the list and only its
// own sections. Outside a site (or any other module) the module is returned untouched.
// Template previews opened from a site carry it as ?siteId= and keep that site's sidebar.
export function useSiteSidebarModule(activeModule, pathname, search = '') {
  const fromQuery = TEMPLATE_PATH.test(pathname) ? new URLSearchParams(search).get('siteId') : null
  const siteId = activeModule?.key === 'runly.website' ? SITE_PATH.exec(pathname)?.[1] ?? (fromQuery ? encodeURIComponent(fromQuery) : null) : null
  const id = siteId ? decodeURIComponent(siteId) : null
  const { site, release } = useSiteContext(id)
  const caps = useWebsiteCapabilities(id)
  return useMemo(() => {
    if (!id) return activeModule?.key === 'runly.website' ? { ...activeModule, color: WEBSITE_COLOR } : activeModule
    const resolved = resolveSections({ site: site.data, release: release.data, caps })
    const shown = visibleSections(resolved, SECTIONS.map((item) => item.id)).map((sectionId) => SECTIONS.find((item) => item.id === sectionId))
    // Atlas-draft sections of a ZIP site sit together at the end, labelled as not reaching the public site.
    const ordered = [...shown.filter((item) => resolved[item.id].group !== 'draft'), ...shown.filter((item) => resolved[item.id].group === 'draft')]
    return {
      ...activeModule,
      name: site.data?.name ?? 'Sitio web',
      subtitle: 'Sitio web',
      icon: 'Globe',
      color: WEBSITE_COLOR,
      // A template preview belongs to Apariencia, where its Plantillas tab lives.
      ...(fromQuery && !SITE_PATH.test(pathname) && { activePath: `${PUBLIC_ROUTE_ROOT}/sites/${siteId}/appearance` }),
      navigation: [
        { label: 'Todos mis sitios', path: '/', icon: 'ArrowLeft' },
        ...(ordered.length ? ordered : SECTIONS.slice(0, 1)).map((item) => ({ label: item.label, path: `/sites/${siteId}${item.id === 'overview' ? '' : `/${item.id}`}`, icon: item.icon, section: GROUP_LABEL[resolved[item.id]?.group] })),
      ],
    }
  }, [activeModule, id, siteId, fromQuery, pathname, site.data, release.data, caps.sections, caps.importZip])
}
