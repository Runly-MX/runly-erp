// Plain-words state of a connected register, derived only from what the API already returns.
const DAY = 86_400_000
export const APP_LABELS = { 'runly.pos': 'Punto de venta', 'runly.inventory': 'Inventarios', 'runly.attendance': 'Asistencia', 'runly.ledger': 'Contabilidad', 'runly.prototype': 'Prototipo' }

export function permitExpiry(device) {
  const validity = device.policy?.deviceValidityMs
  const from = device.lastRenewedAt ?? device.createdAt
  return validity && from ? new Date(from).getTime() + validity : null
}

/** series: list of folio series, or null when the person cannot read them (then that state is never claimed). */
export function deviceState(device, series, now = Date.now()) {
  if (device.status !== 'ACTIVE') return { key: 'revoked', label: 'Revocada', tone: 'secondary' }
  const expiry = permitExpiry(device)
  if (expiry !== null && expiry <= now) return { key: 'expired', label: 'Permiso vencido', tone: 'destructive' }
  if (series && device.appId === 'runly.pos' && device.terminalId && !deviceSeriesOf(series, device.terminalId)) return { key: 'noSeries', label: 'Falta serie de folios', tone: 'warning' }
  if (expiry !== null && expiry - now <= Math.min(2 * DAY, device.policy.deviceValidityMs / 3)) return { key: 'expiring', label: 'Permiso por vencer', tone: 'warning' }
  return { key: 'ready', label: 'Lista', tone: 'success' }
}

export const activeSeriesOf = (series, terminalId) => (series ?? []).find((s) => s.terminalId === terminalId && s.status === 'ACTIVE') ?? null
export const deviceSeriesOf = (series, terminalId) => (series ?? []).find((s) => s.terminalId === terminalId && s.status === 'ACTIVE' && s.issuer === 'DEVICE') ?? null

const rtf = new Intl.RelativeTimeFormat('es-MX', { numeric: 'auto' })
export function ago(value, now = Date.now()) {
  if (!value) return 'nunca'
  const s = Math.round((new Date(value).getTime() - now) / 1000)
  const abs = Math.abs(s)
  if (abs < 60) return 'hace un momento'
  if (abs < 3600) return rtf.format(Math.round(s / 60), 'minute')
  if (abs < 86400) return rtf.format(Math.round(s / 3600), 'hour')
  if (abs < 86400 * 45) return rtf.format(Math.round(s / 86400), 'day')
  return rtf.format(Math.round(s / (86400 * 30)), 'month')
}

export const latest = (...values) => values.filter(Boolean).map((v) => new Date(v).getTime()).reduce((m, v) => Math.max(m, v), 0) || null

const CODE = /^[A-Z0-9]{1,8}(-[A-Z0-9]{1,8}){0,2}$/
export const isSeriesCode = (code) => CODE.test(code)
export const suggestSeriesCode = (t) => (t?.code || t?.name || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').split('-').filter(Boolean).slice(0, 3).map((p) => (p.length > 8 ? p.slice(0, 4) : p)).join('-')

/** What a person types in the register: it tries `/api` by itself, so a plain instance shows only its host. */
export const registerAddress = (url) => { const u = new URL(url); return u.protocol === 'https:' && /^\/(api\/?)?$/.test(u.pathname) ? u.host : u.href.replace(/\/$/, '') }
