// F05-C0 ADR-01: the exact quantity contract shared by JS engines. Same algorithm as src-tauri/src/quantity.rs, proven by
// vectors/quantity-vectors.json. A quantity is a decimal string with up to three decimals; decisions use integer thousandths.
export const QUANTITY_SCALE = 3
export const MAX_MILLI = 999_999_999_999
export const QUANTITY_UNITS = Object.freeze({ PIECE: 'COUNT', KG: 'MASS', L: 'VOLUME', M: 'LENGTH' })

/** Thousandths for a canonical decimal string, or null. Rejects signs, exponents, spaces, more than 3 decimals, zero and overflow. */
export function parseMilli(text) {
  if (typeof text !== 'string') return null
  const m = /^(\d{1,9})(?:\.(\d{1,3}))?$/.exec(text)
  if (!m) return null
  const milli = Number(m[1]) * 1000 + Number((m[2] ?? '').padEnd(3, '0'))
  return milli > 0 && milli <= MAX_MILLI ? milli : null
}
export const formatMilli = (milli) => `${Math.trunc(milli / 1000)}.${String(milli % 1000).padStart(3, '0')}`

/** product: { unit, min, step, trackStock } with min/step as decimal strings. Returns { ok, milli } or { ok:false, reason }. */
export function validateSale(product, text) {
  const milli = parseMilli(text)
  if (milli === null) return { ok: false, reason: 'INVALID_QUANTITY' }
  const unit = product.unit ?? 'PIECE'
  if (!(unit in QUANTITY_UNITS)) return { ok: false, reason: 'UNKNOWN_UNIT' }
  // Legacy: an uncontrolled piece item accepted any positive quantity before units existed.
  if (unit === 'PIECE' && product.trackStock === false) return { ok: true, milli }
  if (unit === 'PIECE' && milli % 1000 !== 0) return { ok: false, reason: 'FRACTION_NOT_ALLOWED' }
  if (milli < (parseMilli(product.min ?? '1') ?? 1000)) return { ok: false, reason: 'BELOW_MINIMUM' }
  if (milli % (parseMilli(product.step ?? '1') ?? 1000) !== 0) return { ok: false, reason: 'NOT_MULTIPLE_OF_STEP' }
  return { ok: true, milli }
}
