// Runly Scan Engine (F04-C): one capture contract for every surface (Runly POS Windows, Runly Desktop/Inventory, the
// Android adapters). A read becomes a versioned event and goes to exactly ONE consumer: the topmost context that is
// acquired and not blocked. Nothing here grants authority: a scan is input, like typing; the consumer (and Rust behind
// it) decides what it means. Metadata a source does not give (device, symbology) stays null; it is never guessed.
// Pure module: no DOM, no timers, no globals. The keyboard assembler lives in keyboard.js.

export const SCAN_EVENT_VERSION = 'runly.scan-event/v1'

/** Where a read came from. KEYBOARD_PROFILE: a configured prefix matched (proves the profile, NOT a physical reader);
 *  KEYBOARD_INFERRED: only fast typing ended by the suffix (an auxiliary signal, never proof of a reader). */
export const SCAN_ORIGINS = Object.freeze(['MANUAL', 'KEYBOARD_PROFILE', 'KEYBOARD_INFERRED', 'NATIVE', 'ANDROID_INTENT', 'CAMERA', 'LAB_SIMULATED'])
export const SCAN_TRANSPORTS = Object.freeze(['KEYBOARD', 'KEYBOARD_WEDGE', 'ANDROID_INTENT', 'CAMERA', 'NATIVE', 'LAB'])
export const CONTEXT_KINDS = Object.freeze(['ADD_PRODUCT', 'SEARCH_SALE', 'SERIAL', 'INVENTORY_LOOKUP', 'RECEIVING', 'TEXT', 'TEST'])
export const SCAN_LIMITS = Object.freeze({ maxLength: 256, recentEvents: 64 })

export const DEFAULT_PROFILE = Object.freeze({
  profileId: null, name: 'Teclado (sin configurar)', source: 'KEYBOARD', prefix: '', suffix: 'ENTER', minLength: 4, maxLength: 128, maxGapMs: 35,
  symbologies: [], normalize: { trim: true, upper: false }, autoConfirm: true, feedback: { sound: true, visual: true },
})

const GS = '\u001d' // GS1 group separator (FNC1) is data, not a control to strip
const CONTROL = /[\u0000-\u001c\u001e\u001f\u007f-\u009f]/

/** Raw text a source delivered. Refuses what can never be a code: empty, oversized, control characters. */
export function checkRaw(raw) {
  if (typeof raw !== 'string' || raw.length === 0) return { ok: false, reason: 'EMPTY' }
  if (raw.length > SCAN_LIMITS.maxLength) return { ok: false, reason: 'TOO_LONG' }
  if (CONTROL.test(raw.replace(/^[\r\n\t ]+|[\r\n\t ]+$/g, ''))) return { ok: false, reason: 'CONTROL_CHARS' }
  return { ok: true }
}

/**
 * Context-specific normalization. Never converts to a number (leading zeros survive), never changes case unless the
 * context asks (`upper`), never touches inner characters. `trim` only drops surrounding whitespace/CR/LF/TAB.
 * Returns the value and whether it differs from the raw text (the raw text is always kept on the event).
 */
export function normalizeValue(raw, rules = {}) {
  let v = raw
  if (rules.trim !== false) v = v.replace(/^[\r\n\t ]+|[\r\n\t ]+$/g, '')
  if (rules.stripPrefix && v.startsWith(rules.stripPrefix)) v = v.slice(rules.stripPrefix.length)
  if (rules.upper) v = v.toUpperCase()
  return { value: v, changed: v !== raw }
}

/** Validates a profile as the UI or Rust would store it; returns { ok, profile } or { ok:false, reason }. */
export function checkProfile(p) {
  if (!p || typeof p !== 'object') return { ok: false, reason: 'INVALID_PROFILE' }
  const name = String(p.name ?? '').trim()
  if (name.length < 1 || name.length > 60 || CONTROL.test(name)) return { ok: false, reason: 'INVALID_ARG:name' }
  if (!['KEYBOARD', 'ANDROID_INTENT', 'CAMERA', 'MANUAL'].includes(p.source)) return { ok: false, reason: 'INVALID_ARG:source' }
  const prefix = String(p.prefix ?? '')
  if (prefix.length > 8 || (prefix && CONTROL.test(prefix.replace(GS, '')))) return { ok: false, reason: 'INVALID_ARG:prefix' }
  if (!['ENTER', 'TAB', 'NONE'].includes(p.suffix)) return { ok: false, reason: 'INVALID_ARG:suffix' }
  const minLength = Number(p.minLength), maxLength = Number(p.maxLength), maxGapMs = Number(p.maxGapMs)
  if (!Number.isInteger(minLength) || !Number.isInteger(maxLength) || minLength < 1 || maxLength > SCAN_LIMITS.maxLength || minLength > maxLength) return { ok: false, reason: 'INVALID_ARG:length' }
  if (!Number.isInteger(maxGapMs) || maxGapMs < 5 || maxGapMs > 200) return { ok: false, reason: 'INVALID_ARG:maxGapMs' }
  return { ok: true, profile: { ...DEFAULT_PROFILE, ...p, name, prefix, minLength, maxLength, maxGapMs } }
}

