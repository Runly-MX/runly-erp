import test from 'node:test'
import assert from 'node:assert/strict'
import { addItem, blocked, cap, countText, ledger, payment, suggestions, totals } from './engine.js'
import { ANALYTICS, START_CART } from './data.js'

const on = { online: true, customer: null }, pay = (o) => ({ method: 'cash', entry: '', auth: '', ref: '', verified: false, ...o })
test('cart: promotions, weight, wholesale list and discount', () => {
  const t = totals(START_CART)
  assert.equal(t.total, 44397); assert.equal(t.save, 3150); assert.equal(totals(addItem(START_CART, 'agua')).total, 44397 + 1200)
  assert.equal(totals([{ id: 'masa', milli: 1000 }], 'fonda').total, 7200); assert.equal(totals([{ id: 'masa', milli: 1000 }], 'lucia').total, 7800)
  assert.equal(totals([{ id: 'agua', milli: 3000 }], 'fonda').total, 5000); assert.equal(totals([{ id: 'masa', milli: 1000, disc: 10 }]).total, 7020)
})
test('pieces and kilograms are never added', () => {
  assert.equal(countText(totals(START_CART)), '5 partidas, 7 piezas y 0.845 kg')
  assert.equal(countText(totals([{ id: 'queso', milli: 500 }])), '1 partida y 0.500 kg'); assert.equal(countText(totals([{ id: 'cafe', milli: 1000 }])), '1 partida y 1 pieza')
})
test('payments: an unverified transfer is not collected, an offline card is collected and pending to match', () => {
  const wait = payment(pay({ method: 'transfer', entry: '100' }), 44397, on); assert.equal(wait.status, 'wait')
  assert.deepEqual(ledger(44397, [wait]), { total: 44397, confirmed: 0, waiting: 10000, due: 44397, left: 34397 })
  assert.equal(payment(pay({ method: 'transfer', verified: true }), 44397, on).status, 'ok')
  assert.match(payment(pay({ method: 'card' }), 44397, on).error, /autorización/)
  assert.equal(payment(pay({ method: 'card', auth: '084213' }), 44397, { ...on, online: false }).status, 'recon')
  assert.deepEqual(payment(pay({ entry: '500' }), 44397, on), { method: 'cash', amount: 44397, given: 50000, status: 'ok' })
})
test('credit and points: online, with a customer, within the balance and in whole points', () => {
  assert.equal(blocked('credit', on), 'Elige un cliente'); assert.equal(blocked('points', { online: false, customer: 'lucia' }), 'Necesita internet'); assert.equal(blocked('credit', { online: true, customer: 'taller' }), 'Sin crédito')
  assert.equal(cap('points', 44397, 'lucia'), 12400); assert.equal(cap('points', 997, 'lucia'), 990); assert.equal(cap('credit', 900000, 'fonda'), 350000)
  assert.ok(payment(pay({ method: 'points', entry: '200' }), 44397, { online: true, customer: 'lucia' }).error)
})
test('figures agree', () => {
  assert.deepEqual(suggestions(44397), [44397, 45000, 50000, 60000])
  for (const k of ['pay']) assert.equal(ANALYTICS[k].reduce((a, x) => a + x[1], 0), ANALYTICS.total)
  assert.equal(ANALYTICS.today.reduce((a, x) => a + x.v, 0), ANALYTICS.total)
})
