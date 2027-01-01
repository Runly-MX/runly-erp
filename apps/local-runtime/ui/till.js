// Till, cash charge, operator lock and local history (F02-C). Rust decides and computes everything; this file shows
// what it returned. The only arithmetic here is the change PREVIEW while typing (integer cents); the amount that
// counts is the one Rust returns after the commit.
(() => {
  const { money: fmt, when: fmtWhen } = window.RunlyPosUI
  const P = window.runlyPos
  const $ = (id) => document.getElementById(id)
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
  const till = (action, args = {}) => { const p = invoke('pos_till', { action, args }); return window.runlyHub ? window.runlyHub.watch(p) : p } // F04-B: a confirmed commercial result schedules the drawer flush
  Object.assign(P.ERR, {
    NO_OPEN_SESSION: 'Abre la caja antes de cobrar', SESSION_ALREADY_OPEN: 'La caja ya está abierta', SESSION_CLOSING: 'La caja está en arqueo: no se puede cobrar',
    INSUFFICIENT_CASH: 'Efectivo insuficiente', INVALID_AMOUNT: 'Importe inválido (máximo 2 decimales)', PAYMENT_METHOD_UNAVAILABLE_OFFLINE: 'Tarjeta y transferencia no disponibles sin conexión',
    SPLIT_NOT_ENABLED: 'Pago dividido no disponible', ATTEMPT_CONFLICT: 'Conflicto grave: el mismo cobro con otro importe. Avisa a un supervisor', ALREADY_CHARGED: 'Esta venta ya fue cobrada',
    PREPARED_CHANGED: 'La venta cambio desde que se preparo: vuelve a prepararla', NOT_PREPARED: 'Prepara la venta antes de cobrar', SERIES_UNKNOWN: 'Sin serie de folios: sincroniza con la instancia',
    LEASE_REQUIRED: 'Sin rango de folios: sincroniza con la instancia', LEASE_EXHAUSTED: 'Rango de folios agotado: conéctate para obtener más', LEASE_FROM_BEFORE_RESTORE: 'Folios bloqueados tras una restauración: conéctate',
    RESERVATION_LOST: 'Las existencias reservadas ya no están: revisa la venta', REASON_REQUIRED: 'Indica el motivo', UNRESOLVED_CHARGE: 'Hay un cobro interrumpido sin resolver',
    COUNT_REQUIRED: 'Realiza el arqueo primero', DENOMINATIONS_MISMATCH: 'Las denominaciones no suman el importe', CORRECTION_NEEDS_REFERENCE: 'La corrección necesita el movimiento original',
    SUPERVISOR_REQUIRED: 'Requiere autorización de un supervisor', APPROVER_NOT_AUTHORIZED: 'El supervisor no tiene ese permiso', APPROVER_PIN: 'PIN de supervisor incorrecto o bloqueado',
    STORAGE_FULL: 'Almacenamiento lleno: la venta NO se registro', SNAPSHOT_MISMATCH: 'La venta preparada no cuadra: vuelve a prepararla', ATTEMPT_ABANDONED: 'Ese cobro fue cancelado',
    CURRENCY_MISMATCH: 'La caja usa otra moneda', CURRENCY_UNKNOWN: 'Sin moneda de la empresa: sincroniza el catálogo', INVALID_TRANSITION: 'Acción no válida en este estado', SALE_NOT_FOUND: 'Venta no encontrada',
    INSUFFICIENT: 'Efectivo insuficiente', BAD_PIN: 'PIN incorrecto', LOCKED: 'Demasiados intentos: espera', NOT_ENROLLED: 'Operador sin PIN en este equipo',
    CARD_EXCEEDS_DUE: 'El importe con tarjeta supera lo que falta por cobrar', CARD_DATA_FORBIDDEN: 'No escribas el número de la tarjeta: solo la autorización y los últimos 4 dígitos',
    INVALID_AUTH_CODE: 'Autorización inválida (4 a 12 letras o números)', INVALID_LAST4: 'Los últimos dígitos deben ser 4 números', PAYMENT_METHOD_NOT_ENABLED: 'Tarjeta no habilitada para esta caja',
    TENDER_CONFLICT: 'Esa tarjeta ya se registró con otros datos', TOO_MANY_TENDERS: 'Demasiadas tarjetas en una venta', TENDER_UNKNOWN: 'Esa tarjeta ya no está registrada', ATTEMPT_CLOSED: 'Ese cobro ya terminó',
    CARD_READER_NOT_ASSIGNED: 'Esta caja no tiene una terminal conectada', CARD_READER_BUSY: 'La terminal está atendiendo otro cobro: termínalo o cancélalo primero', CARD_ACCOUNT_REJECTED: 'Un administrador debe conectar otra vez la cuenta de la terminal en Runly',
    CARD_PROVIDER_UNAVAILABLE: 'El servicio de la terminal no respondió', CARD_PROVIDER_REFUSED: 'La terminal no permite hacer esto desde Runly', CARD_REFUND_PENDING: 'Hay una devolución de esta tarjeta sin terminar: regístrala primero por el mismo importe',
    CARD_REFUND_UNCONFIRMED: 'No pudimos confirmar una devolución anterior: revísala en Conciliación, en Runly', REFUND_PREVIOUS_UNSENT: 'Espera a que se envíe la devolución anterior de esta venta',
    REFUND_METHOD_EXCEEDED: 'Cada forma de pago solo puede devolver lo que cobró',
  })
  const HOLD = ['CREDIT', 'POINTS']
  const SYNC = { PENDING_SYNC: 'se enviará sola a Runly', IN_RECONCILIATION: 'en revisión', ATTENTION: 'necesita revisión', SYNCED: 'enviada a Runly' }
  let charging = null // { cartId, attemptId, total, busy }
  let status = null
  let session = null // last `current` answer: the sale screen shows a closed till instead of failing at the charge
  const { h, icon, keypad, applyKey } = window.RunlyPosUI
  const intents = {} // one op id per intent until it succeeds: a retry after a lost reply reuses it
  const opId = (k) => (intents[k] ??= crypto.randomUUID())
  const done = (k) => delete intents[k]

  async function t(action, args, ok) {
    try {
      const r = await till(action, args)
      if (r?.ok === false) { P.say(P.explain(r), 'bad'); return null }
      if (ok) P.say(ok, 'ok')
      return r
    } catch (e) { P.say(P.explain(e), 'bad'); return null }
  }
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e }
  const btn = (text, onclick, secondary = false) => el('button', { type: 'button', textContent: text, onclick, className: secondary ? 'secondary' : '' })
  const F = window.runlyForms, sheet = window.runlySheet
  const list = (items) => { const ul = $('tillout'); ul.textContent = ''; for (const x of items) ul.append(x) }
  const cents = (s) => (/^\d{1,12}(\.\d{1,2})?$/.test(s) ? Number(s.split('.')[0]) * 100 + Number((s.split('.')[1] ?? '').padEnd(2, '0')) : null)
  const money = (c) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`

  // ---- session bar ----------------------------------------------------------------------------------------------
  // Without an operator the AirFlow cashier screen (login.js) takes over; this bar only says so.
  async function refreshTill(s) {
    status = s
    if (!s.operator) { $('tillstate').textContent = 'Sin operador'; $('tillstate').className = 'pill warn'; return }
    // F04-D: bring back the customer display if one is configured (Rust ignores it otherwise, and respects an operator's close).
    invoke('pos_print', { action: 'displayOpen', args: { auto: true } }).catch(() => null)
    const c = await till('current').catch(() => null)
    session = c?.ok ? c : null
    dispatchEvent(new CustomEvent('runly:till', { detail: session }))
    const st = $('tillstate')
    if (!c?.ok) { st.textContent = 'Caja: sin acceso'; st.className = 'pill bad' }
    else if (c.state === 'NONE') { st.textContent = 'Caja cerrada'; st.className = 'pill bad' }
    else { st.textContent = `${c.state === 'CLOSING' ? 'En arqueo' : 'Caja abierta'} · fondo $${fmt(c.opening)} · ${c.salesCount} ${Number(c.salesCount) === 1 ? 'venta' : 'ventas'}${c.summary ? ` · esperado $${fmt(c.summary.expected)}` : ''}`; st.className = `pill ${c.state === 'OPEN' ? 'ok' : 'warn'}` }
    $('tillOpen').hidden = c?.state !== 'NONE'
    const alert = $('tillalert')
    if (alert.querySelector('input') || alert.dataset.busy) return // preserve a supervisor's pending PIN/note while background sync refreshes
    alert.textContent = ''; alert.hidden = true
    if (c?.reconciliationRequired) { alert.hidden = false; alert.append('Hay una caja que requiere conciliación (dispositivo revocado o sin autoridad). Sus ventas se conservan.') }
    const pend = await till('attempts').catch(() => null)
    for (const a of pend?.attempts ?? []) {
      if (!a.interrupted || charging?.attemptId === a.attemptId) continue
      alert.hidden = false
      const cards = (a.tenders ?? []).filter((x) => !HOLD.includes(x.method)).map((x) => x.method === 'CARD' ? `tarjeta ${x.last4 ? `****${x.last4} ` : ''}aut. ${x.authCode} por $${fmt(x.amount)}` : `transferencia confirmada por $${fmt(x.amount)}`).join(', ')
      const holds = (a.tenders ?? []).filter((x) => HOLD.includes(x.method)).map((x) => `${x.method === 'CREDIT' ? 'credito' : 'puntos'} por $${fmt(x.amount)}`).join(', ')
      alert.append(el('div', { className: 'row' }, `Cobro interrumpido (venta ${a.cartId.slice(-6)}): el resultado no se registro.${cards ? ` Ya se registro ${cards}.` : ''}${holds ? ` Autorizacion de ${holds}: si no se cobra, se libera en la siguiente sincronizacion.` : ''} Si recibiste el pago, regístralo; si no, indícalo.`,
        btn('Registrar cobro', async () => { const r = await P.run('get', { cartId: a.cartId }); if (r) { P.render(r); openCharge(r, a.attemptId) } }),
        btn('No se cobró', async () => {
          const why = await F.text('¿Por qué no se cobró?', { into: alert, action: 'Continuar' }); if (!why) return
          const approver = cards ? await F.supervisor('sale.create', { into: alert }) : undefined // a recorded card is dropped only by a supervisor
          if (cards && !approver) return
          if (await t('chargeAbandon', { attemptId: a.attemptId, reason: why, approver }, 'Registrado como incidencia')) window.runly.refresh()
        }, true)))
    }
    await window.runlyRefund?.pending() // F02-E2: interrupted refunds and unrecorded cash handovers
  }

  // ---- charge ---------------------------------------------------------------------------------------------------
  // AirFlow D2: a card is an approval the bank's own terminal already gave. It is recorded at once as a tender of this
  // attempt (Rust keeps it across a crash) and cash covers the rest. Only methods the signed grant enables are offered.
  const LABEL = { CARD: (x) => `Tarjeta${x.last4 ? ` ****${x.last4}` : ''} · Aut. ${x.authCode}`, CREDIT: () => 'Crédito del cliente', POINTS: () => 'Puntos', TRANSFER: () => 'Transferencia verificada' }
  const ICON = { CARD: 'credit-card', CREDIT: 'wallet', POINTS: 'star', TRANSFER: 'landmark' }
  async function openCharge(c, attemptId) {
    if (!c || c.state !== 'READY_FOR_PAYMENT') return
    const b = await t('chargeBegin', { attemptId: attemptId ?? (charging?.cartId === c.cartId ? charging.attemptId : crypto.randomUUID()), cartId: c.cartId, hash: c.preparedHash })
    if (!b) return
    const pm = await till('paymentMethods').catch(() => null)
    const prior = (await till('attempts').catch(() => null))?.attempts?.find((a) => a.attemptId === b.attemptId)
    charging = { cartId: c.cartId, attemptId: b.attemptId, total: c.totals.totalAmount, busy: false, tenders: prior?.tenders ?? [], card: pm?.card === true,
      online: { credit: pm?.credit === true, points: pm?.points === true, transfer: pm?.transfer === true, why: pm?.onlineReason ?? null }, customer: c.customer ?? null }
    window.runlySheet.close() // charging leaves the tool that was open: it must not be waiting behind the finished sale
    const box = $('chargebox'); box.hidden = false; box.textContent = ''; delete box.dataset.done
    const dueC = () => cents(charging.total) - charging.tenders.reduce((n, x) => n + cents(x.amount), 0)
    const own = matchMedia('(pointer: coarse)').matches ? 'none' : 'decimal' // on touch the charge has its own keypad: the system keyboard would cover half of it
    const cash = h('input.cash', { inputMode: own, placeholder: '0.00', autocomplete: 'off', attrs: { 'aria-label': 'Efectivo recibido' } })
    const change = h('div.change', {}, h('span', {}, 'Cambio'), h('strong', {}, '-'))
    const ok = h('button.btn.btn-pay', { type: 'button', onclick: () => (toTerminal() ? terminalStart() : confirm(dueC() > 0 ? cash.value.trim() : null, ok)) }, `Confirmar cobro${P.key('Enter')}`)
    // Preview only (integer cents): the change of record is the one Rust returns after the commit.
    const preview = () => {
      const due = dueC(), got = cents(cash.value.trim())
      change.replaceChildren(h('span', {}, got != null && got < due ? 'Faltan' : 'Cambio'), h('strong', {}, got == null ? '-' : `$${fmt(money(Math.abs(got - due)))}`))
      change.className = `change${got != null && got < due ? ' bad' : ''}`; change.toggleAttribute('data-ok', got != null && got >= due)
    }
    cash.oninput = preview
    // A HID scanner types a whole code in a few ms then Enter: in the payment field that must never become an amount.
    let last = 0, fast = 0
    cash.onkeydown = (e) => {
      const now = performance.now(); fast = now - last < 35 ? fast + 1 : 0; last = now
      if (e.key === 'Enter') { e.preventDefault(); if (fast >= 4) { cash.value = ''; preview(); P.say('Escaneo ignorado durante el cobro', 'warn'); fast = 0; return } ok.click() }
      if (e.key === 'Escape') { e.preventDefault(); cancel() }
    }
    // Card form: amount (default what is due), approval code and optional last four digits; never the card number.
    const cAmt = h('input', { inputMode: own, autocomplete: 'off', attrs: { 'aria-label': 'Importe con tarjeta' } })
    const cCode = h('input', { id: 'cardCode', autocomplete: 'off', maxLength: 12, attrs: { 'aria-label': 'Número de autorización', autocapitalize: 'characters' } })
    const cLast = h('input', { id: 'cardLast4', inputMode: 'numeric', autocomplete: 'off', maxLength: 4, attrs: { 'aria-label': 'Últimos 4 dígitos (opcional)' } })
    const record = h('button.btn.btn-primary', { type: 'button', id: 'cardRecord', onclick: () => recordCard() }, 'Registrar tarjeta')
    for (const i of [cAmt, cCode, cLast]) i.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); if (byTerminal.hidden) recordCard(); else terminalStart() } if (e.key === 'Escape') { e.preventDefault(); cancel() } }
    // With a terminal connected to this register the amount travels to it and its answer is recorded alone; typing the
    // approval stays for any other terminal. `charging.terminal`: the charge in progress, picked up again after a restart.
    let reader = null, byHand = false
    const toTerminal = () => (mode === 'card' || mode === 'mixed') && Boolean(reader) && !byHand && dueC() > 0
    const okText = () => { ok.textContent = charging.terminal ? 'Esperando el pago' : toTerminal() ? `Cobrar en la terminal${P.key('Enter')}` : dueC() === 0 ? `Confirmar venta${P.key('Enter')}` : `Confirmar cobro${P.key('Enter')}` }
    const tBox = h('div.terminal-box', { attrs: { role: 'status', 'aria-live': 'polite' } })
    const tOther = h('button.btn.btn-ghost', { type: 'button', id: 'terminalOther', onclick: () => { byHand = true; paintTerminal() } }, 'Ya cobré en otra terminal')
    const byTerminal = h('div.terminal-form', { hidden: true }, tBox, h('div.row', {}, tOther))
    const terminal = (action, args) => invoke('tender_online', { action, args: { attemptId: charging.attemptId, ...args } }).catch((e) => ({ ok: false, reason: String(e) }))
    function paintTerminal(note, bad, said) {
      const x = charging?.terminal, on = Boolean(x || (reader && !byHand))
      byTerminal.hidden = !on; for (const n of cardForm.querySelectorAll('.pair,.help,#cardRecord')) n.hidden = on
      tOther.hidden = Boolean(x); cAmt.readOnly = Boolean(x); entry.toggleAttribute('data-wait', Boolean(x)); okText()
      for (const m of methodsEl.children) if (x) m.disabled = true
      ok.disabled = Boolean(x)
      if (!on) { cCode.focus(); return }
      if (!x) { tBox.className = `terminal-box${note ? (bad ? ' alert bad' : ' alert') : ''}`; tBox.textContent = note ?? 'El importe aparece solo en la terminal. No necesitas anotar la autorización.'; return }
      tBox.className = 'terminal-box'
      tBox.replaceChildren(h('strong', {}, note ? 'Confirmando con la terminal' : 'Pide al cliente que acerque o inserte su tarjeta'), h('p', {}, note ?? said ?? `Esperamos la respuesta por $${fmt(x.amount)}.`),
        h('div.row', {}, h('button.btn.btn-soft', { type: 'button', id: 'terminalCancel', onclick: (e) => { e.target.disabled = true; terminalStep('cardCancel') } }, 'Cancelar cobro'),
          ...(reader?.test ? [h('button.btn.btn-ghost', { type: 'button', id: 'simOk', onclick: () => terminal('cardSimulate', { chargeId: x.id, approved: true }) }, 'Simular aprobado'), h('button.btn.btn-ghost', { type: 'button', id: 'simNo', onclick: () => terminal('cardSimulate', { chargeId: x.id, approved: false }) }, 'Simular rechazado')] : [])))
    }
    /** What the instance said about the charge: recorded, still waiting, or finished without money. */
    function terminalSaid(r) {
      if (r.reader !== undefined && r.reader !== null) reader = r.reader
      const x = r.charge
      if (x?.state === 'PENDING' || x?.state === 'WAITING') {
        charging.terminal = x; setMode('card'); cAmt.value = x.amount
        paintTerminal(x.state === 'PENDING' ? 'La respuesta tarda más de lo normal. No vuelvas a cobrar: seguimos preguntando.' : undefined, false, x.message)
        clearTimeout(charging.poll); charging.poll = setTimeout(() => terminalStep('cardStatus'), 2500)
        return
      }
      charging.terminal = null; ok.disabled = false; cAmt.readOnly = false; entry.removeAttribute('data-wait')
      if (x?.state === 'APPROVED') { charging.tenders = r.tenders; setMode('cash'); setMethods(); paint(); P.say('Pago con tarjeta aprobado', 'ok'); if (dueC() === 0) ok.focus(); return }
      setMethods(); paint()
      if (x) paintTerminal(x.message ?? 'No se cobró nada. Puedes intentar de nuevo o elegir otra forma de pago.', true)
    }
    async function terminalStep(action) {
      const mine = charging, x = mine?.terminal
      if (!x) return
      clearTimeout(mine.poll)
      const r = await terminal(action, { chargeId: x.id })
      if (charging !== mine || mine.terminal !== x) return
      if (r?.ok !== false) return terminalSaid(r)
      // No answer: the charge may be going through, so it is asked again and never started over.
      paintTerminal('Sin respuesta por el momento. No vuelvas a cobrar: seguimos preguntando.'); mine.poll = setTimeout(() => terminalStep('cardStatus'), 4000)
    }
    async function terminalStart() {
      if (charging.busy || charging.terminal) return
      const mine = charging
      mine.busy = true; ok.disabled = true; paintTerminal('Enviando el importe a la terminal...')
      let r = await terminal('cardCharge', { amount: cAmt.value.trim() }); const why = r?.ok === false ? P.explain(r) : null
      // Without an answer nobody knows whether it began: the instance is asked before offering anything else.
      if (why && charging === mine) { const c = await terminal('cardContext'); r = c?.ok !== false && c.charge ? c : null }
      if (charging !== mine) return
      mine.busy = false; ok.disabled = false
      if (r) return terminalSaid(r)
      paintTerminal(`${why}. Si la terminal muestra el importe, espera: al pulsar otra vez se retoma ese cobro.`, true); P.say(why, 'bad')
    }
    const cardForm = h('div.pay-form.card-form', { hidden: true },
      h('label.amount', {}, h('span', {}, 'Importe con tarjeta'), h('span.amount-in', {}, h('i', {}, '$'), cAmt)),
      h('div.pair', {}, h('div.field', {}, h('label', { htmlFor: 'cardCode' }, 'Autorización'), cCode), h('div.field', {}, h('label', { htmlFor: 'cardLast4' }, 'Últimos 4 (opcional)'), cLast)),
      h('p.help', {}, 'Cobra primero en la terminal bancaria y anota aquí su autorización. Runly no procesa la tarjeta.'), record, byTerminal)
    // AirFlow closure: credit, points and transfers are decided by the central instance; the register records its answer.
    const oAmt = h('input', { inputMode: 'decimal', autocomplete: 'off', attrs: { 'aria-label': 'Importe' } })
    const oRef = h('input', { id: 'transferRef', autocomplete: 'off', maxLength: 80, attrs: { 'aria-label': 'Referencia de la transferencia' } })
    const oBank = h('input', { id: 'transferBank', autocomplete: 'off', maxLength: 60, attrs: { 'aria-label': 'Banco (opcional)' } })
    const oGo = h('button.btn.btn-primary', { type: 'button', id: 'onlineGo', onclick: () => online() }, 'Autorizar')
    const oHelp = h('p.help', { attrs: { role: 'status' } })
    const oWait = h('div.alert', { hidden: true, attrs: { role: 'status' } })
    const refRow = h('div.pair', {}, h('div.field', {}, h('label', { htmlFor: 'transferRef' }, 'Referencia'), oRef), h('div.field', {}, h('label', { htmlFor: 'transferBank' }, 'Banco (opcional)'), oBank))
    for (const i of [oAmt, oRef, oBank]) i.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); online() } if (e.key === 'Escape') { e.preventDefault(); cancel() } }
    const onlineForm = h('div.pay-form.online-form', { hidden: true }, h('label.amount', {}, h('span', {}, 'Importe'), h('span.amount-in', {}, h('i', {}, '$'), oAmt)), refRow, oHelp, oGo, oWait)
    const ONLINE = ['credit', 'points', 'transfer']
    const HELP = { credit: () => `La instancia revisa el límite y el saldo de ${charging.customer?.name ?? 'el cliente'}. Sin conexión no se autoriza.`,
      points: () => `La instancia revisa los puntos de ${charging.customer?.name ?? 'el cliente'}. Sin conexión no se autoriza.`,
      transfer: () => 'Registra la referencia. La venta se cierra solo cuando una persona autorizada confirma la transferencia contra el banco.' }
    const cashForm = h('div.pay-form.cash-form', {},
      h('label.amount', {}, h('span', {}, 'Recibido'), h('span.amount-in', {}, h('i', {}, '$'), cash)),
      h('div.sugs'), change)
    const entry = h('div.entry', { dataset: { method: 'cash' } })
    const methodsEl = h('div.seg.methods', { attrs: { role: 'radiogroup', 'aria-label': 'Forma de pago' } })
    const paidEl = h('ul.paid')
    const dueEl = h('strong')
    let mode = 'cash'
    const setMode = (m) => {
      mode = m
      for (const x of methodsEl.children) x.setAttribute('aria-checked', String(x.dataset.m === m))
      const isOnline = ONLINE.includes(m)
      cardForm.hidden = m === 'cash' || isOnline; onlineForm.hidden = !isOnline; cashForm.hidden = m !== 'cash' || dueC() === 0; entry.dataset.method = m
      if (isOnline) {
        oAmt.value = money(dueC()); refRow.hidden = m !== 'transfer'; oRef.value = ''; oBank.value = ''; oWait.hidden = true; oHelp.textContent = HELP[m]()
        oGo.textContent = m === 'transfer' ? 'Registrar transferencia' : `Autorizar ${m === 'credit' ? 'crédito' : 'puntos'}`; (m === 'transfer' ? oRef : oAmt).focus()
      } else if (m !== 'cash') { cAmt.value = m === 'card' ? money(dueC()) : ''; cCode.value = ''; cLast.value = ''; (m === 'card' && !(reader && !byHand) ? cCode : cAmt).focus(); paintTerminal() } else cash.focus()
      okText()
    }
    const method = (m, ic, text, note, on) => { const x = h('button', { type: 'button', disabled: !on, dataset: { m }, attrs: { role: 'radio', 'aria-checked': String(m === 'cash') }, onclick: () => setMode(m) }, icon(ic, 24), h('span', {}, text, note ? h('small', {}, note) : null)); return x }
    const noCard = charging.card ? null : 'No disponible'
    // Each online method says why it is off: offline, an Edge (no customer books there), the company has it off, no customer.
    const offWhy = (k) => !navigator.onLine ? 'Sin conexión' : charging.online.why === 'EDGE_ONLINE_ONLY' ? 'Solo instancia central' : !charging.online[k] ? 'No disponible' : k !== 'transfer' && !charging.customer ? 'Asigna un cliente' : null
    methodsEl.append(method('cash', 'banknote', 'Efectivo', null, true), method('card', 'credit-card', 'Tarjeta', noCard, charging.card), method('transfer', 'landmark', 'Transferencia', offWhy('transfer'), !offWhy('transfer')),
      method('credit', 'wallet', 'Crédito', offWhy('credit'), !offWhy('credit')), method('points', 'star', 'Puntos', offWhy('points'), !offWhy('points')), method('mixed', 'arrow-left-right', 'Mixto', noCard, charging.card))
    // Ledger: what is already paid (recorded cards, each removable by a supervisor) and what is still due.
    const paint = () => {
      const due = dueC()
      dueEl.textContent = `$${fmt(money(due))}`
      paidEl.parentElement?.toggleAttribute('data-paid', charging.tenders.length > 0)
      paidEl.replaceChildren(...charging.tenders.map((x) => { const label = LABEL[x.method]?.(x) ?? x.method
        return h('li', {}, h('span.paid-ic', {}, icon(ICON[x.method] ?? 'credit-card', 18)), h('span', {}, label), h('b', {}, `$${fmt(x.amount)}`),
          h('button.iconbtn', { type: 'button', attrs: { 'aria-label': `Quitar ${label}` }, onclick: () => (x.method === 'CREDIT' || x.method === 'POINTS' ? releaseOnline(x) : voidCard(x)) }, icon('x', 16))) }))
      const quick = [due, ...[20, 50, 100, 200, 500, 1000].map((d) => Math.ceil(due / (d * 100)) * d * 100)].filter((v, i, a) => v >= due && a.indexOf(v) === i).slice(0, 4)
      cashForm.querySelector('.sugs').replaceChildren(...(due > 0 ? quick.map((v, i) => h('button.btn.btn-soft', { type: 'button', onclick: () => { cash.value = money(v); preview(); cash.focus() } }, i === 0 && v === due ? `Exacto $${fmt(money(v))}` : `$${fmt(money(v))}`)) : []))
      cashForm.hidden = mode !== 'cash' || due === 0
      okText()
      for (const x of methodsEl.querySelectorAll('[data-m=card],[data-m=mixed]')) x.disabled = !charging.card || due === 0
      for (const k of ONLINE) { const x = methodsEl.querySelector(`[data-m=${k}]`); if (x) x.disabled = Boolean(offWhy(k)) || due === 0 }
      preview()
    }
    const setMethods = () => { for (const x of methodsEl.children) if (x.dataset.m === 'cash') x.disabled = false }
    async function recordCard() {
      if (charging.busy) return
      const r = await t('chargeTender', { attemptId: charging.attemptId, tenderId: (charging.pendingTender ??= crypto.randomUUID()),
        tender: { method: 'CARD', amount: cAmt.value.trim(), authCode: cCode.value.trim().toUpperCase(), ...(cLast.value.trim() ? { last4: cLast.value.trim() } : {}) } }, 'Tarjeta registrada')
      if (!r) return
      charging.pendingTender = null; charging.tenders = r.tenders
      setMode('cash'); paint()
      if (dueC() === 0) ok.focus()
    }
    async function online(action) {
      if (charging.busy) return
      const m = mode, args = { attemptId: charging.attemptId, method: m.toUpperCase(), amount: oAmt.value.trim(), contactId: charging.customer?.id ?? null, reference: oRef.value.trim(), bank: oBank.value.trim() || null }
      charging.busy = true; oGo.disabled = true
      let r = null
      try { r = await invoke('tender_online', { action: action ?? (m === 'transfer' ? 'transfer' : 'authorize'), args }) } catch (e) { r = { ok: false, reason: String(e) } }
      if (charging) { charging.busy = false; oGo.disabled = false }
      if (!r || r.ok === false) { const why = P.explain(r); oHelp.textContent = why; P.say(why, 'bad'); return }
      if (r.pending || r.transfer?.state === 'REJECTED') return waitTransfer(r.transfer)
      charging.tenders = r.tenders; setMode('cash'); paint()
      P.say(m === 'transfer' ? 'Transferencia confirmada registrada en el cobro' : 'Autorización registrada en el cobro', 'ok')
      if (dueC() === 0) ok.focus()
    }
    // The sale stays open while a person verifies the transfer in the ERP; entering a reference never closes it.
    function waitTransfer(x) {
      oWait.hidden = false
      if (x.state === 'REJECTED') { oWait.className = 'alert bad'; oWait.replaceChildren(h('strong', {}, 'Transferencia rechazada.'), ` ${x.note ?? ''} No se cobró: elige otro método.`); return }
      oWait.className = 'alert'
      oWait.replaceChildren(h('strong', {}, 'Esperando transferencia.'), ` Referencia ${x.reference} por $${fmt(x.amount)}. Una persona autorizada la confirma contra el banco en el ERP; la venta no se cierra antes.`,
        h('div.row', {}, h('button.btn.btn-soft', { type: 'button', id: 'transferCheck', onclick: () => online('transferStatus') }, 'Verificar transferencia')))
      oWait.querySelector('#transferCheck').focus()
    }
    // A credit or points hold is released at the central first; offline it stays (and says why).
    async function releaseOnline(x) {
      let r = null
      try { r = await invoke('tender_online', { action: 'release', args: { attemptId: charging.attemptId, tenderId: x.tenderId, method: x.method } }) } catch (e) { r = { ok: false, reason: String(e) } }
      if (!r || r.ok === false) { P.say(P.explain(r), 'bad'); return }
      charging.tenders = r.tenders; paint(); P.say('Autorización liberada', 'ok')
    }
    async function voidCard(x) {
      const approver = await F.supervisor('sale.create', { into: paidEl.parentElement })
      if (!approver) return
      const r = await t('chargeTenderVoid', { attemptId: charging.attemptId, tenderId: x.tenderId, approver }, F.byTerminal(x) ? 'Tarjeta quitada: devolviendo el dinero' : 'Tarjeta quitada (revierte el cargo en la terminal bancaria)')
      if (!r) return
      charging.tenders = r.tenders; paint()
      if (F.byTerminal(x)) P.say(...await F.returnCharge(charging.attemptId, x))
    }
    const tot = c.totals ?? {}
    // Esc closes the sheet wherever focus is (after a release focus sits on a button); the inputs handle it first.
    box.append(h('div.charge', { attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Cobrar' }, onkeydown: (e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); cancel() } } },
      h('header.ch-head', {}, h('h1', {}, 'Cobrar'), h('span.ch-who', {}, icon('user-round', 18), c.customer?.name ?? 'Público en general'), h('button.btn.btn-ghost', { type: 'button', onclick: cancel }, `Cancelar${P.key('Esc')}`)),
      entry,
      h('div.ledger', {},
        h('div.due', {}, h('span', {}, 'Total a cobrar'), h('strong', {}, `$${fmt(charging.total)}`)),
        paidEl,
        h('div.due.rest', {}, h('span', {}, 'Por cobrar'), dueEl),
        h('dl.books', {},
          h('div', {}, h('dt', {}, 'Partidas'), h('dd', {}, String(tot.lineCount ?? c.lines?.length ?? 0))),
          tot.taxAmount ? h('div', {}, h('dt', {}, 'Impuestos incluidos'), h('dd', {}, `$${fmt(tot.taxAmount)}`)) : null,
          h('div', {}, h('dt', {}, 'Folio'), h('dd', {}, 'Se asigna al confirmar')))),
      h('div.ch-foot', {}, ok)))
    entry.append(methodsEl,
      h('div.entry-form', {}, cashForm, cardForm,
        charging.card ? null : h('p.help', {}, 'Tarjeta y pago mixto se activan cuando la empresa tiene un método de tarjeta en la instancia.'), onlineForm),
      keypad((k) => { const f = mode === 'cash' ? cash : cAmt; f.value = applyKey(f.value.trim(), k); preview(); if (matchMedia('(pointer:fine)').matches) f.focus() }))
    paint()
    if (dueC() === 0) ok.focus(); else cash.focus()
    // The terminal of this register, and a charge it may have left in progress. Without connection, the approval is typed.
    if (charging.card && charging.online.why !== 'EDGE_ONLINE_ONLY' && dueC() > 0 && navigator.onLine) {
      const mine = charging, r = await terminal('cardContext')
      if (charging !== mine || r?.ok === false) return
      reader = r.reader ?? null
      if (r.charge) terminalSaid(r); else if (reader && !cardForm.hidden) paintTerminal()
    }
  }

  async function confirm(tendered, button) {
    if (!charging || charging.busy || charging.terminal) return // double click / double Enter: the first request is the only one in flight
    charging.busy = true; button.disabled = true
    let r = null
    try {
      r = await till('charge', { attemptId: charging.attemptId, payments: tendered == null ? [] : [{ method: 'CASH', tendered }] })
      if (r?.ok === false) { P.say(P.explain(r), 'bad'); r = null }
    } catch (e) {
      // The reply may be lost after a commit: ask the runtime what happened to THIS attempt before anything else.
      const st = await till('chargeStatus', { attemptId: charging.attemptId }).catch(() => null)
      if (st?.attemptState === 'CONFIRMED') r = st
      else P.say(P.explain(e), 'bad')
    }
    if (charging) { charging.busy = false; button.disabled = false }
    if (r?.state === 'PENDING_EDGE') r = await edgeConfirm(r)
    if (r) showDone(r)
  }

  // F03-B2: under an Edge the sale exists only when the Edge's verified ack says so. A good HTTP reply is not enough.
  const EDGE_WHY = { INSUFFICIENT_STOCK: 'No hay existencias suficientes en la sucursal (otra caja vendió la última unidad)', PRICE_CHANGED: 'El precio cambió en el Edge: revisa el carrito', TAX_CHANGED: 'El impuesto cambio en el Edge: revisa el carrito',
    ITEM_UNAVAILABLE: 'Un artículo ya no está disponible', OPERATOR_NOT_AUTHORIZED: 'El operador no tiene permiso de venta', DISCOUNT_NOT_AUTHORIZED: 'El operador no puede aplicar descuentos', SESSION_CLOSED: 'La caja ya estaba cerrada en el Edge' }
  async function edgeConfirm(sale) {
    const box = $('chargebox'); box.hidden = false; box.textContent = ''; delete box.dataset.done
    box.append(el('div', { className: 'sub', textContent: 'Confirmando con el Edge...' }))
    let res = null
    try { const p = invoke('edge_sale_commit', { saleId: sale.saleId }); res = await (window.runlyHub ? window.runlyHub.watch(p) : p) } catch (e) { res = { state: 'PENDING_VERIFICATION', error: String(e) } }
    if (res.state === 'CONFIRMED_EDGE') return { ...res.sale, state: 'CONFIRMED_EDGE' }
    box.textContent = ''
    if (res.state === 'VOIDED') {
      box.append(el('div', { className: 'done bad' }, el('strong', { textContent: `El Edge rechazó la venta · Folio ${sale.folio} anulado` }),
        el('div', { textContent: EDGE_WHY[res.code] ?? res.reason ?? res.code ?? 'Rechazada' }), el('div', { textContent: 'No se vendio nada: devuelve el efectivo recibido y no entregues la mercancía.' })),
        el('div', { className: 'row' }, btn('Entendido', () => { charging = null; box.hidden = true; box.textContent = ''; P.clear(); P.focusScan(); $('scan').focus() })))
      P.say('Venta rechazada por el Edge', 'bad'); window.runly.refresh(); return null
    }
    // No usable answer: the sale may or may not exist at the Edge. Never charge again; ask again with the same operation.
    const retry = btn('Verificar de nuevo', async () => { const r2 = await edgeConfirm(sale); if (r2) showDone(r2) })
    box.append(el('div', { className: 'done warn' }, el('strong', { textContent: `Resultado pendiente de verificar con el Edge · Folio ${sale.folio}` }),
      el('div', { textContent: 'No cobres otra vez. La venta se confirma cuando el Edge responda.' })), el('div', { className: 'row' }, retry))
    P.say('Edge sin respuesta: venta pendiente de verificar', 'warn'); retry.focus(); return null
  }

  /** Closes the finished-sale screen (never an interrupted or running charge, which needs its own decision). */
  function dismissDone() { const box = $('chargebox'); if (charging || !box.dataset.done) return; delete box.dataset.done; box.hidden = true; box.textContent = ''; P.clear() }
  function showDone(r) {
    charging = null
    const box = $('chargebox'); box.textContent = ''; box.dataset.done = '1' // a finished sale: any tool may dismiss it (dismissDone)
    const next = h('button.btn.btn-primary.btn-lg', { type: 'button', onclick: () => { dismissDone(); P.focusScan(); $('scan').focus() } }, `Nueva venta${P.key('Enter')}`)
    const tick = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); tick.setAttribute('class', 'tick'); tick.setAttribute('viewBox', '0 0 64 64'); tick.setAttribute('aria-hidden', 'true')
    tick.innerHTML = '<circle cx="32" cy="32" r="28" opacity=".25"/><path d="M19 33l9 9 17-19"/>'
    const prints = h('div.done-prints')
    const paper = h('div.done-receipt')
    box.append(h('div.done-page', { attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Venta confirmada' } },
      h('div.done-main', {}, tick,
        h('h1', {}, `${r.state === 'CONFIRMED_EDGE' ? 'Venta confirmada por el Edge' : 'Venta confirmada en esta terminal'} · Folio ${r.folio}`),
        h('div.done-change', {}, h('span', {}, 'Cambio'), h('strong', {}, `$${fmt(r.change)}`)),
        h('p.sr', { attrs: { role: 'status' } }, `Total ${r.total} · Recibido ${r.tendered} · Cambio ${r.change}`), // one spoken summary of the figures shown above
        h('dl.facts', {},
          h('div', {}, h('dt', {}, 'Total'), h('dd', {}, `$${fmt(r.total)}`)),
          ...(r.payments ?? []).filter((x) => x.method === 'CARD').map((x) => h('div', {}, h('dt', {}, `Tarjeta${x.reference?.last4 ? ` ****${x.reference.last4}` : ''} · aut. ${x.reference?.authCode ?? ''}`), h('dd', {}, `$${fmt(x.applied)}`))),
          ...(r.payments ?? []).filter((x) => LABEL[x.method] && x.method !== 'CARD').map((x) => h('div', {}, h('dt', {}, LABEL[x.method](x)), h('dd', {}, `$${fmt(x.applied)}`))),
          (r.payments ?? [{ method: 'CASH' }]).some((x) => x.method === 'CASH') ? h('div', {}, h('dt', {}, 'Recibido en efectivo'), h('dd', {}, `$${fmt(r.tendered)}`)) : null,
          h('div', {}, h('dt', {}, 'Estado'), h('dd', {}, `${SYNC[r.sync] ?? r.sync ?? 'guardada en esta caja'}${r.folioLow ? ` · quedan ${r.folioRemaining} folios` : ''}`))),
        prints, h('div.done-acts', {}, next)),
      paper))
    P.say(`Cobrado. Folio ${r.folio}`, 'ok'); next.focus()
    window.runlyDocs?.afterSale(r, prints) // printing is an effect after the commit: never awaited before the next sale
    if (r.saleId) ticket(r.saleId, paper) // the receipt exactly as the engine stored it; a failure only leaves the space empty
    window.runly.refresh()
  }
  /** Paper receipt from `pos_till sale`: every figure is the stored one, nothing is recomputed. */
  async function ticket(saleId, into) {
    const s = await till('sale', { saleId }).catch(() => null); const rc = s?.receipt; if (!rc) return
    const cashPay = rc.payments?.find((x) => x.method === 'CASH')
    into.append(h('div.ticket', { attrs: { 'aria-label': `Comprobante ${rc.folio?.text ?? ''}` } },
      h('div.rc-head', {}, h('small', {}, fmtWhen(rc.issuedAt)), h('b', {}, `Folio ${rc.folio?.text ?? ''}`)),
      h('ul', {}, rc.lines.map((l) => h('li', {}, h('span', {}, l.snapshot.name), h('span', {}, `$${fmt(l.totalAmount)}`), h('em', {}, h('i', {}, `${l.quantity} x $${fmt(l.snapshot.unitPrice)}`), l.discountAmount && l.discountAmount !== '0' && l.discountAmount !== '0.00' ? h('i', {}, `desc. $${fmt(l.discountAmount)}`) : null)))),
      h('dl', {},
        h('div', {}, h('dt', {}, 'Subtotal'), h('dd', {}, `$${fmt(rc.totals.netBase)}`)),
        h('div', {}, h('dt', {}, 'Impuestos'), h('dd', {}, `$${fmt(rc.totals.taxAmount)}`)),
        h('div.rc-total', {}, h('dt', {}, 'Total'), h('dd', {}, `$${fmt(rc.totals.totalAmount)}`)),
        ...(rc.payments ?? []).filter((x) => x.method === 'CARD').map((x) => h('div', {}, h('dt', {}, `Tarjeta${x.reference?.last4 ? ` ****${x.reference.last4}` : ''} · aut. ${x.reference?.authCode ?? ''}`), h('dd', {}, `$${fmt(x.applied)}`))),
        cashPay ? h('div', {}, h('dt', {}, 'Efectivo'), h('dd', {}, `$${fmt(cashPay.tendered)}`)) : null,
        cashPay ? h('div', {}, h('dt', {}, 'Cambio'), h('dd', {}, `$${fmt(cashPay.change)}`)) : null),
      rc.notice ? h('p', {}, h('small', {}, rc.notice)) : null,
      s.receiptIntact === false ? h('p', {}, h('small', {}, 'Integridad no verificada')) : null))
  }

  async function cancel() {
    if (!charging || charging.busy) return
    if (charging.terminal) { P.say('Hay un cobro en la terminal: cancélalo primero o espera su respuesta', 'warn'); return }
    // A recorded card stays recorded unless a supervisor drops the sale (the bank terminal must reverse it first).
    let approver
    // A credit or points hold charged nobody: it is released at the central now, or by the next sync round.
    for (const x of (charging.tenders ?? []).filter((x) => HOLD.includes(x.method))) await invoke('tender_online', { action: 'release', args: { attemptId: charging.attemptId, tenderId: x.tenderId, method: x.method } }).catch(() => null)
    if ((charging.tenders ?? []).some((x) => !HOLD.includes(x.method))) {
      P.say('Hay un pago recibido (tarjeta o transferencia): revierte o devuelve el pago y pide a un supervisor que cancele', 'warn')
      approver = await F.supervisor('sale.create', { into: $('chargebox').querySelector('.ledger') }); if (!approver) return
    }
    // A refused abandon keeps the sheet open with its reason: closing it would leave the attempt open, shown later as interrupted.
    if (!await t('chargeAbandon', { attemptId: charging.attemptId, approver, reason: approver ? 'Tarjeta revertida en la terminal bancaria' : undefined })) return
    // rc.4 (acceptance C10): the SAME sale goes back to editing, so the next read joins it instead of starting another.
    const cartId = charging.cartId
    charging = null; $('chargebox').hidden = true; $('chargebox').textContent = ''
    const back = await P.run('reopen', { cartId }, 'Cobro cancelado: la venta sigue abierta')
    if (back) P.render(back)
    P.focusScan(); $('scan').focus()
  }

  // ---- till actions ---------------------------------------------------------------------------------------------
  /** Opening fund: one op id until it succeeds (a retry after a lost reply reuses it). Shared by the sheet and the AirFlow opening screen. */
  async function openTill(v) {
    if (await t('open', { opId: opId('open'), opening: v }, 'Caja abierta')) { done('open'); window.runly.refresh(); return true }
    return false
  }
  $('tillOpen').onclick = () => window.runlyAirflow.showOpening()
  const act = (label, kind, onclick) => h(`button.btn.btn-${kind}.btn-lg`, { type: onclick ? 'button' : 'submit', onclick }, label)
  const MOVE = { OPENING: 'Fondo inicial', IN: 'Entrada', OUT: 'Retiro', CORRECTION_IN: 'Corrección a favor', CORRECTION_OUT: 'Corrección en contra' }
  const time = (ms) => new Date(ms).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })

  $('tillMove').onclick = () => {
    let kind = 'IN'
    const amount = F.amount('Importe'), reason = h('input', { maxLength: 200, autocomplete: 'off', placeholder: 'Por ejemplo, cambio para la caja' }), sup = F.supervisorFields('cash.movement')
    const auth = h('div.panel', { hidden: true }, h('div.panel-head', {}, h('h3', {}, 'Un retiro lo autoriza un supervisor'), h('p.sub', {}, 'Debe ser otra persona, con su propio PIN.')), sup.node)
    const ok = act('Registrar entrada', 'primary')
    const pick = (k) => { kind = k; auth.hidden = k === 'IN'; ok.textContent = k === 'IN' ? 'Registrar entrada' : 'Registrar retiro'; ok.disabled = k === 'OUT' && !sup.any }
    const form = h('form.stack', { noValidate: true, attrs: { 'aria-label': 'Registrar entrada o retiro' }, onsubmit: async (e) => {
      e.preventDefault(); if (ok.disabled) return
      const v = amount.input.value.trim(), why = reason.value.trim()
      if (!cents(v)) { P.say('Escribe el importe, por ejemplo 200.00', 'bad'); return amount.input.focus() }
      if (!why) { P.say('Escribe el motivo', 'bad'); return reason.focus() }
      const approver = kind === 'OUT' ? sup.value : undefined
      if (kind === 'OUT' && !approver) { P.say('Escribe el PIN de quien autoriza', 'bad'); return sup.pin.focus() }
      const k = `mv-${kind}-${v}-${why}`; ok.disabled = true
      const done1 = await t('movement', { opId: opId(k), kind, amount: v, reason: why, approver }, kind === 'IN' ? 'Entrada registrada' : 'Retiro registrado')
      ok.disabled = false; sup.pin.value = ''
      if (!done1) return
      done(k); amount.input.value = reason.value = ''; amount.input.focus(); showMovements(); window.runly.refresh()
    } }, F.choice('Qué quieres registrar', [['IN', 'Entra efectivo', 'arrow-down-left'], ['OUT', 'Sale efectivo', 'arrow-up-right']], 'IN', pick), amount.node, F.labeled('Motivo', reason), auth, h('div.acts', {}, ok))
    $('tillform').append(form); amount.input.focus(); showMovements()
  }
  async function showMovements() {
    const live = sheet.live(), r = await t('movements'); if (!r || !live()) return
    const out = (m) => ['OUT', 'CORRECTION_OUT', 'REFUND_OUT'].includes(m.kind)
    const what = (m) => (m.kind === 'SALE' ? `Venta ${m.folio ?? ''}` : m.kind === 'REFUND_OUT' ? `Devolución ${m.folio ?? ''} de ${m.saleFolio ?? ''}` : MOVE[m.kind] ?? m.kind)
    list([h('li.list-title', {}, 'Efectivo de este turno'), ...r.movements.map((m) => h('li', {}, h('span.two', {}, h('b', {}, what(m)), h('small', {}, [time(m.at), m.kind !== 'OPENING' ? m.reason : null, m.approvedBy ? 'autorizado' : null].filter(Boolean).join(' · '))), h('strong', {}, `${out(m) ? '-' : ''}$${fmt(m.amount)}`)))])
  }

  /** Leaves an unfinished count and lets the register sell again. */
  async function resume() { if (await t('resume', {}, 'La caja sigue abierta')) { if ($('app').dataset.tool === 'tillClose') sheet.close(); window.runly.refresh() } }
  $('tillClose').onclick = () => countForm()
  function countForm() {
    const amount = F.amount('Efectivo contado'), ok = act('Continuar', 'primary')
    const form = h('form.stack', { noValidate: true, attrs: { 'aria-label': 'Contar el efectivo' }, onsubmit: async (e) => {
      e.preventDefault(); if (ok.disabled) return
      const v = amount.input.value.trim(); if (cents(v) == null) { P.say('Escribe cuánto efectivo contaste, por ejemplo 1500.00', 'bad'); return amount.input.focus() }
      const live = sheet.live(); ok.disabled = true
      const k = await t('count', { counted: v }); ok.disabled = false
      if (k) { if (live()) review(k); window.runly.refresh() }
    } }, h('p.lead', {}, 'Cuenta todos los billetes y monedas del cajón, incluido el fondo con el que abriste.'), amount.node,
    h('div.acts', {}, session?.state === 'CLOSING' ? act('Seguir vendiendo', 'soft', resume) : null, ok))
    $('tillform').replaceChildren(form); amount.input.focus()
  }
  /** What the register expected against what was counted; a difference needs a reason, and sometimes a supervisor. */
  function review(k) {
    const diff = k.difference !== '0.00', short = k.difference.startsWith('-')
    const reason = h('input', { maxLength: 200, autocomplete: 'off', placeholder: 'Por ejemplo, un error al dar cambio' }), sup = k.approvalRequired ? F.supervisorFields('session.close') : null
    const ok = act('Cerrar caja', 'primary'); if (sup && !sup.any) ok.disabled = true
    const tile = (label, value, cls = '') => h(`div.tally${cls}`, {}, h('span', {}, label), h('strong', {}, value))
    const form = h('form.stack', { noValidate: true, attrs: { 'aria-label': 'Revisar y cerrar caja' }, onsubmit: async (e) => {
      e.preventDefault(); if (ok.disabled) return
      const why = reason.value.trim(), approver = sup?.value ?? undefined
      if (diff && !why) { P.say('Escribe el motivo de la diferencia', 'bad'); return reason.focus() }
      if (sup && !approver) { P.say('Escribe el PIN de quien autoriza', 'bad'); return sup.pin.focus() }
      const live = sheet.live(); ok.disabled = true
      const r = await t('close', { opId: opId('close'), reason: diff ? why : null, approver }, 'Caja cerrada')
      ok.disabled = false; if (sup) sup.pin.value = ''
      if (!r) return
      done('close'); window.runly.refresh()
      if (live()) { $('tillform').replaceChildren(); window.runlyDocs.showClose(r.sessionId) }
    } }, h('div.tallies', {}, tile('Debería haber', `$${fmt(k.summary.expected)}`), tile('Contaste', `$${fmt(k.count.counted)}`), tile(diff ? (short ? 'Falta' : 'Sobra') : 'Diferencia', `$${fmt(k.difference.replace('-', ''))}`, diff ? '.bad' : '.ok')),
    diff ? F.labeled('Motivo de la diferencia', reason) : h('p.lead', {}, 'El efectivo coincide. Ya puedes cerrar la caja.'),
    sup ? h('div.panel', {}, h('div.panel-head', {}, h('h3', {}, 'La diferencia necesita autorización'), h('p.sub', {}, 'Otra persona con permiso escribe su PIN.')), sup.node) : null,
    h('div.acts', {}, act('Seguir vendiendo', 'ghost', resume), act('Volver a contar', 'soft', countForm), ok))
    $('tillform').replaceChildren(form); (diff ? reason : ok).focus()
  }
  const INCIDENT = { CASH_SHORTAGE: 'Faltó efectivo en el corte', CASH_SURPLUS: 'Sobró efectivo en el corte', CHARGE_ABANDONED_WITH_CARD: 'Venta cancelada con un pago ya recibido', CHARGE_INTERRUPTED_ABANDONED: 'Cobro interrumpido que no se cobró', CARD_TENDER_VOIDED: 'Pago con tarjeta quitado de una venta', ONLINE_TENDER_RELEASED: 'Crédito o puntos liberados',
    REFUND_ATTEMPT_CONFLICT: 'Devolución repetida con datos distintos', REFUND_INTERRUPTED_ABANDONED: 'Devolución interrumpida que no se hizo', EDGE_REFUND_CASH_UNCERTAIN: 'Efectivo de una devolución sin confirmar', EDGE_REFUND_CASH_HANDOVER: 'Entrega de efectivo por revisar' }
  $('tillIncidents').onclick = async () => {
    const live = sheet.live(), r = await t('incidents'); if (!r || !live()) return
    list(r.incidents.length ? r.incidents.map((x) => h('li', {}, h('span.two', {}, h('b', {}, INCIDENT[x.kind] ?? (/HANDOVER|DELIVER/.test(x.kind) ? 'Entrega de efectivo por revisar' : x.kind)), h('small', {}, [fmtWhen(x.at), x.detail.reason ?? x.detail.note].filter(Boolean).join(' · '))), x.detail.difference ?? x.detail.amount ? h('strong', {}, `$${fmt(x.detail.difference ?? x.detail.amount)}`) : null)) : [none('circle-check', 'Sin incidencias', 'Aquí verás faltantes, sobrantes y cobros cancelados.')])
  }
  const none = (ic, title, text) => h('li.none', {}, window.RunlyPosUI.empty(ic, title, text))
  $('switchOp').onclick = async () => { await invoke('identity_logout').catch(() => null); P.clear(); window.runly.refresh() }
  $('charge').onclick = () => openCharge(P.current)

  addEventListener('keydown', (e) => {
    // Focus can leave the charge sheet (a removed payment takes its button with it): Esc still cancels the attempt.
    if (charging && e.key === 'Escape' && !e.defaultPrevented && !$('chargebox').contains(e.target)) { e.preventDefault(); cancel(); return }
    if (charging || window.runlyRefund?.busy) return // the charge/refund panels handle Enter/Esc themselves; nothing else fires while open
    const keys = { F9: () => (P.current?.state === 'READY_FOR_PAYMENT' ? openCharge(P.current) : P.pay()), F6: () => $('tillMove').click(), F7: () => $('tillClose').click(), F10: () => $('tillSales').click(), F3: () => $('switchOp').click() }
    if (keys[e.key]) { e.preventDefault(); keys[e.key]() }
  })
  window.runlyRefreshed.push(refreshTill)
  window.runlyTill = { charge: (c) => openCharge(c), busy: () => !!charging, dismissDone, till, get status() { return status }, get session() { return session }, open: openTill, resume }
})()
