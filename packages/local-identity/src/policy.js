// Offline authorization modes and the local decision a runtime applies before a protected operation.

export const MODES = Object.freeze({
  ONLINE_ONLY: 'ONLINE_ONLY', // needs the remote authority now
  OFFLINE_AUTHORIZED: 'OFFLINE_AUTHORIZED', // allowed by a grant issued earlier and still valid
  LOCAL_PERMANENT: 'LOCAL_PERMANENT', // the authority lives on site (Edge); never an endless cloud grant
})

const HOUR = 3_600_000
const DAY = 24 * HOUR
// Server-side choices offered to an administrator. 30 days is the POS certification target; nothing longer.
export const VALIDITY_PRESETS = Object.freeze({ '24h': DAY, '7d': 7 * DAY, '15d': 15 * DAY, '30d': 30 * DAY })
export const MAX_DEVICE_VALIDITY_MS = 30 * DAY
export const DEFAULT_POLICY = Object.freeze({
  deviceValidityMs: 7 * DAY,
  operatorValidityMs: 7 * DAY, // ADR-08: an operator revalidates online at least this often
  readGraceMs: 3 * DAY, // local data stays readable this long after expiry; no new operations
  maxClockSkewMs: 10 * 60_000,
})

export function normalizePolicy(input = {}) {
  const pick = (v, d) => (Number.isFinite(v) && v > 0 ? v : d)
  const deviceValidityMs = Math.min(pick(input.deviceValidityMs, DEFAULT_POLICY.deviceValidityMs), MAX_DEVICE_VALIDITY_MS)
  return {
    deviceValidityMs,
    operatorValidityMs: Math.min(pick(input.operatorValidityMs, DEFAULT_POLICY.operatorValidityMs), deviceValidityMs),
    readGraceMs: Math.min(pick(input.readGraceMs, DEFAULT_POLICY.readGraceMs), 7 * DAY),
    maxClockSkewMs: Math.min(pick(input.maxClockSkewMs, DEFAULT_POLICY.maxClockSkewMs), HOUR),
  }
}

/**
 * Clock floor: the device remembers the latest time it has seen (its own clock, grant issue times, server
 * time at renewal). A clock set back past that floor blocks new operations. A clock set forward only makes
 * grants expire sooner, which fails safe. Returns { highWater, rollback }.
 */
export function observeClock(highWater = 0, now, skew = DEFAULT_POLICY.maxClockSkewMs) {
  if (now + skew < highWater) return { highWater, rollback: true }
  return { highWater: Math.max(highWater, now), rollback: false }
}

/**
 * intent: 'create' (new operation), 'read' (local data), 'sync' (send operations already recorded),
 * 'recover' (supervised export/recovery). Pending operations are never blocked by expiry: they were
 * legitimate when recorded and the server validates them again.
 */
export function decide({ claims, revoked = false, now, highWater = 0, userId, capability, intent = 'create', operatorVerifiedAt = null }) {
  if (intent === 'sync') return { allow: true, reason: 'SYNC_ALWAYS' }
  if (!claims) return { allow: false, reason: 'NOT_PROVISIONED' }
  if (revoked) return { allow: intent === 'recover' && hasCap(claims, userId, 'device.recover'), reason: 'REVOKED' }
  const skew = claims.maxClockSkewMs ?? DEFAULT_POLICY.maxClockSkewMs
  if (observeClock(Math.max(highWater, claims.iat), now, skew).rollback) {
    return { allow: intent === 'recover' && hasCap(claims, userId, 'device.recover'), reason: 'CLOCK_ROLLBACK' }
  }
  if (now + skew < claims.nbf) return { allow: false, reason: 'NOT_YET_VALID' }
  const user = claims.users?.find((u) => u.userId === userId)
  if (!user) return { allow: false, reason: 'UNKNOWN_USER' }
  if (intent === 'recover') return { allow: hasCap(claims, userId, 'device.recover'), reason: 'RECOVER' }
  if (!hasCap(claims, userId, capability)) return { allow: false, reason: 'CAPABILITY_DENIED' }
  if (intent === 'read') {
    return now < claims.exp + (claims.readGraceMs ?? 0) ? { allow: true, reason: now < claims.exp ? 'VALID' : 'READ_GRACE' } : { allow: false, reason: 'EXPIRED' }
  }
  if (now >= claims.exp) return { allow: false, reason: 'EXPIRED' }
  if (user.exp && now >= user.exp) return { allow: false, reason: 'OPERATOR_EXPIRED' }
  if (operatorVerifiedAt != null && claims.operatorValidityMs && now - operatorVerifiedAt > claims.operatorValidityMs) {
    return { allow: false, reason: 'OPERATOR_EXPIRED' }
  }
  return { allow: true, reason: 'VALID' }
}

function hasCap(claims, userId, capability) {
  const user = claims.users?.find((u) => u.userId === userId)
  return Boolean(user && capability && claims.capabilities?.includes(capability) && user.capabilities?.includes(capability))
}

/**
 * F02-E2: refund policy a POS grant carries (signed, so a cashier cannot widen it locally). Versioned: the device
 * copies `version` into every refund. Defaults are deliberately narrow; amounts are 2-decimal strings.
 */
export const DEFAULT_REFUND_POLICY = Object.freeze({ version: 1, windowDays: 30, maxAmount: '5000.00', nonReturnableProductIds: [], supervisor: 'ALWAYS', cashLimit: 'EXPECTED_CASH' })
export function normalizeRefundPolicy(input = {}) {
  const days = Number.isInteger(input?.windowDays) && input.windowDays >= 0 && input.windowDays <= 365 ? input.windowDays : DEFAULT_REFUND_POLICY.windowDays
  const max = /^\d{1,10}\.\d{2}$/.test(input?.maxAmount ?? '') ? input.maxAmount : DEFAULT_REFUND_POLICY.maxAmount
  const ids = Array.isArray(input?.nonReturnableProductIds) ? input.nonReturnableProductIds.filter((x) => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)).slice(0, 500) : []
  // Supervisor approval and the drawer cash limit are not relaxable in this version.
  return { version: Number.isInteger(input?.version) && input.version > 0 ? input.version : 1, windowDays: days, maxAmount: max, nonReturnableProductIds: ids, supervisor: 'ALWAYS', cashLimit: 'EXPECTED_CASH' }
}
