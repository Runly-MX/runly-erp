import test from 'node:test'
import assert from 'node:assert/strict'
import { addItem, suggestions, toCents, totals } from './engine.js'
import { ANALYTICS, START_CART } from './data.js'

test('demo cart: 3x2, weight, discount and tax', () => {
  const t = totals(START_CART)
  assert.equal(t.total, 44397); assert.equal(t.save, 3150); assert.equal(t.lines[4].hint, 'Agrega 1 más: 3 por $50')
  assert.equal(totals(addItem(START_CART, 'agua')).total, 44397 + 1200)
  assert.equal(totals([{ id: 'masa', milli: 1000, disc: 10 }]).total, 7020)
})
test('amounts', () => {
  assert.equal(toCents('450.5'), 45050); assert.equal(toCents('x'), 0)
  assert.deepEqual(suggestions(44397), [44397, 45000, 50000, 60000])
})
test('analytics figures agree with each other', () => {
  assert.equal(ANALYTICS.today.reduce((a, x) => a + x.v, 0), ANALYTICS.total)
  assert.equal(ANALYTICS.pay.reduce((a, x) => a + x[1], 0), ANALYTICS.total)
})
