// AirFlow cashier screen: who is selling, then their PIN. Rust checks the PIN (identity_login) and locks after failed
// attempts; this file only collects the digits and shows the answer. Nothing here is remembered after a login.
(() => {
  const { h, keypad } = window.RunlyPosUI
  const $ = (id) => document.getElementById(id)
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
  const ERR = { BAD_PIN: 'PIN incorrecto', LOCKED: 'Demasiados intentos: espera un momento', NOT_ENROLLED: 'Esta persona todavía no tiene PIN en esta caja', EXPIRED: 'El permiso para vender venció: renuévalo para entrar', REVOKED: 'Esta caja fue desconectada desde Runly' }
  const SOON = 3 * 86_400_000 // warn before the authorization runs out, never after
  const MAX = 12
  let who = null, pin = '', busy = false, clock = null, key = '', misses = 0
  // How many digits this person's PIN has (never the PIN), so the last one signs in without another key. A PIN has 6 to 12:
  // until the register knows, Enter or "Entrar" finishes it, because guessing would spend attempts of a longer PIN.
  const LEN = 'runly.pinLength'
  const lengths = () => { try { return JSON.parse(localStorage.getItem(LEN)) ?? {} } catch { return {} } }
  const known = (id) => { const n = lengths()[id]; return n >= 6 && n <= MAX ? n : null }
  const remember = (id, n) => { const all = lengths(); if (n) all[id] = n; else delete all[id]; localStorage.setItem(LEN, JSON.stringify(all)) }

  const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('')
  const hue = (id) => 'abcd'[[...String(id)].reduce((a, c) => a + c.charCodeAt(0), 0) % 4]
  const avatar = (u) => h(`span.avatar.av-${hue(u.userId)}`, { attrs: { 'aria-hidden': 'true' } }, initials(u.name ?? u.userId.slice(-4)))
  const now = () => { const d = new Date(); return { t: d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }), d: d.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' }) } }

  function render(s) {
    const box = $('lock')
    const users = (s.grant?.users ?? []).filter((u) => u.enrolled)
    if (!users.some((u) => u.userId === who)) who = users[0]?.userId ?? null
    const left = (s.grant?.exp ?? 0) - Date.now(), expiring = !s.revoked && left < SOON
    const k = `${users.map((u) => u.userId).join()}|${s.edge?.name ?? ''}|${expiring}|${left <= 0}|${!!s.revoked}|${s.brand?.name ?? ''}|${s.brand?.logo?.length ?? 0}`
    if (k === key && box.childElementCount) return dots() // background refreshes keep the digits typed so far
    key = k
    const c = now()
    const clockEl = h('div.lg-clock', {}, h('strong', { id: 'lockTime' }, c.t), h('span', { id: 'lockDate' }, c.d))
    clearInterval(clock); clock = setInterval(() => { const n = now(); $('lockTime').textContent = n.t; $('lockDate').textContent = n.d }, 20_000)
    const aside = h('aside.lg-aside', {},
      h('div.lg-brand', {}, logo(s.brand) ?? mark(28), h('span.lg-name', {}, s.brand?.logo && s.brand.name ? s.brand.name : 'Runly POS'), window.runlyAirflow?.themeButton()), clockEl,
      h('div.lg-store', {}, h('b', {}, s.edge?.name ? `Caja conectada a ${s.edge.name}` : localStorage.getItem('runly.place') || 'Caja conectada a Runly'),
        s.revoked ? window.RunlyPosUI.state('bad', 'Desconectada desde Runly') : window.RunlyPosUI.state(navigator.onLine ? 'ok' : 'warn', navigator.onLine ? 'Red disponible' : 'Sin internet: puedes vender en efectivo')))
    const ops = h('div.lg-ops', { attrs: { role: 'radiogroup', 'aria-label': 'Cajero' } }, users.map((u) => h('button', {
      type: 'button', onclick: () => { who = u.userId; pin = ''; render(s); focusPin() }, attrs: { role: 'radio', 'aria-checked': String(u.userId === who) },
    }, avatar(u), h('span', {}, u.name ?? `Cajero ${u.userId.slice(-6)}`, h('small', {}, u.capabilities?.includes('device.recover') ? 'Supervisión' : 'Caja')))))
    const input = h('input.sr', { id: 'lockPin', type: 'password', inputMode: matchMedia('(pointer: coarse)').matches ? 'none' : 'numeric', autocomplete: 'off', maxLength: MAX, attrs: { 'aria-label': 'PIN' } })
    input.oninput = () => typed(input.value.replace(/\D/g, ''))
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); login() } }
    const pad = h('div.lg-pin', {},
      h('p', { id: 'lockWho' }, users.length ? `PIN de ${users.find((u) => u.userId === who)?.name ?? 'cajero'}` : 'Sin cajeros con PIN'),
      h('div.dots', { id: 'lockDots', attrs: { 'aria-hidden': 'true' } }), input,
      keypad((k2) => typed(k2 === 'back' ? pin.slice(0, -1) : pin + k2), false),
      h('button.btn.btn-primary.btn-lg', { type: 'button', id: 'lockEnter', onclick: login, style: 'width:100%' }, h('span', {}, 'Entrar')),
      h('p.lg-hint.sub', { id: 'lockMsg', attrs: { role: 'status', 'aria-live': 'polite' } }, ''),
      h('button.linkbtn', { type: 'button', id: 'lockForgot', onclick: () => window.runlyAccount.pin() }, 'Olvidé mi PIN'))
    aside.append(h('div.lg-tools', {}, h('button.linkbtn', { type: 'button', id: 'lockHelp', onclick: () => window.runlyHelp.open() }, 'Ayuda'), h('button.linkbtn', { type: 'button', id: 'lockConfig', onclick: () => window.runlyConfig.open() }, 'Configuración')))
    // Two days left is a reminder; expired is the only thing worth doing here. Same button for both.
    const days = Math.ceil(left / 86_400_000)
    const renew = expiring ? h('div.note', { id: 'lockRenew', style: 'grid-column:1/-1' }, h('span', { style: 'flex:1' }, left <= 0 ? 'El permiso para vender venció. Un administrador lo renueva con su cuenta y listo.' : `El permiso para vender vence en ${days} ${days === 1 ? 'día' : 'días'}. Renuévalo cuando haya internet.`), h('button.btn.btn-primary', { type: 'button', onclick: () => window.runlyAccount.renew() }, 'Renovar')) : null
    const main = h('div.lg-main', {}, h('h1', {}, users.length ? '¿Quién va a vender?' : 'Falta crear el primer PIN'), renew,
      users.length ? ops : h('div', { style: 'grid-column:1/-1;display:grid;gap:16px;justify-items:start' }, h('p.lead', {}, 'La caja ya está conectada. Elige quién la usará y crea su PIN; un administrador lo autoriza con su cuenta.'), h('button.btn.btn-primary.btn-lg', { type: 'button', id: 'lockCreatePin', onclick: () => window.runlyAccount.pin() }, 'Crear un PIN')), users.length ? pad : null)
    box.replaceChildren(aside, main)
    dots(); focusPin()
  }
  /** Every digit comes through here: the hidden field, the on-screen keys or the keyboard with the focus anywhere. */
  function typed(next) {
    if (busy) return
    const grew = next.length > pin.length
    pin = next.slice(0, MAX); const i = $('lockPin'); if (i) i.value = pin
    if (grew && pin.length === 1) $('lockMsg').textContent = ''
    dots()
    if (grew && pin.length === known(who)) login()
  }
  addEventListener('keydown', (e) => {
    if ($('app').dataset.screen !== 'login' || document.querySelector('dialog[open]') || e.ctrlKey || e.altKey || e.metaKey || e.target.id === 'lockPin') return
    if (/^\d$/.test(e.key)) { e.preventDefault(); typed(pin + e.key) } else if (e.key === 'Backspace') { e.preventDefault(); typed(pin.slice(0, -1)) }
    else if (e.key === 'Enter' && pin && !e.target.closest?.('.lg-aside, #lockRenew, #lockForgot')) { e.preventDefault(); login() }
  })
  function dots() {
    const d = $('lockDots'); if (!d) return
    const n = Math.max(known(who) ?? 6, pin.length) // a PIN has 6 to 12 digits
    d.replaceChildren(...Array.from({ length: n }, (_, i) => h('i', { dataset: i < pin.length ? { on: '' } : {} })))
  }
  const focusPin = () => { if (matchMedia('(pointer:fine)').matches) $('lockPin')?.focus({ preventScroll: true }) }
  async function login() {
    if (busy || !who || !pin) return
    const asked = who, digits = pin.length
    busy = true; $('lockEnter').disabled = true
    const r = await invoke('identity_login', { userId: who, pin }).catch((e) => ({ ok: false, reason: String(e) }))
    pin = ''; const i = $('lockPin'); if (i) i.value = ''
    busy = false; if ($('lockEnter')) $('lockEnter').disabled = false
    if (r?.ok) { misses = 0; remember(asked, digits); key = ''; clearInterval(clock); window.runly.refresh(); return }
    const code = String(r?.reason ?? '').replace(/^Error: /, '').split(':')[0]
    if (code === 'BAD_PIN' && ++misses >= 2) remember(asked, null) // perhaps the PIN is another now: let Enter decide again
    const m = $('lockMsg'); m.textContent = ERR[code] ?? (window.runlyPos?.explain(r) || 'No se pudo entrar'); m.className = 'lg-hint sub bad'; window.runlyPos?.say(m.textContent, 'bad') // also on the sale status line, read by assistive tech and labs
    dots(); focusPin()
  }
  // The company's logo, or null while it has none (the runtime validated the image).
  const logo = (brand) => (brand?.logo ? h('img.co-logo', { src: `data:image/png;base64,${brand.logo}`, alt: '' }) : null)
  function mark(size) {
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg')
    svg.setAttribute('viewBox', '180 200 920 900'); svg.setAttribute('width', size); svg.setAttribute('height', size); svg.setAttribute('fill', 'currentColor'); svg.setAttribute('aria-hidden', 'true')
    for (const d of ['M272 222H828C960 222 1076 340 1076 488 1076 640 960 757 800 757H747L990 1040C1000 1055 990 1077 972 1077H740Q718 1077 702 1058L365 670C340 640 360 596 410 596H735C785 596 822 560 822 512 822 465 785 428 750 428H384L494 540Q496 547 488 547H310C255 547 204 490 204 435V290C204 250 235 222 272 222Z', 'M362 704L653 1042C662 1055 655 1077 636 1077H488Q465 1077 447 1056L360 952Q342 930 342 905V712Q344 695 362 704Z']) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); svg.append(p) }
    return svg
  }
  window.runlyLogin = { render, mark, logo, remember, reset() { key = ''; pin = ''; clearInterval(clock) } }
})()
