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
