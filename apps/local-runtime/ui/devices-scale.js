// Device Hub (F04-D): "Basculas". One documented protocol (Mettler Toledo MT-SICS) over a serial port (RS-232 or USB virtual
// COM). The page only chooses among the options Rust offers; Rust validates them, opens the port, sends one of four fixed
// commands and returns a structured weight event. A simulated port says so on every reading. Sale by weight is NOT enabled:
// local commerce quantities are whole units today, so a weight is shown, never added to a sale.
(() => {
  const P = window.runlyPos
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
  const doc = (action, args = {}) => invoke('pos_doc', { action, args })
  const printCmd = (action, args = {}) => invoke('pos_print', { action, args })
  Object.assign(P.ERR, {
    SCALE_PORT_NOT_AVAILABLE: 'Ese puerto serie no existe en este equipo', 'INVALID_ARG:protocol': 'Elige un protocolo', 'INVALID_ARG:baud': 'Velocidad no valida para el protocolo', 'INVALID_ARG:dataBits': 'Bits de datos no validos',
    'INVALID_ARG:parity': 'Paridad no valida', 'INVALID_ARG:stopBits': 'Bits de parada no validos', 'INVALID_ARG:timeoutMs': 'El tiempo de espera debe estar entre 200 y 5000 ms', 'INVALID_ARG:unit': 'Elige la unidad de la bascula',
  })
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e }
  const btn = (text, onclick, secondary = true) => el('button', { type: 'button', textContent: text, onclick, className: secondary ? 'secondary' : '' })
  const field = (label, control) => { control.setAttribute('aria-label', label); return el('label', { className: 'sub' }, `${label} `, control) }
  const pill = (t, kind = '') => el('span', { className: `pill ${kind}`, textContent: t })
  const select = (pairs, cur) => { const s = el('select'); for (const [v, t] of pairs) s.append(el('option', { value: v, textContent: t, selected: String(cur) === String(v) })); return s }
  async function call(fn, okMsg) {
    try { const r = await fn(); if (r?.ok === false && r.reason) { P.say(P.explain(r), 'bad'); return null } if (okMsg) P.say(okMsg, 'ok'); return r }
    catch (e) { P.say(P.explain(e), 'bad'); return null }
  }
  const STATUS = { OK: 'Peso valido', ZERO: 'Cero', NEGATIVE: 'Negativo: revisa la tara o el plato', OVERLOAD: 'Sobrecarga: retira peso', UNDERLOAD: 'Por debajo del rango', BUSY: 'La bascula esta ocupada (por ejemplo, tarando)',
    UNIT_MISMATCH: 'La bascula envio otra unidad: no se convierte', UNIT_UNKNOWN: 'Unidad no reconocida', TIMEOUT: 'Sin respuesta de la bascula', DISCONNECTED: 'Bascula desconectada o puerto no disponible', MALFORMED: 'Respuesta no valida: se descarta', DEVICE_ERROR: 'La bascula reporto un error' }
  const TARE = { TARED: 'Tara aplicada por la bascula', BUSY: 'La bascula esta ocupada', REFUSED_BY_SCALE: 'La bascula rechazo la tara', FAILED: 'No se pudo tarar' }

  /** One reading shown with where each value comes from. */
  function reading(ev, raw) {
    const box = el('div', { className: 'panel' })
    const fresh = ev.stale ? pill('Lectura caducada', 'bad') : pill(ev.simulated ? 'Lectura SIMULADA (laboratorio)' : 'Lectura del dispositivo', ev.simulated ? 'warn' : 'ok')
    box.append(el('div', { className: 'row' }, el('strong', { textContent: ev.net != null ? `${ev.net} ${ev.unit}` : '--' }), pill(STATUS[ev.status] ?? ev.status, ev.status === 'OK' ? 'ok' : 'bad'),
      ev.net != null ? pill(ev.stability === 'STABLE' ? 'Estable (lo informa la bascula)' : 'En movimiento (lo informa la bascula)', ev.stability === 'STABLE' ? 'ok' : 'warn') : '', fresh))
    const lines = [`Neto: ${ev.net ?? '--'} ${ev.unit ?? ''} (fuente: bascula)`, `Tara: ${ev.tare ?? 'no informada'}${ev.tare ? ` ${ev.unit} (fuente: bascula)` : ''}`, `Bruto: ${ev.gross ?? '--'}${ev.gross ? ` ${ev.unit} (calculado por Runly: neto + tara)` : ''}`,
      `Unidad configurada: ${ev.expectedUnit} · lectura #${ev.seq} · ${new Date(ev.at).toLocaleTimeString('es-MX')}`, 'Venta por peso no habilitada: el punto de venta solo maneja cantidades enteras. El peso se muestra, no se agrega a una venta.']
    for (const t of lines) box.append(el('div', { className: 'sub', textContent: t }))
    if (raw?.length) box.append(el('div', { className: 'sub', textContent: `Respuesta recibida: ${raw.join(' | ')}` }))
    return box
  }

  function wizard(ports, meta, edit, done) {
    const o = edit?.options ?? {}
    const box = el('div', { className: 'panel' })
    const name = el('input', { value: edit?.name ?? '', maxLength: 60, placeholder: 'Nombre (ej. Bascula mostrador)' })
    const port = el('select'); port.append(el('option', { value: '', textContent: 'Elige un puerto', selected: !edit }))
    for (const p of ports) port.append(el('option', { value: p.name, textContent: `${p.name}${p.simulated ? ' (simulado de laboratorio)' : p.bluetooth ? ' (Bluetooth)' : ''}`, selected: edit?.target === p.name }))
    const protocol = select(meta.protocols.map((p) => [p, p === 'MT_SICS' ? 'Mettler Toledo MT-SICS (nivel 0)' : p]), o.protocol ?? 'MT_SICS')
    const baud = select(meta.bauds.map((b) => [b, `${b} bps`]), o.baud ?? 9600)
    const bits = select([[8, '8'], [7, '7']], o.dataBits ?? 8), parity = select([['N', 'Ninguna'], ['E', 'Par'], ['O', 'Impar']], o.parity ?? 'N'), stop = select([[1, '1'], [2, '2']], o.stopBits ?? 1)
    const timeout = el('input', { type: 'number', min: 200, max: 5000, value: o.timeoutMs ?? 1000, style: 'width:90px' })
    const unit = select(meta.units.map((u) => [u, u]), o.unit ?? 'kg')
    const tare = el('input', { type: 'checkbox', checked: o.readTare ?? true })
    const save = btn('Guardar bascula', async () => {
      const r = await call(() => printCmd('peripheralSave', { kind: 'SCALE', name: name.value.trim(), target: port.value, deviceId: edit?.deviceId, version: edit?.version,
        options: { protocol: protocol.value, baud: Number(baud.value), dataBits: Number(bits.value), parity: parity.value, stopBits: Number(stop.value), timeoutMs: Number(timeout.value), unit: unit.value, readTare: tare.checked } }), 'Bascula guardada')
      if (r) done()
    }, false)
    box.append(el('strong', { textContent: edit ? 'Editar bascula' : 'Agregar bascula' }),
      el('div', { className: 'row' }, field('Nombre', name), field('Puerto serie', port), field('Protocolo', protocol)),
      el('div', { className: 'row' }, field('Velocidad', baud), field('Bits de datos', bits), field('Paridad', parity), field('Bits de parada', stop), field('Espera (ms)', timeout)),
      el('div', { className: 'row' }, field('Unidad configurada en la bascula', unit), field('Leer tara', tare)),
      el('div', { className: 'sub', textContent: 'Solo se envian los comandos de lectura (S, SI), consulta de tara (TA) y tara (T) del protocolo. Ningun otro dato se escribe en el puerto.' }),
      el('div', { className: 'row' }, save, btn('Cancelar', done)))
    return box
  }

  async function tab(render) {
    const out = el('div')
    const [list, meta] = await Promise.all([call(() => printCmd('peripherals')), call(() => printCmd('scalePorts'))])
    if (!list) return out
    const scales = list.devices.filter((d) => d.kind === 'SCALE')
    const area = el('div')
    const reopen = () => render()
    out.append(el('div', { className: 'sub', textContent: 'Basculas por puerto serie o USB (puerto COM virtual). Protocolo disponible: Mettler Toledo MT-SICS. Otras basculas necesitan su propio adaptador documentado.' }))
    for (const d of scales) {
      const res = el('div')
      if (d.last) res.append(reading(d.last))
      const row = el('div', { className: 'row' }, el('strong', { textContent: d.name }), pill(`${d.target}${d.target?.startsWith('LABSCALE') ? ' (simulado)' : ''}`), pill(`${d.options.baud} bps ${d.options.dataBits}${d.options.parity}${d.options.stopBits} · ${d.options.unit}`), pill('Sin certificacion fisica', 'warn'),
        btn('Leer peso', async () => { const r = await call(() => printCmd('scaleTest', { deviceId: d.deviceId })); if (r) res.replaceChildren(reading(r.event, r.raw)) }, false),
        btn('Tarar', async () => { const r = await call(() => printCmd('scaleTare', { deviceId: d.deviceId })); if (r) res.replaceChildren(el('div', { className: 'sub', textContent: `${TARE[r.tare?.status] ?? r.tare?.status}${r.tare?.value ? `: ${r.tare.value} ${r.tare.unit}` : ''}` }), reading(r.event, r.raw)) }),
        btn('Editar', () => area.replaceChildren(wizard(meta?.ports ?? [], meta ?? { protocols: [], bauds: [], units: [] }, d, reopen))),
        btn('Quitar', async () => { if (await call(() => doc('deviceDisable', { deviceId: d.deviceId, version: d.version }), 'Bascula quitada')) render() }))
      out.append(el('div', { className: 'panel' }, row, window.runlyHub.evidence(d.deviceId), res))
    }
    if (!scales.length) out.append(el('div', { className: 'sub', textContent: 'Sin basculas configuradas.' }))
    if (meta) out.append(btn('Agregar bascula', () => area.replaceChildren(wizard(meta.ports, meta, null, reopen)), false))
    out.append(area)
    return out
  }
  window.runlyHubScale = { tab, reading }
})()
