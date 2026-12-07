// F01-D P0: the signing key policy needs no database (fake instanceConfig).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { acceptEndorsement } from '@runly/local-identity'
import { generateKeyPair, verifyEd25519 } from '@runly/local-identity/node'
import { createOfflineDeviceService } from '../offline-device-service.js'

function fakePrisma(seed = {}) {
  const rows = new Map(Object.entries(seed))
  return {
    rows,
    instanceConfig: {
      findUnique: async ({ where }) => (rows.has(where.key) ? { value: rows.get(where.key) } : null),
      upsert: async ({ where, update, create }) => { rows.set(where.key, rows.has(where.key) ? (update.value ?? rows.get(where.key)) : create.value) },
    },
    $queryRaw: async () => [{ id: '01900000-0000-7000-8000-000000000001' }],
  }
}
const svc = (prisma, env) => createOfflineDeviceService({ prisma, env })

test('production without a key fails closed and generates nothing', async () => {
  const prisma = fakePrisma()
  await assert.rejects(svc(prisma, {}).trust(), { code: 'KEY_NOT_CONFIGURED' })
  assert.equal(prisma.rows.has('offline_signing_keys'), false)
})

test('provisioning without a signing key fails closed before creating any device row', async () => {
  const created = []
  const prisma = {
    ...fakePrisma(),
    membership: {
      findFirst: async () => ({ enabled: true, role: { key: 'custom', permissions: [{ permission: { key: 'identity.devices.provision' } }] } }),
      findMany: async () => [],
    },
    userPermissionGrant: { findMany: async () => [] },
    offlineDevice: { create: async (args) => { created.push(args); return { id: 'x', ...args.data } }, findUnique: async () => null, findFirst: async () => null },
  }
  const companyId = '01900000-0000-7000-8000-00000000000a', actorId = '01900000-0000-7000-8000-00000000000b'
  await assert.rejects(svc(prisma, {}).provision({ companyId, actorId, body: { appId: 'runly.pos' } }), { code: 'KEY_NOT_CONFIGURED' })
  assert.equal(created.length, 0)
})

test('lab key only with the explicit flag, and rotation works there', async () => {
  const prisma = fakePrisma()
  const s = svc(prisma, { RUNLY_OFFLINE_ALLOW_DB_KEY: 'true' })
  const t = await s.trust()
  assert.equal(t.keys.length, 1)
  assert.equal((await s.rotateKey()).kid.length, 16)
})

test('a legacy stored key is verify-only without the flag: public keys served, issuing refused', async () => {
  const prisma = fakePrisma()
  await svc(prisma, { RUNLY_OFFLINE_ALLOW_DB_KEY: 'true' }).trust()
  const s = svc(prisma, {})
  assert.equal((await s.trust()).keys.length, 1)
  await assert.rejects(s.rotateKey(), { code: 'KEY_NOT_CONFIGURED' })
})

test('adopting the env key endorses it with the legacy key, erases the legacy private half, keeps the legacy public key', async () => {
  const prisma = fakePrisma()
  const legacy = (await svc(prisma, { RUNLY_OFFLINE_ALLOW_DB_KEY: 'true' }).trust()).keys[0]
  const env = generateKeyPair()
  const t = await svc(prisma, { RUNLY_OFFLINE_SIGNING_KEY: env.pkcs8 }).trust()
  assert.equal(t.keys[0].publicKey, env.publicKey)
  assert.ok(t.keys.some((k) => k.kid === legacy.kid), 'legacy public key still trusted for earlier grants')
  const stored = JSON.parse(prisma.rows.get('offline_signing_keys'))
  assert.equal(stored.current.pkcs8, undefined)
  assert.ok(!JSON.stringify(stored).includes('pkcs8'))
  assert.equal(t.endorsements.length, 1)
  const accepted = await acceptEndorsement(t.endorsements[0], { keys: [legacy], instanceId: t.instanceId }, verifyEd25519)
  assert.equal(accepted.ok, true)
  assert.ok(accepted.trust.keys.some((k) => k.kid === t.keys[0].kid))
})

