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
    NO_PRINTER: 'No hay impresora configurada en esta terminal', PRINTER_NOT_FOUND: 'La impresora configurada ya no existe en Windows', PRINTER_OFFLINE: 'La impresora esta fuera de linea',
    PRINTER_PAPER_OUT: 'La impresora no tiene papel', PRINTER_ERROR: 'La impresora reporta un error', PRINTER_NEEDS_DIALOG: 'Esa impresora pide un nombre de archivo: no sirve para tickets',
    PRINT_FAULT_INJECTED: 'Fallo de impresion simulado (laboratorio)', JOB_NOT_FOUND: 'Impresion no encontrada', VERSION_CONFLICT: 'La configuracion cambio en otra ventana: vuelve a abrirla',
    PRINTER_REQUIRED: 'Elige una impresora para imprimir automaticamente', SESSION_NOT_CLOSED: 'El corte existe solo para cajas cerradas', SESSION_NOT_FOUND: 'Caja no encontrada', EXPORT_DIR: 'No se pudo preparar la carpeta de exportacion',
    INTERRUPTED_WHILE_SENDING: 'El equipo se cerro mientras se enviaba', OPERATOR_NOT_PRINTED: 'El operador indico que no salio el papel',
    RESOLVED_NOT_PRINTED: 'Un supervisor indico que no salio el papel', RESENT: 'Reenviado como un trabajo nuevo', ALREADY_REPLACED: 'Este trabajo ya se reenvio', RESOLVE_FIRST: 'Primero confirma si salio el papel',
    SUPERVISOR_REQUIRED: 'Se necesita la autorizacion de un supervisor', EXCEPTION_AUTHORIZED: 'Excepcion autorizada: esta impresion obligatoria no se hizo', PRINT_MANDATORY_EXCEPTION_REQUIRED: 'Impresion obligatoria: solo se omite con una excepcion autorizada', APPROVER_NOT_AUTHORIZED: 'El supervisor no tiene ese permiso', APPROVER_PIN: 'PIN de supervisor incorrecto o bloqueado', SUPERVISOR_MUST_DIFFER: 'El supervisor debe ser otra persona',
  })
  const JOB = { QUEUED: ['En cola', 'warn'], SENDING: ['Enviando...', 'warn'], SUBMITTED: ['Enviado a la impresora (no confirmado)', 'ok'], FAILED: ['Fallo la impresion', 'bad'],
    UNKNOWN: ['Resultado desconocido: revisa si salio el papel', 'bad'], CANCELLED: ['Impresion cancelada', ''], PRINTED_CONFIRMED: ['Impresion confirmada por el operador', 'ok'], NONE: ['Sin imprimir', ''] }
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e }
  const btn = (text, onclick, secondary = false) => el('button', { type: 'button', textContent: text, onclick, className: secondary ? 'secondary' : '' })
  const pill = (state) => { const [t, c] = JOB[state] ?? [state, '']; return el('span', { className: `pill ${c}`, textContent: t }) }
  const list = (items) => { const ul = $('tillout'); ul.textContent = ''; for (const x of items) ul.append(x) }
  async function call(fn, okMsg) {
    try { const r = await fn(); if (r?.ok === false && r.reason) { P.say(P.explain(r), 'bad'); return null } if (okMsg) P.say(okMsg, 'ok'); return r }
    catch (e) { P.say(P.explain(e), 'bad'); return null }
  }
  /** Supervisor id + PIN typed for one call (never stored). */
  function askSupervisor(box) {
    return new Promise((resolve) => {
      const u = el('input', { placeholder: 'ID del supervisor' }), p = el('input', { type: 'password', placeholder: 'PIN del supervisor' })
      u.setAttribute('aria-label', 'ID del supervisor'); p.setAttribute('aria-label', 'PIN del supervisor')
      const row = el('div', { className: 'row' }, u, p, btn('Autorizar', () => end({ userId: u.value.trim(), pin: p.value })), btn('Cancelar', () => end(null), true))
      const end = (v) => { row.remove(); resolve(v?.userId && v?.pin ? v : null) }
      box.append(row); u.focus()
    })
  }
  /** R08: a MANDATORY print is only excused with an authorised exception and a written reason (audited, the document stays). */
  function printException(jobId, box) {
    return new Promise((resolve) => {
      const why = el('input', { placeholder: 'Motivo de la excepcion (obligatorio)', style: 'flex:1; min-width:240px' }); why.setAttribute('aria-label', 'Motivo de la excepcion')
      const row = el('div', { className: 'row' }, el('span', { className: 'sub', textContent: 'Esta impresion es obligatoria. Solo se omite con una excepcion autorizada; la venta no cambia.' }), why,
        btn('Autorizar excepcion', async () => {
          if (why.value.trim().length < 5) return P.say('Escribe el motivo (minimo 5 caracteres)', 'bad')
          const r = await call(() => doc('printException', { jobId, reason: why.value.trim() }), 'Excepcion registrada: la impresion no se hizo y queda auditada')
          row.remove(); resolve(r)
        }), btn('Volver', () => { row.remove(); resolve(null) }, true))
      box.append(row); why.focus()
    })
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
    if (r?.error) P.say(`No se imprimio: ${P.explain(r.error)}. La venta esta registrada; puedes reintentar.`, 'bad')
    else if (r) P.say('Comprobante enviado a la impresora', 'ok')
    return r
  }
  async function printDoc(kind, id, where, origin = 'MANUAL') {
    let reason = null
    if (origin === 'REPRINT') { reason = await askReason(); if (reason === undefined) return }
    const q = await call(() => doc('enqueue', { kind, id, origin, reason })); if (!q) return
    return dispatch(q.jobId, where)
  }
  function askReason() {
    return new Promise((resolve) => {
      const i = el('input', { placeholder: 'Motivo de la reimpresion (opcional)' }); i.setAttribute('aria-label', 'Motivo de la reimpresion')
      const row = el('div', { className: 'row' }, i, btn('Reimprimir', () => end(i.value.trim() || null)), btn('Cancelar', () => end(undefined), true))
      const end = (v) => { row.remove(); resolve(v) }
      i.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); end(i.value.trim() || null) } if (e.key === 'Escape') end(undefined) }
      $('tillform').append(row); i.focus()
    })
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
      const f = el('div', { className: 'row' }); f.dataset.scanFree = '1' // search filters, not a till action: a read may still go to the sale
      const folio = el('input', { placeholder: 'Folio', value: filters.folio ?? '' }); folio.setAttribute('aria-label', 'Filtrar por folio')
      const day = el('input', { type: 'date', value: filters.day ?? '' }); day.setAttribute('aria-label', 'Filtrar por dia')
      const min = el('input', { placeholder: 'Total minimo', inputMode: 'decimal', value: filters.minTotal ?? '', style: 'width:120px' }); min.setAttribute('aria-label', 'Total minimo')
      const ps = el('select'); ps.setAttribute('aria-label', 'Estado de impresion')
      for (const [v, t] of [['', 'Impresion: todas'], ['NONE', 'Sin imprimir'], ['FAILED', 'Fallidas'], ['UNKNOWN', 'Desconocidas'], ['SUBMITTED', 'Enviadas'], ['PRINTED_CONFIRMED', 'Confirmadas']]) ps.append(el('option', { value: v, textContent: t, selected: filters.print === v }))
      const go = () => { const d = day.value ? new Date(`${day.value}T00:00:00`).getTime() : null; filters = { folio: folio.value.trim() || undefined, day: day.value || undefined, from: d ?? undefined, to: d ? d + 86_400_000 : undefined, minTotal: min.value.trim() || undefined, print: ps.value || undefined }; history(false) }
      folio.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go() } }
      // F04-C: while the folio field has focus a read searches the sale (it never goes to the cart behind).
      let release = null
      folio.onfocus = () => { release = window.runlyScan?.engine.acquire({ id: 'pos.searchSale', kind: 'SEARCH_SALE', consumer: 'runly.pos', input: folio, normalize: { trim: true }, onScan: (ev) => { folio.value = ev.value; go(); return { status: 'FOUND' } } }) }
      folio.onblur = () => { release?.(); release = null }
      f.append(folio, day, min, ps, btn('Buscar', go, true))
      $('tillform').textContent = ''; $('tillform').append(f); folio.focus()
      list([]); history.next = null
    }
    const { day, ...q } = filters
    const r = await call(() => doc('history', { ...q, limit: 25, after: more ? history.next : undefined })); if (!r) return
    history.next = r.next
    const ul = $('tillout'); ul.querySelector('.more')?.remove()
    if (!r.sales.length && !more) { ul.append(el('li', { textContent: 'Sin ventas con esos filtros' })); return }
    for (const x of r.sales) {
      const li = el('li', { className: 'pick', tabIndex: 0 }, el('span', { textContent: `${x.folio} · ${x.localTime ?? new Date(x.at).toLocaleString('es-MX')} · ${x.operatorName ?? ''}` }), pill(x.print), el('strong', { textContent: x.total }))
      li.onclick = () => showSale(x.saleId); li.onkeydown = (e) => { if (e.key === 'Enter') showSale(x.saleId) }
      ul.append(li)
    }
    if (r.next) ul.append(el('li', { className: 'more' }, btn('Mostrar mas', () => history(true), true)))
    if (r.scanCapped) ul.append(el('li', { className: 'sub', textContent: 'Busqueda acotada: afina los filtros para ver ventas mas antiguas.' }))
  }

  async function showSale(saleId) {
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
    list([el('li', {}, el('div', { className: 'row' }, el('strong', { textContent: `Folio ${r.folio}${r.receiptIntact ? '' : ' · INTEGRIDAD NO VERIFICADA'}` }), st,
      prBtn,
      btn('Exportar PDF (Ctrl+E)', () => exportDoc('SALE', saleId, 'PDF'), true), btn('Exportar HTML', () => exportDoc('SALE', saleId, 'HTML'), true),
      btn('58 mm', () => { size = 58; draw() }, true), btn('80 mm', () => { size = 80; draw() }, true))),
      el('li', {}, holder),
      ...(jobs?.jobs ?? []).map((j) => jobRow(j))])
    await draw()
  }

  // ---- print jobs -----------------------------------------------------------------------------------------------
  function jobRow(j) {
    const where = el('span'); where.append(pill(j.state))
    const acts = []
    if (['QUEUED', 'FAILED'].includes(j.state)) acts.push(btn('Reintentar', () => dispatch(j.jobId, where), true))
    if (['SUBMITTED', 'UNKNOWN'].includes(j.state)) {
      acts.push(btn('Si salio el papel', async () => { if (await resolveJob(j.jobId, 'PRINTED', $('tillform'), 'Confirmado')) jobs() }, true))
      acts.push(btn('No salio', async () => { if (await resolveJob(j.jobId, 'NOT_PRINTED', $('tillform'), 'Marcado como no impreso: puedes reenviarlo como trabajo nuevo')) jobs() }, true))
    }
    if (['QUEUED', 'FAILED', 'UNKNOWN'].includes(j.state)) acts.push(btn('Cancelar', async () => { if (await resolveJob(j.jobId, 'CANCEL', $('tillform'), 'Impresion cancelada')) jobs() }, true))
    if (j.state === 'CANCELLED' && j.error === 'RESOLVED_NOT_PRINTED' && !j.replacedBy) acts.push(btn('Reenviar', async () => { await resendJob(j.jobId, where); jobs() }, true))
    const what = { SALE: 'Comprobante', REFUND: 'Devolucion / cancelacion', CASH_CLOSE: 'Corte', TEST: 'Prueba' }[j.docKind] ?? j.docKind
    const sent = (j.copyResults ?? []).filter((c) => c.state === 'SUBMITTED').length
    const copiesText = j.copies > 1 ? ` · Ejemplares enviados al spooler: ${sent} de ${j.copies}${(j.copyResults ?? []).some((c) => c.state === 'UNKNOWN') ? ' (uno con resultado incierto)' : ''}` : ''
    return el('li', {}, el('span', { textContent: `${new Date(j.createdAt).toLocaleString('es-MX')} · ${what}${j.copy ? ' (copia)' : ''} · ${j.printer ?? '-'}${copiesText}${j.error ? ` · ${P.explain(j.error)}` : ''}${j.replacedBy ? ' · Ya reenviado como trabajo nuevo' : ''}` }), where, el('span', { className: 'row' }, ...acts))
  }
  async function jobs() {
    const r = await call(() => doc('jobs', { limit: 50 })); if (!r) return
    $('tillform').textContent = ''
    list(r.jobs.length ? r.jobs.map(jobRow) : [el('li', { textContent: 'Sin impresiones' })])
  }

  // ---- cut documents --------------------------------------------------------------------------------------------
  async function showClose(sessionId) {
    const st = el('span')
    shown = { kind: 'CASH_CLOSE', id: sessionId, print: () => printDoc('CASH_CLOSE', sessionId, st) }
    const p = await preview('CASH_CLOSE', sessionId)
    list([el('li', {}, el('div', { className: 'row' }, el('strong', { textContent: 'Corte de caja' }), st, btn('Imprimir corte (Ctrl+P)', () => printDoc('CASH_CLOSE', sessionId, st), true),
      btn('Exportar PDF (Ctrl+E)', () => exportDoc('CASH_CLOSE', sessionId, 'PDF'), true), btn('Exportar HTML', () => exportDoc('CASH_CLOSE', sessionId, 'HTML'), true))), ...(p ? [el('li', {}, p)] : [])])
  }
  async function closes() {
    const r = await call(() => doc('closes', { limit: 30 })); if (!r) return
    $('tillform').textContent = ''
    const done = r.sessions.filter((x) => x.state === 'CLOSED')
    list(done.length ? done.map((x) => { const li = el('li', { className: 'pick', tabIndex: 0 }, el('span', { textContent: `${new Date(x.closedAt).toLocaleString('es-MX')} · contado ${x.close?.counted ?? '-'} · diferencia ${x.close?.difference ?? '-'}` })); li.onclick = () => showClose(x.sessionId); li.onkeydown = (e) => { if (e.key === 'Enter') showClose(x.sessionId) }; return li }) : [el('li', { textContent: 'Sin cortes' })])
  }

  $('tillSales').onclick = () => history(false)
  $('tillJobs').onclick = jobs
  $('tillCloses').onclick = closes
  // F2/F4/F8/F9/Enter belong to the sale; documents use Ctrl+P / Ctrl+E (also stops the WebView print dialog) and F11.
  addEventListener('keydown', (e) => {
    if (window.runlyTill?.busy()) return
    if (e.ctrlKey && (e.key === 'p' || e.key === 'P')) { e.preventDefault(); shown?.print?.() }
    else if (e.ctrlKey && (e.key === 'e' || e.key === 'E')) { e.preventDefault(); if (shown) exportDoc(shown.kind, shown.id, 'PDF') }
    else if (e.key === 'F11') { e.preventDefault(); jobs() }
  })
  window.runlyDocs = { afterSale, showClose, showSale, preview, printDoc, dispatch, resolveJob, resendJob, askSupervisor }
})()
