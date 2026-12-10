// F03-D: how a hybrid Edge advances its pinned trust in the central instance. The central answers its whole trust on
// every contact; the Edge never adopts it blindly. Pinned at linking: the central recovery authority key and the trust
// version. Afterwards a key becomes trusted only through an endorsement by a key the Edge already trusts or through an
// update signed by the pinned recovery authority; a retired key never comes back; the version never goes down. Retired
// keys stay listed only to explain historical records: nothing new signed by them is accepted.
import { acceptEndorsement, trustUpdateMessage } from '@runly/local-identity'
import { verifyEd25519, verifyB64 } from '@runly/local-identity/node'

/** First pin, from the trust the central returned at enrollment (over the pinned TLS channel, before approval). */
export function pinTrust(t) {
  const retired = new Set((t.retired ?? []).map((k) => k.kid))
  return { instanceId: t.instanceId, recoveryKey: t.recoveryKey ?? null, trustVersion: t.trustVersion ?? 1,
    keys: (t.keys ?? []).filter((k) => !retired.has(k.kid)).map(({ kid, publicKey }) => ({ kid, publicKey })), retired: [...retired] }
}

/**
 * pinned = { instanceId, recoveryKey, trustVersion, keys, retired: [kid] }; offered = the central's trust() answer.
 * Returns { ok: true, pinned, changed } or { ok: false, code } (the Edge keeps its previous trust).
 */
export async function advanceEdgeTrust(pinned, offered, verifyKey = verifyB64) {
  if (!offered || offered.instanceId !== pinned.instanceId) return { ok: false, code: 'WRONG_INSTANCE' }
  // A recovery authority, once pinned, never changes through the central answer (a compromised server cannot swap it).
  if (pinned.recoveryKey && offered.recoveryKey !== pinned.recoveryKey) return { ok: false, code: 'RECOVERY_KEY_CHANGED' }
  const version = Number.isInteger(offered.trustVersion) ? offered.trustVersion : 1
  if (version < pinned.trustVersion) return { ok: false, code: 'ROLLBACK' }
  const retired = new Set(pinned.retired ?? [])
  let keys = (pinned.keys ?? []).filter((k) => !retired.has(k.kid))
  const updates = (offered.trustUpdates ?? []).filter((u) => u.trustVersion > pinned.trustVersion).sort((a, b) => a.trustVersion - b.trustVersion)
  if (version > pinned.trustVersion) {
    const recoveryKey = pinned.recoveryKey ?? offered.recoveryKey
    if (!recoveryKey) return { ok: false, code: 'NO_RECOVERY_AUTHORITY' }
    if (updates.length !== version - pinned.trustVersion || updates.some((u, i) => u.trustVersion !== pinned.trustVersion + i + 1)) return { ok: false, code: 'VERSION_GAP' }
    for (const u of updates) {
      if (u.instanceId !== pinned.instanceId || !['ROTATE', 'RETIRE'].includes(u.action)) return { ok: false, code: 'BAD_UPDATE' }
      if (!await verifyKey(recoveryKey, trustUpdateMessage(u), String(u.signature ?? ''))) return { ok: false, code: 'RECOVERY_SIGNATURE_REQUIRED' }
      for (const kid of u.retireKids ?? []) retired.add(kid)
      keys = keys.filter((k) => !retired.has(k.kid))
      for (const k of u.addKeys ?? []) if (!retired.has(k.kid) && !keys.some((x) => x.kid === k.kid)) keys.push({ kid: k.kid, publicKey: k.publicKey })
    }
  }
  // The central's own cascade (keys endorsed by a retired key) can only retire more, never less.
  for (const k of offered.retired ?? []) retired.add(k.kid)
  keys = keys.filter((k) => !retired.has(k.kid))
  // Ordinary rotation: a new key endorsed by a key still trusted. Repeat so a chain of endorsements is followed.
  for (let grew = true; grew;) {
    grew = false
    for (const e of offered.endorsements ?? []) {
      const r = await acceptEndorsement(e, { instanceId: pinned.instanceId, keys }, verifyEd25519)
      if (!r.ok) continue
      const added = r.trust.keys.find((k) => !keys.some((x) => x.kid === k.kid))
      if (added && !retired.has(added.kid)) { keys = r.trust.keys; grew = true }
    }
  }
  const next = { instanceId: pinned.instanceId, recoveryKey: pinned.recoveryKey ?? offered.recoveryKey ?? null, trustVersion: version, keys, retired: [...retired].sort() }
  return { ok: true, pinned: next, changed: JSON.stringify(next) !== JSON.stringify({ ...pinned, retired: [...(pinned.retired ?? [])].sort() }) }
}

/** What verifyDelegation, acks and bundles use: only keys trusted NOW. */
export const verificationTrust = (pinned) => ({ instanceId: pinned.instanceId, keys: pinned.keys })
