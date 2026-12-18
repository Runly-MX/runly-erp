// Till, cash charge, operator lock and local history (F02-C). Rust decides and computes everything; this file shows
// what it returned. The only arithmetic here is the change PREVIEW while typing (integer cents); the amount that
// counts is the one Rust returns after the commit.
(() => {
  const P = window.runlyPos
  const $ = (id) => document.getElementById(id)
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
  const till = (action, args = {}) => { const p = invoke('pos_till', { action, args }); return window.runlyHub ? window.runlyHub.watch(p) : p } // F04-B: a confirmed commercial result schedules the drawer flush
  Object.assign(P.ERR, {
    NO_OPEN_SESSION: 'Abre la caja antes de cobrar', SESSION_ALREADY_OPEN: 'La caja ya esta abierta', SESSION_CLOSING: 'La caja esta en arqueo: no se puede cobrar',
    INSUFFICIENT_CASH: 'Efectivo insuficiente', INVALID_AMOUNT: 'Importe invalido (maximo 2 decimales)', PAYMENT_METHOD_UNAVAILABLE_OFFLINE: 'Tarjeta y transferencia no disponibles sin conexion',
    SPLIT_NOT_ENABLED: 'Pago dividido no disponible', ATTEMPT_CONFLICT: 'Conflicto grave: el mismo cobro con otro importe. Avisa a un supervisor', ALREADY_CHARGED: 'Esta venta ya fue cobrada',
    PREPARED_CHANGED: 'La venta cambio desde que se preparo: vuelve a prepararla', NOT_PREPARED: 'Prepara la venta antes de cobrar', SERIES_UNKNOWN: 'Sin serie de folios: sincroniza con la instancia',
    LEASE_REQUIRED: 'Sin rango de folios: sincroniza con la instancia', LEASE_EXHAUSTED: 'Rango de folios agotado: conectate para obtener mas', LEASE_FROM_BEFORE_RESTORE: 'Folios bloqueados tras una restauracion: conectate',
    RESERVATION_LOST: 'Las existencias reservadas ya no estan: revisa la venta', REASON_REQUIRED: 'Indica el motivo', UNRESOLVED_CHARGE: 'Hay un cobro interrumpido sin resolver',
    COUNT_REQUIRED: 'Realiza el arqueo primero', DENOMINATIONS_MISMATCH: 'Las denominaciones no suman el importe', CORRECTION_NEEDS_REFERENCE: 'La correccion necesita el movimiento original',
    SUPERVISOR_REQUIRED: 'Requiere autorizacion de un supervisor', APPROVER_NOT_AUTHORIZED: 'El supervisor no tiene ese permiso', APPROVER_PIN: 'PIN de supervisor incorrecto o bloqueado',
    STORAGE_FULL: 'Almacenamiento lleno: la venta NO se registro', SNAPSHOT_MISMATCH: 'La venta preparada no cuadra: vuelve a prepararla', ATTEMPT_ABANDONED: 'Ese cobro fue cancelado',
    CURRENCY_MISMATCH: 'La caja usa otra moneda', CURRENCY_UNKNOWN: 'Sin moneda de la empresa: sincroniza el catalogo', INVALID_TRANSITION: 'Accion no valida en este estado', SALE_NOT_FOUND: 'Venta no encontrada',
    INSUFFICIENT: 'Efectivo insuficiente', BAD_PIN: 'PIN incorrecto', LOCKED: 'Demasiados intentos: espera', NOT_ENROLLED: 'Operador sin PIN en este equipo',
  })
  const SYNC = { PENDING_SYNC: 'pendiente de sincronizar', IN_RECONCILIATION: 'en conciliacion', ATTENTION: 'requiere atencion', SYNCED: 'sincronizada' }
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
  // Inline input row in the till area (no native dialogs).
  function ask(label, { secret = false, value = '' } = {}) {
    return new Promise((resolve) => {
      const i = el('input', { type: secret ? 'password' : 'text', placeholder: label, value }); i.setAttribute('aria-label', label)
      const row = el('div', { className: 'row' }, i, btn('Aceptar', () => end(i.value)), btn('Cancelar', () => end(null), true))
      const end = (v) => { row.remove(); resolve(v === null ? null : v.trim()) }
      i.onkeydown = (e) => { if (e.key === 'Enter') end(i.value); if (e.key === 'Escape') end(null) }
      $('tillform').append(row); i.focus()
    })
  }
  async function supervisor() { const userId = await ask('ID de supervisor'); if (!userId) return null; const pin = await ask('PIN del supervisor', { secret: true }); return pin ? { userId, pin } : null }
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
    else { st.textContent = `${c.state === 'CLOSING' ? 'En arqueo' : 'Caja abierta'} · fondo ${c.opening} · ${c.salesCount} venta(s)${c.summary ? ` · esperado ${c.summary.expected}` : ''}`; st.className = `pill ${c.state === 'OPEN' ? 'ok' : 'warn'}` }
    $('tillOpen').hidden = c?.state !== 'NONE'
    const alert = $('tillalert')
    if (alert.querySelector('input')) return // preserve a supervisor's pending PIN/note while background sync refreshes
    alert.textContent = ''; alert.hidden = true
    if (c?.reconciliationRequired) { alert.hidden = false; alert.append('Hay una caja que requiere conciliacion (dispositivo revocado o sin autoridad). Sus ventas se conservan.') }
    const pend = await till('attempts').catch(() => null)
    for (const a of pend?.attempts ?? []) {
      if (!a.interrupted || charging?.attemptId === a.attemptId) continue
      alert.hidden = false
      alert.append(el('div', { className: 'row' }, `Cobro interrumpido (venta ${a.cartId.slice(-6)}): el resultado no se registro. Si recibiste el efectivo, registralo; si no, indicalo.`,
        btn('Registrar cobro', async () => { const r = await P.run('get', { cartId: a.cartId }); if (r) { P.render(r); openCharge(r, a.attemptId) } }),
        btn('No se cobro', async () => { const why = await ask('Motivo (obligatorio)'); if (why && await t('chargeAbandon', { attemptId: a.attemptId, reason: why }, 'Registrado como incidencia')) window.runly.refresh() }, true)))
    }
    await window.runlyRefund?.pending() // F02-E2: interrupted refunds and unrecorded cash handovers
  }

  // ---- charge ---------------------------------------------------------------------------------------------------
  async function openCharge(c, attemptId) {
    if (!c || c.state !== 'READY_FOR_PAYMENT') return
    const b = await t('chargeBegin', { attemptId: attemptId ?? (charging?.cartId === c.cartId ? charging.attemptId : crypto.randomUUID()), cartId: c.cartId, hash: c.preparedHash })
    if (!b) return
    charging = { cartId: c.cartId, attemptId: b.attemptId, total: c.totals.totalAmount, busy: false }
    const box = $('chargebox'); box.hidden = false; box.textContent = ''
    const cash = h('input.cash', { inputMode: 'decimal', placeholder: '0.00', autocomplete: 'off', attrs: { 'aria-label': 'Efectivo recibido' } })
    const change = h('div.change', {}, h('span', {}, 'Cambio'), h('strong', {}, '-'))
    const ok = h('button.btn.btn-pay', { type: 'button', onclick: () => confirm(cash.value.trim(), ok) }, 'Confirmar cobro (Enter)')
    // Preview only (integer cents): the change of record is the one Rust returns after the commit.
    const preview = () => {
      const due = cents(charging.total), got = cents(cash.value.trim())
      change.replaceChildren(h('span', {}, got != null && got < due ? 'Faltan' : 'Cambio'), h('strong', {}, got == null ? '-' : `$${money(Math.abs(got - due))}`))
      change.className = `change${got != null && got < due ? ' bad' : ''}`; change.toggleAttribute('data-ok', got != null && got >= due)
    }
    cash.oninput = preview
    const due = cents(charging.total)
    const quick = [due, ...[20, 50, 100, 200, 500, 1000].map((d) => Math.ceil(due / (d * 100)) * d * 100)].filter((v, i, a) => v >= due && a.indexOf(v) === i).slice(0, 4)
    // A HID scanner types a whole code in a few ms then Enter: in the payment field that must never become an amount.
    let last = 0, fast = 0
    cash.onkeydown = (e) => {
      const now = performance.now(); fast = now - last < 35 ? fast + 1 : 0; last = now
      if (e.key === 'Enter') { e.preventDefault(); if (fast >= 4) { cash.value = ''; preview(); P.say('Escaneo ignorado durante el cobro', 'warn'); fast = 0; return } confirm(cash.value.trim(), ok) }
      if (e.key === 'Escape') { e.preventDefault(); cancel() }
    }
    // Only cash has engine backing in this terminal today: the other methods are shown, disabled, with the reason.
    const method = (ic, text, note, on) => h('button', { type: 'button', disabled: !on, attrs: { role: 'radio', 'aria-checked': String(on) } }, icon(ic, 24), h('span', {}, text, note ? h('small', {}, note) : null))
    const tot = c.totals ?? {}
    box.append(h('div.charge', { attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Cobrar' } },
      h('header.ch-head', {}, h('h1', {}, 'Cobrar'), h('span.ch-who', {}, icon('receipt-text', 18), `Venta ${c.cartId.slice(-6)}`), h('button.btn.btn-ghost', { type: 'button', onclick: cancel }, 'Cancelar (Esc)')),
      h('div.entry', { dataset: { method: 'cash' } },
        h('div.seg.methods', { attrs: { role: 'radiogroup', 'aria-label': 'Forma de pago' } }, method('banknote', 'Efectivo', null, true), method('credit-card', 'Tarjeta', 'No disponible', false), method('landmark', 'Transferencia', 'No disponible', false), method('arrow-left-right', 'Mixto', 'No disponible', false)),
        h('div.entry-form', {},
          h('label.amount', {}, h('span', {}, 'Recibido'), h('span.amount-in', {}, h('i', {}, '$'), cash)),
          h('div.sugs', {}, quick.map((v, i) => h('button.btn.btn-soft', { type: 'button', onclick: () => { cash.value = money(v); preview(); cash.focus() } }, i === 0 && v === due ? `Exacto ${money(v)}` : `$${money(v)}`))),
          change,
          h('p.help', {}, 'Tarjeta, transferencia y pago dividido todavía no están disponibles en esta caja.')),
        keypad((k) => { cash.value = applyKey(cash.value.trim(), k); preview(); if (matchMedia('(pointer:fine)').matches) cash.focus() })),
      h('div.ledger', {},
        h('div.due', {}, h('span', {}, 'Total a cobrar'), h('strong', {}, `$${charging.total}`)),
        h('dl.books', {},
          h('div', {}, h('dt', {}, 'Partidas'), h('dd', {}, String(tot.lineCount ?? c.lines?.length ?? 0))),
          tot.taxAmount ? h('div', {}, h('dt', {}, 'Impuestos incluidos'), h('dd', {}, `$${tot.taxAmount}`)) : null,
          h('div', {}, h('dt', {}, 'Folio'), h('dd', {}, 'Se asigna al confirmar')))),
      h('div.ch-foot', {}, ok)))
    cash.focus()
  }

  async function confirm(tendered, button) {
    if (!charging || charging.busy) return // double click / double Enter: the first request is the only one in flight
    charging.busy = true; button.disabled = true
    let r = null
    try {
      r = await till('charge', { attemptId: charging.attemptId, payments: [{ method: 'CASH', tendered }] })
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
  const EDGE_WHY = { INSUFFICIENT_STOCK: 'No hay existencias suficientes en la sucursal (otra caja vendio la ultima unidad)', PRICE_CHANGED: 'El precio cambio en el Edge: revisa el carrito', TAX_CHANGED: 'El impuesto cambio en el Edge: revisa el carrito',
    ITEM_UNAVAILABLE: 'Un articulo ya no esta disponible', OPERATOR_NOT_AUTHORIZED: 'El operador no tiene permiso de venta', DISCOUNT_NOT_AUTHORIZED: 'El operador no puede aplicar descuentos', SESSION_CLOSED: 'La caja ya estaba cerrada en el Edge' }
  async function edgeConfirm(sale) {
    const box = $('chargebox'); box.hidden = false; box.textContent = ''
    box.append(el('div', { className: 'sub', textContent: 'Confirmando con el Edge...' }))
    let res = null
    try { const p = invoke('edge_sale_commit', { saleId: sale.saleId }); res = await (window.runlyHub ? window.runlyHub.watch(p) : p) } catch (e) { res = { state: 'PENDING_VERIFICATION', error: String(e) } }
    if (res.state === 'CONFIRMED_EDGE') return { ...res.sale, state: 'CONFIRMED_EDGE' }
    box.textContent = ''
    if (res.state === 'VOIDED') {
      box.append(el('div', { className: 'done bad' }, el('strong', { textContent: `El Edge rechazo la venta · Folio ${sale.folio} anulado` }),
        el('div', { textContent: EDGE_WHY[res.code] ?? res.reason ?? res.code ?? 'Rechazada' }), el('div', { textContent: 'No se vendio nada: devuelve el efectivo recibido y no entregues la mercancia.' })),
        el('div', { className: 'row' }, btn('Entendido', () => { charging = null; box.hidden = true; box.textContent = ''; P.clear(); P.focusScan(); $('scan').focus() })))
      P.say('Venta rechazada por el Edge', 'bad'); window.runly.refresh(); return null
    }
    // No usable answer: the sale may or may not exist at the Edge. Never charge again; ask again with the same operation.
    const retry = btn('Verificar de nuevo', async () => { const r2 = await edgeConfirm(sale); if (r2) showDone(r2) })
    box.append(el('div', { className: 'done warn' }, el('strong', { textContent: `Resultado pendiente de verificar con el Edge · Folio ${sale.folio}` }),
      el('div', { textContent: 'No cobres otra vez. La venta se confirma cuando el Edge responda.' })), el('div', { className: 'row' }, retry))
    P.say('Edge sin respuesta: venta pendiente de verificar', 'warn'); retry.focus(); return null
  }

  function showDone(r) {
    charging = null
    const box = $('chargebox'); box.textContent = ''
    const next = h('button.btn.btn-primary.btn-lg', { type: 'button', onclick: () => { box.hidden = true; box.textContent = ''; P.clear(); P.focusScan(); $('scan').focus() } }, 'Nueva venta (Enter)')
    const tick = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); tick.setAttribute('class', 'tick'); tick.setAttribute('viewBox', '0 0 64 64'); tick.setAttribute('aria-hidden', 'true')
    tick.innerHTML = '<circle cx="32" cy="32" r="28" opacity=".25"/><path d="M19 33l9 9 17-19"/>'
    const prints = h('div.done-prints')
    const paper = h('div.done-receipt')
    box.append(h('div.done-page', { attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Venta confirmada' } },
      h('div.done-main', {}, tick,
        h('h1', {}, `${r.state === 'CONFIRMED_EDGE' ? 'Venta confirmada por el Edge' : 'Venta confirmada en esta terminal'} · Folio ${r.folio}`),
        h('div.done-change', {}, h('span', {}, 'Cambio'), h('strong', {}, `$${r.change}`)),
        h('p.sr', { attrs: { role: 'status' } }, `Total ${r.total} · Recibido ${r.tendered} · Cambio ${r.change}`), // one spoken summary of the figures shown above
        h('dl.facts', {},
          h('div', {}, h('dt', {}, 'Total'), h('dd', {}, `$${r.total}`)),
          h('div', {}, h('dt', {}, 'Recibido en efectivo'), h('dd', {}, `$${r.tendered}`)),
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
    const pay = rc.payments?.[0]
    into.append(h('div.ticket', { attrs: { 'aria-label': `Comprobante ${rc.folio?.text ?? ''}` } },
      h('div.rc-head', {}, h('small', {}, new Date(rc.issuedAt).toLocaleString('es-MX')), h('b', {}, `Folio ${rc.folio?.text ?? ''}`)),
      h('ul', {}, rc.lines.map((l) => h('li', {}, h('span', {}, l.snapshot.name), h('span', {}, `$${l.totalAmount}`), h('em', {}, h('i', {}, `${l.quantity} x $${l.snapshot.unitPrice}`), l.discountAmount && l.discountAmount !== '0' && l.discountAmount !== '0.00' ? h('i', {}, `desc. $${l.discountAmount}`) : null)))),
      h('dl', {},
        h('div', {}, h('dt', {}, 'Subtotal'), h('dd', {}, `$${rc.totals.netBase}`)),
        h('div', {}, h('dt', {}, 'Impuestos'), h('dd', {}, `$${rc.totals.taxAmount}`)),
        h('div.rc-total', {}, h('dt', {}, 'Total'), h('dd', {}, `$${rc.totals.totalAmount}`)),
        pay ? h('div', {}, h('dt', {}, 'Efectivo'), h('dd', {}, `$${pay.tendered}`)) : null,
        pay ? h('div', {}, h('dt', {}, 'Cambio'), h('dd', {}, `$${pay.change}`)) : null),
      rc.notice ? h('p', {}, h('small', {}, rc.notice)) : null,
      s.receiptIntact === false ? h('p', {}, h('small', {}, 'Integridad no verificada')) : null))
  }

  async function cancel() {
    if (!charging || charging.busy) return
    await t('chargeAbandon', { attemptId: charging.attemptId })
    charging = null; $('chargebox').hidden = true; $('chargebox').textContent = ''; P.focusScan(); $('scan').focus()
  }

  // ---- till actions ---------------------------------------------------------------------------------------------
  /** Opening fund: one op id until it succeeds (a retry after a lost reply reuses it). Shared by the sheet and the AirFlow opening screen. */
  async function openTill(v) {
    if (await t('open', { opId: opId('open'), opening: v }, 'Caja abierta')) { done('open'); window.runly.refresh(); return true }
    return false
  }
  $('tillOpen').onclick = async () => {
    const v = await ask('Fondo inicial (ej. 500.00)', { value: '0.00' }); if (v == null) return
    await openTill(v)
  }
  $('tillMove').onclick = async () => {
    const kind = await ask('Tipo: E = entrada de efectivo, R = retiro'); if (!kind) return
    const k = /^r/i.test(kind) ? 'OUT' : /^e/i.test(kind) ? 'IN' : null; if (!k) return P.say('Tipo no valido', 'bad')
    const amount = await ask('Importe'); if (!amount) return
    const reason = await ask('Motivo (obligatorio)'); if (!reason) return
    const approver = k === 'OUT' ? await supervisor() : undefined
    if (k === 'OUT' && !approver) return
    if (await t('movement', { opId: opId(`mv-${k}-${amount}-${reason}`), kind: k, amount, reason, approver }, k === 'IN' ? 'Entrada registrada' : 'Retiro registrado')) { done(`mv-${k}-${amount}-${reason}`); showMovements(); window.runly.refresh() }
  }
  async function showMovements() {
    const r = await t('movements'); if (!r) return
    list(r.movements.map((m) => el('li', {}, el('span', { textContent: `${new Date(m.at).toLocaleTimeString('es-MX')} · ${{ OPENING: 'Fondo', SALE: `Venta ${m.folio ?? ''}`, IN: 'Entrada', OUT: 'Retiro', CORRECTION_IN: 'Correccion +', CORRECTION_OUT: 'Correccion -', REFUND_OUT: `Devolucion ${m.folio ?? ''} de ${m.saleFolio ?? ''}` }[m.kind] ?? m.kind}${m.reason && m.kind !== 'OPENING' ? ` · ${m.reason}` : ''}${m.approvedBy ? ' · autorizado' : ''}` }), el('strong', { textContent: `${['OUT', 'CORRECTION_OUT', 'REFUND_OUT'].includes(m.kind) ? '-' : ''}${m.amount}` }))))
  }
  $('tillClose').onclick = async () => {
    const counted = await ask('Efectivo contado'); if (counted == null) return
    const k = await t('count', { counted }); if (!k) return
    const box = $('tillform'); box.textContent = ''
    box.append(el('div', {}, `Esperado ${k.summary.expected} · Contado ${k.count.counted} · Diferencia ${k.difference}`),
      el('div', { className: 'row' }, btn('Cerrar caja', async () => {
        const reason = k.difference !== '0.00' ? await ask('Motivo de la diferencia (obligatorio)') : null
        if (k.difference !== '0.00' && !reason) return
        const approver = k.approvalRequired ? await supervisor() : undefined
        if (k.approvalRequired && !approver) return
        const r = await t('close', { opId: opId('close'), reason, approver }, 'Caja cerrada'); if (!r) return
        done('close'); box.textContent = ''
        const c = r.close
        if (window.runlyDocs) { window.runlyDocs.showClose(r.sessionId); window.runly.refresh(); return }
        list([el('li', {}, `Corte: fondo ${c.summary.opening} · ventas ${c.summary.cashSales} (${c.summary.salesCount}) · entradas ${c.summary.cashIn} · retiros ${c.summary.cashOut} · devoluciones ${c.summary.refundsOut ?? '0.00'} (${c.summary.refundsCount ?? 0}) · esperado ${c.summary.expected} · contado ${c.counted} · diferencia ${c.difference}`)])
        window.runly.refresh()
      }), btn('Volver a contar', async () => { if (await t('resume')) { box.textContent = ''; window.runly.refresh() } }, true)))
    window.runly.refresh()
  }
  $('tillSales').onclick = async () => {
    const folio = await ask('Folio (vacio = ultimas ventas)'); if (folio == null) return
    const r = await t('sales', folio ? { folio } : { limit: 50 }); if (!r) return
    list(r.sales.length ? r.sales.map((x) => { const li = el('li', { className: 'pick', tabIndex: 0 }, el('span', { textContent: `${x.folio} · ${new Date(x.at).toLocaleString('es-MX')} · ${SYNC[x.sync] ?? x.sync}` }), el('strong', { textContent: x.total })); li.onclick = () => receipt(x.saleId); li.onkeydown = (e) => { if (e.key === 'Enter') receipt(x.saleId) }; return li }) : [el('li', { textContent: 'Sin ventas' })])
  }
  async function receipt(saleId) {
    const r = await t('sale', { saleId }); if (!r) return
    const rc = r.receipt
    list([el('li', {}, el('strong', { textContent: `Folio ${rc.folio.text} · ${new Date(rc.issuedAt).toLocaleString('es-MX')}${r.receiptIntact ? '' : ' · INTEGRIDAD NO VERIFICADA'}` })),
      ...rc.lines.map((l) => el('li', {}, el('span', { textContent: `${l.quantity} x ${l.snapshot.name} (${l.snapshot.sku}) @ ${l.snapshot.unitPrice}${l.discountAmount !== '0' ? ` desc. ${l.discountAmount}` : ''}` }), el('strong', { textContent: l.totalAmount }))),
      el('li', {}, `Subtotal ${rc.totals.netBase} · Impuestos ${rc.totals.taxAmount} · Total ${rc.totals.totalAmount} · Efectivo ${rc.payments[0].tendered} · Cambio ${rc.payments[0].change}`),
      el('li', { className: 'sub', textContent: rc.notice }), el('li', {}, el('span', { textContent: `Devoluciones: ${{ NONE: 'ninguna', PARTIAL: 'parcial', FULL: 'total' }[r.refundState] ?? '-'}` }), btn('Devolver (F12)', () => window.runlyRefund?.start(saleId), true))])
  }
  $('tillIncidents').onclick = async () => {
    const r = await t('incidents'); if (!r) return
    list(r.incidents.length ? r.incidents.map((x) => el('li', { textContent: `${new Date(x.at).toLocaleString('es-MX')} · ${x.kind} · ${x.detail.difference ?? ''} ${x.detail.reason ?? x.detail.note ?? ''} ${x.detail.outcome ?? ''}` })) : [el('li', { textContent: 'Sin incidencias' })])
  }
  $('switchOp').onclick = async () => { await invoke('identity_logout').catch(() => null); P.clear(); window.runly.refresh() }
  $('charge').onclick = () => openCharge(P.current)

  addEventListener('keydown', (e) => {
    if (charging || window.runlyRefund?.busy) return // the charge/refund panels handle Enter/Esc themselves; nothing else fires while open
    const keys = { F9: () => (P.current?.state === 'READY_FOR_PAYMENT' ? openCharge(P.current) : !$('prepare').disabled && $('prepare').click()), F6: () => $('tillMove').click(), F7: () => $('tillClose').click(), F10: () => $('tillSales').click(), F3: () => $('switchOp').click() }
    if (keys[e.key]) { e.preventDefault(); keys[e.key]() }
  })
  window.runlyRefreshed.push(refreshTill)
  window.runlyTill = { charge: (c) => openCharge(c), busy: () => !!charging, till, get status() { return status }, get session() { return session }, open: openTill }
})()