/**
 * The engine. `terminalId`/`appId` describe the host; `clock()` gives epoch ms; `uuid()` ids; `onResult(event, result)`
 * receives the consumer's verdict for feedback (sound, vibration, text).
 */
export function createScanEngine({ terminalId = null, appId = null, clock = () => Date.now(), uuid = () => globalThis.crypto.randomUUID(), onResult = () => {} } = {}) {
  let stack = [] // [{ token, ctx }], top = last
  let seq = 0
  let identity = null
  let queue = Promise.resolve()
  const recent = [] // event ids already delivered (technical duplicates, e.g. a native source re-sending the same event)
  const stats = { delivered: 0, rejected: 0, noContext: 0, blocked: 0, duplicates: 0 }

  // A context may declare `alive()` (e.g. its screen is still mounted): a dead one is dropped instead of eating reads.
  const top = () => { while (stack.length && stack.at(-1).ctx.alive?.() === false) stack.pop(); return stack.at(-1)?.ctx ?? null }
  const isBlocked = (ctx) => (typeof ctx.blocked === 'function' ? !!ctx.blocked() : !!ctx.blocked)

  /** Takes the scan focus. Acquiring an id that is already held REPLACES it in place (no duplicate subscription). */
  function acquire(ctx) {
    if (!ctx || typeof ctx.id !== 'string' || !CONTEXT_KINDS.includes(ctx.kind) || typeof ctx.onScan !== 'function') throw new Error('INVALID_CONTEXT')
    const token = Symbol(ctx.id)
    const at = stack.findIndex((s) => s.ctx.id === ctx.id)
    if (at >= 0) stack.splice(at, 1)
    stack.push({ token, ctx })
    return () => { stack = stack.filter((s) => s.token !== token) }
  }

  /** Company or user changed: every context acquired under the previous identity is dropped (consumers re-acquire).
   *  `terminalId`, when given, is stamped on later events. */
  function setIdentity(next) {
    const key = next ? `${next.companyId ?? ''}|${next.userId ?? ''}` : null
    if (next?.terminalId !== undefined) terminalId = next.terminalId
    if (key === identity) return
    identity = key
    stack = []
  }

  function event(input, ctx) {
    const { value, changed } = normalizeValue(input.raw, ctx?.normalize)
    return {
      version: SCAN_EVENT_VERSION, eventId: input.eventId ?? uuid(), seq: ++seq, at: clock(), raw: input.raw, value, normalized: changed,
      origin: input.origin, transport: input.transport, deviceId: input.deviceId ?? null, symbology: input.symbology ?? null, profileId: input.profileId ?? null,
      context: ctx ? { id: ctx.id, kind: ctx.kind, consumer: ctx.consumer ?? null } : null, terminalId, appId,
    }
  }

  /**
   * A finished read from any source. Delivered in order, one at a time (a burst never races itself), to the topmost
   * context only. Returns a promise of { status, reason?, event }.
   */
  function submit(input) {
    if (!SCAN_ORIGINS.includes(input?.origin) || !SCAN_TRANSPORTS.includes(input?.transport)) return Promise.resolve({ status: 'REJECTED', reason: 'BAD_SOURCE' })
    const raw = checkRaw(input.raw)
    if (!raw.ok) { stats.rejected++; const r = { status: 'REJECTED', reason: raw.reason }; onResult(null, r); return Promise.resolve(r) }
    if (input.eventId && recent.includes(input.eventId)) { stats.duplicates++; return Promise.resolve({ status: 'DUPLICATE_EVENT' }) }
    if (input.eventId) { recent.push(input.eventId); if (recent.length > SCAN_LIMITS.recentEvents) recent.shift() }
    const job = queue.then(async () => {
      const ctx = top()
      if (!ctx) { stats.noContext++; const r = { status: 'NO_CONTEXT' }; onResult(event(input, null), r); return r }
      const ev = event(input, ctx)
      if (isBlocked(ctx)) { stats.blocked++; const r = { status: 'BLOCKED', reason: 'SENSITIVE_ACTION', event: ev }; onResult(ev, r); return r }
      const len = ev.value.length
      if (ctx.minLength && len < ctx.minLength) { stats.rejected++; const r = { status: 'REJECTED', reason: 'TOO_SHORT', event: ev }; onResult(ev, r); return r }
      let r
      try { r = (await ctx.onScan(ev)) ?? { status: 'ACCEPTED' } } catch (e) { r = { status: 'REJECTED', reason: String(e?.message ?? e) } }
      r = { ...r, event: ev }
      stats.delivered++
      onResult(ev, r)
      return r
    })
    queue = job.catch(() => null)
    return job
  }

  return {
    acquire, setIdentity, submit,
    active: () => top(),
    isBlocked: () => { const c = top(); return !c || isBlocked(c) },
    contexts: () => stack.map((s) => s.ctx.id),
    stats: () => ({ ...stats }),
    /** Settles once every read submitted so far has been handled by its consumer (a sale's F8 waits on it). */
    idle: () => queue,
  }
}
