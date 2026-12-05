// Golden vectors: grants and decisions produced by the JS issuer/policy (packages/local-identity). The Rust
// runtime must verify and decide exactly the same way (src-tauri/tests/vectors.rs).
// Run: node apps/local-runtime/scripts/make-vectors.mjs, then cargo test --manifest-path apps/local-runtime/src-tauri/Cargo.toml
import { writeFileSync } from 'node:fs'
import { ENDORSEMENT_VERSION, GRANT_VERSION, encodeSigned, decide } from '../../../packages/local-identity/src/index.js'
import { generateKeyPair, signerFor } from '../../../packages/local-identity/src/node-crypto.js'

const issuer = generateKeyPair()
const other = generateKeyPair()
const next = generateKeyPair()
const device = generateKeyPair()
const instanceId = '0190d000-0000-7000-8000-000000000001'
const trust = { instanceId, keys: [{ kid: 'k1', publicKey: issuer.publicKey }] }
const now = 1_800_000_000_000
const DAY = 86_400_000
const base = {
  v: GRANT_VERSION, iss: { instanceId, kid: 'k1' }, instanceId, companyId: 'company-a', appId: 'runly.prototype',
  deviceId: 'device-a', deviceKey: device.publicKey, mode: 'OFFLINE_AUTHORIZED', serial: 3, iat: now, nbf: now, exp: now + 7 * DAY,
  readGraceMs: 3 * DAY, maxClockSkewMs: 600_000, operatorValidityMs: 7 * DAY, policyVersion: 1, capabilities: ['prototype.catalog.read', 'prototype.note.create', 'device.recover'],
  users: [{ userId: 'cashier', capabilities: ['prototype.catalog.read', 'prototype.note.create'] }, { userId: 'supervisor', capabilities: ['prototype.catalog.read', 'prototype.note.create', 'device.recover'] }],
}
const sign = (claims, key = issuer) => encodeSigned(claims, signerFor(key.privateKey))
const expect = { deviceId: 'device-a', deviceKey: device.publicKey, companyId: 'company-a', appId: 'runly.prototype', highestSerial: 3 }
const valid = await sign(base)
const [payload, sig] = valid.split('.')
const tampered = `${Buffer.from(JSON.stringify({ ...base, exp: now + 300 * DAY })).toString('base64url')}.${sig}`

const grants = [
  ['valid', valid, expect, 'OK'],
  ['bad-signature', `${payload}.${sig.slice(0, -4)}AAAA`, expect, 'BAD_SIGNATURE'],
  ['tampered', tampered, expect, 'BAD_SIGNATURE'],
  ['foreign-issuer', await sign(base, other), expect, 'BAD_SIGNATURE'],
  ['unknown-key', await sign({ ...base, iss: { instanceId, kid: 'kX' } }, other), expect, 'UNKNOWN_KEY'],
  ['wrong-device', valid, { ...expect, deviceId: 'device-b' }, 'WRONG_DEVICE'],
  ['copied-to-other-device', valid, { ...expect, deviceKey: other.publicKey }, 'WRONG_DEVICE'],
  ['wrong-company', valid, { ...expect, companyId: 'company-b' }, 'WRONG_COMPANY'],
  ['wrong-instance', await sign({ ...base, instanceId: 'other', iss: { instanceId: 'other', kid: 'k1' } }), expect, 'WRONG_INSTANCE'],
  ['wrong-app', await sign({ ...base, appId: 'runly.pos' }), expect, 'WRONG_APP'],
  ['old-grant-restored', valid, { ...expect, highestSerial: 4 }, 'ROLLBACK'],
  ['wrong-version', await sign({ ...base, v: 'runly.offline-grant/v0' }), expect, 'WRONG_VERSION'],
  ['malformed', 'not-a-token', expect, 'MALFORMED'],
].map(([name, token, e, code]) => ({ name, token, expect: e, code }))

const claims = base
const decisions = [
  ['valid-create', { userId: 'cashier', capability: 'prototype.note.create', intent: 'create', now: now + DAY }],
  ['expired-create', { userId: 'cashier', capability: 'prototype.note.create', intent: 'create', now: now + 8 * DAY }],
  ['expired-read-grace', { userId: 'cashier', capability: 'prototype.catalog.read', intent: 'read', now: now + 8 * DAY }],
  ['expired-read-after-grace', { userId: 'cashier', capability: 'prototype.catalog.read', intent: 'read', now: now + 11 * DAY }],
  ['expired-sync', { userId: 'cashier', capability: 'x', intent: 'sync', now: now + 40 * DAY }],
  ['expired-recover-supervisor', { userId: 'supervisor', capability: 'device.recover', intent: 'recover', now: now + 40 * DAY }],
  ['recover-cashier-denied', { userId: 'cashier', capability: 'device.recover', intent: 'recover', now: now + DAY }],
  ['capability-denied', { userId: 'cashier', capability: 'prototype.refund', intent: 'create', now: now + DAY }],
  ['unknown-user', { userId: 'intruder', capability: 'prototype.note.create', intent: 'create', now: now + DAY }],
  ['clock-rollback', { userId: 'cashier', capability: 'prototype.note.create', intent: 'create', now: now + DAY, highWater: now + 3 * DAY }],
  ['clock-before-issue', { userId: 'cashier', capability: 'prototype.note.create', intent: 'create', now: now - DAY }],
  ['clock-forward-expires', { userId: 'cashier', capability: 'prototype.note.create', intent: 'create', now: now + 30 * DAY }],
  ['revoked-create', { userId: 'supervisor', capability: 'prototype.note.create', intent: 'create', now: now + DAY, revoked: true }],
  ['revoked-recover', { userId: 'supervisor', capability: 'device.recover', intent: 'recover', now: now + DAY, revoked: true }],
].map(([name, input]) => ({ name, input: { highWater: 0, revoked: false, ...input }, ...decide({ claims, highWater: 0, ...input }) }))

const endorsement = await sign({ v: ENDORSEMENT_VERSION, iss: { instanceId, kid: 'k1' }, instanceId, key: { kid: 'k2', publicKey: next.publicKey }, iat: now })
const forgedEndorsement = await sign({ v: ENDORSEMENT_VERSION, iss: { instanceId, kid: 'k1' }, instanceId, key: { kid: 'k2', publicKey: next.publicKey }, iat: now }, other)
const rotatedGrant = await sign({ ...base, serial: 4, iss: { instanceId, kid: 'k2' } }, next)

writeFileSync(new URL('../src-tauri/tests/vectors.json', import.meta.url), `${JSON.stringify({ trust, claims, grants, decisions, endorsement, forgedEndorsement, rotatedGrant, expect: { ...expect, highestSerial: 3 } }, null, 2)}\n`)
console.log(`vectors: ${grants.length} grants, ${decisions.length} decisions`)
