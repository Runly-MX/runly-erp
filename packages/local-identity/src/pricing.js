// F05-C Commerce Pro: deterministic price rule engine, BigInt minor units (cents, milli-quantity), no floats.
// The Rust twin (apps/local-runtime/src-tauri/src/pricing.rs) runs the same vectors (vectors/pricing-vectors.json).
// Order: PRICE (list/tier) -> best single promotion per line (PERCENT | AMOUNT | BUY_PAY) -> BUNDLE (best per line).
// The manual line discount, tax and rounding stay in money.js `lineTotals`; this engine only yields the
// unit price and the rule discount of each line. `at` MUST come from the authoritative clock, never a raw device clock.
import { parseScaled, formatMinor, divRound } from './money.js'

export const PRICING_VERSION = 'pricing-v1'
const KINDS = ['PRICE', 'PERCENT', 'AMOUNT', 'BUY_PAY', 'BUNDLE']

const cmpRule = (a, b) => (a.priority - b.priority) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const inList = (list, v) => !list || list.length === 0 || (v != null && list.includes(v))

function eligible(rule, ctx) {
  if (!KINDS.includes(rule.kind)) return false
  if (rule.active === false) return false
  if (rule.validFrom && ctx.at < rule.validFrom) return false
  if (rule.validTo && ctx.at >= rule.validTo) return false
  if (!inList(rule.outletIds, ctx.outletId) || !inList(rule.customerGroups, ctx.customerGroup)) return false
  if (ctx.offline && rule.limited) return false // single-use / global limits need central authority
  return true
}
function matches(rule, line) {
  const t = rule.target ?? {}
  return inList(t.productIds, line.productId) && inList(t.categoryIds, line.categoryId) && inList(t.brands, line.brand)
}
const qtyMilli = (l) => parseScaled(l.quantity, 3, 'INVALID_QUANTITY')

/** Largest-remainder split of `total` by `weights`; ties go to the lower index. Sums exactly to total. */
export function allocate(total, weights) {
  const W = weights.reduce((a, b) => a + b, 0n)
  if (W === 0n || total === 0n) return weights.map(() => 0n)
  const out = weights.map((w) => (total * w) / W)
  const rem = weights.map((w) => (total * w) % W)
  let left = total - out.reduce((a, b) => a + b, 0n)
  const order = rem.map((r, i) => i).sort((i, j) => (rem[j] > rem[i] ? 1 : rem[j] < rem[i] ? -1 : i - j))
  for (const i of order) { if (left === 0n) break; out[i] += 1n; left -= 1n }
  return out
}

