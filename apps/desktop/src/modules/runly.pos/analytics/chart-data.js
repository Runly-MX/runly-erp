// Turns the rows of a report into what its chart draws. Amounts arrive as exact strings; Number() is only for the drawing.
const DAY = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const MONTH = new Intl.DateTimeFormat('es-MX', { month: 'short', year: 'numeric', timeZone: 'UTC' })
const utc = (iso) => new Date(`${iso}T00:00:00Z`)
export const TIME_GROUPS = ['day', 'week', 'month', 'hour']
export const TOP = 10
export const PAGE = 200 // the most rows the API gives at once

export const keyLabel = (key) => (/^\d{4}-\d{2}-\d{2}$/.test(key) ? DAY.format(utc(key)) : /^\d{4}-\d{2}$/.test(key) ? MONTH.format(utc(`${key}-01`)) : /^\d{2}$/.test(key) ? `${key}:00` : key)
export const periodLabel = ({ from, to }) => (from === to ? keyLabel(from) : `${keyLabel(from)} a ${keyLabel(to)}`)
/** Days do not fit in one page (nor on the axis) on a long period: weeks do. */
export const dayOrWeek = ({ from, to }) => ((utc(to) - utc(from)) / 864e5 >= PAGE ? 'week' : 'day')

export const points = (rows, value) => (rows ?? []).map((r) => ({ key: r.key, label: keyLabel(r.key), value: Number(value(r) ?? 0) }))

/** Every hour between the first and the last with activity: an hour without sales is a zero, not a gap. */
export function hours(rows, value) {
  const at = new Map(points(rows, value).map((p) => [Number(p.key), p]))
  if (!at.size) return []
  const first = Math.min(...at.keys()), last = Math.max(...at.keys())
  return Array.from({ length: last - first + 1 }, (_, i) => { const key = String(first + i).padStart(2, '0'); return at.get(first + i) ?? { key, label: keyLabel(key), value: 0 } })
}

/** Every day of the period, zeros included. */
export function days(rows, value, { from, to }) {
  const at = new Map(points(rows, value).map((p) => [p.key, p]))
  const pad = (n) => String(n).padStart(2, '0')
  const out = []
  for (const d = utc(from); d <= utc(to); d.setUTCDate(d.getUTCDate() + 1)) {
    const key = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
    out.push(at.get(key) ?? { key, label: keyLabel(key), value: 0 })
  }
  return out
}

/** Largest first; rows without a figure are left out, never drawn as zero. */
export const rank = (rows, value, label = (r) => r.label) => (rows ?? []).filter((r) => value(r) != null)
  .map((r) => ({ key: r.key ?? r.id, label: label(r), value: Number(value(r)) })).sort((a, b) => b.value - a.value).slice(0, TOP)

export function sumBy(rows, key, value) {
  const totals = new Map()
  for (const r of rows ?? []) totals.set(key(r), (totals.get(key(r)) ?? 0) + value(r))
  return [...totals].map(([k, v]) => ({ key: k, label: k, value: v })).sort((a, b) => b.value - a.value)
}
export const hasValues = (list) => list.some((p) => p.value !== 0)
