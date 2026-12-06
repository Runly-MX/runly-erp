// F01-C contract tests (logic level). The native runtime repeats the security-relevant ones in Rust.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  GRANT_VERSION, ENDORSEMENT_VERSION, encodeSigned, verifyGrant, acceptEndorsement, decide, observeClock, normalizePolicy,
  beginAttempt, finishAttempt, validatePinFormat, RUNLY_APPS, defineRunlyApp, offlineCapabilities, validateOfflineDeclaration,
  effectiveOfflineResource, b64urlEncode,
} from '../index.js'
import { generateKeyPair, signerFor, verifyEd25519 } from '../node-crypto.js'

const DAY = 86_400_000
const T = Date.parse('2026-12-01T12:00:00Z')
const issuer = generateKeyPair()
const device = generateKeyPair()
const trust = { instanceId: 'inst-a', keys: [{ kid: 'k1', publicKey: issuer.publicKey }] }
const dev = { deviceId: 'dev-1', publicKey: device.publicKey }
const claims = (extra = {}) => ({
  v: GRANT_VERSION, iss: { instanceId: 'inst-a', kid: 'k1' }, instanceId: 'inst-a', companyId: 'co-1', appId: 'runly.prototype',
  deviceId: 'dev-1', deviceKey: device.publicKey, mode: 'OFFLINE_AUTHORIZED', serial: 3, iat: T, nbf: T, exp: T + 7 * DAY,
  readGraceMs: 3 * DAY, maxClockSkewMs: 600_000, operatorValidityMs: 7 * DAY,
  capabilities: ['prototype.catalog.read', 'prototype.note.create', 'device.recover'],
  users: [{ userId: 'u1', capabilities: ['prototype.catalog.read', 'prototype.note.create'] }, { userId: 'sup', capabilities: ['prototype.catalog.read', 'device.recover'] }],
  ...extra,
})
const sign = (c, key = issuer.privateKey) => encodeSigned(c, signerFor(key))
const check = (token, opts = {}) => verifyGrant(token, { trust, device: dev, expect: { companyId: 'co-1', appId: 'runly.prototype' }, state: { highestSerial: 3 }, verify: verifyEd25519, ...opts })

describe('grant verification', () => {
  it('1: a valid grant verifies', async () => {
    const r = await check(await sign(claims()))
    assert.equal(r.ok, true)
    assert.equal(r.claims.companyId, 'co-1')
  })
  it('3-4: invalid signature or a tampered document is rejected', async () => {
    assert.equal((await check(await sign(claims(), generateKeyPair().privateKey))).code, 'BAD_SIGNATURE')
    const token = await sign(claims())
    const tampered = `${b64urlEncode(JSON.stringify(claims({ capabilities: ['*'] })))}.${token.split('.')[1]}`
    assert.equal((await check(tampered)).code, 'BAD_SIGNATURE')
    assert.equal((await check('not-a-token')).code, 'MALFORMED')
  })
  it('5-8: wrong device, company, instance or app is rejected', async () => {
    assert.equal((await check(await sign(claims({ deviceId: 'dev-2' })))).code, 'WRONG_DEVICE')
    assert.equal((await check(await sign(claims({ deviceKey: generateKeyPair().publicKey })))).code, 'WRONG_DEVICE')
    assert.equal((await check(await sign(claims({ companyId: 'co-2' })))).code, 'WRONG_COMPANY')
    assert.equal((await check(await sign(claims({ instanceId: 'inst-b' })))).code, 'WRONG_INSTANCE')
    assert.equal((await check(await sign(claims({ appId: 'runly.pos' })))).code, 'WRONG_APP')
  })
  it('14: an older grant (lower serial) restored from a backup is rejected', async () => {
    assert.equal((await check(await sign(claims({ serial: 2 })))).code, 'ROLLBACK')
  })
  it('17: a rotated key is trusted only through an endorsement by a trusted key', async () => {
    const next = generateKeyPair()
    const endorsement = await sign({ v: ENDORSEMENT_VERSION, iss: { instanceId: 'inst-a', kid: 'k1' }, instanceId: 'inst-a', key: { kid: 'k2', publicKey: next.publicKey }, iat: T })
    const rotated = (await acceptEndorsement(endorsement, trust, verifyEd25519)).trust
    const token = await sign(claims({ iss: { instanceId: 'inst-a', kid: 'k2' }, serial: 4 }), next.privateKey)
    assert.equal((await check(token)).code, 'UNKNOWN_KEY')
    assert.equal((await check(token, { trust: rotated })).ok, true)
    const forged = await sign({ v: ENDORSEMENT_VERSION, iss: { instanceId: 'inst-a', kid: 'k9' }, instanceId: 'inst-a', key: { kid: 'k3', publicKey: next.publicKey }, iat: T }, next.privateKey)
    assert.equal((await acceptEndorsement(forged, trust, verifyEd25519)).ok, false)
  })
})

