// Local operator PIN: lockout policy shared by every runtime. The verifier itself lives in the native vault
// (PBKDF2 + device-bound pepper sealed by the OS); this module only decides when an attempt may run.
// A failed attempt is recorded BEFORE the PIN is checked, so killing the app mid-check cannot reset it.

export const PIN_POLICY = Object.freeze({
  minLength: 6, // ADR-09: 6 digits recommended; 4 is too weak for an offline-verifiable secret
  freeAttempts: 5,
  baseLockMs: 60_000,
  maxLockMs: 24 * 3_600_000,
  pbkdf2Iterations: 210_000,
})

export function validatePinFormat(pin) {
  return typeof pin === 'string' && /^\d+$/.test(pin) && pin.length >= PIN_POLICY.minLength && pin.length <= 12 && !/^(\d)\1+$/.test(pin)
}

export function lockDuration(failures, policy = PIN_POLICY) {
  if (failures < policy.freeAttempts) return 0
  return Math.min(policy.baseLockMs * 2 ** (failures - policy.freeAttempts), policy.maxLockMs)
}

/** Before checking: may an attempt run now? Returns { allowed, retryAt, state } where state already counts it. */
export function beginAttempt(state = { failures: 0, lockedUntil: 0 }, now, policy = PIN_POLICY) {
  if (now < (state.lockedUntil ?? 0)) return { allowed: false, retryAt: state.lockedUntil, state }
  const failures = (state.failures ?? 0) + 1 // pessimistic: counted as failed until proven right
  return { allowed: true, state: { failures, lockedUntil: now + lockDuration(failures, policy) } }
}

/** After checking. A correct PIN clears the counter; a wrong one keeps the pessimistic count and lock. */
export function finishAttempt(pendingState, correct) {
  return correct ? { failures: 0, lockedUntil: 0 } : pendingState
}
