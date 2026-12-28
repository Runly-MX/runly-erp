import test from 'node:test'
import assert from 'node:assert/strict'
import './readiness.js'
const { readiness } = globalThis.runlyReadiness
const ok = { provisioned: true, revoked: false, grant: { exp: Date.now() + 5 * 86_400_000, users: [{ enrolled: true }] }, storage: { ok: true }, auditIntact: true }
const sync = { projection: { state: 'COMPLETE' }, catalogItems: 40, counts: {} }
test('a complete terminal is ready', () => assert.equal(readiness(ok, sync, { folio: { series: [{ remaining: 9 }] } }).ready, true))
test('unlinked, revoked and expired terminals are blocked with a way out', () => {
  assert.equal(readiness({}, null).needsLink, true)
  const r = readiness({ ...ok, revoked: true }, sync); assert.equal(r.ready, false); assert.equal(r.needsLink, true)
  const e = readiness({ ...ok, grant: { ...ok.grant, exp: Date.now() - 1000 } }, sync); assert.equal(e.blocking[0].action, 'renew'); assert.equal(e.ready, false); assert.ok(e.blocking.every((b) => b.fix))
})
test('a register where nobody has a PIN is not ready and offers to create one', () => {
  const r = readiness({ ...ok, grant: { ...ok.grant, users: [{ enrolled: false }] } }, sync)
  assert.equal(r.ready, false); assert.equal(r.blocking[0].action, 'pin')
})
test('an incomplete catalog or exhausted folios block; sync reconcile and offline only warn', () => {
  assert.equal(readiness(ok, { ...sync, projection: { state: 'PARTIAL' } }).ready, false)
  assert.equal(readiness(ok, sync, { folio: { series: [{ remaining: 0 }] } }).ready, false)
  assert.equal(readiness(ok, { ...sync, reconcile: true }, { online: false }).ready, true)
})
test('an Edge terminal needs its Edge link; a rolled-back clock blocks', () => {
  assert.equal(readiness(ok, sync, { mode: 'EDGE' }).ready, false)
  assert.equal(readiness({ ...ok, clockRollback: true }, sync).ready, false)
})