describe('local decision', () => {
  const c = claims()
  it('2, 9, 22: expired, missing capability and unknown user are denied', () => {
    assert.equal(decide({ claims: c, now: T + 8 * DAY, userId: 'u1', capability: 'prototype.note.create' }).reason, 'EXPIRED')
    assert.equal(decide({ claims: c, now: T + DAY, userId: 'u1', capability: 'device.recover' }).reason, 'CAPABILITY_DENIED')
    assert.equal(decide({ claims: c, now: T + DAY, userId: 'other', capability: 'prototype.catalog.read' }).reason, 'UNKNOWN_USER')
    assert.equal(decide({ claims: c, now: T + DAY, userId: 'u1', capability: 'prototype.note.create' }).allow, true)
  })
  it('after expiry: reading continues during the grace period, sending recorded operations always works (24)', () => {
    assert.equal(decide({ claims: c, now: T + 8 * DAY, userId: 'u1', capability: 'prototype.catalog.read', intent: 'read' }).reason, 'READ_GRACE')
    assert.equal(decide({ claims: c, now: T + 11 * DAY, userId: 'u1', capability: 'prototype.catalog.read', intent: 'read' }).allow, false)
    assert.equal(decide({ claims: c, now: T + 90 * DAY, intent: 'sync' }).allow, true)
    assert.equal(decide({ claims: null, intent: 'sync' }).allow, true)
  })
  it('15: a clock set back past the last seen time blocks new operations; forward only shortens validity', () => {
    assert.equal(decide({ claims: c, now: T + DAY, highWater: T + 3 * DAY, userId: 'u1', capability: 'prototype.note.create' }).reason, 'CLOCK_ROLLBACK')
    assert.equal(decide({ claims: c, now: T - DAY, userId: 'u1', capability: 'prototype.note.create' }).reason, 'CLOCK_ROLLBACK')
    assert.deepEqual(observeClock(T, T + 1000), { highWater: T + 1000, rollback: false })
  })
  it('16, 25: a revoked device allows nothing except supervised recovery', () => {
    assert.equal(decide({ claims: c, revoked: true, now: T + DAY, userId: 'u1', capability: 'prototype.catalog.read', intent: 'read' }).allow, false)
    assert.equal(decide({ claims: c, revoked: true, now: T + DAY, userId: 'sup', intent: 'recover' }).allow, true)
    assert.equal(decide({ claims: c, revoked: true, now: T + DAY, userId: 'u1', intent: 'recover' }).allow, false)
  })
  it('policy never exceeds 30 days and the operator window never exceeds the device window', () => {
    const p = normalizePolicy({ deviceValidityMs: 90 * DAY, operatorValidityMs: 60 * DAY })
    assert.equal(p.deviceValidityMs, 30 * DAY)
    assert.equal(p.operatorValidityMs, 30 * DAY)
  })
})

describe('PIN attempts', () => {
  it('10-12: five failures lock; the attempt is counted before checking, so a restart mid-check keeps it', () => {
    let state = { failures: 0, lockedUntil: 0 }
    for (let i = 0; i < 5; i++) {
      const a = beginAttempt(state, T)
      assert.equal(a.allowed, true)
      state = a.state // persisted before the PIN is checked
      state = finishAttempt(state, false)
    }
    assert.equal(beginAttempt(state, T + 1000).allowed, false, 'locked for a minute')
    // Killed after begin, before finish: the persisted state already counts the attempt.
    const crashed = beginAttempt(state, T + 61_000).state
    assert.equal(crashed.failures, 6)
    assert.ok(crashed.lockedUntil >= T + 61_000 + 120_000, 'lock doubles')
    assert.deepEqual(finishAttempt(beginAttempt({ failures: 2, lockedUntil: 0 }, T).state, true), { failures: 0, lockedUntil: 0 })
  })
  it('PIN format: 6+ digits and not a repeated digit', () => {
    assert.equal(validatePinFormat('1234'), false)
    assert.equal(validatePinFormat('111111'), false)
    assert.equal(validatePinFormat('482915'), true)
  })
})

describe('app and RME3 contracts', () => {
  it('apps are declarations; capabilities are namespaced and only offline ones enter a grant', () => {
    assert.deepEqual(offlineCapabilities(RUNLY_APPS.ledger), ['ledger.accounts.read'])
    assert.throws(() => defineRunlyApp({ appId: 'runly.x', runtimeVersion: 1, schemaVersion: 1, runtimes: ['web'], capabilities: { 'pos.sale.create': 'OFFLINE_AUTHORIZED' } }))
  })
  it('an RME3 declaration alone grants nothing; only a matching approval does', () => {
    const decl = { moduleKey: 'custom.fleet', resource: 'vehicle', permission: 'fleet.vehicles.read', fields: ['plate', 'model'], scope: 'company', access: 'read', maxAgeMs: DAY, maxBytes: 1_000_000, usedBy: ['VehiclesScreen'], classification: 'INTERNAL', minRuntimeVersion: 1 }
    assert.deepEqual(validateOfflineDeclaration(decl), [])
    assert.equal(effectiveOfflineResource(decl, { moduleVersion: '1.0.0', digest: 'abc' }), null)
    assert.equal(effectiveOfflineResource(decl, { moduleVersion: '1.0.1', digest: 'abc', approval: { moduleKey: 'custom.fleet', moduleVersion: '1.0.0', digest: 'abc', access: 'read' } }), null)
    assert.equal(effectiveOfflineResource(decl, { moduleVersion: '1.0.0', digest: 'abc', approval: { moduleKey: 'custom.fleet', moduleVersion: '1.0.0', digest: 'abc', access: 'read' } }).access, 'read')
    assert.ok(validateOfflineDeclaration({ ...decl, fields: ['*'], usedBy: [] }).length >= 2)
  })
})
