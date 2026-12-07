// F02-E2: refund allocation vectors. The oracle is the SERVER's Decimal (pos-contracts.js `money`, HALF_UP), not
// money.js: amount of a step = money(T*(returned+qty)/Q) - money(T*returned/Q), same for tax. Each case is a sequence of
// successive partial refunds of one line; the JS (money.js), Rust (money.rs) and central importer must all agree.
// Run: node packages/local-identity/src/vectors/gen-refund-vectors.mjs
import { writeFileSync } from 'node:fs'
import { money, decimal } from '../../../../apps/api/src/routes/pos/pos-contracts.js'

const lines = [
  ['1', '43.00', '5.93'], ['2', '26.50', '3.66'], ['3', '60.00', '8.28'], ['3', '0.10', '0.01'], ['10', '0.05', '0.00'], ['7', '99.99', '13.79'],
  ['4', '0.05', '0.01'], ['12', '1234567.89', '170285.23'], ['5', '18.00', '1.33'], ['6', '0.01', '0.00'], ['9', '100.00', '0.00'], ['2', '0.03', '0.01'],
]
const steps = (Q) => {
  const n = Number(Q), out = [[n], Array(n).fill(1)]
  if (n > 2) out.push([1, n - 1], [n - 2, 1, 1])
  if (n > 4) out.push([2, 1, n - 3])
  return out
}
const cases = []
for (const [quantity, totalAmount, taxAmount] of lines) {
  for (const seq of steps(quantity)) {
    let prev = 0
    const out = seq.map((qty) => {
      const at = (v, c) => money(decimal(v).times(c).div(quantity))
      const amount = at(totalAmount, prev + qty).minus(at(totalAmount, prev)), tax = at(taxAmount, prev + qty).minus(at(taxAmount, prev))
      prev += qty
      return { qty: String(qty), amount: amount.toFixed(2), taxAmount: tax.toFixed(2), netBase: amount.minus(tax).toFixed(2) }
    })
    cases.push({ line: { quantity, totalAmount, taxAmount }, steps: out })
  }
}
const errors = [
  [{ quantity: '2', totalAmount: '10.00', taxAmount: '1.38', returnedQty: '1', qty: '2' }, 'REFUND_EXCEEDS_QUANTITY'],
  [{ quantity: '2', totalAmount: '10.00', taxAmount: '1.38', returnedQty: '0', qty: '0' }, 'INVALID_QUANTITY'],
  [{ quantity: '1', totalAmount: '1.00', taxAmount: '2.00', returnedQty: '0', qty: '1' }, 'INVALID_AMOUNT'],
]
writeFileSync(new URL('./refund-vectors.json', import.meta.url), `${JSON.stringify({ version: 1, cases, errors: errors.map(([i, error]) => ({ in: i, error })) }, null, 1)}\n`)
console.log(cases.length, 'refund sequences')
