import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ago, deviceState, isSeriesCode, suggestSeriesCode } from '../deviceState.js'

const now = Date.parse('2026-12-28T12:00:00Z')
const day = 86_400_000
const at = (days) => new Date(now - days * day).toISOString()
const device = (over) => ({ status: 'ACTIVE', appId: 'runly.pos', terminalId: 't1', policy: { deviceValidityMs: 7 * day }, createdAt: at(30), lastRenewedAt: at(1), ...over })
const series = [{ terminalId: 't1', status: 'ACTIVE', issuer: 'DEVICE' }]

test('register state in plain words', () => {
  const key = (d, s = series) => deviceState(d, s, now).key
  assert.equal(key(device()), 'ready')
  assert.equal(key(device({ status: 'REVOKED' })), 'revoked')
  assert.equal(key(device({ lastRenewedAt: at(8) })), 'expired')
  assert.equal(key(device({ lastRenewedAt: at(6) })), 'expiring')
  assert.equal(key(device(), []), 'noSeries')
  assert.equal(key(device(), null), 'ready') // series unknown (no permission): never claim they are missing
  assert.equal(key(device({ appId: 'runly.inventory' }), []), 'ready')
})

test('relative time and series codes', () => {
  assert.equal(ago(null, now), 'nunca')
  assert.equal(ago(at(1), now), 'ayer')
  assert.equal(suggestSeriesCode({ name: 'Caja Principal Ñandú 2' }), 'CAJA-PRINCIPA-NANDU')
  assert.ok(isSeriesCode('SUC1-CAJA2'))
  assert.ok(!isSeriesCode('caja 1'))
})