/** priceCart({ version, rules }, { at, outletId, customerGroup, offline }, lines) -> { ruleSetVersion, lines[] } */
export function priceCart(ruleSet, ctx, lines) {
  const rules = (ruleSet.rules ?? []).filter((r) => eligible(r, ctx)).sort(cmpRule)
  const st = lines.map((l) => {
    const q = qtyMilli(l)
    if (q === 0n) throw new Error('INVALID_QUANTITY')
    return { l, q, unit: parseScaled(l.unitPrice, 2, 'INVALID_AMOUNT'), disc: 0n, applied: [] }
  })
  // 1. price list / quantity tier: highest minQty wins, then priority, then id
  for (const s of st) {
    let best = null
    for (const r of rules) {
      if (r.kind !== 'PRICE' || !matches(r, s.l)) continue
      const min = parseScaled(r.minQty ?? '0', 3, 'INVALID_QUANTITY')
      if (s.q < min) continue
      if (!best || min > best.min) best = { r, min }
    }
    const price = best ? parseScaled(best.r.unitPrice, 2, 'INVALID_AMOUNT') : 0n
    if (best && price < s.unit) { s.unit = price; s.applied.push(best.r.id) } // a list only ever lowers the catalog price
  }
  const gross = (s) => divRound(s.unit * s.q, 1000n)
  // 2. best single line promotion
  for (const s of st) {
    const g = gross(s)
    let best = null
    for (const r of rules) {
      if (!['PERCENT', 'AMOUNT', 'BUY_PAY'].includes(r.kind) || !matches(r, s.l)) continue
      if (s.q < parseScaled(r.minQty ?? '0', 3, 'INVALID_QUANTITY')) continue
      let d = 0n
      if (r.kind === 'PERCENT') d = divRound(g * parseScaled(r.percent, 4, 'INVALID_DISCOUNT'), 1_000_000n)
      else if (r.kind === 'AMOUNT') d = divRound(parseScaled(r.amount, 2, 'INVALID_AMOUNT') * s.q, 1000n)
      else { const buy = BigInt(r.buy), pay = BigInt(r.pay); d = divRound(s.unit * (s.q / (buy * 1000n)) * (buy - pay) * 1000n, 1000n) }
      if (d > g) d = g
      if (d > 0n && (!best || d > best.d)) best = { r, d } // rules are priority-sorted: ties keep the earlier rule
    }
    if (best) { s.disc = best.d; s.applied.push(best.r.id) }
  }
  // 3. bundles: a line joins at most one bundle; it keeps whichever discount is higher
  const used = new Set()
  for (const r of rules) {
    if (r.kind !== 'BUNDLE') continue
    const comps = r.components.map((c) => ({ productId: c.productId, need: parseScaled(c.quantity, 3, 'INVALID_QUANTITY') }))
    const members = comps.map((c) => st.map((s, i) => [s, i]).filter(([s, i]) => s.l.productId === c.productId && !used.has(i)))
    if (members.some((m) => m.length === 0)) continue
    let count = null
    comps.forEach((c, k) => { const have = members[k].reduce((a, [s]) => a + s.q, 0n); const n = have / c.need; count = count === null || n < count ? n : count })
    if (!count || count < 1n) continue
    const compGross = comps.map((c, k) => divRound(members[k][0][0].unit * c.need * count, 1000n))
    const normal = compGross.reduce((a, b) => a + b, 0n)
    const total = normal - parseScaled(r.bundlePrice, 2, 'INVALID_AMOUNT') * count
    if (total <= 0n) continue
    const perComp = allocate(total, compGross)
    comps.forEach((c, k) => {
      const lineShare = allocate(perComp[k], members[k].map(([s]) => s.q))
      members[k].forEach(([s, i], j) => {
        used.add(i)
        const cap = gross(s)
        const d = lineShare[j] > cap ? cap : lineShare[j]
        if (d > s.disc) { s.disc = d; s.applied = s.applied.filter((id) => !rules.some((x) => x.id === id && x.kind !== 'PRICE')); s.applied.push(r.id) }
      })
    })
  }
  return {
    ruleSetVersion: ruleSet.version ?? 0,
    lines: st.map((s) => ({
      lineId: s.l.lineId,
      unitPrice: formatMinor(s.unit),
      discountAmount: formatMinor(s.disc),
      appliedRuleIds: s.applied,
      baseQuantity: formatMinor(divRound(s.q * parseScaled(s.l.factor ?? '1', 3, 'INVALID_QUANTITY'), 1000n), 3),
    })),
  }
}

/** Manual line discount stacked on the rule discount: rule first, then PERCENT of what is left or a fixed AMOUNT.
 *  Same function in Rust (`pricing::manual_discount`), same vectors. Strings in, strings out (2 decimals). */
export function manualDiscount({ gross, ruleDiscount = '0', type = null, value = null }) {
  const g = parseScaled(gross, 2)
  let rule = parseScaled(ruleDiscount, 2)
  if (rule > g) rule = g
  let manual = 0n
  if (type === 'PERCENT') {
    const p = parseScaled(value, 4, 'INVALID_DISCOUNT')
    if (p > 1_000_000n) throw new Error('INVALID_DISCOUNT')
    manual = divRound((g - rule) * p, 1_000_000n)
  } else if (type === 'AMOUNT') manual = parseScaled(value, 2, 'INVALID_DISCOUNT')
  if (rule + manual > g) throw new Error('DISCOUNT_EXCEEDS_LINE')
  return { ruleDiscount: formatMinor(rule), manualDiscount: formatMinor(manual), discountAmount: formatMinor(rule + manual) }
}
