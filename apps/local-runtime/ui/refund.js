// Cash refunds of this terminal's own sales (F02-E2). Rust validates, computes every amount, takes the folio and
// commits; this file only shows what it returned. One attempt id per refund panel: a double Enter/click or a retry
// after a lost reply reuses it, so the runtime can never pay out twice.
(() => {
  const P = window.runlyPos
  const $ = (id) => document.getElementById(id)
  const till = (action, args = {}) => { const p = window.__TAURI_INTERNALS__.invoke('pos_till', { action, args }); return window.runlyHub ? window.runlyHub.watch(p) : p }
  const edge = () => !!window.runly?.identity?.edge
  const edgeCall = (action, args) => { const p = window.__TAURI_INTERNALS__.invoke('edge_refund', { action, args }); return window.runlyHub ? window.runlyHub.watch(p) : p }
  Object.assign(P.ERR, {
    REFUND_EXCEEDS_QUANTITY: 'La cantidad excede lo pendiente de devolver', REFUND_EXCEEDS_AMOUNT: 'El importe excede lo cobrado en la venta', REFUND_LIMIT_EXCEEDED: 'El importe supera el maximo permitido sin conexion',
    REFUND_WINDOW_EXPIRED: 'La venta esta fuera del plazo de devolucion', REFUND_POLICY_MISSING: 'Esta terminal no tiene politica de devoluciones: conectate con la instancia',
    REFUND_AUTHORITY_RELEASED: 'Esta venta ya se libero a la instancia: devuelvela desde el ERP', SALE_IN_CONFLICT: 'La venta esta en conciliacion: no se puede devolver', LINE_NOT_IN_SALE: 'La linea no pertenece a la venta',
    CANCEL_NOT_FULL: 'La cancelacion debe cubrir todas las piezas de la venta', CANCEL_AFTER_REFUND: 'Una venta con devoluciones previas no se puede cancelar completa', REFUND_ZERO: 'Indica al menos una pieza a devolver', INVALID_DISPOSITION: 'Indica el destino de la mercancia', INVALID_REASON: 'Elige el motivo', INVALID_QTY: 'Cantidad invalida (piezas enteras)', DUPLICATE_LINE: 'Linea repetida',
    REFUND_NOT_FOUND: 'Devolucion no encontrada', HANDOVER_ALREADY_RECORDED: 'La entrega del efectivo ya se registro', UNRESOLVED_REFUND: 'Hay una devolucion interrumpida sin resolver',
    UNRESOLVED_REFUND_HANDOVER: 'Falta registrar la entrega del efectivo de una devolucion', NON_RETURNABLE: 'Ese articulo no admite devolucion', ATTEMPT_UNKNOWN: 'Devolucion no iniciada', SUPERVISOR_MUST_DIFFER: 'El supervisor debe ser otra persona',
  })
  // F05-C0 CP4: a measured line (kg, L, m) is refunded in exact decimals (up to three), sent as text; a piece line stays a whole number.
const UNIT_LABEL = { KG: 'kg', L: 'L', M: 'm' }
const unitOf = (l) => (l.measured ? ` ${UNIT_LABEL[l.unit] ?? l.unit}` : '')
const qtyValid = (x) => { const v = x.qty.value.trim(); return (x.l.measured ? /^\d+(\.\d{1,3})?$/ : /^\d+$/).test(v) && Number(v) > 0 }
const qtyArg = (x) => (x.l.measured ? x.qty.value.trim() : Number(x.qty.value))
const DISP = [['RESALABLE', 'Revendible'], ['DAMAGED', 'Danado'], ['DEFECTIVE', 'Defectuoso'], ['INSPECTION', 'En revision'], ['NOT_RECEIVED', 'No recibido'], ['WRITE_OFF', 'Baja']]
  const REASONS = [['WRONG_PRODUCT', 'Producto incorrecto'], ['DEFECT', 'Defecto'], ['DAMAGED', 'Producto danado'], ['CAPTURE_ERROR', 'Error de captura'], ['DUPLICATE_PURCHASE', 'Compra duplicada'], ['DISSATISFIED', 'Insatisfaccion'], ['OTHER', 'Otro motivo documentado']]
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e }
  const btn = (text, onclick, secondary = false) => el('button', { type: 'button', textContent: text, onclick, className: secondary ? 'secondary' : '' })
  const select = (label, options, value) => { const s = el('select'); s.setAttribute('aria-label', label); for (const [v, t] of options) s.append(el('option', { value: v, textContent: t, selected: v === value })); return s }
  const box = () => $('refundbox')
  async function call(action, args, ok) {
    try { const r = await till(action, args); if (r?.ok === false) { P.say(P.explain(r), 'bad'); return null } if (ok) P.say(ok, 'ok'); return r }
    catch (e) { P.say(P.explain(e), 'bad'); return null }
  }
  let panel = null // { saleId, attemptId, busy }

  /** Supervisor picker + PIN inside the refund box (never a native dialog). Resolves { userId, pin } or null. */
  function supervisor(where) {
    return new Promise((resolve) => {
      const operator = window.runlyTill?.status?.operator
      const me = typeof operator === 'string' ? operator : operator?.userId
      const users = (window.runlyTill?.status?.grant?.users ?? []).filter((u) => u.enrolled && u.userId !== me && u.capabilities?.includes('device.recover') && u.capabilities?.includes('pos.return.create'))
      const who = select('Supervisor', users.map((u) => [u.userId, u.name ?? u.userId.slice(-6)]))
      const pin = el('input', { type: 'password', inputMode: 'numeric', placeholder: 'PIN del supervisor', autocomplete: 'off' }); pin.setAttribute('aria-label', 'PIN del supervisor')
      const row = el('div', { className: 'row' }, el('strong', { textContent: 'Autoriza:' }), who, pin, btn('Autorizar', () => end(true)), btn('Cancelar', () => end(false), true))
      const end = (yes) => { row.remove(); resolve(yes && who.value && pin.value ? { userId: who.value, pin: pin.value } : null) }
      pin.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); end(true) } if (e.key === 'Escape') { e.preventDefault(); end(false) } }
      if (!users.length) { P.say('No hay otro supervisor con PIN en este equipo', 'bad'); resolve(null); return }
      where.append(row); pin.focus()
    })
  }
  function askText(where, label) {
    return new Promise((resolve) => {
      const i = el('input', { placeholder: label }); i.setAttribute('aria-label', label)
      const row = el('div', { className: 'row' }, i, btn('Aceptar', () => end(i.value.trim() || null)), btn('Cancelar', () => end(null), true))
      const end = (v) => { row.remove(); resolve(v) }
      i.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); end(i.value.trim() || null) } if (e.key === 'Escape') end(null) }
      where.append(row); i.focus()
    })
  }

  // ---- find the sale ----------------------------------------------------------------------------------------------
  async function start(saleId) {
    if (window.runlyTill?.busy()) return P.say('Termina el cobro en curso antes de devolver', 'warn')
    const b = box(); b.hidden = false; b.textContent = ''
    if (saleId) return quote({ saleId })
    // A HID scanner reading the folio barcode types it and Enter: that is exactly what this field wants.
    const f = el('input', { placeholder: 'Folio de la venta (escanea o escribe)', autocomplete: 'off', style: 'flex:1; min-width:220px' }); f.setAttribute('aria-label', 'Folio de la venta')
    const go = () => f.value.trim() && quote({ folio: f.value.trim() })
    f.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go() } if (e.key === 'Escape') { e.preventDefault(); close() } }
    b.append(el('strong', { textContent: 'Devolucion en efectivo' }), el('div', { className: 'row' }, f, btn('Buscar', go), btn('Cancelar (Esc)', close, true)))
    f.focus()
  }
  function close() { panel = null; const b = box(); b.hidden = true; b.textContent = ''; $('scan')?.focus() }

  // ---- choose lines -----------------------------------------------------------------------------------------------
  async function quote(q) {
    let r
    try { r = edge() ? await edgeCall('quote', q) : await call('refundQuote', q) } catch (e) { return P.say(P.explain(e), 'bad') }
    if (!r || r.ok === false) return P.say(P.explain(r), 'bad')
    const b = box(); b.textContent = ''
    panel = { saleId: r.saleId, quoteHash: r.quoteHash, attemptId: panel?.saleId === r.saleId ? panel.attemptId : crypto.randomUUID(), busy: false }
    const ends = r.policy.windowEndsAt ? new Date(r.policy.windowEndsAt).toLocaleDateString('es-MX') : '-'
    b.append(el('div', { className: 'row' }, el('strong', { textContent: `Devolucion de la venta ${r.folio}` }), el('span', { className: 'sub', textContent: `${r.localTime ?? new Date(r.at).toLocaleString('es-MX')} · total ${r.totals.totalAmount} · cajero ${r.cashier ?? '-'}` })),
      el('div', { className: 'sub', textContent: `Plazo hasta ${ends} · maximo sin conexion ${r.policy.maxAmount ?? '-'} · siempre autoriza un supervisor` }))
    if (r.refunds.length) b.append(el('div', { className: 'sub', textContent: `Devoluciones anteriores: ${r.refunds.map((x) => `${x.folio} (${x.total})`).join(', ')}` }))
    if (edge()) {
      b.append(el('div', { className: 'sub', textContent: `Autoridad: Edge · caja de origen ${r.originTerminalId} · caja de devolución ${r.refundTerminalId}` }))
      for (const ref of r.refunds.filter((x) => x.terminalId === r.refundTerminalId)) b.append(btn(`Ver devolución ${ref.folio}`, async () => { const result = await call('refundGet', { refundId: ref.refundId }); if (result?.state === 'CONFIRMED_EDGE') done({ ...result, replayed: true }) }, true))
    }
    if (!r.refundable) {
      b.append(el('div', { className: 'alert', textContent: P.explain(r.blocked) }), el('div', { className: 'row' }, btn('Cerrar (Esc)', close, true)))
      return
    }
    const rows = []
    const ul = el('ul')
    for (const l of r.lines) {
      const qty = el('input', { inputMode: l.measured ? 'decimal' : 'numeric', value: '0', style: `width:${l.measured ? 88 : 64}px; text-align:center`, disabled: !l.returnable }); qty.setAttribute('aria-label', l.measured ? `Cantidad a devolver de ${l.name} (${UNIT_LABEL[l.unit] ?? l.unit})` : `Piezas a devolver de ${l.name}`)
      const disp = select(`Destino de ${l.name}`, DISP, 'RESALABLE'); disp.disabled = !l.returnable
      const all = btn(`Todo (${l.availableQty}${unitOf(l)})`, () => { qty.value = String(l.availableQty); qty.dispatchEvent(new Event('input')); qty.focus() }, true); all.disabled = !l.returnable
      const info = `${l.name}${l.variantLabel ? ` ${l.variantLabel}` : ''} ${l.sku ? `(${l.sku}) ` : ''}· vendidas ${l.soldQty}${unitOf(l)} · devueltas ${l.returnedQty}${unitOf(l)} · disponibles ${l.availableQty}${unitOf(l)} · ${l.availableAmount}`
      ul.append(el('li', {}, el('span', { className: 'line-name', textContent: l.reason === 'NON_RETURNABLE' ? `${info} · no admite devolucion` : info }), qty, all, disp))
      rows.push({ l, qty, disp })
    }
    const reason = select('Motivo', REASONS, 'DEFECT')
    const text = el('input', { placeholder: 'Detalle del motivo (obligatorio si es otro)', style: 'flex:1; min-width:200px' }); text.setAttribute('aria-label', 'Detalle del motivo')
    const ok = btn('Confirmar devolucion (Enter)', () => confirm(rows, reason, text, ok))
    const selectedAmount = el('div', { className: 'sub', role: 'status', textContent: edge() ? 'Selecciona las piezas para consultar el importe reembolsable.' : '' })
    panel.note = (msg) => { selectedAmount.textContent = msg } // a refused confirmation is also said INSIDE the panel, never only in the global bar
    if (edge()) {
      ok.disabled = true
      let previewSeq = 0
      const preview = async () => {
        const seq = ++previewSeq; ok.disabled = true
        const lines = rows.filter(qtyValid).map((x) => ({ lineId: x.l.lineId, qty: qtyArg(x) }))
        if (!lines.length) { selectedAmount.textContent = 'Selecciona las piezas para consultar el importe reembolsable.'; return }
        selectedAmount.textContent = 'Consultando importe en Edge…'
        try {
          const result = await edgeCall('quote', { saleId: r.saleId, lines })
          if (seq !== previewSeq || panel?.saleId !== r.saleId) return
          if (result.ok === false) throw result
          if (result.quoteHash !== panel.quoteHash) throw 'REFUND_STALE'
          selectedAmount.textContent = `Importe a reembolsar: ${result.selectedAmount} ${r.currency}`
          ok.disabled = false
        } catch (e) { if (seq === previewSeq) { selectedAmount.textContent = P.explain(e); P.say(P.explain(e), 'bad') } }
      }
      for (const row of rows) row.qty.oninput = preview
    }
    // AirFlow D2: a sale paid (partly) by card gives that part back as a reversal made on the bank terminal, registered here.
    const cardPaid = (r.payments ?? []).filter((x) => x.method === 'CARD')
    const cardRow = !edge() && cardPaid.length ? (() => {
      const amt = el('input', { inputMode: 'decimal', placeholder: '0.00', style: 'width:110px' }); amt.setAttribute('aria-label', 'Importe a devolver a la tarjeta')
      const code = el('input', { placeholder: 'Autorizacion de la reversa', maxLength: 12, style: 'width:180px' }); code.setAttribute('aria-label', 'Autorizacion de la reversa')
      const last = el('input', { inputMode: 'numeric', placeholder: 'Ultimos 4', maxLength: 4, style: 'width:90px' }); last.setAttribute('aria-label', 'Ultimos 4 digitos (opcional)')
      panel.card = { amt, code, last }
      return el('div', {}, el('div', { className: 'row' }, el('strong', { textContent: 'A tarjeta' }), amt, code, last),
        el('div', { className: 'sub', textContent: `Se pago con tarjeta ${cardPaid.map((x) => `${x.applied} (aut. ${x.reference?.authCode ?? '-'})`).join(', ')}. Haz la reversa en la terminal bancaria y anota su autorizacion; el resto se devuelve en efectivo.` }))
    })() : null
    b.append(ul, el('div', { className: 'row' }, el('strong', { textContent: 'Motivo' }), reason, text), ...(cardRow ? [cardRow] : []),
      selectedAmount,
      el('div', { className: 'row' }, ok, btn('Cancelar venta completa', () => { panel.cancel = true; for (const x of rows) if (x.l.returnable) { x.qty.value = String(x.l.availableQty); x.qty.dispatchEvent(new Event('input')) } P.say('Se devolverá toda la venta como CANCELACIÓN (conserva el folio de la venta)', 'ok') }, true), btn('Cerrar (Esc)', close, true), ...(edge() ? [] : [btn('Liberar a la instancia', () => release(r), true)])),
      el('div', { className: 'sub', textContent: 'El importe lo calcula la terminal con el reparto de la venta original. Liberar entrega a la instancia las devoluciones futuras de esta venta.' }))
    // HID scanner guard: a burst of keys + Enter in a quantity field is a scan, never a confirmation.
    let last = 0, fast = 0
    b.onkeydown = (e) => {
      const now = performance.now(); fast = now - last < 35 ? fast + 1 : 0; last = now
      if (e.key === 'Escape') { e.preventDefault(); close(); return }
      if (e.key !== 'Enter' || e.target.tagName === 'BUTTON' || e.target.type === 'password') return
      e.preventDefault()
      if (fast >= 4) { if (e.target.tagName === 'INPUT') e.target.value = e.target === text ? '' : '0'; P.say('Escaneo ignorado durante la devolucion', 'warn'); fast = 0; return }
      confirm(rows, reason, text, ok)
    }
    rows.find((x) => x.l.returnable)?.qty.focus()
  }

  async function confirm(rows, reason, text, button) {
    if (!panel || panel.busy || button.disabled) return // the first request is the only one in flight
    const lines = rows.filter((x) => x.l.returnable && qtyValid(x)).map((x) => ({ lineId: x.l.lineId, qty: qtyArg(x), disposition: x.disp.value }))
    if (rows.some((x) => x.qty.value.trim() && !qtyValid(x) && !/^0+(\.0+)?$/.test(x.qty.value.trim()))) return P.say(P.ERR.INVALID_QTY, 'bad')
    if (!lines.length) return P.say(P.ERR.REFUND_ZERO, 'bad')
    if (reason.value === 'OTHER' && !text.value.trim()) return P.say('Describe el motivo', 'bad')
    panel.busy = true; button.disabled = true
    const approver = await supervisor(box())
    if (!approver) { panel.busy = false; button.disabled = false; return }
    let r = null
    const cancellation = panel.cancel === true && rows.every((x) => x.l.returnable && x.qty.value.trim() === String(x.l.availableQty))
    const c = panel.card, toCard = c && c.amt.value.trim() && !/^0+(\.0+)?$/.test(c.amt.value.trim())
    const card = toCard ? { amount: c.amt.value.trim(), authCode: c.code.value.trim().toUpperCase(), ...(c.last.value.trim() ? { last4: c.last.value.trim() } : {}) } : undefined
    const args = { ...(cancellation ? { cancellation: true } : {}), attemptId: panel.attemptId, lines, reason: { code: reason.value, text: text.value.trim() || null }, approver, ...(card ? { card } : {}) }
    try {
      if (edge()) {
        r = await edgeCall('confirm', { ...args, saleId: panel.saleId, quoteHash: panel.quoteHash })
        if (r?.state !== 'CONFIRMED_EDGE') {
          const said = r?.state === 'REJECTED_EDGE' ? `Devolución rechazada: ${P.explain(r.error)}` : `Devolución pendiente de verificar. No entregues efectivo. ${P.explain(r?.error ?? r)}`
          P.say(said, 'warn'); panel?.note?.(said)
          r = null
        }
      } else if (await call('refundBegin', { attemptId: panel.attemptId, saleId: panel.saleId })) {
        r = await till('refund', args)
        if (r?.ok === false) { P.say(P.explain(r), 'bad'); panel?.note?.(`No se realizo la devolucion: ${P.explain(r)}`); r = null }
      }
    } catch (e) {
      // The reply may be lost after the commit: ask the runtime what happened to THIS attempt first.
      const st = await till('refundStatus', { attemptId: panel.attemptId }).catch(() => null)
      if (st?.attemptState === 'CONFIRMED') r = st
      else { P.say(P.explain(e), 'bad'); panel?.note?.(`No se realizo la devolucion: ${P.explain(e)}`) }
    }
    if (panel) { panel.busy = false; button.disabled = false }
    if (r) done(r)
    else if (edge()) window.runly.refresh()
  }

  // ---- cash handover and receipt ----------------------------------------------------------------------------------
  /** What the cashier hands over: the cash part only; a card part was already reversed on the bank terminal. */
  function refundText(r) {
    const pays = r.receipt?.payments ?? [{ method: 'CASH', amount: r.total }]
    const cash = pays.find((x) => x.method === 'CASH'), card = pays.find((x) => x.method === 'CARD')
    return [cash ? `Entrega ${cash.amount} en efectivo al cliente` : null, card ? `${card.amount} devuelto a la tarjeta (aut. ${card.reference?.authCode ?? '-'})` : null].filter(Boolean).join(' · ')
  }
  function done(r) {
    panel = null
    const b = box(); b.textContent = ''; b.onkeydown = null; b.dataset.refund = r.refundId
    const st = el('span')
    const handed = el('div', { className: 'row' })
    const deliver = async (outcome) => {
      const supervised = outcome === 'NOT_DELIVERED' || r.replayed
      const approver = supervised ? await supervisor(b) : undefined
      if (supervised && !approver) return
      const note = supervised ? await askText(b, 'Qué pasó con el efectivo (obligatorio)') : null
      if (supervised && !note) return
      const h = await call('refundHandover', { refundId: r.refundId, outcome, approver, note }, outcome === 'DELIVERED' ? 'Entrega registrada' : 'Registrado como incidencia'); if (!h) return
      handed.textContent = ''; handed.append(el('strong', { textContent: outcome === 'DELIVERED' ? 'Efectivo entregado al cliente' : 'Efectivo NO entregado: incidencia registrada' }))
      window.runly.refresh()
    }
    const yes = btn('Efectivo entregado (Enter)', () => deliver('DELIVERED'))
    handed.append(yes, btn('No se entrego', () => deliver('NOT_DELIVERED'), true))
    b.append(el('div', { className: 'done' }, el('strong', { textContent: `Devolución confirmada ${r.state === 'CONFIRMED_EDGE' ? 'por Edge' : 'en esta terminal'} · Folio ${r.folio}` }),
      el('div', { textContent: `${r.replayed ? 'Resultado recuperado: verifica la entrega anterior; no reembolses de nuevo.' : refundText(r)} · venta ${r.saleFolio}` }), el('div', { className: 'sub', textContent: `Estado: ${{ PENDING_SYNC: 'pendiente de sincronizar', SYNCED: 'sincronizada', ATTENTION: 'requiere atencion', IN_RECONCILIATION: 'en conciliacion' }[r.sync] ?? r.sync}` })),
      handed, el('div', { className: 'row' }, el('strong', { textContent: 'Comprobante:' }), st, btn('Imprimir', () => window.runlyDocs?.printDoc('REFUND', r.refundId, st), true),
        btn('Ver', async () => { const pre = await window.runlyDocs?.preview('REFUND', r.refundId); if (pre) { $('tillout').textContent = ''; $('tillout').append(el('li', {}, pre)) } }, true), btn('Cerrar', close, true)))
    if (r.handover !== 'PENDING') { handed.textContent = ''; handed.append(el('strong', { textContent: `Entrega: ${r.handover}` })) }
    P.say(`Devolucion ${r.folio}: entrega ${r.total}`, 'ok'); yes.focus()
    const job = r.effects?.print
    if (job?.origin === 'AUTO' && job.state === 'QUEUED') window.runlyDocs?.dispatch(job.jobId, st) // an effect after the commit, never awaited
    window.runly.refresh()
  }

  async function release(q) {
    const approver = await supervisor(box()); if (!approver) return
    const key = `release-${q.saleId}`
    release.ops ??= {}; release.ops[key] ??= crypto.randomUUID()
    if (await call('refundRelease', { opId: release.ops[key], saleId: q.saleId, approver }, 'Venta liberada: las devoluciones futuras se hacen en el ERP')) { delete release.ops[key]; close() }
  }

  // ---- unfinished work after a restart -----------------------------------------------------------------------------
  async function reportIncident(attemptId, where = box()) {
    const approver = await supervisor(where); if (!approver) return
    const note = await askText(where, 'Describe el efectivo entregado y lo sucedido'); if (!note) return
    if (await call('refundIncident', { attemptId, approver, note }, 'Incidencia registrada. El intento se conserva para verificar su resultado.')) window.runly.refresh()
  }
  async function pending() {
    const r = await till('refundPending').catch(() => null); if (!r?.ok) return
    const alert = $('tillalert')
    for (const a of r.attempts.filter((x) => x.interrupted)) {
      alert.hidden = false
      alert.append(el('div', { className: 'row' }, 'Devolucion interrumpida: el resultado no se registro. Revisa si se entrego efectivo.',
        btn('Revisar', async () => { try { const st = a.edge ? await edgeCall('recover', { attemptId: a.attemptId }) : await call('refundStatus', { attemptId: a.attemptId }); if (st?.attemptState === 'CONFIRMED') { box().hidden = false; done({ ...st, replayed: true }) } else if (st) P.say(a.edge ? 'Edge todavía no confirmó la devolución. Conserva el intento y no entregues efectivo.' : 'No se confirmó ninguna devolución: indica que no se devolvió', 'warn'); window.runly.refresh() } catch (e) { P.say(P.explain(e), 'bad') } }),
        ...(a.edge ? [btn('Reportar efectivo entregado', () => reportIncident(a.attemptId, alert), true)] : [btn('No se devolvio', async () => { const why = await askText(alert, 'Motivo (obligatorio)'); if (why && await call('refundAbandon', { attemptId: a.attemptId, reason: why }, 'Registrado como incidencia')) window.runly.refresh() }, true)])))
    }
    // Unrecorded handovers: interrupted ones, and any of this run whose panel was closed (never left without a way to record it).
    const shown = !box().hidden && box().querySelector('.done') ? box().dataset.refund : null
    for (const h of r.handovers.filter((x) => x.interrupted || x.refundId !== shown)) {
      alert.hidden = false
      const ask = async (outcome) => { let saved = false; alert.dataset.busy = '1'; try { const approver = await supervisor(alert); if (!approver) return; const note = await askText(alert, 'Nota del supervisor (obligatoria)'); if (!note) return
        saved = await call('refundHandover', { refundId: h.refundId, outcome, approver, note }, 'Registrado como incidencia') } finally { delete alert.dataset.busy } if (saved) window.runly.refresh() }
      alert.append(el('div', { className: 'row' }, `Devolucion ${h.folio}: falta registrar si el efectivo se entrego${h.interrupted ? ' (la terminal se cerro)' : ''}. Nunca se paga de nuevo automaticamente.`,
        btn('Se entrego', () => ask('DELIVERED')), btn('No se entrego', () => ask('NOT_DELIVERED'), true)))
    }
  }

  $('tillRefund').onclick = () => start()
  addEventListener('keydown', (e) => { if (e.key === 'F12' && !window.runlyTill?.busy()) { e.preventDefault(); start() } })
  window.runlyRefund = { start, close, pending, reportIncident, get busy() { return !!panel?.busy } }
})()
