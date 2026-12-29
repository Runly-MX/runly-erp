// The one list of POS sections, for the ERP and for the independent POS shell. It starts from the runtime navigation,
// already filtered by the API with the user's permissions, and applies what only the business decides: whether it serves
// tables and whether it takes appointments. Labels and places are kept here so both shells read the same.
const SECTIONS = [
  { test: /^\/pos\/caja$/, id: 'caja', label: 'Caja', icon: 'ShoppingBag', main: true, operating: true },
  { test: /^\/pos\/comandero$/, id: 'mesas', label: 'Mesas', icon: 'Armchair', main: true, operating: true, restaurant: true },
  { test: /^\/pos\/cocina$/, id: 'cocina', label: 'Cocina', icon: 'ChefHat', main: true, operating: true, restaurant: true },
  { test: /^\/pos\/orders$/, id: 'ventas', label: 'Ventas', icon: 'ReceiptText', main: true, operating: true },
  { test: /^\/pos\/clientes$/, id: 'clientes', label: 'Clientes', icon: 'Users', main: true },
  { test: /^\/pos\/cotizaciones$/, id: 'cotizaciones', label: 'Cotizaciones', short: 'Cotizar', icon: 'FileText', main: true },
  { test: /^\/pos\/reservas$/, id: 'reservas', label: 'Reservas', icon: 'CalendarCheck', operating: true, restaurant: true },
  { test: /^\/pos\/citas$/, id: 'citas', label: 'Citas', icon: 'CalendarClock', operating: true, appointments: true },
  { test: /^\/pos\/conciliacion$/, id: 'conciliacion', label: 'Conciliación', icon: 'ListChecks' },
  { test: /^\/pos\/analitica$/, id: 'analitica', label: 'Analítica', icon: 'BarChart3' },
  { test: /^\/pos\/cajas-conectadas$/, id: 'cajas', label: 'Cajas conectadas', icon: 'MonitorSmartphone' },
  { test: /^\/pos\/admin$/, id: 'admin', label: 'Administración', icon: 'Settings' },
]
const POS = 'runly.pos'
const SERVES_TABLES = ['RESTAURANT', 'HYBRID']

const flatten = (items = []) => items.flatMap((item) => (item.children?.length ? flatten(item.children) : [item])).filter((item) => item.path)

/** Modes that decide the menu: the outlet this person works in, or every outlet until they choose one. */
export function navModes(outlets, selectedOutletId) {
  if (!outlets) return null
  const own = outlets.find((o) => o.id === selectedOutletId)
  return (own ? [own] : outlets).map((o) => o.mode)
}

/**
 * modules: runtime modules to list (runly.pos, and runly.catalog in the independent shell).
 * modes: null while unknown (loading, or the read failed): restaurant sections stay out, a shop never sees them by mistake.
 */
export function buildPosNavigation(modules, { modes = null, appointments = false, kiosk = false } = {}) {
  const tables = Boolean(modes?.some((mode) => SERVES_TABLES.includes(mode)))
  const items = []
  for (const module of modules.filter(Boolean)) {
    const root = `/app/m/${module.key}`
    for (const entry of flatten(module.navigation)) {
      // The runtime normalizes entries to module-relative paths; manifests may carry the absolute form.
      const path = entry.path.startsWith('/app/') ? entry.path : `${root}${entry.path === '/' ? '' : entry.path}`
      if (path !== root && !path.startsWith(`${root}/`)) continue
      const known = module.key === POS ? SECTIONS.find((s) => s.test.test(path.slice(root.length))) : null
      if ((known?.restaurant && !tables) || (known?.appointments && !appointments) || (kiosk && !known?.operating)) continue
      const { test: _test, ...section } = known ?? { id: path, label: entry.label, icon: entry.icon }
      items.push({ ...section, path })
    }
  }
  const order = (i) => { const at = SECTIONS.findIndex((s) => s.id === i.id); return at < 0 ? SECTIONS.length : at }
  items.sort((a, b) => order(a) - order(b))
  return { main: items.filter((i) => i.main), more: items.filter((i) => !i.main) }
}

/** The section a path belongs to: detail pages (/pos/comandero/mesa/1) keep their section selected. */
export const isActiveSection = (item, pathname) => pathname === item.path || pathname.startsWith(`${item.path}/`)
