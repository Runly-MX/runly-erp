// Receipts, printing, print jobs, document history and cut documents (F02-D). Rust authorizes, renders and prints;
// this file shows what it returned. Printing states are told as they are: "enviado a la impresora" (the Windows
// spooler accepted it) is never presented as "impreso"; only the operator can confirm paper.
(() => {
  const P = window.runlyPos
  const $ = (id) => document.getElementById(id)
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
  const doc = (action, args = {}) => invoke('pos_doc', { action, args })
  const printCmd = (action, args = {}) => invoke('pos_print', { action, args })
  Object.assign(P.ERR, {
    NO_PRINTER: 'No hay impresora configurada en esta terminal', PRINTER_NOT_FOUND: 'La impresora configurada ya no existe en Windows', PRINTER_OFFLINE: 'La impresora está fuera de línea',
    PRINTER_PAPER_OUT: 'La impresora no tiene papel', PRINTER_ERROR: 'La impresora reporta un error', PRINTER_NEEDS_DIALOG: 'Esa impresora pide un nombre de archivo: no sirve para tickets',
    PRINT_FAULT_INJECTED: 'Fallo de impresión simulado (laboratorio)', JOB_NOT_FOUND: 'Impresión no encontrada', VERSION_CONFLICT: 'La configuración cambio en otra ventana: vuelve a abrirla',
    PRINTER_REQUIRED: 'Elige una impresora para imprimir automáticamente', SESSION_NOT_CLOSED: 'El corte existe solo para cajas cerradas', SESSION_NOT_FOUND: 'Caja no encontrada', EXPORT_DIR: 'No se pudo preparar la carpeta de exportación',
    INTERRUPTED_WHILE_SENDING: 'El equipo se cerró mientras se enviaba', OPERATOR_NOT_PRINTED: 'El operador indicó que no salió el papel',
    RESOLVED_NOT_PRINTED: 'Un supervisor indicó que no salió el papel', RESENT: 'Reenviado como un trabajo nuevo', ALREADY_REPLACED: 'Este trabajo ya se reenvió', RESOLVE_FIRST: 'Primero confirma si salió el papel',
    SUPERVISOR_REQUIRED: 'Se necesita la autorización de un supervisor', EXCEPTION_AUTHORIZED: 'Excepción autorizada: esta impresión obligatoria no se hizo', PRINT_MANDATORY_EXCEPTION_REQUIRED: 'Impresión obligatoria: solo se omite con una excepción autorizada', APPROVER_NOT_AUTHORIZED: 'El supervisor no tiene ese permiso', APPROVER_PIN: 'PIN de supervisor incorrecto o bloqueado', SUPERVISOR_MUST_DIFFER: 'El supervisor debe ser otra persona',
  })
  const JOB = { QUEUED: ['En cola', 'warn'], SENDING: ['Enviando...', 'warn'], SUBMITTED: ['Enviado a la impresora (no confirmado)', 'ok'], FAILED: ['Falló la impresión', 'bad'],
    UNKNOWN: ['Resultado desconocido: revisa si salió el papel', 'bad'], CANCELLED: ['Impresión cancelada', ''], PRINTED_CONFIRMED: ['Impresión confirmada por el operador', 'ok'], NONE: ['Sin imprimir', ''] }
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e }
  const btn = (text, onclick, secondary = false) => el('button', { type: 'button', textContent: text, onclick, className: secondary ? 'secondary' : '' })
  const pill = (state) => { const [t, c] = JOB[state] ?? [state, '']; return el('span', { className: `pill ${c}`, textContent: t }) }
  const list = (items) => { const ul = $('tillout'); ul.textContent = ''; for (const x of items) ul.append(x) }
  async function call(fn, okMsg) {
    try { const r = await fn(); if (r?.ok === false && r.reason) { P.say(P.explain(r), 'bad'); return null } if (okMsg) P.say(okMsg, 'ok'); return r }
    catch (e) { P.say(P.explain(e), 'bad'); return null }
  }
  const F = window.runlyForms, sheet = window.runlySheet, { h, icon } = window.RunlyPosUI
  const askSupervisor = (into) => F.supervisor('receipt.read', { into })
  const none = (ic, title, text) => h('li.none', {}, window.RunlyPosUI.empty(ic, title, text))
  const when = (ms) => new Date(ms).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })
  const pickRow = (onpick, ...kids) => h('li.pick', { tabIndex: 0, onclick: onpick, onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); onpick() } } }, ...kids, icon('chevron-right', 18))
  /** R08: a MANDATORY print is only excused with an authorised exception and a written reason (audited, the document stays). */
  async function printException(jobId, into) {
    const why = el('input', { maxLength: 200 })
    if (!await F.prompt({ into, title: 'Este comprobante es obligatorio', text: 'Solo se omite con una excepción autorizada. La venta no cambia y el motivo queda registrado.', action: 'Autorizar excepción', keep: 'Volver', fields: [F.labeled('Motivo de la excepción', why)], valid: () => why.value.trim().length >= 5 || 'Escribe el motivo (mínimo 5 caracteres).' })) return null
    return call(() => doc('printException', { jobId, reason: why.value.trim() }), 'Excepción registrada: la impresión no se hizo y queda auditada')
  }
  /** A person's decision about a job. Rust asks for a supervisor when the result was unknown or the paper did not come out. */
  async function resolveJob(jobId, outcome, box, okMsg) {
    let mandatory = false
    let r = await invoke('pos_doc', { action: 'resolve', args: { jobId, outcome } }).catch((e) => { if (String(e).includes('PRINT_MANDATORY_EXCEPTION_REQUIRED')) mandatory = true; else P.say(P.explain(e), 'bad'); return null })
    if (mandatory) return printException(jobId, box)
    if (r?.reason === 'SUPERVISOR_REQUIRED') {
      P.say(P.explain(r), 'warn')
      const approver = await askSupervisor(box); if (!approver) return null
      return call(() => doc('resolve', { jobId, outcome, approver }), okMsg)
    }
    if (r?.ok === false) { P.say(P.explain(r), 'bad'); return null }
    if (r && okMsg) P.say(okMsg, 'ok')
    return r
  }
  /** Resend after an incident: a NEW job linked to the old one (never the old one again), then sent. */
  async function resendJob(jobId, where) {
    const r = await call(() => doc('retry', { jobId }), 'Se creo un trabajo nuevo para reenviar'); if (!r) return null
    return dispatch(r.jobId, where)
  }
  let shown = null // { kind, id } of the document on screen (Ctrl+P prints it, Ctrl+E exports it)

  /** Sends one job to Windows. The job already exists (QUEUED/FAILED); this never creates a sale or a folio. */
  async function dispatch(jobId, where, again = false) {
    if (where) { where.textContent = ''; where.append(pill('SENDING')) }
    const r = await call(() => printCmd('print', { jobId }))
    // R08: a confirmed failure moved the job to the policy's alternate printer (QUEUED again, at most once): send it there now.
    if (r?.job?.state === 'QUEUED' && !again) return dispatch(jobId, where, true)
    const state = r?.job?.state ?? 'FAILED'
    if (where) { where.textContent = ''; where.append(pill(state)); if (r?.error) where.append(el('small', { className: 'bad', textContent: ` ${P.explain(r.error)}` })) }
    if (r?.error) P.say(`No se imprimió: ${P.explain(r.error)}. La venta está registrada; puedes reintentar.`, 'bad')
    else if (r) P.say('Comprobante enviado a la impresora', 'ok')
    return r
  }
  async function printDoc(kind, id, where, origin = 'MANUAL') {
    let reason = null
    if (origin === 'REPRINT') { reason = await askReason(); if (reason === undefined) return }
    const q = await call(() => doc('enqueue', { kind, id, origin, reason })); if (!q) return
    return dispatch(q.jobId, where)
  }
  /** undefined: the person changed their mind; null: no reason given. */
  async function askReason() {
    const v = await F.text('Motivo de la reimpresión', { hint: 'Opcional. La copia sale marcada como copia.', action: 'Reimprimir', optional: true })
    return v === null ? undefined : v || null
  }
  async function exportDoc(kind, id, format) {
    const r = await call(() => printCmd('export', { kind, id, format })); if (!r) return
    P.say(r.ok ? `Exportado (${r.format}${r.pdfUnavailable ? ', PDF no disponible en este equipo' : ''}): ${r.path}` : `No se pudo exportar: ${P.explain(r.error)}`, r.ok ? 'ok' : 'bad')
  }
  /** Fixed-width preview of a document, exactly the lines the printer receives. */
  async function preview(kind, id, paper) {
    const r = await call(() => doc('preview', { kind, id, paper })); if (!r) return null
    const pre = el('pre', { className: 'receipt', style: `width:calc(${r.columns}ch + 48px)` }) // columns + padding + vertical scrollbar
    pre.setAttribute('aria-label', `Vista previa ${r.title}`)
    for (const l of r.lines) pre.append(l.logo ? el('div', { className: 'sub', textContent: '[logotipo]' }) : l.b ? el('b', { textContent: `${l.t}\n` }) : `${l.t}\n`)
    return pre
  }

  // ---- after a sale ---------------------------------------------------------------------------------------------
  async function afterSale(r, box) {
    const st = el('span'); st.append(pill(typeof r.effects?.print === 'object' ? r.effects.print.state : 'NONE'))
    const pr = btn('Imprimir comprobante (Ctrl+P)', () => { const job = r.effects?.print; return job?.jobId && ['QUEUED', 'FAILED'].includes(job.state) ? dispatch(job.jobId, st) : printDoc('SALE', r.saleId, st) }, true)
    const view = btn('Ver comprobante', () => showSale(r.saleId), true)
    box.append(el('div', { className: 'row' }, el('strong', { textContent: 'Comprobante:' }), st, pr, view))
    shown = { kind: 'SALE', id: r.saleId, print: () => pr.click() }
    // AUTO: the intent was committed with the sale; send it now. A failure never undoes the sale.
    if (r.effects?.print?.origin === 'AUTO' && r.effects.print.state === 'QUEUED') await dispatch(r.effects.print.jobId, st)
  }

  // ---- history (F10) --------------------------------------------------------------------------------------------
  let filters = {}
  async function history(more) {
    if (!more) {
      const f = h('form.filters', { onsubmit: (e) => { e.preventDefault(); go() } }); f.dataset.scanFree = '1' // search filters, not a till action: a read may still go to the sale
      const folio = el('input', { placeholder: 'Escanea o escribe', autocomplete: 'off', value: filters.folio ?? '' })
      const day = el('input', { type: 'date', value: filters.day ?? '' })
      const min = el('input', { placeholder: '0.00', inputMode: 'decimal', value: filters.minTotal ?? '' })
      const ps = el('select')
      for (const [v, t] of [['', 'Todas'], ['NONE', 'Sin imprimir'], ['FAILED', 'Fallidas'], ['UNKNOWN', 'Desconocidas'], ['SUBMITTED', 'Enviadas'], ['PRINTED_CONFIRMED', 'Confirmadas']]) ps.append(el('option', { value: v, textContent: t, selected: filters.print === v }))
      const go = () => { const d = day.value ? new Date(`${day.value}T00:00:00`).getTime() : null; filters = { folio: folio.value.trim() || undefined, day: day.value || undefined, from: d ?? undefined, to: d ? d + 86_400_000 : undefined, minTotal: min.value.trim() || undefined, print: ps.value || undefined }; history(false) }
      // F04-C: while the folio field has focus a read searches the sale (it never goes to the cart behind).
      let release = null
      folio.onfocus = () => { release = window.runlyScan?.engine.acquire({ id: 'pos.searchSale', kind: 'SEARCH_SALE', consumer: 'runly.pos', input: folio, normalize: { trim: true }, onScan: (ev) => { folio.value = ev.value; go(); return { status: 'FOUND' } } }) }
      folio.onblur = () => { release?.(); release = null }
      f.append(F.labeled('Folio', folio, { name: 'Filtrar por folio' }), F.labeled('Día', day, { name: 'Filtrar por día' }), F.labeled('Total desde', min, { name: 'Total mínimo' }), F.labeled('Impresión', ps, { name: 'Estado de impresión' }), btn('Buscar', go, true))
      $('tillform').textContent = ''; $('tillform').append(f); folio.focus()
      list([]); history.next = null
    }
    const { day, ...q } = filters, live = sheet.live()
    const r = await call(() => doc('history', { ...q, limit: 25, after: more ? history.next : undefined })); if (!r || !live()) return
    history.next = r.next
    const ul = $('tillout'); ul.querySelector('.more')?.remove()
    if (!r.sales.length && !more) { ul.append(Object.values(filters).some(Boolean) ? none('search-x', 'Nada con esos filtros', 'Cambia el folio, el día o el importe.') : none('receipt-text', 'Aún no hay ventas', 'Las ventas de esta caja aparecen aquí.')); return }
    for (const x of r.sales) ul.append(pickRow(() => showSale(x.saleId), h('span.two', {}, h('b', {}, x.folio), h('small', {}, [x.localTime ?? when(x.at), x.operatorName].filter(Boolean).join(' · '))), pill(x.print), h('strong', {}, `$${x.total}`)))
    if (r.next) ul.append(el('li', { className: 'more' }, btn('Mostrar más', () => history(true), true)))
    if (r.scanCapped) ul.append(el('li', { className: 'sub', textContent: 'Busqueda acotada: afina los filtros para ver ventas más antiguas.' }))
  }

  /** A stored document: what it is, what can be done with it, and the paper exactly as it prints. */
  const docView = (title, st, acts, body) => h('li.doc', {}, h('div.doc-head', {}, h('h3', {}, title), st), h('div.acts', {}, ...acts), body)
  async function showSale(saleId) {
    if ($('app').dataset.tool !== 'tillSales' && !sheet.open('tillSales')) return // from the finished sale
    const live = sheet.live()
    const r = await call(() => doc('sale', { saleId })); if (!r) return
    shown = { kind: 'SALE', id: saleId }
    const jobs = await call(() => doc('jobs', { docId: saleId, limit: 10 }))
    const st = el('span'); st.append(pill(jobs?.jobs?.[0]?.state ?? 'NONE'))
    const paper = await call(() => doc('printer'))
    let size = paper?.printer?.paper ?? 80
    const holder = el('div')
    const draw = async () => { holder.textContent = ''; const p = await preview('SALE', saleId, size); if (p) holder.append(p) }
    const printed = (jobs?.jobs ?? []).some((j) => ['SUBMITTED', 'UNKNOWN', 'PRINTED_CONFIRMED', 'SENDING'].includes(j.state))
    const prBtn = btn(printed ? 'Reimprimir copia (Ctrl+P)' : 'Imprimir (Ctrl+P)', () => printDoc('SALE', saleId, st, printed ? 'REPRINT' : 'MANUAL'), true)
    shown.print = () => prBtn.click()
    if (!live()) return
    $('tillform').replaceChildren(btn('Volver a la lista', () => { sheet.open('tillSales'); history(false) }, true))
    list([docView(`Folio ${r.folio}${r.receiptIntact ? '' : ' · INTEGRIDAD NO VERIFICADA'}`, st, [prBtn, btn('Devolver', () => window.runlyRefund?.start(saleId), true),
      btn('Exportar PDF (Ctrl+E)', () => exportDoc('SALE', saleId, 'PDF'), true), btn('Exportar HTML', () => exportDoc('SALE', saleId, 'HTML'), true)],
    h('div.paper', {}, F.choice('Ancho del papel', [['58', '58 mm'], ['80', '80 mm']], String(size), (v) => { size = Number(v); draw() }), holder)),
    ...(jobs?.jobs?.length ? [h('li.list-title', {}, 'Impresiones de esta venta'), ...jobs.jobs.map((j) => jobRow(j))] : [])])
    await draw()
  }

  // ---- print jobs -----------------------------------------------------------------------------------------------
  function jobRow(j) {
    const where = el('span'); where.append(pill(j.state))
    const acts = []
    if (['QUEUED', 'FAILED'].includes(j.state)) acts.push(btn('Reintentar', () => dispatch(j.jobId, where), true))
    if (['SUBMITTED', 'UNKNOWN'].includes(j.state)) {
      acts.push(btn('Sí salió el papel', async () => { if (await resolveJob(j.jobId, 'PRINTED', $('tillform'), 'Confirmado')) jobs() }, true))
      acts.push(btn('No salió', async () => { if (await resolveJob(j.jobId, 'NOT_PRINTED', $('tillform'), 'Marcado como no impreso: puedes reenviarlo como trabajo nuevo')) jobs() }, true))
    }
    if (['QUEUED', 'FAILED', 'UNKNOWN'].includes(j.state)) acts.push(btn('Cancelar', async () => { if (await resolveJob(j.jobId, 'CANCEL', $('tillform'), 'Impresión cancelada')) jobs() }, true))
    if (j.state === 'CANCELLED' && j.error === 'RESOLVED_NOT_PRINTED' && !j.replacedBy) acts.push(btn('Reenviar', async () => { await resendJob(j.jobId, where); jobs() }, true))
    const what = { SALE: 'Comprobante', REFUND: 'Devolución / cancelación', CASH_CLOSE: 'Corte', TEST: 'Prueba' }[j.docKind] ?? j.docKind
    const sent = (j.copyResults ?? []).filter((c) => c.state === 'SUBMITTED').length
    const copiesText = j.copies > 1 ? ` · Ejemplares enviados al spooler: ${sent} de ${j.copies}${(j.copyResults ?? []).some((c) => c.state === 'UNKNOWN') ? ' (uno con resultado incierto)' : ''}` : ''
    const notes = [when(j.createdAt), j.printer, j.error ? P.explain(j.error) : null, j.replacedBy ? 'Ya reenviado como trabajo nuevo' : null].filter(Boolean).join(' · ')
    return h('li', {}, h('span.two', {}, h('b', {}, `${what}${j.copy ? ' (copia)' : ''}`), h('small', {}, notes + copiesText)), where, acts.length ? h('span.row', {}, ...acts) : null)
  }
  async function jobs() {
    const live = sheet.live(), r = await call(() => doc('jobs', { limit: 50 })); if (!r || !live()) return
    $('tillform').textContent = ''
    list(r.jobs.length ? r.jobs.map(jobRow) : [none('printer', 'Sin impresiones', 'Aquí verás cada ticket que se mande a la impresora.')])
  }

  // ---- cut documents --------------------------------------------------------------------------------------------
  async function showClose(sessionId) {
    const st = el('span')
    shown = { kind: 'CASH_CLOSE', id: sessionId, print: () => printDoc('CASH_CLOSE', sessionId, st) }
    const live = sheet.live(), p = await preview('CASH_CLOSE', sessionId); if (!live()) return
    list([docView('Corte de caja', st, [btn('Imprimir corte (Ctrl+P)', () => printDoc('CASH_CLOSE', sessionId, st), true),
      btn('Exportar PDF (Ctrl+E)', () => exportDoc('CASH_CLOSE', sessionId, 'PDF'), true), btn('Exportar HTML', () => exportDoc('CASH_CLOSE', sessionId, 'HTML'), true)], p ? h('div.paper', {}, p) : null)])
  }
  async function closes() {
    const live = sheet.live(), r = await call(() => doc('closes', { limit: 30 })); if (!r || !live()) return
    const done = r.sessions.filter((x) => x.state === 'CLOSED')
    list(done.length ? done.map((x) => { const diff = x.close?.difference ?? '0.00'; return pickRow(() => showClose(x.sessionId), h('span.two', {}, h('b', {}, when(x.closedAt)), h('small', {}, `Contado $${x.close?.counted ?? '-'}`)), diff === '0.00' ? h('span.pill.ok', {}, 'Sin diferencia') : h('span.pill.bad', {}, `${diff.startsWith('-') ? 'Faltó' : 'Sobró'} $${diff.replace('-', '')}`)) }) : [none('calendar-check', 'Sin cortes todavía', 'Cuando cierres la caja, el corte queda aquí.')])
  }

  $('tillSales').onclick = () => history(false)
  $('tillJobs').onclick = jobs
  $('tillCloses').onclick = closes
  // F2/F4/F8/F9/Enter belong to the sale; documents use Ctrl+P / Ctrl+E (also stops the WebView print dialog) and F11.
  addEventListener('keydown', (e) => {
    if (window.runlyTill?.busy()) return
    if (e.ctrlKey && (e.key === 'p' || e.key === 'P')) { e.preventDefault(); shown?.print?.() }
    else if (e.ctrlKey && (e.key === 'e' || e.key === 'E')) { e.preventDefault(); if (shown) exportDoc(shown.kind, shown.id, 'PDF') }
    else if (e.key === 'F11') { e.preventDefault(); $('tillJobs').click() }
  })
  window.runlyDocs = { afterSale, showClose, showSale, preview, printDoc, dispatch, resolveJob, resendJob, askSupervisor }
})()
