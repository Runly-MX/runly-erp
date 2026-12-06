// F02-A: verifiable retirement of a compromised signing key (design + reference implementation, pure).
// Today a device only EXTENDS its trust (endorsements). Retiring a key cannot be authorised by that key itself, so a
// SEPARATE recovery authority key is pinned at provisioning (held offline, never in instance_config). Only it can
// retire keys. Versions are strictly sequential and stored by the device (anti-rollback). NOT wired into the Rust
// runtime yet: until it is, production still needs re-provisioning after a compromise (see the F02-A report).
export const TRUST_UPDATE_VERSION = 'runly.trust-update/v1'
export const TRUST_ACTIONS = Object.freeze(['ROTATE', 'RETIRE'])

export const trustUpdateMessage = (u) => [TRUST_UPDATE_VERSION, u.instanceId, String(u.trustVersion), u.action, [...(u.retireKids ?? [])].sort().join(','),
  (u.addKeys ?? []).map((k) => `${k.kid}:${k.publicKey}`).sort().join(','), String(u.minGrantSerial ?? 0)].join('|')

/** state = { instanceId, trustVersion, keys:[{kid,publicKey}], recoveryKey, minGrantSerial } */
export const initialTrust = ({ instanceId, keys, recoveryKey }) => ({ instanceId, trustVersion: 1, keys: [...keys], recoveryKey, minGrantSerial: 0 })

/** verify(publicKey, message, signature) -> Promise<boolean>. Returns the next state or why not. Never mutates `state`. */
export async function applyTrustUpdate(state, update, verify) {
  if (!state?.recoveryKey) return { ok: false, code: 'NO_RECOVERY_AUTHORITY' } // legacy devices: re-provision
  if (!TRUST_ACTIONS.includes(update?.action)) return { ok: false, code: 'BAD_ACTION' }
  if (update.instanceId !== state.instanceId) return { ok: false, code: 'OTHER_INSTANCE' }
  if (update.trustVersion <= state.trustVersion) return { ok: false, code: 'ROLLBACK' }
  if (update.trustVersion !== state.trustVersion + 1) return { ok: false, code: 'VERSION_GAP' }
  const msg = trustUpdateMessage(update)
  if (update.action === 'ROTATE') {
    // Extends trust: an already trusted key may authorise it (ordinary rotation), or the recovery authority.
    const signer = (state.keys ?? []).find((k) => k.kid === update.signedBy)
    const viaKey = signer && (await verify(signer.publicKey, msg, update.signature))
    if (!viaKey && !(await verify(state.recoveryKey, msg, update.signature))) return { ok: false, code: 'BAD_SIGNATURE' }
    if (update.retireKids?.length) return { ok: false, code: 'ROTATE_CANNOT_RETIRE' }
  } else {
    // Retirement is authorised ONLY by the recovery authority: a compromised signing key must not be able to vouch for itself or others.
    if (!(await verify(state.recoveryKey, msg, update.signature))) return { ok: false, code: 'RECOVERY_SIGNATURE_REQUIRED' }
  }
  const retire = new Set(update.retireKids ?? [])
  const keys = [...state.keys.filter((k) => !retire.has(k.kid)), ...(update.addKeys ?? [])]
  if (new Set(keys.map((k) => k.kid)).size !== keys.length) return { ok: false, code: 'DUPLICATE_KID' }
  if (!keys.length) return { ok: false, code: 'WOULD_LEAVE_NO_KEY' }
  if (update.action === 'RETIRE' && !(update.addKeys ?? []).length && keys.length === state.keys.length) return { ok: false, code: 'NOTHING_RETIRED' }
  const minGrantSerial = Math.max(state.minGrantSerial ?? 0, update.minGrantSerial ?? 0)
  return { ok: true, state: { ...state, trustVersion: update.trustVersion, keys, minGrantSerial } }
}
/** A grant is accepted only if signed by a CURRENTLY trusted key and its serial is above the recovery floor. */
export const grantAcceptable = (state, { kid, serial }) => (state.keys ?? []).some((k) => k.kid === kid) && serial >= (state.minGrantSerial ?? 0)
