// Kiosk mode of the independent POS shell (spec 2026-12-17 section 3). A UI/application layer, NOT operating-system
// security: it hides the shell's chrome, locks the screen after inactivity and requires the signed-in operator's
// password to resume or the administrator's to leave. The OS-level lockdown (Assigned Access, shell replacement) is
// the machine administrator's job.
const KEY = 'runly-pos-kiosk'
export const DEFAULT_LOCK_AFTER_MS = 5 * 60_000
export const MIN_LOCK_AFTER_MS = 30_000

const readStorage = (storage = globalThis.localStorage) => { try { return JSON.parse(storage?.getItem(KEY) ?? 'null') } catch { return null } }

export function readKiosk(storage) {
  const saved = readStorage(storage)
  const lockAfterMs = Number.isFinite(saved?.lockAfterMs) ? Math.max(MIN_LOCK_AFTER_MS, saved.lockAfterMs) : DEFAULT_LOCK_AFTER_MS
  // A reload while locked stays locked: the lock lives in storage, not in memory.
  return { enabled: saved?.enabled === true, locked: saved?.enabled === true && saved?.locked === true, lockAfterMs }
}

export function writeKiosk(next, storage = globalThis.localStorage) {
  try { storage?.setItem(KEY, JSON.stringify({ enabled: next.enabled === true, locked: next.locked === true, lockAfterMs: next.lockAfterMs })) } catch { /* private mode: kiosk simply is not persisted */ }
  return next
}

export const enableKiosk = (state) => ({ ...state, enabled: true, locked: false })
export const lockKiosk = (state) => (state.enabled ? { ...state, locked: true } : state)
export const unlockKiosk = (state) => ({ ...state, locked: false })
export const disableKiosk = (state) => ({ ...state, enabled: false, locked: false })

// Who may leave kiosk mode: only someone holding the POS administration permission (checked again by re-authentication).
export const canExitKiosk = (can) => Boolean(can?.('pos.settings.manage'))

export function shouldLock({ state, lastActivityAt, now }) {
  return state.enabled && !state.locked && now - lastActivityAt >= state.lockAfterMs
}
