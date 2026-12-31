import { test } from 'node:test'
import assert from 'node:assert/strict'
import { previewText, readHidden, reasonText, splitHidden, writeHidden } from '../relation-suggestions.js'

test('reasons and preview read in plain Spanish with singulars', () => {
  assert.equal(reasonText({ code: 'SHARED_ITEMS', count: 3 }), 'Comparten 3 inventarios')
  assert.equal(reasonText({ code: 'MISSING_ITEMS', count: 1 }), '1 inventario de la factura no tiene la orden')
  assert.equal(reasonText({ code: 'SAME_SUPPLIER_TOTAL' }), 'Mismo proveedor y total')
  assert.equal(previewText(3, { willTake: 12, keepOther: 2 }), '3 facturas · 12 inventarios tomarán la orden · 2 conservan otra')
  assert.equal(previewText(1, { willTake: 1 }), '1 factura · 1 inventario tomará la orden')
})

test('hidden suggestions are filtered out and broken storage is ignored', () => {
  assert.deepEqual(splitHidden([{ key: 'a' }, { key: 'b' }], ['a', 'gone']), { visible: [{ key: 'b' }], hiddenCount: 1 })
  assert.deepEqual(readHidden('k'), [])
  assert.doesNotThrow(() => writeHidden('k', ['a']))
})

test('views of a disabled counterpart are not offered; live statuses leave cancelled out', async () => {
  const { LIST_SECTIONS, DOCUMENTARY_SECTIONS, visibleViews } = await import('../list-config.js')
  for (const sections of [LIST_SECTIONS, DOCUMENTARY_SECTIONS]) {
    for (const [section, key, param, needs] of [['invoices', 'NO_ORDER', 'withoutOrder', 'purchaseOrders'], ['orders', 'NO_INVOICE', 'withoutInvoice', 'invoices']]) {
      const view = sections[section].chips.find((c) => c.value === key)
      assert.equal(view.params[param], 'true')
      assert.doesNotMatch(view.params.status, /CANCELLED/)
      if (section === 'orders') assert.doesNotMatch(view.params.status, /DRAFT/)
      assert.ok(visibleViews(sections[section].chips, (k) => k === needs).includes(view))
      assert.ok(!visibleViews(sections[section].chips, () => false).includes(view))
    }
  }
})
