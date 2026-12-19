// F04-C: scan host of Runly POS. One engine (packages/core/src/scan, generated into scan-engine.js) for the whole window:
// it receives keyboard-wedge reads only while this window has focus, and gives each read to ONE context (the sale, or the
// Device Hub test). While a sensitive action is on screen (payment, PIN, supervisor prompt, refund, open/close till,
// configuration) the sale context is blocked: a read is rejected and its Enter/Tab never confirms anything.
(() => {
  const C = window.runlyScanCore
  const $ = (id) => document.getElementById(id)
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
  let profile = C.DEFAULT_PROFILE
  let paused = false
  const listeners = []
  const visible = (el) => !!el && el.offsetParent !== null
  /** Conservative: anything that asks for money, a PIN, an approval, a reason or configuration blocks the sale. */
  const sensitiveReason = () => (window.runlyTill?.busy() || window.runlyPos?.preparing ? 'CHARGE' : window.runlyRefund?.busy || visible($('refundbox')) ? 'REFUND' : visible($('devicesHub')) ? 'DEVICE_HUB'
    // #devmain: lab-only developer panel (stripped from product builds) with a permanent PIN field of its own.
    : [...document.querySelectorAll('input[type=password]')].some((e) => visible(e) && !e.closest('#devmain')) ? 'PIN' : [...($('tillform')?.querySelectorAll('input,select,textarea') ?? [])].some((e) => visible(e) && !e.closest('[data-scan-free]')) ? 'TILL_FORM'
      : [...document.querySelectorAll('[data-scan-sensitive]')].some(visible) ? 'APPROVAL' : !window.runly?.identity?.operator ? 'NO_OPERATOR' : null)
  const sensitive = () => sensitiveReason() !== null
  const TEXT = { UNKNOWN: 'Codigo desconocido', DUPLICATE: 'Ya registrado (duplicado)', REJECTED: 'Lectura rechazada', BLOCKED: 'Lectura rechazada: termina primero la accion en curso', NO_CONTEXT: 'Lectura sin destino: abre la venta' }
  const BLOCKED_BY = { CHARGE: 'termina primero el cobro', REFUND: 'termina primero la devolucion', DEVICE_HUB: 'cierra primero la configuracion de dispositivos', PIN: 'termina primero la captura del PIN', TILL_FORM: 'termina primero la accion de caja en curso', APPROVAL: 'termina primero la autorizacion', NO_OPERATOR: 'identifica primero al operador' }
  let audio = null
  function tone(ok) {
    try {
      audio ??= new AudioContext()
      const o = audio.createOscillator(), g = audio.createGain()
      o.frequency.value = ok ? 1400 : 300; g.gain.value = 0.04; o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + (ok ? 0.05 : 0.2))
    } catch { /* no audio device: the text still says it */ }
  }
  function onResult(ev, r) {
    const ok = ['ADDED', 'FOUND', 'ACCEPTED'].includes(r.status)
    if (r.status !== 'DUPLICATE_EVENT') {
      if (current().feedback?.sound !== false) tone(ok)
      navigator.vibrate?.(ok ? 30 : [60, 40, 60])
      // Words, not only colour: the result is always written.
      const why = r.status === 'BLOCKED' ? BLOCKED_BY[sensitiveReason()] : null
      if (!ok && !r.silent) window.runlyPos?.say(r.message ?? (why ? `Lectura rechazada: ${why}` : `${TEXT[r.status] ?? 'Lectura rechazada'}${r.reason ? ` (${r.reason})` : ''}`), 'bad')
    }
    window.runlyScan.last = { at: Date.now(), origin: ev?.origin ?? null, transport: ev?.transport ?? null, length: ev?.raw?.length ?? 0, status: r.status, context: ev?.context?.id ?? null, ...(r.status === 'BLOCKED' ? { blockedBy: sensitiveReason() } : {}) }
    for (const f of listeners) f(ev, r)
  }
  const engine = C.createScanEngine({ appId: 'runly.pos', onResult })
  let draft = null // { profile, alive } while the wizard tries a profile; dropped once its screen is gone
  const current = () => { if (draft && !draft.alive()) draft = null; return draft?.profile ?? profile }
  C.attachKeyboard({ target: window, engine, profile: current, paused: () => paused })

  async function loadProfiles() {
    const r = await invoke('pos_doc', { action: 'scanProfiles', args: {} }).catch(() => null)
    const p = r?.profiles?.find((x) => x.profileId === r.activeKeyboardProfile)
    const checked = p ? C.checkProfile(p) : null
    profile = checked?.ok ? checked.profile : C.DEFAULT_PROFILE
    return r
  }
  window.runlyRefreshed.push(async (s) => {
    engine.setIdentity(s.operator ? { companyId: s.companyId, userId: s.operator, terminalId: s.terminalId ?? null } : null)
    if (s.operator) await loadProfiles()
  })
  window.runlyScan = {
    engine, sensitive, sensitiveReason, loadProfiles, last: null,
    get profile() { return current() },
    /** The wizard tries a draft profile without saving it, while `alive()`; `null` goes back to the stored one. */
    useProfile(p, alive = () => true) { draft = p ? { profile: p, alive } : null },
    pause(v) { paused = !!v },
    onResult(f) { listeners.push(f); return () => listeners.splice(listeners.indexOf(f), 1) },
  }
})()
