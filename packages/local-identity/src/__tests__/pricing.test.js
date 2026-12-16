import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { priceCart, allocate, manualDiscount } from '../pricing.js'

const v = JSON.parse(readFileSync(new URL('../vectors/pricing-vectors.json', import.meta.url), 'utf8'))

test('pricing vectors', () => {
  for (const c of v.cases) {
    if (c.error) { assert.throws(() => priceCart({ version: 1, rules: c.rules }, c.ctx, c.lines), { message: c.error }, c.name); continue }
    assert.deepEqual(priceCart({ version: 1, rules: c.rules }, c.ctx, c.lines).lines, c.out, c.name)
  }
})
test('allocate always sums to the total', () => {
  for (const [t, w] of [[500n, [1000n, 2000n]], [1n, [1n, 1n, 1n]], [7n, [3n, 3n, 3n]], [0n, [1n]]]) {
    assert.equal(allocate(t, w).reduce((a, b) => a + b, 0n), w.every((x) => x === 0n) ? 0n : t)
  }
})

test('manual discount vectors', () => {
  for (const c of v.manual) {
    if (c.error) { assert.throws(() => manualDiscount(c.in), { message: c.error }, c.name); continue }
    assert.deepEqual(manualDiscount(c.in), c.out, c.name)
  }
})
