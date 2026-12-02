// Pure helpers of the composed page renderer (no React): device resolution, responsive values,
// visibility. Shared by the runtime, the Builder preview and the page designer.
import { compileExpressionSource, evaluateExpression } from '@runly/module-engine/browser'

export const DEVICE_WIDTHS = Object.freeze({ mobile: 390, tablet: 820, desktop: 1280 })
export const deviceForWidth = (width) => (width < 768 ? 'mobile' : width < 1024 ? 'tablet' : 'desktop')

// 12 | { base, md, lg } -> number for a device. Missing keys fall back to the next smaller one.
export function pickResponsive(value, device, fallback) {
  if (value === undefined || value === null) return fallback
  if (typeof value === 'number') return value
  const chain = device === 'mobile' ? [value.base] : device === 'tablet' ? [value.md, value.base] : [value.lg, value.md, value.base]
  return chain.find((item) => item !== undefined) ?? fallback
}

const expressionCache = new Map()
// A node is shown when its devices include the current one and its `when` expression is true.
export function isNodeVisible(node, device, params) {
  const visible = node.visible
  if (!visible) return true
  if (visible.devices && !visible.devices.includes(device)) return false
  if (!visible.when) return true
  try {
    let tree = expressionCache.get(visible.when)
    if (!tree) { tree = compileExpressionSource(visible.when, { typed: false, fields: new Set(Object.keys(params ?? {}).map((name) => `params.${name}`).concat(visible.when.match(/params\.[a-zA-Z0-9]+/g) ?? [])) }).tree; expressionCache.set(visible.when, tree) }
    const record = Object.fromEntries(Object.entries(params ?? {}).map(([name, value]) => [`params.${name}`, value ?? null]))
    return evaluateExpression(tree, record) === true
  } catch { return false }
}

export const GAP = Object.freeze({ sm: '0.5rem', md: '1rem', lg: '1.5rem' })
export const MAX_WIDTH = Object.freeze({ md: '48rem', lg: '64rem', xl: '80rem', full: 'none' })

export function humanize(key) { return String(key ?? '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) }

export function formatCell(value) {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'Sí' : 'No'
  if (typeof value === 'number') return new Intl.NumberFormat('es-MX', { maximumFractionDigits: 4 }).format(value)
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) return new Date(value).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })
  return String(value)
}

// Page parameters out of a concrete URL path, given the page path pattern (/a/b/:id).
export function matchPagePath(pattern, pathname) {
  const a = String(pattern).split('/').filter(Boolean)
  const b = String(pathname).split('?')[0].split('/').filter(Boolean)
  if (a.length !== b.length) return null
  const params = {}
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].startsWith(':')) params[a[i].slice(1)] = decodeURIComponent(b[i])
    else if (a[i] !== b[i]) return null
  }
  return params
}

export function buildPagePath(pattern, params = {}) {
  return String(pattern).replace(/:([a-z][a-zA-Z0-9]*)/g, (_, name) => encodeURIComponent(String(params[name] ?? '')))
}
