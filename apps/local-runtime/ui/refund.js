// Cash refunds of this terminal's own sales (F02-E2). Rust validates, computes every amount, takes the folio and
// commits; this file only shows what it returned. One attempt id per refund panel: a double Enter/click or a retry
// after a lost reply reuses it, so the runtime can never pay out twice.
(() => {
  const { money: fmt, when: fmtWhen, day: fmtDay } = window.RunlyPosUI
  const P = window.runlyPos
  const $ = (id) => document.getElementById(id)
  const till = (action, args = {}) => { const p = window.__TAURI_INTERNALS__.invoke('pos_till', { action, args }); return window.runlyHub ? window.runlyHub.watch(p) : p }
  const edge = () => !!window.runly?.identity?.edge
  const edgeCall = (action, args) => { const p = window.__TAURI_INTERNALS__.invoke('edge_refund', { action, args }); return window.runlyHub ? window.runlyHub.watch(p) : p }
  Object.assign(P.ERR, {
    REFUND_EXCEEDS_QUANTITY: 'La cantidad excede lo pendiente de devolver', REFUND_EXCEEDS_AMOUNT: 'El importe excede lo cobrado en la venta', REFUND_LIMIT_EXCEEDED: 'El importe supera el máximo permitido sin conexión',
    REFUND_WINDOW_EXPIRED: 'La venta está fuera del plazo de devolución', REFUND_POLICY_MISSING: 'Esta terminal no tiene política de devoluciones: conéctate con la instancia',
    REFUND_AUTHORITY_RELEASED: 'Esta venta ya se libero a la instancia: devuélvela desde el ERP', SALE_IN_CONFLICT: 'La venta está en conciliación: no se puede devolver', LINE_NOT_IN_SALE: 'La línea no pertenece a la venta',
    CANCEL_NOT_FULL: 'La cancelación debe cubrir todas las piezas de la venta', CANCEL_AFTER_REFUND: 'Una venta con devoluciones previas no se puede cancelar completa', REFUND_ZERO: 'Indica al menos una pieza a devolver', INVALID_DISPOSITION: 'Indica el destino de la mercancía', INVALID_REASON: 'Elige el motivo', INVALID_QTY: 'Cantidad inválida (piezas enteras)', DUPLICATE_LINE: 'Línea repetida',
    REFUND_NOT_FOUND: 'Devolución no encontrada', HANDOVER_ALREADY_RECORDED: 'La entrega del efectivo ya se registro', UNRESOLVED_REFUND: 'Hay una devolución interrumpida sin resolver',
    UNRESOLVED_REFUND_HANDOVER: 'Falta registrar la entrega del efectivo de una devolución', NON_RETURNABLE: 'Ese artículo no admite devolución', ATTEMPT_UNKNOWN: 'Devolución no iniciada', SUPERVISOR_MUST_DIFFER: 'El supervisor debe ser otra persona',
  })
  // F05-C0 CP4: a measured line (kg, L, m) is refunded in exact decimals (up to three), sent as text; a piece line stays a whole number.
const UNIT_LABEL = { KG: 'kg', L: 'L', M: 'm' }
const unitOf = (l) => (l.measured ? ` ${UNIT_LABEL[l.unit] ?? l.unit}` : '')
const qtyValid = (x) => { const v = x.qty.value.trim(); return (x.l.measured ? /^\d+(\.\d{1,3})?$/ : /^\d+$/).test(v) && Number(v) > 0 }
const qtyArg = (x) => (x.l.measured ? x.qty.value.trim() : Number(x.qty.value))
const DISP = [['RESALABLE', 'Revendible'], ['DAMAGED', 'Dañado'], ['DEFECTIVE', 'Defectuoso'], ['INSPECTION', 'En revisión'], ['NOT_RECEIVED', 'No recibido'], ['WRITE_OFF', 'Baja']]
  const REASONS = [['WRONG_PRODUCT', 'Producto incorrecto'], ['DEFECT', 'Defecto'], ['DAMAGED', 'Producto dañado'], ['CAPTURE_ERROR', 'Error de captura'], ['DUPLICATE_PURCHASE', 'Compra duplicada'], ['DISSATISFIED', 'Insatisfacción'], ['OTHER', 'Otro motivo documentado']]
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e }
  const btn = (text, onclick, secondary = false) => el('button', { type: 'button', textContent: text, onclick, className: secondary ? 'secondary' : '' })
  const select = (label, options, value) => { const s = el('select'); s.setAttribute('aria-label', label); for (const [v, t] of options) s.append(el('option', { value: v, textContent: t, selected: v === value })); return s }
  const box = () => $('refundbox')
  async function call(action, args, ok) {
    try { const r = await till(action, args); if (r?.ok === false) { P.say(P.explain(r), 'bad'); return null } if (ok) P.say(ok, 'ok'); return r }
    catch (e) { P.say(P.explain(e), 'bad'); return null }
  }
  let panel = null // { saleId, attemptId, busy }

  const F = window.runlyForms, sheet = window.runlySheet, { h } = window.RunlyPosUI
  const supervisor = (where) => F.supervisor('return.create', { into: where })
  const askText = (where, label) => F.text(label, { into: where, action: 'Continuar' })

  // ---- find the sale ----------------------------------------------------------------------------------------------
  async function start(saleId) {
    if (window.runlyTill?.busy()) return P.say('Termina el cobro en curso antes de devolver', 'warn')
    if (!sheet.open('tillRefund')) return
    const b = box(); b.hidden = false; b.textContent = ''
    if (saleId) return quote({ saleId })
    // A HID scanner reading the folio barcode types it and Enter: that is exactly what this field wants.
    const f = el('input', { placeholder: 'Escanea el ticket o escribe el folio', autocomplete: 'off' })
    const go = () => (f.value.trim() ? quote({ folio: f.value.trim() }) : f.focus())
    f.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go() } }
    b.append(h('div.finder', {}, F.labeled('Folio de la venta', f), btn('Buscar', go)), h('p.sub', {}, 'El folio está en el ticket. También puedes buscar la venta en Ventas y comprobantes y pulsar Devolver.'))
    f.focus()
  }
  /** Empties the panel; an unrecorded handover stays in the notice over the sale. */
  function reset() { panel = null; const b = box(); b.hidden = true; b.textContent = ''; b.onkeydown = null }
  const close = () => sheet.close()

  // ---- choose lines -----------------------------------------------------------------------------------------------
  async function quote(q) {
    const live = sheet.live()
    let r
    try { r = edge() ? await edgeCall('quote', q) : await call('refundQuote', q) } catch (e) { return P.say(P.explain(e), 'bad') }
    if (!live()) return
    if (!r || r.ok === false) return P.say(P.explain(r), 'bad')
    const b = box(); b.textContent = ''
    panel = { saleId: r.saleId, quoteHash: r.quoteHash, attemptId: panel?.saleId === r.saleId ? panel.attemptId : crypto.randomUUID(), busy: false }
    const ends = r.policy.windowEndsAt ? fmtDay(r.policy.windowEndsAt) : '-'
    b.append(h('div.panel-head', {}, h('h3', {}, `Devolución de la venta ${r.folio}`), h('p.sub', {}, `${fmtWhen(r.at)} · total $${fmt(r.totals.totalAmount)} · cajero ${r.cashier ?? '-'}`),
      h('p.sub', {}, `Se puede devolver hasta el ${ends}${r.policy.maxAmount ? `, máximo $${fmt(r.policy.maxAmount)} sin conexión` : ''}. Siempre lo autoriza un supervisor.`)))
    if (r.refunds.length) b.append(el('div', { className: 'sub', textContent: `Devoluciones anteriores: ${r.refunds.map((x) => `${x.folio} (${x.total})`).join(', ')}` }))
    if (edge()) {
      b.append(el('div', { className: 'sub', textContent: `Autoridad: Edge · caja de origen ${r.originTerminalId} · caja de devolución ${r.refundTerminalId}` }))
      for (const ref of r.refunds.filter((x) => x.terminalId === r.refundTerminalId)) b.append(btn(`Ver devolución ${ref.folio}`, async () => { const result = await call('refundGet', { refundId: ref.refundId }); if (result?.state === 'CONFIRMED_EDGE') done({ ...result, replayed: true }) }, true))
    }
    if (!r.refundable) {
      b.append(el('div', { className: 'alert', textContent: P.explain(r.blocked) }), el('div', { className: 'row' }, btn(`Cerrar${P.key('Esc')}`, close, true)))
      return
    }
    const rows = []
    const ul = el('ul', { className: 'rf-lines' })
    for (const l of r.lines) {
      const qty = el('input', { inputMode: l.measured ? 'decimal' : 'numeric', value: '0', disabled: !l.returnable }); qty.setAttribute('aria-label', l.measured ? `Cantidad a devolver de ${l.name} (${UNIT_LABEL[l.unit] ?? l.unit})` : `Piezas a devolver de ${l.name}`)
      const disp = select(`Destino de ${l.name}`, DISP, 'RESALABLE'); disp.disabled = !l.returnable
      const all = btn(`Todo (${l.availableQty}${unitOf(l)})`, () => { qty.value = String(l.availableQty); qty.dispatchEvent(new Event('input')); qty.focus() }, true); all.disabled = !l.returnable
      const left = `Vendidas ${l.soldQty}${unitOf(l)}${Number(l.returnedQty) ? ` · ya devueltas ${l.returnedQty}${unitOf(l)}` : ''} · quedan ${l.availableQty}${unitOf(l)} por $${fmt(l.availableAmount)}`
      ul.append(h('li', {}, h('span.two.line-name', {}, h('b', {}, `${l.name}${l.variantLabel ? ` ${l.variantLabel}` : ''}`), h('small', {}, l.reason === 'NON_RETURNABLE' ? 'Este producto no admite devolución' : `${l.sku ? `${l.sku} · ` : ''}${left}`)),
        l.returnable ? h('div.rf-pick', {}, h('label.fld', {}, h('span', {}, 'Cantidad'), qty), all, h('label.fld', {}, h('span', {}, 'Qué pasa con el producto'), disp)) : null))
      rows.push({ l, qty, disp })
    }
    const reason = select('Motivo', REASONS, 'DEFECT')
    const text = el('input', { placeholder: 'Obligatorio si eliges otro motivo' }); text.setAttribute('aria-label', 'Detalle del motivo')
    const ok = btn(`Confirmar devolución${P.key('Enter')}`, () => confirm(rows, reason, text, ok))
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
          selectedAmount.textContent = `Importe a reembolsar: $${fmt(result.selectedAmount)}`
          ok.disabled = false
        } catch (e) { if (seq === previewSeq) { selectedAmount.textContent = P.explain(e); P.say(P.explain(e), 'bad') } }
      }
      for (const row of rows) row.qty.oninput = preview
    }
    // AirFlow D2: a sale paid (partly) by card gives that part back as a reversal made on the bank terminal, registered here.
    const cardPaid = (r.payments ?? []).filter((x) => x.method === 'CARD')
    // Charged on the terminal connected to this register: the instance returns it to the card, nothing to type.
    const auto = cardPaid.find((x) => F.byTerminal(x.reference))
    const cardRow = !edge() && cardPaid.length ? (() => {
      const amt = el('input', { inputMode: 'decimal', placeholder: '0.00' })
      const code = el('input', { maxLength: 12 })
      const last = el('input', { inputMode: 'numeric', maxLength: 4 })
      const typed = h('div.row', { hidden: Boolean(auto) }, F.labeled('Autorización de la reversa', code), F.labeled('Últimos 4 dígitos (opcional)', last))
      panel.card = { amt, code, last, auto, byHand: () => { panel.card.auto = null; typed.hidden = false; code.focus() } }
      if (auto) return F.card('Parte pagada con tarjeta', `Se pagó con tarjeta ${cardPaid.map((x) => `$${fmt(x.applied)}${x.reference?.last4 ? ` ****${x.reference.last4}` : ''}`).join(', ')}. Escribe cuánto regresa a la tarjeta: Runly lo devuelve solo al confirmar. El resto se entrega en efectivo.`,
        h('div.row', {}, F.labeled('Importe a devolver a la tarjeta', amt)), typed)
      return F.card('Parte pagada con tarjeta', `Se pago con tarjeta ${cardPaid.map((x) => `$${fmt(x.applied)} (aut. ${x.reference?.authCode ?? '-'})`).join(', ')}. Haz la reversa en la terminal bancaria y anota su autorización; el resto se devuelve en efectivo.`,
        h('div.row', {}, F.labeled('Importe a devolver a la tarjeta', amt), F.labeled('Autorización de la reversa', code), F.labeled('Últimos 4 dígitos (opcional)', last)))
    })() : null
    // Paid only by card on that terminal: what comes back is what goes to the card, so it is filled in (Rust checks it to the cent).
    if (auto && (r.payments ?? []).every((x) => x.method === 'CARD')) for (const { qty } of rows) qty.addEventListener('input', () => {
      const back = rows.filter((x) => x.l.returnable && qtyValid(x)).reduce((n, x) => n + Math.round(Number(x.l.availableAmount) * 100 * Number(x.qty.value.trim()) / Number(x.l.availableQty)), 0)
      panel.card.amt.value = back > 0 ? (back / 100).toFixed(2) : ''
    })
    b.append(ul, el('div', { className: 'row' }, F.labeled('Motivo', reason), F.labeled('Detalle del motivo', text)), ...(cardRow ? [cardRow] : []),
      selectedAmount,
      el('div', { className: 'acts' }, btn('Cancelar venta completa', () => { panel.cancel = true; for (const x of rows) if (x.l.returnable) { x.qty.value = String(x.l.availableQty); x.qty.dispatchEvent(new Event('input')) } P.say('Se devolverá toda la venta como CANCELACIÓN (conserva el folio de la venta)', 'ok') }, true), ok),
      ...(edge() ? [] : [F.more('¿La devolverán en otra caja o desde Runly?', el('p', { className: 'sub', textContent: 'Al liberarla, las siguientes devoluciones de esta venta se hacen en Runly y ya no en esta caja.' }), btn('Liberar a la instancia', () => release(r), true))]))
    // HID scanner guard: a burst of keys + Enter in a quantity field is a scan, never a confirmation.
    let last = 0, fast = 0
    b.onkeydown = (e) => {
      const now = performance.now(); fast = now - last < 35 ? fast + 1 : 0; last = now
      if (e.target.closest('form.ask')) return // the authorization answers its own keys
      if (e.key !== 'Enter' || e.target.tagName === 'BUTTON' || e.target.type === 'password') return
      e.preventDefault()
      if (fast >= 4) { if (e.target.tagName === 'INPUT') e.target.value = e.target === text ? '' : '0'; P.say('Escaneo ignorado durante la devolución', 'warn'); fast = 0; return }
      confirm(rows, reason, text, ok)
    }
    rows.find((x) => x.l.returnable)?.qty.focus()
  }

  async function confirm(rows, reason, text, button) {
    if (!panel || panel.busy || panel.asking || button.disabled) return // the first request is the only one in flight
    const lines = rows.filter((x) => x.l.returnable && qtyValid(x)).map((x) => ({ lineId: x.l.lineId, qty: qtyArg(x), disposition: x.disp.value }))
    if (rows.some((x) => x.qty.value.trim() && !qtyValid(x) && !/^0+(\.0+)?$/.test(x.qty.value.trim()))) return P.say(P.ERR.INVALID_QTY, 'bad')
    if (!lines.length) return P.say(P.ERR.REFUND_ZERO, 'bad')
    if (reason.value === 'OTHER' && !text.value.trim()) return P.say('Describe el motivo', 'bad')
    const mine = panel // the panel may be closed while the supervisor answers
    mine.asking = true; button.disabled = true
    const approver = await supervisor(box())
    mine.asking = false
    if (!approver || panel !== mine) { button.disabled = false; return }
    panel.busy = true
    let r = null
    const cancellation = panel.cancel === true && rows.every((x) => x.l.returnable && x.qty.value.trim() === String(x.l.availableQty))
    const c = panel.card, toCard = c && c.amt.value.trim() && !/^0+(\.0+)?$/.test(c.amt.value.trim())
    if (toCard && c.auto && !c.done) {
      const refund = { ...(cancellation ? { cancellation: true } : {}), attemptId: panel.attemptId, lines, reason: { code: reason.value, text: text.value.trim() || null }, approver, card: { amount: c.amt.value.trim(), authCode: 'TERMINAL' } }
      const begun = await call('refundBegin', { attemptId: panel.attemptId, saleId: panel.saleId })
      if (begun?.attemptId) refund.attemptId = panel.attemptId = begun.attemptId
      const back = begun ? await window.runly.invoke('tender_online', { action: 'cardRefund', args: { refund, authCode: c.auto.reference.authCode, amount: c.amt.value.trim() } }).catch((e) => ({ ok: false, reason: String(e) })) : null
      if (!panel) return
      if (!back || back.ok === false) {
        panel.busy = false; button.disabled = false
        if (!back) return
        const why = P.explain(back); P.say(why, 'bad')
        // Not a charge of the terminal, or the provider refuses it (too old): it is reversed by hand.
        if (['NOT_FOUND', 'CARD_PROVIDER_REFUSED'].includes(back.reason)) { c.byHand(); panel.note(`${why}. Haz la reversa en la terminal o en tu cuenta y anota su autorización.`) } else panel.note(`No se devolvió a la tarjeta: ${why}. Puedes confirmar otra vez: no se devuelve dos veces.`)
        return
      }
      c.done = true; c.amt.readOnly = true; c.code.value = back.authCode; c.last.value = back.last4 ?? ''
    }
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
        if (r?.ok === false) { P.say(P.explain(r), 'bad'); panel?.note?.(`No se realizó la devolución: ${P.explain(r)}`); r = null }
      }
    } catch (e) {
      // The reply may be lost after the commit: ask the runtime what happened to THIS attempt first.
      const st = await till('refundStatus', { attemptId: panel.attemptId }).catch(() => null)
      if (st?.attemptState === 'CONFIRMED') r = st
      else { P.say(P.explain(e), 'bad'); panel?.note?.(`No se realizó la devolución: ${P.explain(e)}`) }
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
    return [cash ? `Entrega $${fmt(cash.amount)} en efectivo al cliente` : null, card ? `$${fmt(card.amount)} devuelto a la tarjeta (aut. ${card.reference?.authCode ?? '-'})` : null].filter(Boolean).join(' · ')
  }
  function done(r) {
    panel = null
    const b = box(); b.hidden = false; b.textContent = ''; b.onkeydown = null; b.dataset.refund = r.refundId
    const st = el('span')
    const handed = el('div', { className: 'acts' })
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
    const yes = btn(`Efectivo entregado${P.key('Enter')}`, () => deliver('DELIVERED'))
    handed.append(btn('No se entregó', () => deliver('NOT_DELIVERED'), true), yes)
    b.append(el('div', { className: 'done' }, el('strong', { textContent: `Devolución confirmada ${r.state === 'CONFIRMED_EDGE' ? 'por Edge' : 'en esta terminal'} · Folio ${r.folio}` }),
      el('div', { textContent: `${r.replayed ? 'Resultado recuperado: verifica la entrega anterior; no reembolses de nuevo.' : refundText(r)} · venta ${r.saleFolio}` }), el('div', { className: 'sub', textContent: `Estado: ${{ PENDING_SYNC: 'pendiente de sincronizar', SYNCED: 'sincronizada', ATTENTION: 'requiere atención', IN_RECONCILIATION: 'en conciliación' }[r.sync] ?? r.sync}` })),
      handed, el('div', { className: 'row' }, el('strong', { textContent: 'Comprobante:' }), st, btn('Imprimir', () => window.runlyDocs?.printDoc('REFUND', r.refundId, st), true),
        btn('Ver', async () => { const pre = await window.runlyDocs?.preview('REFUND', r.refundId); if (pre) { $('tillout').textContent = ''; $('tillout').append(el('li', {}, pre)) } }, true), btn('Cerrar', close, true)))
    if (r.handover !== 'PENDING') { handed.textContent = ''; handed.append(el('strong', { textContent: `Entrega: ${r.handover}` })) }
    P.say(`Devolución ${r.folio}: entrega ${r.total}`, 'ok'); yes.focus()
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
      alert.append(el('div', { className: 'row' }, 'Devolución interrumpida: el resultado no se registro. Revisa si se entregó efectivo.',
        btn('Revisar', async () => { try { const st = a.edge ? await edgeCall('recover', { attemptId: a.attemptId }) : await call('refundStatus', { attemptId: a.attemptId }); if (st?.attemptState === 'CONFIRMED') { if (sheet.open('tillRefund')) done({ ...st, replayed: true }) } else if (st) P.say(a.edge ? 'Edge todavía no confirmó la devolución. Conserva el intento y no entregues efectivo.' : 'No se confirmó ninguna devolución: indica que no se devolvió', 'warn'); window.runly.refresh() } catch (e) { P.say(P.explain(e), 'bad') } }),
        ...(a.edge ? [btn('Reportar efectivo entregado', () => reportIncident(a.attemptId, alert), true)] : [btn('No se devolvió', async () => { const why = await askText(alert, 'Motivo (obligatorio)'); if (why && await call('refundAbandon', { attemptId: a.attemptId, reason: why }, 'Registrado como incidencia')) window.runly.refresh() }, true)])))
    }
    // Unrecorded handovers: interrupted ones, and any of this run whose panel was closed (never left without a way to record it).
    const shown = !box().hidden && box().querySelector('.done') ? box().dataset.refund : null
    for (const h of r.handovers.filter((x) => x.interrupted || x.refundId !== shown)) {
      alert.hidden = false
      const ask = async (outcome) => { let saved = false; alert.dataset.busy = '1'; try { const approver = await supervisor(alert); if (!approver) return; const note = await askText(alert, 'Nota del supervisor (obligatoria)'); if (!note) return
        saved = await call('refundHandover', { refundId: h.refundId, outcome, approver, note }, 'Registrado como incidencia') } finally { delete alert.dataset.busy } if (saved) window.runly.refresh() }
      alert.append(el('div', { className: 'row' }, `Devolución ${h.folio}: falta registrar si el efectivo se entregó${h.interrupted ? ' (la terminal se cerró)' : ''}. Nunca se paga de nuevo automáticamente.`,
        btn('Se entregó', () => ask('DELIVERED')), btn('No se entregó', () => ask('NOT_DELIVERED'), true)))
    }
  }

  $('tillRefund').onclick = () => start()
  addEventListener('keydown', (e) => { if (e.key === 'F12' && !window.runlyTill?.busy()) { e.preventDefault(); start() } })
  window.runlyRefund = { start, close, reset, pending, reportIncident, get busy() { return !!panel?.busy } }
})()
