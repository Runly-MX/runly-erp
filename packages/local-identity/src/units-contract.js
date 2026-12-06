// F02-A: units of measure. The catalog has no unit today, so the only honest offline rule is: whole pieces.
// Fractional units arrive with Commerce Pro / Device Hub (scales); the shape is fixed here so contracts can cite it.
export const UNITS = Object.freeze({ PZA: { scale: 0, label: 'Pieza' }, KG: { scale: 3, label: 'Kilogramo' }, G: { scale: 0, label: 'Gramo' }, L: { scale: 3, label: 'Litro' }, M: { scale: 3, label: 'Metro' } })
export const UNITS_ENABLED = Object.freeze(['PZA']) // flips only when catalog, stock, refunds, tax and reports support fractions
export function assertQuantity(quantity, unit = 'PZA') {
  const u = UNITS[unit]
  if (!u) return { ok: false, reason: 'UNKNOWN_UNIT' }
  if (!UNITS_ENABLED.includes(unit)) return { ok: false, reason: 'UNIT_NOT_ENABLED' }
  const m = /^(\d+)(?:\.(\d{1,3}))?$/.exec(String(quantity ?? ''))
  if (!m) return { ok: false, reason: 'INVALID_QUANTITY' }
  if (u.scale === 0 && /[1-9]/.test(m[2] ?? '')) return { ok: false, reason: 'FRACTION_NOT_ALLOWED' }
  if (/^0+$/.test(m[1]) && !/[1-9]/.test(m[2] ?? '')) return { ok: false, reason: 'INVALID_QUANTITY' }
  return { ok: true }
}
