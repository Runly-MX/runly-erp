// Keyboard-wedge assembler (F04-C): readers that emulate a keyboard (USB HID, Bluetooth HID) type a code and a suffix.
// It listens ONLY to key events this window already receives while focused (capture phase on the app's own window):
// no global hook, nothing from other applications, no administrator rights. Timing is an auxiliary signal, never proof
// of a physical reader: a burst counts as a scan only when it is fast AND ends in the configured suffix, or when the
// configured prefix matched. A scan's Enter/Tab is swallowed, so it can never press a button or confirm a dialog, and the
// characters it typed into a field are rolled back. In a blocked (sensitive) context even a short fast tail is swallowed.

const editable = (el) => !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && typeof el.value === 'string'
const swallow = (e) => { e.preventDefault(); e.stopImmediatePropagation?.(); e.stopPropagation?.() }

/**
 * @param {object} o
 * @param {EventTarget} o.target       the app window (or a test double)
 * @param {object}      o.engine       createScanEngine() instance
 * @param {() => object} o.profile     current checked profile (prefix, suffix, minLength, maxLength, maxGapMs, profileId)
 * @param {() => number} [o.now]       monotonic ms
 * @param {() => boolean} [o.paused]  true while a setup wizard records raw keys itself
 */
export function attachKeyboard({ target, engine, profile, now = () => performance.now(), paused = () => false, setTimer = (f, ms) => setTimeout(f, ms), clearTimer = (t) => clearTimeout(t) }) {
  let burst = null
  let idle = null
  let lastChar = null // last printable key of ANY burst, cleared by Enter/Tab/other keys
  const restore = (b) => { if (b && editable(b.target) && b.snapshot != null) b.target.value = b.snapshot }
  const send = (b, body, prefixed, p) => engine.submit({ raw: body, origin: prefixed ? 'KEYBOARD_PROFILE' : 'KEYBOARD_INFERRED', transport: 'KEYBOARD_WEDGE', profileId: p.profileId ?? null })
  const split = (b, p) => { const prefixed = !!p.prefix && b.chars.startsWith(p.prefix); return { prefixed, body: prefixed ? b.chars.slice(p.prefix.length) : b.chars } }

  function finishIdle() {
    idle = null
    const b = burst, p = profile(); burst = null
    if (!b || b.hiccup || p.suffix !== 'NONE') return
    const { prefixed, body } = split(b, p)
    if (body.length >= p.minLength && body.length <= p.maxLength) { restore(b); send(b, body, prefixed, p) }
  }

  function handle(e) {
    if (paused() || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) { burst = null; return }
    const t = now(), p = profile()
    if (typeof e.key === 'string' && e.key.length === 1) {
      // F04-D: a burst that starts right after another key (one gap a little over maxGapMs) is the tail of something longer:
      // inferring it as a read would deliver a TRUNCATED code ("KU25X1" for "SKU25X1"). It is left to the person's path.
      if (!burst || t - burst.last > p.maxGapMs) burst = { chars: '', last: t, target: e.target, snapshot: editable(e.target) ? e.target.value : null, hiccup: lastChar !== null && t - lastChar <= p.maxGapMs * 4 }
      burst.chars += e.key; burst.last = t; lastChar = t
      // A configured prefix identifies the profile: from then on the reader's characters never reach a field.
      if (p.prefix && burst.chars.length >= p.prefix.length && burst.chars.startsWith(p.prefix)) swallow(e)
      if (p.suffix === 'NONE') { if (idle) clearTimer(idle); idle = setTimer(finishIdle, p.maxGapMs * 3) }
      return
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      const b = burst; burst = null; lastChar = null
      const fast = !!b && t - b.last <= p.maxGapMs * 2
      const suffixOk = (e.key === 'Enter' && p.suffix === 'ENTER') || (e.key === 'Tab' && p.suffix === 'TAB')
      if (b && fast) {
        const { prefixed, body } = split(b, p)
        if ((prefixed || (suffixOk && !b.hiccup)) && body.length >= p.minLength && body.length <= p.maxLength) { swallow(e); restore(b); send(b, body, prefixed, p); return }
        // Cannot tell a short code from fast typing: where an action is sensitive, the Enter never goes through.
        if (b.chars.length >= 3 && engine.isBlocked()) { swallow(e); restore(b); send(b, body, prefixed, p); return }
      }
      const ctx = engine.active()
      if (e.key === 'Enter' && ctx?.input && e.target === ctx.input) {
        swallow(e)
        // Taken and cleared at once: keys typed while this read is still being handled start a new value, never append to
        // it. Blocked: the text stays and the engine answers BLOCKED, so the person is told why nothing happened.
        const raw = ctx.input.value
        if (!engine.isBlocked()) ctx.input.value = ''
        if (raw.trim()) engine.submit({ raw, origin: 'MANUAL', transport: 'KEYBOARD' })
      }
      return
    }
    if (e.key !== 'Shift' && e.key !== 'CapsLock') {
      // A suffix-less read still waiting for its idle timer is finished now, before this key (F8) reaches the app.
      if (idle && p.suffix === 'NONE') { clearTimer(idle); finishIdle() }
      burst = null; lastChar = null
    }
  }
  const reset = () => { burst = null; lastChar = null }
  target.addEventListener('keydown', handle, true)
  target.addEventListener('blur', reset)
  return { handle, detach() { target.removeEventListener('keydown', handle, true); target.removeEventListener('blur', reset); if (idle) clearTimer(idle) } }
}
