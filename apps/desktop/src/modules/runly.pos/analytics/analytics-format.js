// Money arrives as exact strings from the API; Intl only formats them for display.
const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const compact = new Intl.NumberFormat('es-MX', { notation: 'compact', maximumFractionDigits: 1 })
const dt = new Intl.DateTimeFormat('es-MX', { dateStyle: 'short', timeStyle: 'short' })

export const fmtMoney = (v) => (v == null ? '-' : money.format(Number(v)))
export const fmtCompact = (v) => compact.format(Number(v))
export const fmtInt = (v) => new Intl.NumberFormat('es-MX').format(Number(v ?? 0))
export const fmtDate = (v) => (v ? dt.format(new Date(v)) : '-')
export const UNIT_LABELS = { PIECE: 'pz', KILOGRAM: 'kg', GRAM: 'g', LITER: 'L', MILLILITER: 'ml', METER: 'm', CENTIMETER: 'cm' }
export const fmtQuantities = (q) => {
  const e = Object.entries(q ?? {})
  return e.length ? e.map(([u, n]) => `${Number(n).toString()} ${UNIT_LABELS[u] ?? u}`).join(' · ') : '-'
}

// Percentage change vs previous period; null when there is nothing to compare against.
export function deltaPct(current, previous) {
  const c = Number(current), p = Number(previous)
  if (!Number.isFinite(c) || !Number.isFinite(p) || p === 0) return null
  return Math.round(((c - p) / Math.abs(p)) * 1000) / 10
}

export const todayIso = () => new Date().toLocaleDateString('sv-SE')
export const daysAgoIso = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toLocaleDateString('sv-SE') }
export const PRESETS = [
  { key: 'today', label: 'Hoy', range: () => [todayIso(), todayIso()] },
  { key: '7d', label: '7 días', range: () => [daysAgoIso(6), todayIso()] },
  { key: '30d', label: '30 días', range: () => [daysAgoIso(29), todayIso()] },
  { key: 'month', label: 'Este mes', range: () => [`${todayIso().slice(0, 8)}01`, todayIso()] },
]
