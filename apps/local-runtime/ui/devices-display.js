// Device Hub (F04-D): "Pantalla del cliente". One second window per terminal, on a monitor chosen explicitly here, full screen
// or as a window. Rust decides what it shows (the cart, the charge, the confirmed sale, the welcome view); this tab only
// configures it and opens, closes or tests it.
(() => {
  const P = window.runlyPos
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
  const doc = (action, args = {}) => invoke('pos_doc', { action, args })
  const printCmd = (action, args = {}) => invoke('pos_print', { action, args })
  Object.assign(P.ERR, {
    DISPLAY_NOT_CONFIGURED: 'No hay pantalla del cliente configurada', DISPLAY_MONITOR_MISSING: 'El monitor elegido no esta conectado: la pantalla no se abre en otro monitor', DISPLAY_MONITOR_NOT_AVAILABLE: 'Ese monitor no esta conectado',
    DISPLAY_CLOSED_BY_OPERATOR: 'La pantalla se cerro desde aqui; abrela de nuevo cuando quieras', DISPLAY_OPEN_FAILED: 'No se pudo abrir la pantalla del cliente', 'INVALID_ARG:mode': 'Elige el modo', 'INVALID_ARG:returnAfterMs': 'El regreso a bienvenida debe estar entre 3 y 60 segundos', 'INVALID_ARG:welcomeTitle': 'Escribe un titulo de bienvenida (maximo 60 caracteres)', 'INVALID_ARG:welcomeMessage': 'El mensaje admite hasta 140 caracteres',
  })
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e }
  const btn = (text, onclick, secondary = true) => el('button', { type: 'button', textContent: text, onclick, className: secondary ? 'secondary' : '' })
  const field = (label, control) => { control.setAttribute('aria-label', label); return el('label', { className: 'sub' }, `${label} `, control) }
  const pill = (t, kind = '') => el('span', { className: `pill ${kind}`, textContent: t })
  async function call(fn, okMsg) {
    try { const r = await fn(); if (r?.ok === false && r.reason) { P.say(P.explain(r), 'bad'); return null } if (okMsg) P.say(okMsg, 'ok'); return r }
    catch (e) { P.say(P.explain(e), 'bad'); return null }
  }
  const STATUS = { OPEN: ['Abierta', 'ok'], CLOSED: ['Cerrada', 'warn'], MONITOR_MISSING: ['Monitor desconectado', 'bad'], FAILED: ['Error al abrir', 'bad'] }
  const PHASE = { WELCOME: 'Bienvenida', CART: 'Compra en curso', REVIEW: 'Revision', PENDING: 'Esperando pago', PROCESSING: 'Procesando', CONFIRMED: 'Venta confirmada', TEST: 'Prueba' }

  async function tab(render) {
    const out = el('div')
    const [list, mons, st] = await Promise.all([call(() => printCmd('peripherals')), call(() => printCmd('displayMonitors')), printCmd('displayStatus').catch(() => null)])
    if (!list) return out
    const d = list.devices.find((x) => x.kind === 'DISPLAY')
    const o = d?.options ?? {}
    out.append(el('div', { className: 'sub', textContent: 'Una ventana para el cliente en el monitor que elijas. Muestra la compra, el cobro y la venta confirmada; nunca costos, margenes, PIN ni datos de administracion. Con un solo monitor usa el modo ventana.' }))
    if (d) {
      const s = st?.status ?? {}
      const [label, kind] = STATUS[s.status] ?? [s.status ?? 'Desconocido', 'warn']
      out.append(el('div', { className: 'panel' },
        el('div', { className: 'row' }, el('strong', { textContent: d.target }), pill(label, kind), pill(o.mode === 'FULLSCREEN' ? 'Pantalla completa' : 'Ventana'), s.phase ? pill(`Muestra: ${PHASE[s.phase] ?? s.phase}`) : '', st && st.monitorPresent === false ? pill('Monitor no conectado', 'bad') : '', d.target?.startsWith('LAB-MONITOR-') ? pill('Monitor simulado (laboratorio)', 'warn') : ''),
        window.runlyHub.evidence(d.deviceId),
        el('div', { className: 'row' },
          btn('Abrir', async () => { if (await call(() => printCmd('displayOpen'), 'Pantalla del cliente abierta')) render() }, false),
          btn('Cerrar', async () => { if (await call(() => printCmd('displayClose'), 'Pantalla del cliente cerrada')) render() }),
          btn('Probar', async () => { if (await call(() => printCmd('displayTest'), 'Prueba enviada a la pantalla')) render() }),
          btn('Quitar', async () => { await call(() => printCmd('displayClose')); if (await call(() => doc('deviceDisable', { deviceId: d.deviceId, version: d.version }), 'Pantalla quitada')) render() }))))
    }
    if (!mons) return out
    const monitor = el('select'); monitor.append(el('option', { value: '', textContent: 'Elige un monitor', selected: !d }))
    for (const m of mons.monitors) monitor.append(el('option', { value: m.name, textContent: `${m.name} (${m.width}x${m.height}${m.primary ? ', principal' : ''}${m.simulated ? ', simulado' : ''})`, selected: d?.target === m.name }))
    const mode = el('select'); for (const [v, t] of [['WINDOW', 'Ventana'], ['FULLSCREEN', 'Pantalla completa']]) mode.append(el('option', { value: v, textContent: t, selected: (o.mode ?? 'WINDOW') === v }))
    const title = el('input', { value: o.welcomeTitle ?? 'Bienvenido', maxLength: 60 })
    const message = el('input', { value: o.welcomeMessage ?? '', maxLength: 140, placeholder: 'Mensaje (opcional)' })
    const back = el('input', { type: 'number', min: 3, max: 60, value: Math.round((o.returnAfterMs ?? 8000) / 1000), style: 'width:70px' })
    out.append(el('div', { className: 'panel' }, el('strong', { textContent: d ? 'Configuracion' : 'Configurar pantalla del cliente' }),
      el('div', { className: 'row' }, field('Monitor', monitor), field('Modo', mode)),
      el('div', { className: 'row' }, field('Titulo de bienvenida', title), field('Mensaje', message), field('Volver a bienvenida tras la venta (s)', back)),
      el('div', { className: 'row' }, btn('Guardar pantalla', async () => {
        const r = await call(() => printCmd('peripheralSave', { kind: 'DISPLAY', name: 'Pantalla del cliente', target: monitor.value, deviceId: d?.deviceId, version: d?.version, options: { mode: mode.value, welcomeTitle: title.value, welcomeMessage: message.value, returnAfterMs: Number(back.value) * 1000 } }), 'Pantalla guardada')
        if (r) render()
      }, false))))
    return out
  }
  window.runlyHubDisplay = { tab }
})()
