import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { lineTotals, percentDiscount, MoneyError } from '../money.js'
import { lineTotals as serverLineTotals } from '../../../../apps/api/src/routes/pos/pos-contracts.js'

const { cases } = JSON.parse(readFileSync(new URL('../vectors/money-vectors.json', import.meta.url), 'utf8'))

test('shared vectors: exact integer arithmetic equals the shared expectations', () => {
  for (const c of cases) {
    if (c.error) assert.throws(() => lineTotals(c.in), (e) => e instanceof MoneyError && e.code === c.error, JSON.stringify(c.in))
    else assert.deepEqual(lineTotals(c.in), c.out, JSON.stringify(c.in))
  }
})
test('equivalence with the server Decimal implementation on 3000 pseudo-random lines', () => {
  let seed = 12345; const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
  const f = (whole, dp) => `${rnd(whole)}.${String(rnd(10 ** dp)).padStart(dp, '0')}`
  for (let i = 0; i < 3000; i++) {
    const inp = { quantity: f(500, 3), unitPrice: f(100000, 2), taxRate: `${rnd(30)}.${rnd(10000)}`, taxIncluded: rnd(2) === 1, discountAmount: '0' }
    if (inp.quantity === '0.000') continue
    assert.deepEqual(lineTotals(inp), serverLineTotals(inp), JSON.stringify(inp))
  }
})
test('percentage discount rounds half up and feeds the line', () => {
  assert.equal(percentDiscount('10.05', '10'), '1.01')
  assert.equal(percentDiscount('0.05', '50'), '0.03')
  assert.throws(() => percentDiscount('10', '100.0001'), /INVALID_DISCOUNT/)
})
