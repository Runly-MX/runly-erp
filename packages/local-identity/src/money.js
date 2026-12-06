// F02-A: exact commercial arithmetic, no binary floats. Mirrors apps/api/src/routes/pos/pos-contracts.js `lineTotals`
// (money = 2 decimals HALF_UP; qty has 3 decimals; tax rate is a percent with up to 4 decimals). The Rust runtime
// implements the same integer algorithm; both run packages/local-identity/src/vectors/money-vectors.json.
// Amounts are BigInt minor units (cents), so JS and Rust cannot diverge by a float conversion.
const DEC = /^(\d{1,12})(?:\.(\d{1,6}))?$/
const MAX_MINOR = 10n ** 14n // far below i64 so Rust never overflows on a validated input

export class MoneyError extends Error { constructor(code) { super(code); this.code = code } }

/** Parses a non-negative decimal string into an integer scaled by 10^scale. Extra digits round HALF_UP (as Decimal.toDecimalPlaces). */
export function parseScaled(text, scale, code = 'INVALID_AMOUNT') {
  const m = DEC.exec(String(text ?? ''))
  if (!m) throw new MoneyError(code)
  const frac = (m[2] ?? '').padEnd(scale + 1, '0')
  const whole = BigInt(m[1] + frac.slice(0, scale))
  const v = frac.charCodeAt(scale) >= 53 ? whole + 1n : whole // the next digit decides HALF_UP; further digits cannot change it
  if (v > MAX_MINOR) throw new MoneyError('AMOUNT_OVERFLOW')
  return v
}
export const divRound = (n, d) => (2n * n + d) / (2n * d) // non-negative n, positive d: round half up
export const formatMinor = (v, scale = 2) => { const s = v.toString().padStart(scale + 1, '0'); return `${s.slice(0, -scale)}.${s.slice(-scale)}` }

/** lineTotals({quantity, unitPrice, discountAmount, taxRate, taxIncluded}) -> { netBase, taxAmount, totalAmount } as 2-decimal strings. */
export function lineTotals({ quantity, unitPrice, discountAmount = '0', taxRate, taxIncluded }) {
  const qty = parseScaled(quantity, 3, 'INVALID_QUANTITY')
  const unit = parseScaled(unitPrice, 2)
  const rate = parseScaled(taxRate, 4, 'INVALID_TAX_RATE') // percent * 10^4
  const discount = parseScaled(discountAmount, 2, 'INVALID_DISCOUNT')
  if (qty === 0n) throw new MoneyError('INVALID_QUANTITY')
  const gross = divRound(unit * qty, 1000n) - discount
  if (gross < 0n) throw new MoneyError('DISCOUNT_EXCEEDS_LINE')
  const base = taxIncluded ? divRound(gross * 1_000_000n, 1_000_000n + rate) : gross
  const tax = taxIncluded ? gross - base : divRound(base * rate, 1_000_000n)
  if (base + tax > MAX_MINOR) throw new MoneyError('AMOUNT_OVERFLOW')
  return { netBase: formatMinor(base), taxAmount: formatMinor(tax), totalAmount: formatMinor(base + tax) }
}
/** Percentage discount on a gross amount (2-decimal string), HALF_UP: the amount to feed into `discountAmount`. */
export function percentDiscount(gross, percent) {
  const g = parseScaled(gross, 2), p = parseScaled(percent, 4, 'INVALID_DISCOUNT')
  if (p > 1_000_000n) throw new MoneyError('INVALID_DISCOUNT')
  return formatMinor(divRound(g * p, 1_000_000n))
}
