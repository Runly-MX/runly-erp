import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { signTrustUpdate, encodeSigned, ENDORSEMENT_VERSION } from '@runly/local-identity'
import { generateKeyPair, signerFor } from '@runly/local-identity/node'
import { pinTrust, advanceEdgeTrust } from '../edge-trust.js'

const kidOf = (pk) => createHash('sha256').update(pk).digest('base64url').slice(0, 16)
const key = () => { const k = generateKeyPair(); return { ...k, kid: kidOf(k.publicKey) } }
const pub = (k) => ({ kid: k.kid, publicKey: k.publicKey })
const I = 'inst-1'
const endorse = (by, k) => encodeSigned({ v: ENDORSEMENT_VERSION, iss: { instanceId: I, kid: by.kid }, instanceId: I, key: pub(k), iat: 1 }, signerFor(by.privateKey))

test('F03-D: the Edge advances central trust only through endorsements and recovery-signed updates', async () => {
  const recovery = key(), k1 = key(), k2 = key(), k3 = key(), rogue = key()
  const pinned = pinTrust({ instanceId: I, keys: [pub(k1)], recoveryKey: recovery.publicKey, trustVersion: 1 })

  // Ordinary rotation: k2 endorsed by k1 is trusted; an unendorsed key the central lists is not.
  const r1 = await advanceEdgeTrust(pinned, { instanceId: I, keys: [pub(k1), pub(k2), pub(rogue)], endorsements: [await endorse(k1, k2)], recoveryKey: recovery.publicKey, trustVersion: 1 })
  assert.ok(r1.ok)
  assert.deepEqual(r1.pinned.keys.map((k) => k.kid).sort(), [k1.kid, k2.kid].sort())

  // Compromise: the recovery authority retires k1 (and, by cascade, k2 it endorsed) and adds k3.
  const retire = await signTrustUpdate({ instanceId: I, trustVersion: 2, action: 'RETIRE', retireKids: [k1.kid, k2.kid], addKeys: [pub(k3)], keepKids: [], minGrantSerial: 0 }, signerFor(recovery.privateKey))
  const offered = { instanceId: I, keys: [pub(k3)], retired: [pub(k1), pub(k2)], endorsements: [await endorse(k1, k2)], recoveryKey: recovery.publicKey, trustVersion: 2, trustUpdates: [retire] }
  const r2 = await advanceEdgeTrust(r1.pinned, offered)
  assert.ok(r2.ok)
  assert.deepEqual(r2.pinned.keys.map((k) => k.kid), [k3.kid])
  assert.deepEqual(r2.pinned.retired, [k1.kid, k2.kid].sort())

  // A retired key never returns, even endorsed again or listed by the central.
  const back = await advanceEdgeTrust(r2.pinned, { ...offered, keys: [pub(k3), pub(k1)], retired: [], endorsements: [await endorse(k3, k1)] })
  assert.ok(back.ok)
  assert.deepEqual(back.pinned.keys.map((k) => k.kid), [k3.kid])

  // Rollback to the trust before the retirement is refused.
  assert.equal((await advanceEdgeTrust(r2.pinned, { instanceId: I, keys: [pub(k1), pub(k2)], recoveryKey: recovery.publicKey, trustVersion: 1 })).code, 'ROLLBACK')
  // The compromised key cannot sign the retirement: only the pinned recovery authority can.
  const forged = await signTrustUpdate({ instanceId: I, trustVersion: 2, action: 'RETIRE', retireKids: [k3.kid], addKeys: [pub(rogue)], keepKids: [], minGrantSerial: 0 }, signerFor(k1.privateKey))
  assert.equal((await advanceEdgeTrust(r1.pinned, { ...offered, trustUpdates: [forged] })).code, 'RECOVERY_SIGNATURE_REQUIRED')
  // A central that swaps the recovery authority is refused.
  assert.equal((await advanceEdgeTrust(r2.pinned, { ...offered, recoveryKey: rogue.publicKey })).code, 'RECOVERY_KEY_CHANGED')
  // A version jump without the intermediate updates is refused.
  assert.equal((await advanceEdgeTrust(r1.pinned, { ...offered, trustVersion: 3 })).code, 'VERSION_GAP')
})
