// Regenerates money-vectors.json using the SERVER's own Decimal implementation as the oracle (not money.js).
import { writeFileSync } from 'node:fs'
import { lineTotals } from '../../../../apps/api/src/routes/pos/pos-contracts.js'
const cases = []
const q = ['1', '2', '3', '0.5', '0.333', '1.005', '12.345', '100', '999.999']
const price = ['0.01', '0.99', '1.005', '9.995', '10', '19.99', '33.33', '100.50', '1234.56', '99999999.99']
const rate = ['0', '16', '8', '7.5', '19.0001', '4.6']
let n = 0
for (const quantity of q) for (const unitPrice of price) for (const taxRate of rate) for (const taxIncluded of [false, true]) {
  if (++n % 3) continue // deterministic thinning keeps the file reviewable
  const r = lineTotals({ quantity, unitPrice, taxRate, taxIncluded })
  cases.push({ in: { quantity, unitPrice, taxRate, taxIncluded, discountAmount: '0' }, out: r })
}
for (const d of ['0.01', '5', '9.99']) for (const taxIncluded of [false, true]) {
  const i = { quantity: '1', unitPrice: '10.00', taxRate: '16', taxIncluded, discountAmount: d }
  try { cases.push({ in: i, out: lineTotals(i) }) } catch { cases.push({ in: i, error: 'DISCOUNT_EXCEEDS_LINE' }) }
}
const errs = [
  [{ quantity: '1', unitPrice: '10', taxRate: '16', taxIncluded: false, discountAmount: '10.01' }, 'DISCOUNT_EXCEEDS_LINE'],
  [{ quantity: '0', unitPrice: '10', taxRate: '16', taxIncluded: false }, 'INVALID_QUANTITY'],
  [{ quantity: '-1', unitPrice: '10', taxRate: '16', taxIncluded: false }, 'INVALID_QUANTITY'],
  [{ quantity: '1', unitPrice: '1e3', taxRate: '16', taxIncluded: false }, 'INVALID_AMOUNT'],
  [{ quantity: '1', unitPrice: '10', taxRate: 'abc', taxIncluded: false }, 'INVALID_TAX_RATE'],
  [{ quantity: '999999999999', unitPrice: '999999999999', taxRate: '16', taxIncluded: false }, 'AMOUNT_OVERFLOW'],
]
for (const [i, error] of errs) cases.push({ in: { discountAmount: '0', ...i }, error })
writeFileSync(new URL('./money-vectors.json', import.meta.url), JSON.stringify({ version: 1, cases }, null, 1))
console.log(cases.length, 'vectors')
