import { test } from 'node:test'
import assert from 'node:assert/strict'
import { documentTableBlueprint, itemsText } from '../../blueprints/document-tables.blueprint.js'
import { activeView, filtersForView, viewFilters } from '../list-config.js'

const fields = (bp) => bp.schema.columns.map((c) => c.field)

test('columns per section, invoice permission and alerts', () => {
  assert.deepEqual(fields(documentTableBlueprint('orders')), ['number', 'supplierName', 'issueDate', 'expectedDate', 'receipt', 'billing', 'items', 'status', 'total'])
  assert.ok(!fields(documentTableBlueprint('orders', { canReadInvoices: false })).includes('billing'))
  assert.equal(documentTableBlueprint('payments').key, 'purchases.payments.table')
  assert.ok(fields(documentTableBlueprint('payments')).includes('alerts'))
  assert.equal(documentTableBlueprint('invoices').schema.alerts[0].field, 'overdue')
  for (const section of ['requests', 'receipts', 'cases']) {
    const { schema } = documentTableBlueprint(section)
    assert.ok(schema.columns.every((c) => c.sortable === false))
    assert.ok(schema.columns.some((c) => c.field === schema.primaryField))
  }
})

test('documentary lists keep their own key and columns', () => {
  const bp = documentTableBlueprint('invoices', { documentary: true })
  assert.equal(bp.key, 'purchases.invoices.table.documentary')
  assert.deepEqual(fields(bp), ['reference', 'supplierName', 'issueDate', 'related', 'items', 'status'])
  assert.equal(bp.schema.columns[0].text({ reference: null, number: 'F-1' }), 'F-1')
  assert.equal(documentTableBlueprint('requests', { documentary: true }).key, 'purchases.requests.table')
})

test('a view sets every param of the section and is recognised back', () => {
  const { schema } = documentTableBlueprint('invoices')
  assert.equal(schema.defaultFilters.overdue, '')
  const chips = [{ value: 'ALL' }, { value: 'DRAFT' }, { value: 'LATE', params: { overdue: 'true' } }]
  assert.deepEqual(filtersForView(chips, 'LATE', 's1'), { status: '', overdue: 'true', supplierId: 's1' })
  assert.equal(activeView(chips, viewFilters(chips, { status: 'DRAFT' })), 'DRAFT')
  assert.equal(activeView(chips, {}), 'ALL')
  assert.equal(activeView(chips, { status: 'X' }), null)
})

test('items read as asset numbers with the rest counted', () => {
  assert.equal(itemsText({ items: { count: 5, preview: [{ assetTag: 'A-001' }, { assetTag: 'A-002' }, { assetTag: 'A-003' }] } }), 'A-001, A-002 +3')
  assert.equal(itemsText({ items: { count: 0, preview: [] } }), '')
})
