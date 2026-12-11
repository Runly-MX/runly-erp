import { useEffect, useRef } from 'react'
import { attachKeyboard, createScanEngine, DEFAULT_PROFILE } from '@runly/core/scan'

// F04-C: the shared Runly Scan Engine for this window (same contract as Runly POS, runly.scan-event/v1), on the app's own
// key events only (no global hook). Unlike the POS, the keyboard listener exists ONLY while some screen holds a context:
// with none held, no key in the desktop app is looked at, swallowed or rolled back. The default keyboard profile applies
// (Enter suffix, 35 ms) until profiles exist outside POS. Not exposed to RME3 CUSTOM views: first-party screens only.
let engine = null
let keyboard = null
let held = 0

function hold() {
  engine ??= createScanEngine({ appId: 'runly.desktop' })
  if (held++ === 0) keyboard = attachKeyboard({ target: window, engine, profile: () => DEFAULT_PROFILE })
  return engine
}
function unhold() { if (--held === 0) { keyboard?.detach(); keyboard = null } }

/** Acquires `ctx` (attaching the keyboard listener if it is the first); returns a release that is safe to call twice. */
export function holdScanContext(ctx) {
  const release = hold().acquire(ctx)
  let done = false
  return () => { if (!done) { done = true; release(); unhold() } }
}

/**
 * Holds a scan context while `active` (e.g. while a field has focus) and releases it on deactivate or unmount, so a
 * screen never keeps a subscription after navigation. `onScan(event)` always sees the latest render's handler.
 * Re-acquiring the same id replaces the previous registration (no duplicates). `ctx` must be a stable object.
 */
export function useScanContext(ctx, active, onScan) {
  const handler = useRef(onScan)
  handler.current = onScan
  useEffect(() => {
    if (!active || typeof window === 'undefined') return undefined
    return holdScanContext({ ...ctx, onScan: (ev) => handler.current(ev) })
  }, [active, ctx])
}

/** For tests and diagnostics: the contexts currently held and whether the keyboard listener is attached. */
export const scanEngineState = () => ({ contexts: engine?.contexts() ?? [], listening: !!keyboard })
