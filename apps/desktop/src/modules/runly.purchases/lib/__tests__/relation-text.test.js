import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cascadeText } from '../relation-text.js'

test('cascade text counts items that took the order or kept another one', () => {
  assert.equal(cascadeText({ linked: 15, skipped: 2 }), '15 inventarios tomaron la orden. 2 conservaron otra orden.')
  assert.equal(cascadeText({ linked: 1, skipped: 1 }), '1 inventario tomó la orden. 1 conservó otra orden.')
  assert.equal(cascadeText({ linked: 0, skipped: 0 }), undefined)
  assert.equal(cascadeText(undefined), undefined)
})
