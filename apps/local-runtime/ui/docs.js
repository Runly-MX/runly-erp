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
  let shown = null // { kind, id } of the document on screen (Ctrl+P prints it, Ctrl+E exports it)

  /** Sends one job to Windows. The job already exists (QUEUED/FAILED); this never creates a sale or a folio. */
  async function dispatch(jobId, where) {
    if (where) { where.textContent = ''; where.append(pill('SENDING')) }
    const r = await call(() => printCmd('print', { jobId }))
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
      const f = el('div', { className: 'row' })
      const folio = el('input', { placeholder: 'Folio', value: filters.folio ?? '' }); folio.setAttribute('aria-label', 'Filtrar por folio')
      const day = el('input', { type: 'date', value: filters.day ?? '' }); day.setAttribute('aria-label', 'Filtrar por dia')
      const min = el('input', { placeholder: 'Total minimo', inputMode: 'decimal', value: filters.minTotal ?? '', style: 'width:120px' }); min.setAttribute('aria-label', 'Total minimo')
      const ps = el('select'); ps.setAttribute('aria-label', 'Estado de impresion')
      for (const [v, t] of [['', 'Impresion: todas'], ['NONE', 'Sin imprimir'], ['FAILED', 'Fallidas'], ['UNKNOWN', 'Desconocidas'], ['SUBMITTED', 'Enviadas'], ['PRINTED_CONFIRMED', 'Confirmadas']]) ps.append(el('option', { value: v, textContent: t, selected: filters.print === v }))
      const go = () => { const d = day.value ? new Date(`${day.value}T00:00:00`).getTime() : null; filters = { folio: folio.value.trim() || undefined, day: day.value || undefined, from: d ?? undefined, to: d ? d + 86_400_000 : undefined, minTotal: min.value.trim() || undefined, print: ps.value || undefined }; history(false) }
      folio.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go() } }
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
      acts.push(btn('Si salio el papel', async () => { if (await call(() => doc('resolve', { jobId: j.jobId, outcome: 'PRINTED' }), 'Confirmado')) jobs() }, true))
      acts.push(btn('No salio', async () => { if (await call(() => doc('resolve', { jobId: j.jobId, outcome: 'NOT_PRINTED' }), 'Marcado como no impreso: puedes reintentar')) jobs() }, true))
    }
    if (['QUEUED', 'FAILED', 'UNKNOWN'].includes(j.state)) acts.push(btn('Cancelar', async () => { if (await call(() => doc('resolve', { jobId: j.jobId, outcome: 'CANCEL' }), 'Impresion cancelada')) jobs() }, true))
    const what = { SALE: 'Comprobante', CASH_CLOSE: 'Corte', TEST: 'Prueba' }[j.docKind] ?? j.docKind
    return el('li', {}, el('span', { textContent: `${new Date(j.createdAt).toLocaleString('es-MX')} · ${what}${j.copy ? ' (copia)' : ''} · ${j.printer ?? '-'}${j.error ? ` · ${P.explain(j.error)}` : ''}` }), where, el('span', { className: 'row' }, ...acts))
  }
  async function jobs() {
    const r = await call(() => doc('jobs', { limit: 50 })); if (!r) return
    $('tillform').textContent = ''
    list(r.jobs.length ? r.jobs.map(jobRow) : [el('li', { textContent: 'Sin impresiones' })])
  }

  // ---- printer manager ------------------------------------------------------------------------------------------
  async function printerManager() {
    const [cfgR, lst] = await Promise.all([call(() => doc('printer')), call(() => printCmd('printers'))])
    if (!cfgR) return
    const cfg = cfgR.printer
    const f = $('tillform'); f.textContent = ''
    const sel = el('select'); sel.setAttribute('aria-label', 'Impresora')
    sel.append(el('option', { value: '', textContent: 'Sin impresora' }))
    for (const p of lst?.printers ?? []) sel.append(el('option', { value: p.name, textContent: `${p.name}${p.default ? ' (predeterminada)' : ''}${p.needsDialog ? ' - pide archivo, no apta para tickets' : ''}${p.problem ? ` - ${P.explain(p.problem)}` : ''}`, selected: p.name === cfg.printer, disabled: p.needsDialog }))
    if (cfg.printer && !(lst?.printers ?? []).some((p) => p.name === cfg.printer)) sel.append(el('option', { value: cfg.printer, textContent: `${cfg.printer} (no encontrada)`, selected: true }))
    const paper = el('select'); paper.setAttribute('aria-label', 'Papel')
    for (const v of [58, 80]) paper.append(el('option', { value: v, textContent: `${v} mm`, selected: cfg.paper === v }))
    const cols = el('input', { type: 'number', min: 24, max: 64, value: cfg.columns, style: 'width:90px' }); cols.setAttribute('aria-label', 'Columnas')
    paper.onchange = () => { cols.value = paper.value === '58' ? 32 : 48 }
    const margin = el('input', { type: 'number', min: 0, max: 10, value: cfg.marginMm, style: 'width:80px' }); margin.setAttribute('aria-label', 'Margen en mm')
    const mode = el('select'); mode.setAttribute('aria-label', 'Modo de impresion')
    for (const [v, t] of [['AUTO', 'Automatico al cobrar'], ['ASK', 'Preguntar al cobrar'], ['MANUAL', 'Solo a peticion'], ['OFF', 'No imprimir']]) mode.append(el('option', { value: v, textContent: t, selected: cfg.mode === v }))
    const save = btn('Guardar', async () => {
      const r = await call(() => doc('printerSet', { printer: sel.value || null, paper: Number(paper.value), columns: Number(cols.value), marginMm: Number(margin.value), mode: mode.value, version: cfg.version }), 'Impresora guardada')
      if (r) printerManager()
    })
    const test = btn('Imprimir prueba', async () => { const st = el('span'); f.append(st); await printDoc('TEST', null, st) }, true)
    f.append(el('div', { className: 'sub', textContent: lst?.supported === false ? 'Impresion local no disponible en esta plataforma.' : 'Impresion silenciosa por el administrador de impresion de Windows. "Enviado" no confirma que salio el papel.' }),
      el('div', { className: 'row' }, sel, paper, el('label', { className: 'sub', textContent: 'Columnas' }), cols, el('label', { className: 'sub', textContent: 'Margen mm' }), margin, mode),
      el('div', { className: 'row' }, save, test, btn('Cerrar', () => { f.textContent = '' }, true)))
    sel.focus()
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
  $('tillPrinter').onclick = printerManager
  $('tillJobs').onclick = jobs
  $('tillCloses').onclick = closes
  // F2/F4/F8/F9/Enter belong to the sale; documents use Ctrl+P / Ctrl+E (also stops the WebView print dialog) and F11.
  addEventListener('keydown', (e) => {
    if (window.runlyTill?.busy()) return
    if (e.ctrlKey && (e.key === 'p' || e.key === 'P')) { e.preventDefault(); shown?.print?.() }
    else if (e.ctrlKey && (e.key === 'e' || e.key === 'E')) { e.preventDefault(); if (shown) exportDoc(shown.kind, shown.id, 'PDF') }
    else if (e.key === 'F11') { e.preventDefault(); jobs() }
  })
  window.runlyDocs = { afterSale, showClose, showSale, preview, printDoc, dispatch }
})()
