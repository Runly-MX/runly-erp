// F05-C0 final: fractional refunds on lines with different tax rates, a discount, tax included or not, tiny successive refunds
// and full exhaustion. The JS allocation (used by the central importer) is checked against an independent oracle, and the
// vectors are written to fixtures/refund-multitax-vectors.json, which the Rust engine replays (tests/fractional_refund.rs).
// Regenerate with UPDATE_VECTORS=1; the test fails when the committed file differs from what the code produces.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { lineTotals, refundLineAmounts } from '../money.js'

const FILE = fileURLToPath(new URL('./fixtures/refund-multitax-vectors.json', import.meta.url))
const milli = (t) => { const [w, f = ''] = t.split('.'); return BigInt(w) * 1000n + BigInt(f.padEnd(3, '0')) }
const fm = (m) => `${m / 1000n}.${String(m % 1000n).padStart(3, '0')}`
const cents = (t) => BigInt(t.replace('.', ''))
// Oracle: cumulative half-up share of v after c of Q thousandths, by quotient and remainder (not the engine's formula).
const share = (v, c, Q) => { const n = v * c, q = n / Q, r = n % Q; return 2n * r >= Q ? q + 1n : q }
const CASES = [
  { name: 'kg 0% no discount', quantity: '0.850', unitPrice: '89.90', taxRate: '0', taxIncluded: false, discountAmount: '0' },
  { name: 'kg 16% excluded', quantity: '0.850', unitPrice: '89.90', taxRate: '16', taxIncluded: false, discountAmount: '0' },
  { name: 'L 8% included', quantity: '1.375', unitPrice: '33.33', taxRate: '8', taxIncluded: true, discountAmount: '0' },
  { name: 'm 16% included with discount', quantity: '2.000', unitPrice: '12.50', taxRate: '16', taxIncluded: true, discountAmount: '3.33' },
  { name: 'tiny 0.333 kg 0%', quantity: '0.333', unitPrice: '10.00', taxRate: '0', taxIncluded: false, discountAmount: '0' },
  { name: 'kg 8% excluded with discount', quantity: '7.777', unitPrice: '19.99', taxRate: '8', taxIncluded: false, discountAmount: '5.00' },
  { name: 'one cent line 16%', quantity: '0.010', unitPrice: '1.00', taxRate: '16', taxIncluded: true, discountAmount: '0' },
]
function chunks(Q, strategy, seed) {
  const out = []; let left = Q
  const size = strategy === 'one' ? 1n : strategy === 'prime' ? 7n : null
  let s = seed
  while (left > 0n) {
    let c = size
    if (c === null) { s = (s * 1103515245n + 12345n) % 2147483648n; c = 1n + (s % 400n) }
    if (c > left) c = left
    out.push(c); left -= c
  }
  return out
}
function build() {
  const vectors = []
  for (const c of CASES) {
    const t = lineTotals(c), Q = milli(c.quantity)
    for (const strategy of ['one', 'prime', 'mixed']) {
      if (strategy === 'one' && Q > 1500n) continue
      let prev = 0n; const steps = []
      for (const q of chunks(Q, strategy, 42n)) {
        const a = refundLineAmounts({ quantity: c.quantity, totalAmount: t.totalAmount, taxAmount: t.taxAmount, returnedQty: fm(prev), qty: fm(q) })
        steps.push([fm(q), a.amount, a.taxAmount, a.netBase]); prev += q
      }
      vectors.push({ name: `${c.name} / ${strategy}`, line: c, totals: { netBase: t.netBase, taxAmount: t.taxAmount, totalAmount: t.totalAmount }, steps })
    }
  }
  return vectors
}

test('multi-tax fractional refunds: oracle, exact exhaustion, no negative residual, no early overshoot', () => {
  for (const v of build()) {
    const T = cents(v.totals.totalAmount), X = cents(v.totals.taxAmount), Q = milli(v.line.quantity)
    assert.equal(cents(v.totals.netBase) + X, T, `${v.name}: net + tax = total`)
    let prev = 0n, sumA = 0n, sumX = 0n
    for (const [q, a, x, n] of v.steps) {
      const qm = milli(q), A = cents(a), TX = cents(x), N = cents(n)
      assert.equal(A, share(T, prev + qm, Q) - share(T, prev, Q), `${v.name}: amount by oracle`)
      assert.equal(TX, share(X, prev + qm, Q) - share(X, prev, Q), `${v.name}: tax by oracle`)
      assert.ok(A >= 0n && TX >= 0n && N >= 0n && TX <= A, `${v.name}: no negative component (${a} ${x} ${n})`)
      prev += qm; sumA += A; sumX += TX
      assert.ok(sumA <= T && sumX <= X, `${v.name}: never above the original before the last step`)
    }
    assert.equal(prev, Q); assert.equal(sumA, T, `${v.name}: refunds add up to the line total`); assert.equal(sumX, X, `${v.name}: and to its tax`)
  }
})

test('the committed vectors are exactly what the code produces (the Rust engine replays them)', () => {
  const now = JSON.stringify(build(), null, 1) + '\n'
  if (process.env.UPDATE_VECTORS) writeFileSync(FILE, now)
  assert.equal(readFileSync(FILE, 'utf8').replace(/\r\n/g, '\n'), now)
})
