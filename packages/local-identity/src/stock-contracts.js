// F02-A: offline stock contract for F02-B. Nothing here moves stock. It states what a till may promise when it
// cannot talk to the instance. Missing information NEVER means unlimited stock.
export const AVAILABILITY = Object.freeze(['GUARANTEED', 'INFORMATIVE', 'UNKNOWN', 'EXCEPTION_ALLOWED', 'BLOCKED'])
export const STOCK_POLICIES = Object.freeze(['QUOTA_ONLY', 'ONLINE_ONLY', 'ALLOW_NEGATIVE'])
const DEC3 = /^\d+(\.\d{1,3})?$/
const milli = (s) => { const [w, f = ''] = String(s).split('.'); return BigInt(w + f.padEnd(3, '0')) }

/**
 * Terminal quota: stock the instance ASSIGNED to this terminal (a counted, signed assignment with a version),
 * not the outlet's shown stock. Two disconnected tills each hold their own quota and cannot oversell the
 * outlet together; what the outlet shows is only informative.
 */
export function validateQuota(q) {
  const e = []
  for (const k of ['itemId', 'terminalId', 'assignmentId']) if (typeof q?.[k] !== 'string' || !q[k]) e.push(k)
  if (!DEC3.test(q?.assigned ?? '')) e.push('assigned')
  if (!Number.isInteger(q?.version) || q.version < 1) e.push('version')
  if (!Number.isFinite(q?.expiresAt)) e.push('expiresAt')
  return e
}

/** Remaining quota = assigned - sold locally (sum of this terminal's committed lines since the assignment). */
export function remainingQuota(q, soldLocal) { return milli(q.assigned) - milli(soldLocal) }

/**
 * Decision for adding `qty` of one item to a sale while offline.
 * item: { trackStock, policy, informative?: string }, quota?: validated quota, soldLocal: string, now: ms
 * Returns { allow, availability, reason }.
 */
export function decideLine({ item, quota, soldLocal = '0', qty, now }) {
  if (!DEC3.test(qty ?? '') || milli(qty) <= 0n) return { allow: false, availability: 'BLOCKED', reason: 'INVALID_QUANTITY' }
  if (item?.trackStock === false) return { allow: true, availability: 'GUARANTEED', reason: 'UNTRACKED' } // explicit flag from the instance, never inferred from absence
  if (item?.trackStock !== true) return { allow: false, availability: 'UNKNOWN', reason: 'STOCK_POLICY_UNKNOWN' }
  const policy = item.policy ?? 'QUOTA_ONLY'
  if (policy === 'ONLINE_ONLY') return { allow: false, availability: 'UNKNOWN', reason: 'REQUIRES_CONNECTION' }
  if (quota && validateQuota(quota).length === 0 && quota.expiresAt > now) {
    const left = remainingQuota(quota, soldLocal)
    if (left >= milli(qty)) return { allow: true, availability: 'GUARANTEED', reason: 'WITHIN_TERMINAL_QUOTA' }
    if (policy === 'ALLOW_NEGATIVE') return { allow: true, availability: 'EXCEPTION_ALLOWED', reason: 'QUOTA_EXCEEDED_NEGATIVE_AUTHORISED', reconcile: true }
    return { allow: false, availability: 'BLOCKED', reason: 'QUOTA_EXCEEDED' }
  }
  if (policy === 'ALLOW_NEGATIVE') return { allow: true, availability: 'EXCEPTION_ALLOWED', reason: 'NO_VALID_QUOTA_NEGATIVE_AUTHORISED', reconcile: true }
  // The informative (downloaded) figure is shown to the cashier but never authorises a sale on its own.
  return { allow: false, availability: item.informative !== undefined ? 'INFORMATIVE' : 'UNKNOWN', reason: 'NO_VALID_QUOTA' }
}
