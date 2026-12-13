import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { validateSale, formatMilli } from '../quantity.js'

const { cases } = JSON.parse(readFileSync(new URL('../vectors/quantity-vectors.json', import.meta.url), 'utf8'))
test('shared quantity vectors: JS decisions equal the shared expectations', () => {
  for (const c of cases) {
    const r = validateSale({ unit: c.unit, min: c.min, step: c.step, trackStock: c.trackStock }, c.qty)
    assert.deepEqual(r.ok ? { ok: true, milli: r.milli } : { ok: false, reason: r.reason }, c.expect, JSON.stringify(c))
  }
  assert.equal(formatMilli(850), '0.850'); assert.equal(formatMilli(5000), '5.000')
})
