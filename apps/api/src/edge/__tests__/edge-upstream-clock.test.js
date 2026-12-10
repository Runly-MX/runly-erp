import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { signDelegation } from '@runly/local-identity'
import { generateKeyPair, signerFor, rawPublicKey, privateKeyFromPkcs8 } from '@runly/local-identity/node'
import { createUpstream } from '../edge-upstream.js'
import { pinTrust, verificationTrust } from '../edge-trust.js'

test('F03-D: setting the clock back never revives an expired delegation (monotonic clock floor)', async () => {
  const central = generateKeyPair(), edgeKey = generateKeyPair()
  const kid = createHash('sha256').update(central.publicKey).digest('base64url').slice(0, 16)
  const t0 = 1_800_000_000_000
  const ids = { edgeId: 'e1', companyId: 'c1', outletId: 'o1' }
  const token = await signDelegation({ centralInstanceId: 'i1', ...ids, edgeKey: rawPublicKey(privateKeyFromPkcs8(edgeKey.pkcs8)), generation: 1, resources: { sales: ['consolidate'] }, notBefore: t0 - 1000, notAfter: t0 + 10_000, iat: t0 }, { kid, sign: signerFor(central.privateKey) })
  const pinnedTrust = pinTrust({ instanceId: 'i1', keys: [{ kid, publicKey: central.publicKey }], trustVersion: 1 })
  const make = (clockFloor, clock) => createUpstream({ prisma: {}, events: {}, now: () => clock.t,
    edge: { identity: { ...ids, mode: 'HYBRID' }, signingPkcs8: edgeKey.pkcs8, dataDir: 'unused',
      upstream: { url: 'https://central.test', pinnedTrust, trust: verificationTrust(pinnedTrust), linkState: 'ACTIVE', delegation: token, delegationIat: t0, minGeneration: 1, clockFloor } } })

  const clock = { t: t0 }
  const fresh = make(t0, clock)
  await fresh.init()
  assert.equal(fresh.delegation()?.generation, 1)
  clock.t = t0 + 11_000
  assert.equal(fresh.delegation(), null) // really expired

  // An Edge that already saw t0 + 20 s (its own clock or the central serverTime) and whose clock is then set back.
  const back = { t: t0 }
  const rolled = make(t0 + 20_000, back)
  await rolled.init()
  assert.equal(rolled.delegation(), null)
  assert.equal(rolled.clock(), t0 + 20_000)
})
