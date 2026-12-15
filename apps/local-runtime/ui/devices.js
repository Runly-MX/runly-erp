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
    'INVALID_ARG:profile': 'Elige un perfil de impresora', 'INVALID_ARG:adapter': 'Metodo de impresion no valido', 'INVALID_ARG:columns': 'Las columnas no caben en el perfil elegido',
    'INVALID_ARG:alias': 'El nombre corto es demasiado largo o tiene caracteres no permitidos', PROFILE_UNKNOWN: 'El perfil de la impresora ya no existe: eligelo de nuevo',
    ESCPOS_LOGO: 'El logotipo no se pudo preparar para la impresora', ESCPOS_TOO_LARGE: 'El documento es demasiado grande para enviarlo', ESCPOS_TOO_MANY_ELEMENTS: 'El documento es demasiado largo para enviarlo',
    ESCPOS_QR_SIZE: 'El codigo QR es demasiado grande', ESCPOS_BARCODE_DATA: 'El codigo de barras tiene datos no validos', RAW_WRITE_FAILED: 'Windows no pudo escribir en la impresora', RAW_PAYLOAD_SIZE: 'El documento es demasiado grande para enviarlo',
    SPOOLER_TIMEOUT: 'Windows no respondio a tiempo: revisa si salio el papel',
  })
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e }
  const btn = (text, onclick, secondary = false) => el('button', { type: 'button', textContent: text, onclick, className: secondary ? 'secondary' : '' })
  const field = (label, control) => { control.setAttribute('aria-label', label); return el('label', { className: 'sub' }, `${label} `, control) }
  async function call(fn, okMsg) {
    try { const r = await fn(); if (r?.ok === false && r.reason) { P.say(P.explain(r), 'bad'); return null } if (okMsg) P.say(okMsg, 'ok'); return r }
    catch (e) { P.say(P.explain(e), 'bad'); return null }
  }
  const CAP = [['text', 'Texto'], ['bold', 'Negritas'], ['accents', 'Acentos y enie'], ['raster', 'Logotipo (imagen)'], ['qr', 'Codigo QR'], ['barcode', 'Codigo de barras'], ['cut', 'Corte de papel'], ['drawer', 'Cajon de dinero'], ['status', 'Estado fisico de la impresora']]
  const LEVEL = { NONE: 'Sin prueba en esta impresora', SENT: 'Prueba enviada a Windows; falta confirmar el papel', OPERATOR_CONFIRMED: 'Prueba confirmada por una persona en esta impresora', FAILED_OR_UNKNOWN: 'La ultima prueba fallo o quedo sin resultado', PENDING: 'Prueba en curso' }
  const STATE = { CONFIGURED: 'Configurada', UNCONFIGURED: 'Sin configurar' }

  async function open() {
    const [hub, lst] = await Promise.all([call(() => doc('devices')), call(() => printCmd('printers'))])
    if (!hub) return
    const dev = hub.devices[0] ?? hub.unconfigured
    const cfg = dev.config
    const f = $('tillform'); f.textContent = ''
    const sel = el('select')
    sel.append(el('option', { value: '', textContent: 'Sin impresora' }))
    const found = lst?.printers ?? []
    for (const p of found) sel.append(el('option', { value: p.name, textContent: `${p.name}${p.default ? ' (predeterminada de Windows)' : ''}${p.needsDialog ? ' - pide archivo, no apta para tickets' : p.virtual ? ' - virtual, no es de tickets' : ''}${p.problem ? ` - ${P.explain(p.problem)}` : ''}`, selected: p.name === cfg.printer, disabled: p.needsDialog }))
    if (cfg.printer && !found.some((p) => p.name === cfg.printer)) sel.append(el('option', { value: cfg.printer, textContent: `${cfg.printer} (no encontrada en Windows)`, selected: true }))
    const alias = el('input', { value: cfg.alias ?? '', maxLength: 60, placeholder: 'Nombre corto (opcional)' })
    const adapter = el('select')
    for (const [v, t] of [['WINDOWS_GDI', 'Controlador de Windows (Windows dibuja el comprobante)'], ['ESCPOS_RAW', 'ESC/POS directo (bytes por el administrador de impresion)']]) adapter.append(el('option', { value: v, textContent: t, selected: cfg.adapter === v }))
    const profile = el('select')
    for (const p of hub.profiles) profile.append(el('option', { value: p.id, textContent: p.label, selected: p.id === cfg.profile }))
    const paper = el('select')
    for (const v of [58, 80]) paper.append(el('option', { value: v, textContent: `${v} mm`, selected: cfg.paper === v }))
    const cols = el('input', { type: 'number', min: 24, max: 64, value: cfg.columns, style: 'width:90px' })
    const margin = el('input', { type: 'number', min: 0, max: 10, value: cfg.marginMm, style: 'width:80px' })
    const mode = el('select')
    for (const [v, t] of [['AUTO', 'Automatico al cobrar'], ['ASK', 'Preguntar al cobrar'], ['MANUAL', 'Solo a peticion'], ['OFF', 'No imprimir']]) mode.append(el('option', { value: v, textContent: t, selected: cfg.mode === v }))
    const profileRow = field('Perfil', profile), paperRow = field('Papel', paper)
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
    const confirm = el('div', { className: 'row' })
    const test = btn('Imprimir prueba', async () => {
      confirm.textContent = ''
      const st = el('span'); confirm.append(st)
      const r = await window.runlyDocs.printDoc('TEST', null, st)
      const jobId = r?.job?.jobId
      if (!jobId || r?.error) return
      confirm.append(el('span', { className: 'sub', textContent: 'Salio el papel con la prueba legible?' }),
        btn('Si, salio', async () => { if (await call(() => doc('resolve', { jobId, outcome: 'PRINTED' }), 'Prueba confirmada')) open() }),
        btn('No salio', async () => { if (await call(() => doc('resolve', { jobId, outcome: 'NOT_PRINTED' }))) open() }, true))
    }, true)
    const caps = el('ul', { className: 'sub' })
    for (const [k, t] of CAP) caps.append(el('li', { textContent: `${t}: ${dev.capabilities[k] ? 'disponible segun el perfil' : 'no disponible'}` }))
    const d = hub.diagnostics
    const states = Object.entries(d.jobsByState).map(([k, v]) => `${k}: ${v}`).join(' · ') || 'sin impresiones'
    const errors = d.topErrors.map((e) => `${P.explain(e.code)} (${e.count})`).join(' · ')
    const certified = dev.physicallyCertified ? 'certificada' : 'no certificada fisicamente'
    f.append(el('h3', { textContent: 'Dispositivos' }),
      el('div', { className: 'sub', textContent: lst?.supported === false ? 'Impresion local no disponible en esta plataforma.' : 'Los dispositivos se manejan desde esta aplicacion, sin internet. "Enviado" nunca significa "impreso".' }),
      el('div', { className: 'row' }, el('strong', { textContent: 'Impresora de comprobantes' }), el('span', { className: `pill ${cfg.printer ? 'ok' : 'warn'}`, textContent: STATE[dev.state] }),
        el('span', { className: 'sub', textContent: `${dev.compatibility === 'BY_PROFILE' ? 'Compatible segun el perfil declarado' : 'Dibujada por el controlador de Windows'} · ${certified}` })),
      el('div', { className: 'sub', textContent: LEVEL[dev.testLevel] }),
      el('div', { className: 'row' }, field('Impresora', sel), field('Nombre corto', alias)),
      el('div', { className: 'row' }, field('Metodo', adapter), profileRow, paperRow, field('Columnas', cols), field('Margen mm', margin), field('Modo', mode)),
      el('div', { className: 'row' }, save, test, btn('Ver impresiones (F11)', () => $('tillJobs').click(), true), btn('Cerrar', () => { f.textContent = '' }, true)), confirm,
      el('div', { className: 'sub', textContent: 'Capacidades de esta impresora:' }), caps,
      el('div', { className: 'sub', textContent: `Diagnostico: ${states}${errors ? ` · errores frecuentes: ${errors}` : ''}` }),
      el('div', { className: 'sub', textContent: `Aun no disponibles: ${hub.notImplemented.map((x) => ({ cash_drawer: 'cajon de dinero', scanner: 'lector configurable', scale: 'bascula', customer_display: 'pantalla de cliente', label_printer: 'etiquetas' })[x] ?? x).join(', ')}.` }))
    // R08: mandatory printing policy in force on this register. A central policy (signed in the grant) is read-only here.
    const pol = (await call(() => doc('printPolicy')))?.policy
    if (pol) {
      const locked = pol.source === 'CENTRAL'
      const flag = (k, t) => { const i = el('input', { type: 'checkbox', checked: !!pol.mandatory[k], disabled: locked }); return [i, el('label', { className: 'row' }, i, el('span', { textContent: t }))] }
      const [fSale, wSale] = flag('SALE', 'Ventas'), [fCancel, wCancel] = flag('CANCELLATION', 'Cancelaciones'), [fRefund, wRefund] = flag('REFUND', 'Devoluciones')
      const copies = el('input', { type: 'number', min: 1, max: 5, value: pol.copies, style: 'width:70px', disabled: locked })
      const printerSel = (cur, none) => { const x = el('select', { disabled: locked }); x.append(el('option', { value: '', textContent: none })); for (const p of found) x.append(el('option', { value: p.name, textContent: p.name, selected: p.name === cur })); return x }
      const primary = printerSel(pol.primaryPrinter, 'La impresora configurada'), fallback = printerSel(pol.fallbackPrinter, 'Sin alternativa')
      const savePol = btn('Guardar politica', async () => {
        const r = await call(() => doc('printPolicySet', { version: pol.version, copies: Number(copies.value), mandatory: { SALE: fSale.checked, CANCELLATION: fCancel.checked, REFUND: fRefund.checked }, primaryPrinter: primary.value || null, fallbackPrinter: fallback.value || null }), 'Politica guardada')
        if (r) open()
      })
      savePol.disabled = locked
      f.append(el('h3', { textContent: 'Impresion obligatoria' }),
        el('div', { className: 'sub', textContent: locked ? `Politica de la instancia (version ${pol.version}): solo se cambia desde la administracion central; sin conexion se conserva.` : pol.version ? `Politica local (version ${pol.version}).` : 'Sin politica: la impresion sigue el modo de la impresora. La impresora alternativa solo se usa tras un fallo confirmado, nunca tras un resultado incierto.' }),
        el('div', { className: 'row' }, wSale, wCancel, wRefund, field('Ejemplares', copies)),
        el('div', { className: 'row' }, field('Impresora principal', primary), field('Impresora alternativa', fallback), savePol))
    }
    const hubBox = el('div', { className: 'panel', id: 'devicesHub' }); f.append(hubBox)
    window.runlyHub?.mount(hubBox)
    sel.focus()
  }
  $('tillPrinter').onclick = open
  window.runlyDevices = { open }
})()
