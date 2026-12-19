import { test } from 'node:test'
import assert from 'node:assert/strict'
import { androidVersionCode as vc } from './android-version-code.mjs'

test('versionCode is strictly increasing across candidates and finals, above the 11000 already used', () => {
  const order = ['0.11.0-rc.6', '0.11.0-rc.10', '0.11.0', '0.11.1-rc.1', '0.11.1', '0.12.0-rc.1', '0.99.99', '1.0.0-rc.1', '1.0.0', '2.3.4']
  const codes = order.map(vc)
  assert.ok(codes[0] > 11000)
  for (let i = 1; i < codes.length; i++) assert.ok(codes[i] > codes[i - 1], `${order[i]} after ${order[i - 1]}`)
  assert.equal(vc('0.11.0-rc.6'), 1100006)
  assert.equal(vc('0.11.0'), 1100999)
})

test('versions outside the scheme are refused instead of colliding', () => {
  for (const v of ['0.11', '0.100.0', '0.1.100', '0.11.0-rc.0', '0.11.0-rc.999', '0.11.0-beta', '210.0.0']) assert.throws(() => vc(v), /ANDROID_/, v)
})
