// Device Hub screen (F04-A): the receipt printer of this terminal. Rust decides and validates everything (adapter,
// profile, capabilities, bytes); this file shows what it returned and never offers a control for something Rust
// reports as not implemented. "Compatible segun perfil" is a declaration, not a certification: only a person who saw
// the paper confirms a test, and even that is about this printer, never about a model.
(() => {
  const P = window.runlyPos
  const $ = (id) => document.getElementById(id)
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
  const doc = (action, args = {}) => invoke('pos_doc', { action, args })
  const printCmd = (action, args = {}) => invoke('pos_print', { action, args })
  Object.assign(P.ERR, {
    'INVALID_ARG:profile': 'Elige un perfil de impresora', 'INVALID_ARG:adapter': 'Método de impresión no válido', 'INVALID_ARG:columns': 'Las columnas no caben en el perfil elegido',
    'INVALID_ARG:alias': 'El nombre corto es demasiado largo o tiene caracteres no permitidos', PROFILE_UNKNOWN: 'El perfil de la impresora ya no existe: elígelo de nuevo',
    ESCPOS_LOGO: 'El logotipo no se pudo preparar para la impresora', ESCPOS_TOO_LARGE: 'El documento es demasiado grande para enviarlo', ESCPOS_TOO_MANY_ELEMENTS: 'El documento es demasiado largo para enviarlo',
    ESCPOS_QR_SIZE: 'El código QR es demasiado grande', ESCPOS_BARCODE_DATA: 'El código de barras tiene datos no válidos', RAW_WRITE_FAILED: 'Windows no pudo escribir en la impresora', RAW_PAYLOAD_SIZE: 'El documento es demasiado grande para enviarlo',
    SPOOLER_TIMEOUT: 'Windows no respondió a tiempo: revisa si salió el papel',
  })
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e }
  const btn = (text, onclick, secondary = false) => el('button', { type: 'button', textContent: text, onclick, className: secondary ? 'secondary' : '' })
  const F = window.runlyForms, sheet = window.runlySheet, { h } = window.RunlyPosUI, field = F.labeled
  async function call(fn, okMsg) {
    try { const r = await fn(); if (r?.ok === false && r.reason) { P.say(P.explain(r), 'bad'); return null } if (okMsg) P.say(okMsg, 'ok'); return r }
    catch (e) { P.say(P.explain(e), 'bad'); return null }
  }
  const CAP = [['text', 'Texto'], ['bold', 'Negritas'], ['accents', 'Acentos y eñe'], ['raster', 'Logotipo (imagen)'], ['qr', 'Código QR'], ['barcode', 'Código de barras'], ['cut', 'Corte de papel'], ['drawer', 'Cajón de dinero'], ['status', 'Estado físico de la impresora']]
  const LEVEL = { NONE: 'Sin prueba en esta impresora', SENT: 'Prueba enviada a Windows; falta confirmar el papel', OPERATOR_CONFIRMED: 'Prueba confirmada por una persona en esta impresora', FAILED_OR_UNKNOWN: 'La última prueba falló o quedó sin resultado', PENDING: 'Prueba en curso' }
  const STATE = { CONFIGURED: 'Configurada', UNCONFIGURED: 'Sin configurar' }

  /** The register's own ticket printer: what most people need on top, the technical part folded. */
  async function panel() {
    const [hub, lst] = await Promise.all([call(() => doc('devices')), call(() => printCmd('printers'))])
    const f = h('div.stack'); if (!hub) return f
    const dev = hub.devices[0] ?? hub.unconfigured
    const cfg = dev.config
    const open = () => window.runlyHub.render()
    const sel = el('select')
    sel.append(el('option', { value: '', textContent: 'Sin impresora' }))
    const found = lst?.printers ?? []
    for (const p of found) sel.append(el('option', { value: p.name, textContent: `${p.name}${p.default ? ' (predeterminada de Windows)' : ''}${p.needsDialog ? ' - pide archivo, no apta para tickets' : p.virtual ? ' - virtual, no es de tickets' : ''}${p.problem ? ` - ${P.explain(p.problem)}` : ''}`, selected: p.name === cfg.printer, disabled: p.needsDialog }))
    if (cfg.printer && !found.some((p) => p.name === cfg.printer)) sel.append(el('option', { value: cfg.printer, textContent: `${cfg.printer} (no encontrada en Windows)`, selected: true }))
    const alias = el('input', { value: cfg.alias ?? '', maxLength: 60, placeholder: 'Por ejemplo, Mostrador' })
    const adapter = el('select')
    for (const [v, t] of [['WINDOWS_GDI', 'Normal, con el controlador de Windows'], ['ESCPOS_RAW', 'Directo (ESC/POS), para impresoras de tickets']]) adapter.append(el('option', { value: v, textContent: t, selected: cfg.adapter === v }))
    const profile = el('select')
    for (const p of hub.profiles) profile.append(el('option', { value: p.id, textContent: p.label, selected: p.id === cfg.profile }))
    const paper = el('select')
    for (const v of [58, 80]) paper.append(el('option', { value: v, textContent: `${v} mm`, selected: cfg.paper === v }))
    const cols = el('input', { type: 'number', min: 24, max: 64, value: cfg.columns })
    const margin = el('input', { type: 'number', min: 0, max: 10, value: cfg.marginMm })
    const mode = el('select')
    for (const [v, t] of [['AUTO', 'Siempre, al terminar la venta'], ['ASK', 'Preguntar en cada venta'], ['MANUAL', 'Solo cuando lo pida'], ['OFF', 'Nunca']]) mode.append(el('option', { value: v, textContent: t, selected: cfg.mode === v }))
    const profileRow = field('Modelo o tipo de impresora', profile, { name: 'Perfil' }), paperRow = field('Ancho del papel', paper, { name: 'Papel' })
    const sync = () => {
      const raw = adapter.value === 'ESCPOS_RAW'
      profileRow.hidden = !raw; paperRow.hidden = raw
      const p = hub.profiles.find((x) => x.id === profile.value)
      if (raw && p) { cols.max = p.columns; if (Number(cols.value) > p.columns) cols.value = p.columns }
    }
    adapter.onchange = sync; profile.onchange = () => { const p = hub.profiles.find((x) => x.id === profile.value); if (p) cols.value = p.columns; sync() }
    paper.onchange = () => { cols.value = paper.value === '58' ? 32 : 48 }
    sync()
    const save = btn('Guardar', async () => {
      const raw = adapter.value === 'ESCPOS_RAW'
      const r = await call(() => doc('printerSet', { printer: sel.value || null, alias: alias.value || null, adapter: adapter.value, profile: raw ? profile.value : undefined, paper: raw ? undefined : Number(paper.value),
        columns: Number(cols.value), marginMm: Number(margin.value), mode: mode.value, version: cfg.version }), 'Impresora guardada')
      if (r) open()
    })
    const confirm = el('div', { className: 'stack' })
    const test = btn('Imprimir prueba', async () => {
      confirm.textContent = ''
      const st = el('span'); confirm.append(st)
      const r = await window.runlyDocs.printDoc('TEST', null, st)
      const jobId = r?.job?.jobId
      if (!jobId || r?.error) return
      confirm.append(h('p', {}, h('b', {}, '¿Salió el papel y se lee bien?')), el('div', { className: 'acts' },
        btn('Sí, salió', async () => { if (await call(() => doc('resolve', { jobId, outcome: 'PRINTED' }), 'Prueba confirmada')) open() }),
        btn('No salió', async () => { if (await call(() => doc('resolve', { jobId, outcome: 'NOT_PRINTED' }))) open() }, true)))
    }, true)
    const caps = h('div.row', {}, CAP.filter(([k]) => dev.capabilities[k]).map(([, t]) => h('span.pill', {}, t)))
    const d = hub.diagnostics
    const states = Object.entries(d.jobsByState).map(([k, v]) => `${k}: ${v}`).join(' · ') || 'sin impresiones'
    const errors = d.topErrors.map((e) => `${P.explain(e.code)} (${e.count})`).join(' · ')
    const st = cfg.printer ? h('span.pill.ok', {}, STATE[dev.state]) : h('span.pill.warn', {}, STATE[dev.state])
    const main = F.card('Impresora de tickets', lst?.supported === false ? 'Este equipo no permite imprimir desde la caja.' : 'Con esta se imprimen las ventas, las devoluciones y los cortes.',
      el('div', { className: 'row' }, field('Impresora', sel), paperRow, profileRow, field('Cuándo imprimir', mode, { name: 'Modo' })),
      F.more('Opciones avanzadas', el('div', { className: 'row' }, field('Nombre corto', alias, { hint: 'Opcional. Así la verás en esta caja.' }), field('Forma de imprimir', adapter, { name: 'Método', hint: 'Cámbiala solo si los tickets salen mal.' }), field('Letras por renglón', cols, { name: 'Columnas' }), field('Margen en milímetros', margin, { name: 'Margen mm' })),
        h('div', {}, h('p.sub', {}, 'Lo que puede hacer con esta configuración:'), caps), h('p.sub', {}, `Trabajos: ${states}${errors ? ` · errores frecuentes: ${errors}` : ''}`)),
      el('div', { className: 'acts' }, btn('Ver impresiones (F11)', () => $('tillJobs').click(), true), test, save), confirm)
    main.querySelector('.panel-head').append(h('div.row', {}, st, h('span.sub', {}, LEVEL[dev.testLevel])))
    f.append(main)
    // R08: mandatory printing policy in force on this register. A central policy (signed in the grant) is read-only here.
    const pol = (await call(() => doc('printPolicy')))?.policy
    if (pol) {
      const locked = pol.source === 'CENTRAL'
      const flag = (k, t) => { const i = el('input', { type: 'checkbox', checked: !!pol.mandatory[k], disabled: locked }); return [i, field(t, i)] }
      const [fSale, wSale] = flag('SALE', 'Ventas'), [fCancel, wCancel] = flag('CANCELLATION', 'Cancelaciones'), [fRefund, wRefund] = flag('REFUND', 'Devoluciones')
      const copies = el('input', { type: 'number', min: 1, max: 5, value: pol.copies, disabled: locked })
      const printerSel = (cur, none) => { const x = el('select', { disabled: locked }); x.append(el('option', { value: '', textContent: none })); for (const p of found) x.append(el('option', { value: p.name, textContent: p.name, selected: p.name === cur })); return x }
      const primary = printerSel(pol.primaryPrinter, 'La impresora configurada'), fallback = printerSel(pol.fallbackPrinter, 'Sin alternativa')
      const savePol = btn('Guardar', async () => {
        const r = await call(() => doc('printPolicySet', { version: pol.version, copies: Number(copies.value), mandatory: { SALE: fSale.checked, CANCELLATION: fCancel.checked, REFUND: fRefund.checked }, primaryPrinter: primary.value || null, fallbackPrinter: fallback.value || null }), 'Política guardada')
        if (r) open()
      })
      savePol.disabled = locked
      f.append(F.card('Impresión obligatoria', locked ? 'Lo decide tu empresa desde Runly; aquí solo se consulta.' : 'Marca los comprobantes que siempre deben salir en papel. Cuenta desde que lo activas.',
        el('div', { className: 'row checks' }, wSale, wCancel, wRefund),
        F.more('Copias e impresora de respaldo', el('div', { className: 'row' }, field('Ejemplares', copies), field('Impresora principal', primary), field('Impresora alternativa', fallback, { hint: 'Se usa solo cuando la principal falla.' }))),
        ...(locked ? [] : [el('div', { className: 'acts' }, savePol)])))
    }
    return f
  }
  async function open() {
    if ($('app').dataset.tool !== 'tillPrinter' && !sheet.open('tillPrinter')) return
    const live = sheet.live(), box = el('div', { id: 'devicesHub' })
    $('tillform').replaceChildren(box)
    await window.runlyHub.mount(box, live)
  }
  $('tillPrinter').onclick = open
  window.runlyDevices = { open, panel }
})()