// ---- F03-A P0: retirement of a compromised key, integrated in the instance --------------------------------------
import { signTrustUpdate, applyTrustUpdate, initialTrust } from '@runly/local-identity'
import { signerFor, verifyB64 } from '@runly/local-identity/node'
import { createHash } from 'node:crypto'
const kid = (pk) => createHash('sha256').update(pk).digest('base64url').slice(0, 16)

test('retirement by the recovery authority: published to devices, the retired key never signs again, forged or replayed updates are ignored', async () => {
  const prisma = fakePrisma()
  const k1 = generateKeyPair(), k2 = generateKeyPair(), recovery = generateKeyPair(), attacker = generateKeyPair()
  const env1 = { RUNLY_OFFLINE_SIGNING_KEY: k1.pkcs8, RUNLY_OFFLINE_RECOVERY_PUBLIC_KEY: recovery.publicKey }
  const s1 = svc(prisma, env1)
  const t0 = await s1.trust()
  assert.equal(t0.recoveryKey, recovery.publicKey, 'devices pin the recovery PUBLIC key at provisioning')
  assert.equal(t0.trustVersion, 1)
  assert.ok(!JSON.stringify(t0).includes(recovery.pkcs8))
  // A device pinned now (same contract as the Rust runtime).
  let device = initialTrust({ instanceId: t0.instanceId, keys: t0.keys, recoveryKey: t0.recoveryKey })

  // An update signed by an operational key (or anyone but the recovery authority) is ignored by the instance.
  const forged = await signTrustUpdate({ instanceId: t0.instanceId, trustVersion: 2, action: 'RETIRE', retireKids: [kid(k2.publicKey)], keepKids: [], addKeys: [{ kid: kid(attacker.publicKey), publicKey: attacker.publicKey }], minGrantSerial: 0 }, signerFor(k1.privateKey))
  prisma.rows.set('offline_trust_updates', JSON.stringify([forged]))
  assert.equal((await s1.trust()).trustVersion, 1)
  assert.ok(!(await s1.trust()).keys.some((k) => k.publicKey === attacker.publicKey))

  // The recovery authority retires k1 and adds k2.
  const retire = await signTrustUpdate({ instanceId: t0.instanceId, trustVersion: 2, action: 'RETIRE', retireKids: [kid(k1.publicKey)], keepKids: [], addKeys: [{ kid: kid(k2.publicKey), publicKey: k2.publicKey }], minGrantSerial: 0 }, signerFor(recovery.privateKey))
  prisma.rows.set('offline_trust_updates', JSON.stringify([retire]))
  const t1 = await s1.trust()
  assert.equal(t1.trustVersion, 2)
  assert.deepEqual(t1.keys.map((k) => k.kid), [kid(k2.publicKey)])
  assert.deepEqual(t1.retired.map((k) => k.kid), [kid(k1.publicKey)])
  assert.equal(t1.trustUpdates.length, 1)
  // Still configured with k1: the instance refuses to sign (grants, acks, recovery tokens).
  await assert.rejects(s1.sign('x'), { code: 'KEY_RETIRED' })
  // The device applies what the instance publishes.
  const r = await applyTrustUpdate(device, t1.trustUpdates[0], verifyB64)
  assert.equal(r.ok, true)
  device = r.state
  assert.deepEqual(device.keys.map((k) => k.kid), [kid(k2.publicKey)])
  // With the new key configured, signing works again.
  const s2 = svc(prisma, { ...env1, RUNLY_OFFLINE_SIGNING_KEY: k2.pkcs8 })
  assert.ok((await s2.sign('x')).sig)
  // Replaying the same update as v3 (rollback/replay) breaks the sequence and is not published.
  prisma.rows.set('offline_trust_updates', JSON.stringify([retire, { ...retire, trustVersion: 3 }]))
  assert.equal((await s2.trust()).trustVersion, 2)
})
