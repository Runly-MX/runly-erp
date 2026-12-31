import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchSuggestions } from '../purchase-relation-gaps.js'

const invoice = (id, extra = {}) => ({ id, caseId: `c-${id}`, supplierId: 's1', currency: 'MXN', total: 0, orderId: null, items: 0, willTake: 0, ...extra })
const order = (id, extra = {}) => ({ id, caseId: `c-${id}`, supplierId: 's1', currency: 'MXN', total: 0, invoiced: false, ...extra })

test('shared items win, a tie gives nothing, other matches of the same order add reasons', () => {
  const orders = [order('o1', { caseId: 'k', supplierId: 's2' }), order('o2')]
  const [first, ...rest] = matchSuggestions({
    invoices: [invoice('a', { caseId: 'k', items: 3, willTake: 1 }), invoice('tie', { caseId: 'k' })],
    orders,
    shared: [{ invoiceId: 'a', orderId: 'o2', count: 1 }, { invoiceId: 'a', orderId: 'o1', count: 2 }, { invoiceId: 'tie', orderId: 'o1', count: 1 }, { invoiceId: 'tie', orderId: 'o2', count: 1 }],
  })
  assert.equal(rest.length, 0)
  assert.equal(first.key, 'RELATE:a:o1')
  assert.deepEqual(first.reasons, [{ code: 'SHARED_ITEMS', count: 2 }, { code: 'SAME_CASE' }])
  assert.deepEqual([first.items, first.willTake, first.differentSupplier], [3, 1, true])
})

test('same case needs a single order; same supplier and total needs one free order and one invoice', () => {
  const orders = [order('o1', { caseId: 'k' }), order('o2', { caseId: 'k' }), order('o3', { total: 100 }), order('o4', { total: 50, invoiced: true })]
  const out = matchSuggestions({ invoices: [invoice('case', { caseId: 'k' }), invoice('sum', { total: 100 }), invoice('taken', { total: 50 })], orders })
  assert.deepEqual(out.map(row => [row.invoiceId, row.orderId, row.reasons[0].code]), [['sum', 'o3', 'SAME_SUPPLIER_TOTAL']])
  assert.equal(matchSuggestions({ invoices: [invoice('x', { total: 100 }), invoice('y', { total: 100 })], orders }).length, 0)
})

test('an invoice with order only suggests completing its items', () => {
  const out = matchSuggestions({ invoices: [invoice('a', { orderId: 'o1', items: 2, willTake: 2 }), invoice('b', { orderId: 'o1', items: 1 })], orders: [order('o1')] })
  assert.deepEqual(out.map(row => [row.key, row.reasons]), [['COMPLETE:a:o1', [{ code: 'MISSING_ITEMS', count: 2 }]]])
})
