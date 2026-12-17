// Navigation of the independent POS shell: the runtime modules' own navigation (already filtered by the API
// for this user) restricted to the commercial modules, grouped into the sections the shell presents.
import { POS_SHELL_MODULES } from './posHost.js'

const SECTION_BY_PATH = [
  [/\/pos\/(caja|terminal)(\/|$)/, 'Ventas'],
  [/\/pos\/(comandero|cocina|reservas|tables|stations|citas)(\/|$)/, 'Restaurante'],
  [/\/pos\/orders(\/|$)/, 'Ventas'],
  [/\/pos\/clientes(\/|$)/, 'Clientes'],
  [/\/pos\/cotizaciones(\/|$)/, 'Cotizaciones y apartados'],
  [/\/pos\/(sessions|caja\/historial)(\/|$)/, 'Caja y cortes'],
  [/\/pos\/analitica(\/|$)/, 'Reportes'],
  [/\/pos\/(admin|settings)(\/|$)/, 'Configuración'],
]

const flatten = (items = []) => items.flatMap((item) => (item.children?.length ? flatten(item.children) : [item])).filter((item) => item.path)

export function buildPosShellNav(moduleMap) {
  const entries = []
  for (const key of POS_SHELL_MODULES) {
    const module = moduleMap?.get?.(key)
    if (!module) continue
    for (const item of flatten(module.navigation)) {
      // The runtime normalizes entries to module-relative paths ('/pos/caja'); manifests may carry the absolute form.
      const path = item.path === '/' ? `/app/m/${key}` : item.path.startsWith('/app/') ? item.path : `/app/m/${key}${item.path}`
      if (path !== `/app/m/${key}` && !path.startsWith(`/app/m/${key}/`)) continue
      const section = key === 'runly.catalog' ? 'Productos' : SECTION_BY_PATH.find(([pattern]) => pattern.test(path))?.[1] ?? 'Ventas'
      entries.push({ key: `${key}:${path}`, label: item.label, path, icon: item.icon, section })
    }
  }
  return entries
}

export function isShellPathAllowed(pathname) {
  return POS_SHELL_MODULES.some((key) => pathname === `/app/m/${key}` || pathname.startsWith(`/app/m/${key}/`))
}
