// Device Hub (F04-B): several printers per terminal, purposes with a MANUAL alternate, one cash drawer, jobs/incidents and a
// sanitized diagnostic. Rust validates and decides everything; this file only shows what it returned. Nothing here claims a
// physical result: "alcanzable" = a TCP connection opened, "enviado" = bytes handed to the transport, and only a person who
// saw the paper (or the drawer open) confirms. BLE is not offered.
(() => {
  const { when: fmtWhen } = window.RunlyPosUI
  const P = window.runlyPos
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
  const doc = (action, args = {}) => invoke('pos_doc', { action, args })
  const printCmd = (action, args = {}) => invoke('pos_print', { action, args })
  Object.assign(P.ERR, {
    DEST_NOT_PRIVATE: 'Esa dirección no es de la red local: solo se permiten impresoras en la red privada', DEST_LOOPBACK: 'Esa dirección apunta a este mismo equipo', DEST_NOT_ALLOWED: 'Dirección no permitida para impresoras',
    DEST_PORT_NOT_ALLOWED: 'Puerto no permitido: usa uno entre 9100 y 9109', DEST_UNRESOLVED: 'No se pudo resolver el nombre de la impresora', DEST_HOST_INVALID: 'El nombre o la dirección no son válidos',
    TCP_CONNECT_TIMEOUT: 'La impresora no respondió a tiempo: revisa que esté encendida y en la misma red', TCP_CONNECT_REFUSED: 'La impresora rechazó la conexión: revisa el puerto', TCP_CONNECT_FAILED: 'No se pudo conectar con la impresora',
    TCP_WRITE_FAILED: 'No se pudo enviar el documento a la impresora', TCP_WRITE_PARTIAL: 'La conexión se perdió a media impresión: puede haber salido papel incompleto', TCP_WRITE_TIMEOUT: 'La impresora no confirmó la recepción: revisa si salió el papel',
    BT_PORT_NOT_AVAILABLE: 'Ese puerto Bluetooth no está disponible en este equipo', BT_WRITE_PARTIAL: 'El enlace Bluetooth se cortó a media impresión', BT_WRITE_TIMEOUT: 'El enlace Bluetooth no respondió', BT_LINK_LOST_AFTER_WRITE: 'Se perdió el enlace Bluetooth después de enviar: revisa el papel',
    DEVICE_NOT_AVAILABLE: 'El dispositivo ya no está disponible', DEVICE_NOT_FOUND: 'No se encontró el dispositivo', VERSION_CONFLICT: 'Otro cambio se guardo antes: abre de nuevo la pantalla', TOO_MANY_DEVICES: 'Se alcanzó el máximo de impresoras por caja',
    ALTERNATE_SAME: 'La alterna debe ser distinta de la principal', ALTERNATE_NEEDS_MAIN: 'Elige primero la impresora principal', NO_ALTERNATE: 'Este tipo de documento no tiene impresora alterna', RESOLVE_FIRST: 'Primero confirma si salió el papel: no se reenvia lo que pudo imprimirse',
    DRAWER_NEEDS_ESCPOS_PRINTER: 'El cajón necesita una impresora ESC/POS (no el controlador de Windows)', DRAWER_PARENT: 'Elige la impresora a la que está conectado el cajón', DRAWER_ALREADY: 'Esta caja ya tiene un cajón configurado', DRAWER_NOT_CONFIGURED: 'No hay cajón configurado',
    DRAWER_MANUAL_DISABLED: 'La apertura manual esta desactivada', SUPERVISOR_REQUIRED: 'Se necesita la autorización de un supervisor', REASON_REQUIRED: 'Escribe el motivo (3 a 120 caracteres)', NO_OPEN_SESSION: 'Abre la caja antes de abrir el cajón',
    ACTION_EXPIRED: 'La apertura automática ya no es vigente y no se envió', ACTION_NOT_DISPATCHABLE: 'Esta apertura ya no se puede enviar', JOB_NOT_REASSIGNABLE: 'Este trabajo ya no se puede mover a otra impresora', REQUEST_ID_REUSED: 'La solicitud ya se uso',
    'INVALID_ARG:host': 'Escribe la dirección o el nombre de la impresora', 'INVALID_ARG:name': 'Escribe un nombre (hasta 60 caracteres)', 'INVALID_ARG:transport': 'Elige como se conecta la impresora', 'INVALID_ARG:target': 'Elige el puerto o la impresora',
    'INVALID_ARG:timeout': 'Los tiempos de espera no son válidos', 'INVALID_ARG:openOn': 'Política de apertura no válida', 'INVALID_ARG:drawerPin': 'El conector del cajón no es válido',
  })
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e }
  const btn = (text, onclick, secondary = true) => el('button', { type: 'button', textContent: text, onclick, className: secondary ? 'secondary' : '' })
  const F = window.runlyForms, { h, icon } = window.RunlyPosUI, field = F.labeled
  const pill = (t, kind = '') => el('span', { className: `pill ${kind}`, textContent: t })
  async function call(fn, okMsg) {
    try { const r = await fn(); if (r?.ok === false && r.reason) { P.say(P.explain(r), 'bad'); return null } if (okMsg) P.say(okMsg, 'ok'); return r }
    catch (e) { P.say(P.explain(e), 'bad'); return null }
  }
  const TRANSPORT = { WINDOWS_GDI: 'Windows (controlador)', WINDOWS_RAW: 'Windows (ESC/POS directo)', TCP: 'Red local (Ethernet / Wi-Fi)', BLUETOOTH_COM: 'Bluetooth Classic (puerto COM)' }
  const PURPOSE = { SALE: 'Ventas', REFUND: 'Devoluciones', CASH_CLOSE: 'Cortes de caja' }
  const ACTION = { QUEUED: 'En espera', SENDING: 'Enviando', DELIVERED: 'Comando enviado (sin confirmar)', CONFIRMED: 'Confirmado por una persona', FAILED: 'No se envió', UNKNOWN: 'Resultado desconocido', CANCELLED: 'Cancelada' }
  const JOB = { QUEUED: 'En espera', SENDING: 'Enviando', SUBMITTED: 'Enviado (falta confirmar papel)', FAILED: 'No se envió', UNKNOWN: 'Resultado desconocido', CANCELLED: 'Cancelada', PRINTED_CONFIRMED: 'Papel confirmado por una persona' }
  const tone = (s) => (['PRINTED_CONFIRMED', 'CONFIRMED'].includes(s) ? 'ok' : ['FAILED', 'UNKNOWN'].includes(s) ? 'bad' : ['SUBMITTED', 'DELIVERED', 'QUEUED', 'SENDING'].includes(s) ? 'warn' : '')
  const last = { probe: {} }
  // F04-E: evidence ladder per device from Rust (device_evidence.rs). Each fact is its own chip; only a person's
  // confirmation is green, and "certificado fisicamente" never appears because no model is certified.
  let evidenceById = {}
  const ago = (ms) => (ms == null ? 'sin comprobación registrada' : ms < 60000 ? 'hace menos de un minuto' : ms < 3600000 ? `hace ${Math.round(ms / 60000)} min` : ms < 86400000 ? `hace ${Math.round(ms / 3600000)} h` : `hace ${Math.round(ms / 86400000)} d`)
  function evidenceRow(ev) {
    if (!ev) return el('span')
    const chips = [pill('Configurado')]
    chips.push(ev.detected === true ? pill('Detectado por Windows') : ev.detected === false ? pill('No detectado ahora', 'bad') : pill('Sin detección automática'))
    if (ev.reachable) chips.push(pill('Accesible'))
    if (ev.simulated) chips.push(pill('Simulado (laboratorio)', 'warn'))
    if (ev.sent) chips.push(pill('Trabajo enviado', 'warn'))
    if (ev.pending) chips.push(pill(`${ev.pending} en espera`, 'warn'))
    if (ev.unknown) chips.push(pill(`${ev.unknown} con resultado desconocido`, 'bad'))
    if (ev.confirmedByPerson) chips.push(pill('Confirmado por una persona', 'ok'))
    chips.push(pill('Sin certificación física'))
    const box = F.more('Qué se ha comprobado', el('div', { className: 'row' }, ...chips),
      el('div', { className: 'sub', textContent: `Última comprobación: ${ago(ev.lastCheckAgeMs)}${ev.restrictions?.length ? ` · ${ev.restrictions.join(' · ')}` : ''}` }))
    box.setAttribute('aria-label', 'Nivel de evidencia')
    return box
  }
  const evidence = (deviceId) => evidenceRow(evidenceById[deviceId]?.evidence)
  let hub // container
  let tab = 'printers'

  const supervisor = (into, capability) => F.supervisor(capability, { into })

  // ---- data -----------------------------------------------------------------------------------------------------
  async function load() {
    const [reg, jobs, win, ports] = await Promise.all([call(() => doc('deviceRegistry')), call(() => doc('jobs', { limit: 40 })), call(() => printCmd('printers')), call(() => printCmd('ports'))])
    return reg ? { reg, jobs: jobs?.jobs ?? [], win: win?.printers ?? [], ports: ports?.ports ?? [], direct: win?.supported === false } : null
  }
  const testLevel = (d, jobs) => {
    const j = jobs.find((x) => x.docKind === 'TEST' && x.deviceId === d.deviceId)
    if (!j) return 'Sin prueba en esta impresora'
    return { PRINTED_CONFIRMED: 'Prueba confirmada por una persona', SUBMITTED: 'Prueba enviada: falta confirmar el papel', UNKNOWN: 'La última prueba quedó sin resultado', FAILED: 'La última prueba falló' }[j.state] ?? 'Prueba en curso'
  }

  // ---- printers -------------------------------------------------------------------------------------------------
  async function printTest(deviceId, box, enqueue = () => doc('enqueue', { kind: 'TEST', origin: 'TEST', deviceId })) {
    const q = await call(enqueue); if (!q) return
    const st = el('span'); box.append(st)
    const r = await window.runlyDocs.dispatch(q.jobId, st)
    if (r?.error) return
    const row = el('div', { className: 'row' }, el('span', { className: 'sub', textContent: 'Salió el papel con la prueba legible? (enviado no significa impreso)' }),
      btn('Sí, salió', async () => { if (await call(() => doc('resolve', { jobId: q.jobId, outcome: 'PRINTED' }), 'Prueba confirmada')) render() }),
      btn('No salió', async () => { if (await call(() => doc('resolve', { jobId: q.jobId, outcome: 'NOT_PRINTED' }))) render() }))
    box.append(row)
  }

  function wizard(data, edit) {
    const box = el('div', { className: 'panel' })
    const method = el('select'); for (const [v, t] of [['WINDOWS', 'Impresora instalada en Windows'], ['TCP', 'Red local: Ethernet o Wi-Fi (dirección IP)'], ['BLUETOOTH_COM', data.direct ? 'Bluetooth (ya vinculada en este equipo)' : 'Bluetooth Classic (emparejada en Windows)']].filter(([v]) => !data.direct || v !== 'WINDOWS')) method.append(el('option', { value: v, textContent: t, selected: edit && (edit.transport.startsWith('WINDOWS') ? 'WINDOWS' : edit.transport) === v }))
    const name = el('input', { value: edit?.name ?? '', maxLength: 60, placeholder: 'Nombre (ej. Cocina)' })
    const profile = el('select'); for (const p of window.__profiles ?? []) profile.append(el('option', { value: p.id, textContent: p.label, selected: edit?.profile === p.id }))
    // Nothing is preselected: without this option the browser would pick the first enabled printer (often a virtual one).
    const win = el('select'); win.append(el('option', { value: '', textContent: 'Elige una impresora', selected: !edit?.target }))
    for (const p of data.win) win.append(el('option', { value: p.name, textContent: `${p.name}${p.needsDialog ? ' - pide archivo, no apta' : p.virtual ? ' - virtual, no es de tickets' : ''}`, disabled: p.needsDialog, selected: edit?.target === p.name }))
    const winMode = el('select'); for (const [v, t] of [['WINDOWS_GDI', 'Controlador de Windows'], ['WINDOWS_RAW', 'ESC/POS directo']]) winMode.append(el('option', { value: v, textContent: t, selected: edit?.transport === v }))
    const paper = el('select'); for (const v of [58, 80]) paper.append(el('option', { value: v, textContent: `${v} mm`, selected: (edit?.paper ?? 80) === v }))
    const host = el('input', { value: edit?.host ?? '', placeholder: 'IP privada de la impresora', maxLength: 253 }), port = el('input', { type: 'number', value: edit?.port ?? 9100, min: 9100, max: 9109 })
    const com = el('select'); for (const p of data.ports.filter((x) => x.bluetooth)) com.append(el('option', { value: p.name, textContent: `${p.label ?? p.name}${p.simulated ? ' (simulado de laboratorio)' : ''}`, selected: edit?.target === p.name }))
    const probeOut = el('div', { className: 'sub' })
    const rows = { WINDOWS: el('div', { className: 'row' }, field('Impresora de Windows', win), field('Método', winMode)), TCP: el('div', { className: 'row' }, field('Dirección o nombre', host), field('Puerto', port),
      btn('Comprobar acceso', async () => { const r = await call(() => printCmd('probe', { host: host.value.trim(), port: Number(port.value) })); if (!r) return; last.probe[host.value.trim()] = new Date(); probeOut.textContent = r.reachable ? 'Alcanzable: la conexión abrió. Esto no prueba que imprima: envía la prueba y confirma el papel.' : `No alcanzable: ${P.explain(r.code)}` }), probeOut),
    BLUETOOTH_COM: el('div', {}, data.ports.some((x) => x.bluetooth) ? el('div', { className: 'row' }, field(data.direct ? 'Impresora vinculada' : 'Puerto COM Bluetooth', com)) : el('div', { className: 'sub', textContent: data.direct ? 'No hay impresoras Bluetooth vinculadas en este equipo.' : 'No hay puertos COM Bluetooth en este equipo.' }),
      el('div', { className: 'sub', textContent: data.direct ? 'Vincúlala primero en los ajustes de Bluetooth. Las de Bluetooth de bajo consumo (BLE) no funcionan.' : 'La impresora debe estar emparejada en Windows y tener un puerto COM (Bluetooth Classic). Bluetooth de bajo consumo (BLE) no está disponible.' })) }
    const profileRow = field('Perfil ESC/POS', profile)
    const sync = () => { for (const [k, r] of Object.entries(rows)) r.hidden = k !== method.value; profileRow.hidden = method.value === 'WINDOWS' && winMode.value === 'WINDOWS_GDI'; paper.parentElement.hidden = !profileRow.hidden }
    method.onchange = sync; winMode.onchange = sync
    const save = btn('Guardar impresora', async () => {
      const m = method.value, transport = m === 'WINDOWS' ? winMode.value : m
      const a = { kind: 'PRINTER', name: name.value.trim(), transport, profile: profileRow.hidden ? undefined : profile.value, paper: profileRow.hidden ? Number(paper.value) : undefined, deviceId: edit?.deviceId, version: edit?.version,
        target: m === 'WINDOWS' ? win.value : m === 'BLUETOOTH_COM' ? com.value : undefined, host: m === 'TCP' ? host.value.trim() : undefined, port: m === 'TCP' ? Number(port.value) : undefined }
      const r = await call(() => printCmd('deviceSave', a), 'Impresora guardada'); if (r) render(r.device?.deviceId)
    }, false)
    box.append(el('strong', { textContent: edit ? 'Editar impresora' : 'Agregar impresora' }), el('div', { className: 'row' }, field('Cómo se conecta', method), field('Nombre', name)), rows.WINDOWS, rows.TCP, rows.BLUETOOTH_COM, el('div', { className: 'row' }, profileRow, field('Papel', paper)),
      el('div', { className: 'row' }, save, btn('Cancelar', () => render())))
    sync(); return box
  }

  function printersTab(data) {
    const out = el('div')
    const ul = el('ul')
    for (const d of data.reg.devices.filter((x) => x.kind === 'PRINTER')) {
      const uses = data.reg.roles.filter((r) => r.deviceId === d.deviceId).map((r) => PURPOSE[r.purpose]).concat(data.reg.roles.filter((r) => r.alternateDeviceId === d.deviceId).map((r) => `alterna de ${PURPOSE[r.purpose].toLowerCase()}`))
      const caps = d.profileInfo?.capabilities ? Object.entries({ cut: 'corte', qr: 'QR', barcode: 'código de barras', raster: 'logotipo', drawer: 'cajón' }).filter(([k]) => d.profileInfo.capabilities[k]).map(([, t]) => t).join(', ') : 'texto (dibujado por Windows)'
      const when = last.probe[d.host] ? ` · acceso comprobado ${last.probe[d.host].toLocaleTimeString('es-MX')}` : ''
      const li = el('li', {}, el('div', { className: 'row' }, el('strong', { textContent: d.name }), pill(TRANSPORT[d.transport] ?? d.transport), pill('Compatible según perfil, no certificada', 'warn')),
        el('div', { className: 'sub', textContent: `${d.profileInfo?.label ?? 'Sin perfil'} · ${d.paper} mm · ${d.columns} col · ${caps} · finalidad: ${uses.join(', ') || 'ninguna'}` }),
        el('div', { className: 'sub', textContent: `${testLevel(d, data.jobs)}${when}` }), evidence(d.deviceId))
      const box = el('div'); li.append(el('div', { className: 'row' }, btn('Imprimir prueba', () => printTest(d.deviceId, box)),
        ...(d.transport === 'TCP' ? [btn('Comprobar acceso', async () => { const r = await call(() => printCmd('probe', { host: d.host, port: d.port })); if (r) { last.probe[d.host] = new Date(); P.say(r.reachable ? 'Alcanzable (solo conexión; no prueba papel)' : `No alcanzable: ${P.explain(r.code)}`, r.reachable ? 'ok' : 'bad'); render() } })] : []),
        btn('Editar', () => { hub.querySelector('.hubpanel').replaceChildren(wizard(data, d)) }), btn('Quitar', async () => { if (await call(() => doc('deviceDisable', { deviceId: d.deviceId, version: d.version }), 'Impresora quitada')) render() })), box)
      ul.append(li)
    }
    if (!ul.children.length) ul.append(el('li', { className: 'sub', textContent: 'Todavía no agregas otra impresora.' }))
    const extra = el('div')
    out.append(F.card('Otras impresoras', 'Agrega una si quieres que las devoluciones o los cortes salgan en otro lugar.', ul, extra, el('div', { className: 'acts' }, btn('Agregar impresora', () => { extra.replaceChildren(wizard(data)); extra.scrollIntoView({ block: 'nearest' }) }))))
    // purposes
    const printers = data.reg.devices.filter((x) => x.kind === 'PRINTER')
    if (!printers.length) return out // nothing to choose between
    const pbox = F.card('Qué impresora usa cada documento', 'La de respaldo la eliges tú, desde Trabajos e incidencias, cuando la principal falle.')
    for (const [purpose, label] of Object.entries(PURPOSE)) {
      const cur = data.reg.roles.find((r) => r.purpose === purpose)
      const main = el('select'), alt = el('select')
      main.append(el('option', { value: '', textContent: 'Impresora de la caja', selected: !cur }))
      alt.append(el('option', { value: '', textContent: 'Sin alterna' }))
      for (const p of printers) { main.append(el('option', { value: p.deviceId, textContent: p.name, selected: cur?.deviceId === p.deviceId })); alt.append(el('option', { value: p.deviceId, textContent: p.name, selected: cur?.alternateDeviceId === p.deviceId })) }
      pbox.append(el('div', { className: 'row' }, field(label, main, { name: `${label}: principal` }), field('De respaldo', alt, { name: `${label}: alterna` }),
        btn('Guardar', async () => { if (await call(() => doc('roleSet', { purpose, deviceId: main.value || null, alternateDeviceId: alt.value || null }), 'Finalidad guardada')) render() })))
    }
    out.append(pbox); return out
  }

  // ---- receipt designs (F05-B) ----------------------------------------------------------------------------------
  // Designs this register holds, as the instance or the Edge distributed them; a test prints one over demonstration data
  // (no sale, folio, payment, drawer pulse or stock). Designing happens in the administration, never here.
  const DOC = { SALE: 'Venta', REFUND: 'Devolución', CASH_CLOSE: 'Corte de caja' }
  async function designsTab() {
    const out = el('div'), r = await call(() => doc('templates')); if (!r) return out
        const ul = el('ul')
    for (const [kind, label] of Object.entries(DOC)) {
      const a = r.templates.active[kind]
      const li = el('li', {}, el('div', { className: 'row' }, el('strong', { textContent: label }), a ? pill(`${a.name} · V${a.version}`, 'ok') : pill('Formato estándar de Runly')))
      if (a) { const box = el('div'); li.append(el('div', { className: 'row' }, btn('Imprimir prueba del diseño', () => printTest(null, box, () => doc('templateTest', { sha256: a.sha256 })))), box) }
      ul.append(li)
    }
    const older = r.templates.versions.filter((v) => !Object.values(r.templates.active).some((a) => a?.sha256 === v.sha256))
    out.append(F.card('Diseños de comprobante', 'Se crean en Runly. Aquí ves cuáles usa esta caja y puedes imprimir una prueba con datos de ejemplo.', ul), el('div', { className: 'sub', textContent: older.length ? `Versiones anteriores guardadas para reimprimir: ${older.map((v) => `${v.name} V${v.version}`).join(', ')}` : 'No hay versiones anteriores guardadas.' }))
    return out
  }

  // ---- drawer ---------------------------------------------------------------------------------------------------
  function drawerTab(data) {
    const out = el('div'), d = data.reg.devices.find((x) => x.kind === 'DRAWER')
    const parents = data.reg.devices.filter((x) => x.kind === 'PRINTER' && x.transport !== 'WINDOWS_GDI')
    const parent = el('select'); parent.append(el('option', { value: '', textContent: 'Impresora de la caja (ESC/POS directo)', selected: !d?.parentDeviceId })); for (const p of parents) parent.append(el('option', { value: p.deviceId, textContent: p.name, selected: d?.parentDeviceId === p.deviceId }))
    const name = el('input', { value: d?.name ?? 'Cajón de dinero', maxLength: 60 })
    const pin = el('select'); for (const v of [2, 5]) pin.append(el('option', { value: v, textContent: `Conector ${v}`, selected: (d?.drawerPin ?? 2) === v }))
    const on = el('input', { type: 'number', min: 10, max: 500, value: d?.pulseOnMs ?? 100 }), off = el('input', { type: 'number', min: 10, max: 500, value: d?.pulseOffMs ?? 200 })
    const checks = {}; for (const [k, t] of [['SALE', 'Cobro en efectivo'], ['REFUND', 'Reembolso en efectivo'], ['IN', 'Entrada de efectivo'], ['OUT', 'Retiro de efectivo']]) checks[k] = el('input', { type: 'checkbox', checked: d ? d.openOn.includes(k) : k === 'SALE' })
    const manual = el('input', { type: 'checkbox', checked: d?.manualOpen ?? true }), sup = el('input', { type: 'checkbox', checked: d?.manualNeedsSupervisor ?? true })
    const lab = (t, c) => field(t, c)
    out.append(F.card('Cajón de dinero', 'El cajón se conecta a la impresora de tickets y ella lo abre. La caja sabe que mandó abrirlo, pero no si de verdad se abrió.', ...(d ? [evidence(d.deviceId)] : []),
      el('div', { className: 'row' }, field('Nombre', name), field('Impresora a la que está conectado', parent, { name: 'Impresora asociada' })),
      el('div', { className: 'row checks' }, el('b', { textContent: 'Abrir automáticamente con:' }), ...Object.entries({ SALE: 'Cobro en efectivo', REFUND: 'Reembolso en efectivo', IN: 'Entrada de efectivo', OUT: 'Retiro de efectivo' }).map(([k, t]) => lab(t, checks[k]))),
      el('div', { className: 'row checks' }, lab('Permitir apertura manual', manual), lab('Exigir supervisor en la apertura manual', sup)),
      F.more('Ajustes del pulso', el('div', { className: 'row' }, field('Conector', pin), field('Pulso ms', on), field('Pausa ms', off)), el('p', { className: 'sub', textContent: 'Cámbialos solo si el cajón no abre o abre a medias.' })),
      el('div', { className: 'acts' },
        btn(d ? 'Guardar cajón' : 'Configurar cajón', async () => { const r = await call(() => printCmd('deviceSave', { kind: 'DRAWER', name: name.value.trim(), parentDeviceId: parent.value || undefined, drawerPin: Number(pin.value), pulseOnMs: Number(on.value), pulseOffMs: Number(off.value),
          openOn: Object.entries(checks).filter(([, c]) => c.checked).map(([k]) => k), manualOpen: manual.checked, manualNeedsSupervisor: sup.checked, deviceId: d?.deviceId, version: d?.version }), 'Cajón guardado'); if (r) render() }, false),
        ...(d ? [btn('Quitar cajón', async () => { if (await call(() => doc('deviceDisable', { deviceId: d.deviceId, version: d.version }), 'Cajón quitado')) render() })] : []))))
    if (d?.manualOpen) {
      const box = el('div'), reason = el('input', { placeholder: 'Motivo de la apertura', maxLength: 120 })
      const open = btn('Abrir cajón (manual)', async () => {
        const approver = d.manualNeedsSupervisor ? await supervisor(box, 'cash.movement') : undefined
        if (d.manualNeedsSupervisor && !approver) return
        const r = await call(() => printCmd('drawerOpen', { requestId: crypto.randomUUID(), reason: reason.value.trim(), approver })); if (!r) return
        const s = r.action?.state ?? r.state
        P.say(s === 'DELIVERED' ? 'Comando enviado. El sistema no puede confirmar que el cajón se abrió.' : `Apertura: ${ACTION[s] ?? s}${r.error ? ` (${P.explain(r.error)})` : ''}`, s === 'DELIVERED' ? 'ok' : 'bad'); render()
      }, false)
      out.append(F.card('Abrir el cajón ahora', 'No mueve dinero en el corte. Queda registrado quién lo abrió y por qué.', el('div', { className: 'finder' }, field('Motivo', reason), open), box))
    }
    return out
  }

  // ---- jobs and incidents ---------------------------------------------------------------------------------------
  async function jobsTab(data) {
    const out = el('div'), acts = await call(() => doc('actionsList', { limit: 30 }))
    const alt = (kind) => data.reg.roles.find((r) => ({ SALE: 'SALE', REFUND: 'REFUND', CASH_CLOSE: 'CASH_CLOSE' })[kind] === r.purpose)?.alternateDeviceId
    const ul = el('ul')
    for (const j of data.jobs.slice(0, 30)) {
      const b = []
      if (['QUEUED', 'FAILED'].includes(j.state)) b.push(btn('Enviar', async () => { await window.runlyDocs.dispatch(j.jobId, el('span')); render() }))
      if (['QUEUED', 'FAILED'].includes(j.state) && alt(j.docKind)) b.push(btn('Usar impresora alterna', async () => { if (await call(() => doc('reassign', { jobId: j.jobId }), 'Trabajo movido a la impresora alterna')) render() }))
      const R = (outcome, msg) => async () => { if (await window.runlyDocs.resolveJob(j.jobId, outcome, out, msg)) render() }
      if (['SUBMITTED', 'UNKNOWN'].includes(j.state)) b.push(btn('Sí salió el papel', R('PRINTED', 'Confirmado')), btn('No salió', R('NOT_PRINTED', 'Cerrado sin imprimir: puedes reenviarlo como trabajo nuevo')))
      if (['QUEUED', 'FAILED', 'UNKNOWN'].includes(j.state)) b.push(btn('Cancelar', R('CANCEL', 'Cancelado')))
      if (j.state === 'CANCELLED' && j.error === 'RESOLVED_NOT_PRINTED' && !j.replacedBy) b.push(btn('Reenviar', async () => { await window.runlyDocs.resendJob(j.jobId, el('span')); render() }))
      ul.append(el('li', {}, el('span', { textContent: `${fmtWhen(j.createdAt)} · ${{ SALE: 'Comprobante', REFUND: 'Devolución', CASH_CLOSE: 'Corte', TEST: 'Prueba', LABEL: 'Etiquetas' }[j.docKind] ?? j.docKind}${j.copy ? ' (copia)' : ''} · ${j.printer ?? '-'}${j.error ? ` · ${P.explain(j.error)}` : ''}${j.payloadBytes ? ` · ${j.payloadBytes} bytes` : ''}${j.replacedBy ? ' · Ya reenviado como trabajo nuevo' : ''}` }), pill(JOB[j.state] ?? j.state, tone(j.state)), el('span', { className: 'row' }, ...b)))
    }
    if (!ul.children.length) ul.append(el('li', { className: 'sub', textContent: 'Sin trabajos.' }))
    out.append(F.card('Impresiones', 'Si no sabemos si salió el papel, no se vuelve a imprimir solo: un supervisor lo confirma.', ul))
    const ul2 = el('ul')
    for (const a of acts?.actions ?? []) {
      const b = []
      // Supervisor's own session, or another supervisor's PIN for this one call.
      const A = (outcome) => async () => {
        let r = await doc('actionResolve', { actionId: a.actionId, outcome }).catch((e) => { P.say(P.explain(e), 'bad'); return null })
        if (r?.reason === 'SUPERVISOR_REQUIRED') { const approver = await supervisor(out, 'receipt.read'); r = approver ? await call(() => doc('actionResolve', { actionId: a.actionId, outcome, approver }), 'Registrado') : null }
        else if (r?.ok === false) { P.say(P.explain(r), 'bad'); r = null }
        if (r) render()
      }
      if (['DELIVERED', 'UNKNOWN'].includes(a.state)) b.push(btn('Se abrió', A('OPENED')), btn('No se abrió', A('NOT_OPENED')))
      if (['QUEUED', 'FAILED', 'UNKNOWN'].includes(a.state)) b.push(btn('Cancelar', A('CANCEL')))
      ul2.append(el('li', {}, el('span', { textContent: `${fmtWhen(a.createdAt)} · ${a.origin === 'MANUAL' ? 'Manual' : `Automática (${{ SALE: 'cobro', REFUND: 'reembolso', IN: 'entrada', OUT: 'retiro' }[a.triggerKind] ?? a.triggerKind})`}${a.error ? ` · ${P.explain(a.error)}` : ''}` }), pill(ACTION[a.state] ?? a.state, tone(a.state)), el('span', { className: 'row' }, ...b)))
    }
    if (!ul2.children.length) ul2.append(el('li', { className: 'sub', textContent: 'Sin aperturas.' }))
    out.append(F.card('Aperturas del cajón', 'Si hay duda de si se abrió, lo confirma un supervisor. Nunca se abre dos veces por su cuenta.', ul2)); return out
  }

  const KIND = { PRINTER: 'Impresora', DRAWER: 'Cajón', SCALE: 'Báscula', DISPLAY: 'Pantalla del cliente', LABEL_PRINTER: 'Impresora de etiquetas' }
  async function diagTab() {
    const page = el('div'), out = el('div', { className: 'stack' }), r = await call(() => printCmd('diagnostics')); if (!r) return page
    const q = r.queue
    out.append(el('div', { className: 'sub', textContent: `${r.app?.product ?? 'Runly POS'} ${r.app?.version ?? ''} (${r.app?.build ?? '-'}, esquema local ${r.app?.localSchema ?? '-'}) · ${r.os?.family}/${r.os?.arch} · Windows muestra ${r.systemSeen.windowsPrinters} impresoras, ${r.systemSeen.comPorts} puertos COM y ${r.systemSeen.monitors} monitores` }),
      el('div', { className: 'sub', textContent: `Cola: ${q.jobsPending} trabajos en espera, ${q.jobsUnknown} con resultado desconocido, ${q.jobsFailed} fallidos · aperturas de cajón: ${q.actionsPending} en espera, ${q.actionsUnknown} desconocidas` }),
      el('div', { className: 'sub', textContent: `Adaptadores: ${r.adapters.map((a) => a.id).join(', ')}. Todos verificados solo en software; ningún modelo certificado físicamente.` }))
    const ul = el('ul')
    for (const d of r.devices) {
      const uses = d.purposes.map((p) => `${PURPOSE[p.purpose] ?? p.purpose}${p.role === 'ALTERNATE' ? ' (alterna)' : ''}`)
      ul.append(el('li', {}, el('div', { className: 'row' }, el('strong', { textContent: d.name }), pill(KIND[d.kind] ?? d.kind), pill(TRANSPORT[d.transport] ?? d.transport ?? 'Sin transporte propio')),
        el('div', { className: 'sub', textContent: `Finalidad: ${uses.join(', ') || (d.kind === 'DRAWER' ? `abre en ${(d.openOn ?? []).join(', ') || 'nada'}` : 'ninguna')} · perfil: ${d.profile ?? d.options?.language ?? d.options?.protocol ?? '-'} · capacidades: ${d.evidence.capabilities.join(', ')}` }),
        evidenceRow(d.evidence)))
    }
    if (!ul.children.length) ul.append(el('li', { className: 'sub', textContent: 'No hay dispositivos configurados en esta caja.' }))
    page.append(F.card('Equipos de esta caja', 'Lo que está conectado y lo último que se comprobó.', ul))
    const tp = r.templates?.active ?? {}
    out.append(el('div', { className: 'sub', textContent: `Diseños de comprobante: ${Object.entries(DOC).map(([k, t]) => `${t} ${tp[k] ? `V${tp[k].version}` : 'estándar'}`).join(' · ')} · ${r.templates?.versions ?? 0} versiones guardadas` }))
    if (r.recentErrors.length) out.append(el('div', { className: 'sub', textContent: `Errores recientes: ${r.recentErrors.map((e) => `${P.explain(e.code)} (${e.count})`).join(' · ')}` }))
    out.append(el('div', { className: 'sub', textContent: 'El diagnóstico no abre dispositivos ni envía comandos. El archivo exportado no incluye contenido de comprobantes ni etiquetas, códigos leídos, motivos, claves, PIN, importes, direcciones ni puertos.' }))
    const out2 = el('div', { className: 'sub' })
    page.prepend(F.card('Archivo para soporte', 'Si algo no imprime o no lee, guárdalo y envíalo a quien te ayuda. No incluye ventas, importes, claves ni PIN.',
      el('div', { className: 'acts' }, out2, btn('Exportar diagnóstico', async () => { const e = await call(() => printCmd('diagnosticsExport')); if (e) out2.textContent = `Guardado en: ${e.path}` }, false))))
    page.append(F.more('Datos técnicos', out)); return page
  }

  // ---- shell ----------------------------------------------------------------------------------------------------
  const TABS = [['printers', 'Impresoras', 'printer'], ['drawer', 'Cajón de dinero', 'wallet'], ['scan', 'Lectores', 'scan-barcode'], ['scales', 'Básculas', 'scale'], ['display', 'Pantalla del cliente', 'monitor'], ['labels', 'Etiquetas', 'tag'], ['designs', 'Diseños de comprobante', 'receipt-text'], ['jobs', 'Trabajos e incidencias', 'circle-alert'], ['shell', 'Caja y Windows', 'settings'], ['diag', 'Diagnóstico', 'stethoscope']]
  let quiet = 0 // tabs loading without the permission (two can overlap when the person changes tab quickly)
  const say = P.say
  P.say = (m, cls) => { if (!(quiet && m === P.ERR.CAPABILITY_DENIED)) say(m, cls) }
  let turn = 0 // the last tab chosen wins, however long the previous one takes to answer
  async function render() {
    const mine = ++turn, box = hub, stale = () => mine !== turn || box !== hub || !alive()
    if (!box || stale()) return
    const may = (await doc('manageCheck').catch(() => null))?.ok === true; if (stale()) return
    if (may) return draw(box, stale, may)
    quiet++ // without the permission every loader is refused: one clear note replaces those messages and the empty tabs
    try { await draw(box, stale, may) } finally { quiet-- }
  }
  async function draw(box, stale, may) {
    const data = await load(); if (!data || stale()) return
    if (!window.__profiles) window.__profiles = (await call(() => doc('devices')))?.profiles ?? []
    // Evidence needs printer.manage; an operator without it simply sees no evidence rows (no error message).
    evidenceById = Object.fromEntries(((await printCmd('diagnostics').catch(() => null))?.devices ?? []).map((d) => [d.deviceId, d]))
    const build = { printers: async () => [await window.runlyDevices.panel(), printersTab(data)], drawer: () => drawerTab(data), jobs: () => jobsTab(data), scan: () => window.runlyHubScan.tab(render), scales: () => window.runlyHubScale.tab(render), display: () => window.runlyHubDisplay.tab(render), labels: () => window.runlyHubLabels.tab(render), shell: () => window.runlyHubShell.tab(render), designs: designsTab, diag: diagTab }
    const content = [await build[tab]()].flat(); if (stale()) return
    if (!may) content.unshift(el('div', { className: 'note calm' }, icon('lock-keyhole', 20), el('span', { textContent: 'Solo un supervisor puede cambiar los equipos. Pídele que entre con su PIN en esta caja.' })))
    if (!may && !content.slice(1).some((c) => c.children.length)) content.push(F.card(TABS.find(([k]) => k === tab)[1], 'Un supervisor puede configurarlo y ver su estado aquí.'))
    const go = (k) => { tab = k; render() }
    const tabs = h('div.hubtabs', { attrs: { role: 'tablist', 'aria-label': 'Equipos' } }, TABS.map(([k, t, ic]) => h('button.hubtab', { type: 'button', tabIndex: tab === k ? 0 : -1, attrs: { role: 'tab', 'aria-selected': String(tab === k) }, onclick: () => go(k) }, icon(ic), h('span', {}, t))))
    tabs.onkeydown = (e) => { const n = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (!n) return; e.preventDefault(); const i = TABS.findIndex(([k]) => k === tab); go(TABS[(i + n + TABS.length) % TABS.length][0]); tabs.children[(i + n + TABS.length) % TABS.length].focus() }
    const focused = box.querySelector('.hubtabs')?.contains(document.activeElement)
    for (const c of content) if (!c.classList.contains('note')) c.classList.add('stack')
    box.replaceChildren(tabs, el('div', { className: 'hubpanel' }, ...content))
    const on = tabs.querySelector('[aria-selected=true]'); if (focused) on.focus()
    tabs.scrollLeft = on.offsetLeft - 24
  }
  let alive = () => true
  function mount(container, live = () => true) { hub = container; alive = live; tab = 'printers'; return render() }

  // The drawer pulse is sent AFTER the commercial commit: any confirmed commercial result schedules a flush of the queued intents.
  let timer
  const flush = () => { clearTimeout(timer); timer = setTimeout(async () => {
    try { const r = await printCmd('actionsFlush'); for (const a of r?.actions ?? []) { const s = a.action?.state; if (s && s !== 'DELIVERED') P.say(`Cajón: ${ACTION[s] ?? s}${a.error ? ` (${P.explain(a.error)})` : ''}`, 'bad') } } catch (e) { const m = String(e?.reason ?? e); if (!/NOT_PROVISIONED|NO_OPERATOR|NOT_LOGGED|EXPIRED/.test(m)) P.say(`Cajón: ${P.explain(m)}`, 'bad') }
  }, 30) }
  // Commercial results call watch(): a confirmed one schedules the flush (the invoke bridge itself is never replaced).
  const watch = (p) => { p.then((r) => { if (r?.ok !== false) flush() }, () => {}); return p }
  window.runlyHub = { mount, render, flush, watch, evidence }
})()
