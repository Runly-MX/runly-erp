// Offline authorization grant: a document the instance signs (Ed25519) for one provisioned device.
// Token = base64url(JSON claims) + "." + base64url(signature over the first part's ASCII bytes).
// The same format is verified by the native runtime (apps/local-runtime, Rust) and here (server, tests,
// future web runtimes). Verification never trusts the claims before the signature.

export const GRANT_VERSION = 'runly.offline-grant/v1'
export const ENDORSEMENT_VERSION = 'runly.offline-key-endorsement/v1'
export const PROVISION_PROOF_VERSION = 'runly.offline-provision/v1'
export const RENEW_PROOF_VERSION = 'runly.offline-renew/v1'

const enc = new TextEncoder()
const dec = new TextDecoder()

export function b64urlEncode(bytes) {
  const raw = typeof bytes === 'string' ? enc.encode(bytes) : bytes
  let s = ''
  for (const b of raw) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
export function b64urlDecode(text) {
  const s = atob(String(text).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(s, (c) => c.charCodeAt(0))
}

// Fixed-format messages a device signs. The device never signs caller-chosen bytes.
export const provisionMessage = ({ instanceId, companyId, appId, requestId, devicePublicKey }) =>
  [PROVISION_PROOF_VERSION, instanceId, companyId, appId, requestId, devicePublicKey].join('|')
export const renewMessage = ({ instanceId, deviceId, serial, timestamp }) =>
  [RENEW_PROOF_VERSION, instanceId, deviceId, String(serial), String(timestamp)].join('|')

// sign(bytes) -> signature bytes (issuer private key; server side only).
export async function encodeSigned(claims, sign) {
  const payload = b64urlEncode(JSON.stringify(claims))
  return `${payload}.${b64urlEncode(await sign(enc.encode(payload)))}`
}

// verify(publicKeyRaw, data, signature) -> boolean. Returns the claims only when one trusted key verifies.
export async function decodeVerified(token, keys, verify) {
  const parts = String(token ?? '').split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, code: 'MALFORMED' }
  let claims
  try { claims = JSON.parse(dec.decode(b64urlDecode(parts[0]))) } catch { return { ok: false, code: 'MALFORMED' } }
  const key = (keys ?? []).find((k) => k.kid === claims?.iss?.kid)
  if (!key) return { ok: false, code: 'UNKNOWN_KEY' }
  let sig
  try { sig = b64urlDecode(parts[1]) } catch { return { ok: false, code: 'MALFORMED' } }
  if (!(await verify(b64urlDecode(key.publicKey), enc.encode(parts[0]), sig))) return { ok: false, code: 'BAD_SIGNATURE' }
  return { ok: true, claims }
}

/**
 * Checks a grant for this device. `trust` = { instanceId, keys:[{kid, publicKey}] } pinned at provisioning;
 * `device` = { deviceId, publicKey } of this installation; `expect` = { companyId, appId };
 * `state` = { highestSerial, highWater } kept by the device (anti-rollback and clock floor).
 * Returns { ok, code, claims }. Expiry is not checked here: decide() treats expired grants per intent.
 */
export async function verifyGrant(token, { trust, device, expect = {}, state = {}, verify }) {
  const decoded = await decodeVerified(token, trust?.keys, verify)
  if (!decoded.ok) return decoded
  const c = decoded.claims
  if (c.v !== GRANT_VERSION) return { ok: false, code: 'WRONG_VERSION' }
  if (c.instanceId !== trust.instanceId || c.iss?.instanceId !== trust.instanceId) return { ok: false, code: 'WRONG_INSTANCE' }
  if (c.deviceId !== device?.deviceId || c.deviceKey !== device?.publicKey) return { ok: false, code: 'WRONG_DEVICE' }
  if (expect.companyId && c.companyId !== expect.companyId) return { ok: false, code: 'WRONG_COMPANY' }
  if (expect.appId && c.appId !== expect.appId) return { ok: false, code: 'WRONG_APP' }
  if (!Number.isInteger(c.serial) || c.serial < (state.highestSerial ?? 0)) return { ok: false, code: 'ROLLBACK' }
  if (!(c.exp > c.iat)) return { ok: false, code: 'MALFORMED' }
  return { ok: true, claims: c }
}

/** A new instance key is trusted only when a key the device already trusts endorsed it. */
export async function acceptEndorsement(token, trust, verify) {
  const decoded = await decodeVerified(token, trust?.keys, verify)
  if (!decoded.ok) return decoded
  const c = decoded.claims
  if (c.v !== ENDORSEMENT_VERSION || c.instanceId !== trust.instanceId || !c.key?.kid || !c.key?.publicKey) return { ok: false, code: 'MALFORMED' }
  if (trust.keys.some((k) => k.kid === c.key.kid)) return { ok: true, trust }
  return { ok: true, trust: { ...trust, keys: [...trust.keys, { kid: c.key.kid, publicKey: c.key.publicKey }] } }
}
