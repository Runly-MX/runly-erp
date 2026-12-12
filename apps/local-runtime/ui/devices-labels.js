// Device Hub (F04-D): "Etiquetas". Label printers (ZPL or TSPL) over LAN, a Windows printer chosen by the person, or a
// Bluetooth COM port, and the label flow: product or data, template, printer, quantity, preview, send, result.
// Rust validates the document, reads product data from the local catalog, generates the commands and queues ONE job in
// the F04-B persistent queue; sending reuses its "print" action (an uncertain job is never repeated automatically).
(() => {
  const P = window.runlyPos
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
  const doc = (action, args = {}) => invoke('pos_doc', { action, args })
  const printCmd = (action, args = {}) => invoke('pos_print', { action, args })
  Object.assign(P.ERR, {
    LABEL_ITEM_NOT_FOUND: 'No hay un producto activo con ese codigo en el catalogo local', LABEL_ITEM_REQUIRED: 'Esta plantilla necesita el codigo de un producto', LABEL_PRICE_MISSING: 'El producto no tiene precio en el catalogo local', LABEL_BARCODE_MISSING: 'El producto no tiene codigo de barras',
    LABEL_BARCODE_TOO_WIDE: 'El codigo de barras no cabe en esta etiqueta', LABEL_TOO_SMALL: 'La etiqueta es demasiado pequena para esta plantilla', LABEL_QTY_OUT_OF_RANGE: 'La cantidad debe estar entre 1 y 500', LABEL_BARCODE_CHECK_DIGIT: 'El EAN-13 tiene un digito verificador incorrecto',
    PRINTER_NOT_ALLOWED: 'Elige una impresora de Windows real (no OneNote, PDF, XPS ni Fax)', SUPERVISOR_REQUIRED: 'Mas de 50 etiquetas en una solicitud requieren un supervisor', 'INVALID_ARG:language': 'Elige el lenguaje de la impresora (ZPL o TSPL)',
  })
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e }
  const btn = (text, onclick, secondary = true) => el('button', { type: 'button', textContent: text, onclick, className: secondary ? 'secondary' : '' })
  const field = (label, control) => { control.setAttribute('aria-label', label); return el('label', { className: 'sub' }, `${label} `, control) }
  const pill = (t, kind = '') => el('span', { className: `pill ${kind}`, textContent: t })
  const select = (pairs, cur) => { const s = el('select'); for (const [v, t] of pairs) s.append(el('option', { value: v, textContent: t, selected: String(cur) === String(v) })); return s }
  const num = (v, w = 70) => el('input', { type: 'number', value: v, style: `width:${w}px` })
  async function call(fn, okMsg) {
    try { const r = await fn(); if (r?.ok === false && r.reason) { P.say(P.explain(r), 'bad'); return null } if (okMsg) P.say(okMsg, 'ok'); return r }
    catch (e) { P.say(P.explain(e), 'bad'); return null }
  }
  const CAP = { code128: 'Code 128', ean13: 'EAN-13', qr: 'QR' }
  const FIELDS = { ASSET_ID: [['assetId', 'Numero de activo'], ['name', 'Descripcion (opcional)']], EQUIPMENT_SERIAL: [['name', 'Equipo'], ['serial', 'Numero de serie']], LOGISTICS_SIMPLE: [['text1', 'Destino'], ['text2', 'Referencia (opcional)'], ['barcode', 'Codigo de envio']] }
  const JOB = { SUBMITTED: ['Enviada a la impresora (falta confirmar el papel)', 'ok'], FAILED: ['No se envio', 'bad'], UNKNOWN: ['Resultado incierto: revisa la impresora antes de reenviar', 'warn'], QUEUED: ['En cola', 'warn'] }

  /** Approximate drawing in millimetres; the real output depends on the printer. */
  function drawPreview(p) {
    const scale = Math.min(6, 360 / p.widthMm)
    const box = el('div', { style: `position:relative;width:${p.widthMm * scale}px;height:${p.heightMm * scale}px;background:#fff;color:#000;border:1px solid #9ca3af;border-radius:4px;overflow:hidden` })
    const o = p.marginMm * scale
    for (const e of p.elements) {
      const s = `position:absolute;left:${o + e.x * scale}px;top:${o + e.y * scale}px;`
      if (e.type === 'TEXT') box.append(el('div', { textContent: e.text, style: `${s}font:600 ${e.h * scale * 0.8}px/1 system-ui;white-space:nowrap` }))
      if (e.type === 'BARCODE') box.append(el('div', { style: `${s}height:${e.h * scale}px;width:${Math.min(p.widthMm - 2 * p.marginMm, 44) * scale}px;background:repeating-linear-gradient(90deg,#000 0 2px,#fff 2px 4px,#000 4px 5px,#fff 5px 8px);display:flex;align-items:flex-end` }, el('span', { textContent: `${e.symbology} ${e.data}`, style: 'background:#fff;font:10px monospace;padding:0 2px' })))
      if (e.type === 'QR') box.append(el('div', { textContent: 'QR', style: `${s}width:${e.size * scale}px;height:${e.size * scale}px;border:3px solid #000;display:flex;align-items:center;justify-content:center;font:600 12px system-ui` }))
      if (e.type === 'LINE') box.append(el('div', { style: `${s}width:${e.w * scale}px;height:${Math.max(1, e.t * scale)}px;background:#000` }))
    }
    return box
  }

  function printerForm(win, ports, edit, done) {
    const o = edit?.options ?? {}
    const name = el('input', { value: edit?.name ?? '', maxLength: 60, placeholder: 'Nombre (ej. Etiquetas bodega)' })
    const transport = select([['TCP', 'Red (LAN)'], ['WINDOWS_RAW', 'Impresora de Windows'], ['BLUETOOTH_COM', 'Bluetooth (puerto COM)']], edit?.transport ?? 'TCP')
    const host = el('input', { value: edit?.host ?? '', placeholder: 'IP o nombre', maxLength: 253 }), port = num(edit?.port ?? 9100, 80)
    const winSel = el('select'); winSel.append(el('option', { value: '', textContent: 'Elige una impresora', selected: true }))
    for (const p of win) winSel.append(el('option', { value: p.name, textContent: `${p.name}${p.virtual ? ' (virtual: no imprime etiquetas)' : ''}`, disabled: !!p.virtual, selected: edit?.target === p.name }))
    const com = el('select'); com.append(el('option', { value: '', textContent: 'Elige un puerto' }))
    for (const p of ports.filter((x) => x.bluetooth)) com.append(el('option', { value: p.name, textContent: `${p.name}${p.simulated ? ' (simulado)' : ''}`, selected: edit?.target === p.name }))
    const lang = select([['ZPL', 'ZPL (Zebra y compatibles)'], ['TSPL', 'TSPL (TSC y compatibles)']], o.language ?? 'ZPL'), dpi = select([[203, '203 dpi'], [300, '300 dpi']], o.dpi ?? 203)
    const w = num(o.widthMm ?? 50), h = num(o.heightMm ?? 30), gap = num(o.gapMm ?? 2), margin = num(o.marginMm ?? 1), orient = select([['NORMAL', 'Normal'], ['INVERTED', 'Invertida']], o.orientation ?? 'NORMAL')
    const caps = Object.fromEntries(Object.keys(CAP).map((k) => [k, el('input', { type: 'checkbox', checked: !o.declared || o.declared.includes(k) })]))
    const where = el('div', { className: 'row' })
    const sync = () => where.replaceChildren(...(transport.value === 'TCP' ? [field('Host', host), field('Puerto', port)] : transport.value === 'WINDOWS_RAW' ? [field('Impresora de Windows', winSel)] : [field('Puerto COM', com)]))
    transport.onchange = sync; sync()
    return el('div', { className: 'panel' }, el('strong', { textContent: edit ? 'Editar impresora de etiquetas' : 'Agregar impresora de etiquetas' }),
      el('div', { className: 'row' }, field('Nombre', name), field('Conexion', transport)), where,
      el('div', { className: 'row' }, field('Lenguaje', lang), field('Resolucion', dpi), field('Ancho (mm)', w), field('Alto (mm)', h), field('Separacion (mm)', gap), field('Margen (mm)', margin), field('Orientacion', orient)),
      el('div', { className: 'row' }, el('span', { className: 'sub', textContent: 'Capacidades que declara el fabricante:' }), ...Object.entries(caps).map(([k, c]) => field(CAP[k], c))),
      el('div', { className: 'sub', textContent: 'Solo se envian etiquetas: nunca comandos que cambien la configuracion guardada de la impresora.' }),
      el('div', { className: 'row' }, btn('Guardar impresora', async () => {
        const t = transport.value
        const r = await call(() => printCmd('peripheralSave', { kind: 'LABEL_PRINTER', name: name.value.trim(), transport: t, host: host.value.trim(), port: Number(port.value), target: t === 'WINDOWS_RAW' ? winSel.value : com.value, deviceId: edit?.deviceId, version: edit?.version,
          options: { language: lang.value, dpi: Number(dpi.value), widthMm: Number(w.value), heightMm: Number(h.value), gapMm: Number(gap.value), marginMm: Number(margin.value), orientation: orient.value, declared: Object.fromEntries(Object.entries(caps).map(([k, c]) => [k, c.checked])) } }), 'Impresora de etiquetas guardada')
        if (r) done()
      }, false), btn('Cancelar', done)))
  }

  function printPanel(printers, templates) {
    const tpl = select(templates.map((t) => [t.id, t.name]), templates[0]?.id)
    const dev = select(printers.map((d) => [d.deviceId, `${d.name} (${d.options.language}, ${d.options.widthMm}x${d.options.heightMm} mm)`]), printers[0]?.deviceId)
    const code = el('input', { placeholder: 'SKU o codigo de barras', maxLength: 64 })
    const qty = el('input', { type: 'number', min: 1, max: 500, value: 1, style: 'width:80px' })
    const inputs = el('div', { className: 'row' })
    const fields = {}
    const sync = () => {
      const t = templates.find((x) => x.id === tpl.value)
      for (const k of Object.keys(fields)) delete fields[k]
      inputs.replaceChildren(...(t?.usesCatalog ? [field('Producto (catalogo local)', code)] : (FIELDS[tpl.value] ?? []).map(([k, l]) => { fields[k] = el('input', { maxLength: 60 }); return field(l, fields[k]) })))
    }
    tpl.onchange = sync; sync()
    const out = el('div')
    const args = () => ({ deviceId: dev.value, templateId: tpl.value, itemCode: code.value.trim() || undefined, quantity: Number(qty.value), fields: Object.fromEntries(Object.entries(fields).map(([k, i]) => [k, i.value])) })
    const showPreview = (pv) => {
      const notes = [`${pv.language} · ${pv.dpi} dpi · ${pv.quantity} etiqueta(s) · ${pv.bytes} bytes`]
      if (pv.replacedChars) notes.push(`${pv.replacedChars} caracter(es) no imprimibles en esta impresora se reemplazaron por ? o '`)
      return [el('div', { className: 'sub', textContent: 'Vista previa aproximada: el resultado real depende de la impresora.' }), drawPreview(pv), el('div', { className: 'sub', textContent: notes.join(' · ') }), el('details', {}, el('summary', { textContent: 'Comandos generados' }), el('pre', { textContent: pv.commands }))]
    }
    return el('div', { className: 'panel' }, el('strong', { textContent: 'Imprimir etiquetas' }),
      el('div', { className: 'row' }, field('Plantilla', tpl), field('Impresora', dev), field('Cantidad', qty)), inputs,
      el('div', { className: 'row' },
        btn('Vista previa', async () => { const r = await call(() => printCmd('labelPreview', args())); if (r) out.replaceChildren(...showPreview(r.preview)) }),
        btn('Imprimir', async () => {
          const r = await call(() => printCmd('labelPrint', args())); if (!r) return
          out.replaceChildren(...showPreview(r.preview), el('div', { className: 'sub', textContent: 'Enviando...' }))
          const s = await call(() => printCmd('print', { jobId: r.jobId }))
          const st = s?.job?.state ?? 'FAILED'
          const [t, k] = JOB[st] ?? [st, 'warn']
          out.lastChild.replaceWith(el('div', { className: 'row' }, pill(t, k), s?.error ? el('span', { className: 'sub', textContent: P.explain(s.error) }) : '', el('span', { className: 'sub', textContent: 'Las incidencias se resuelven en "Trabajos e incidencias".' })))
        }, false)), out)
  }

  async function tab(render) {
    const out = el('div')
    const [list, tpls, win, ports] = await Promise.all([call(() => printCmd('peripherals')), call(() => printCmd('labelTemplates')), printCmd('printers').catch(() => null), printCmd('ports').catch(() => null)])
    if (!list) return out
    const printers = list.devices.filter((d) => d.kind === 'LABEL_PRINTER')
    const area = el('div')
    out.append(el('div', { className: 'sub', textContent: 'Impresoras de etiquetas ZPL o TSPL. Las capacidades declaradas no son pruebas: se marcan como verificadas solo cuando una persona confirma haber visto la etiqueta de prueba.' }))
    for (const d of printers) {
      const o = d.options
      const verified = new Set((o.verified ?? []).map((v) => v.capability))
      out.append(el('div', { className: 'panel' },
        el('div', { className: 'row' }, el('strong', { textContent: d.name }), pill({ TCP: 'Red', WINDOWS_RAW: 'Windows', BLUETOOTH_COM: 'Bluetooth' }[d.transport] ?? d.transport), pill(`${o.language} · ${o.dpi} dpi · ${o.widthMm}x${o.heightMm} mm`),
          ...(o.declared ?? []).map((c) => pill(`${CAP[c]}: ${verified.has(c) ? 'verificada por una persona' : 'declarada'}`, verified.has(c) ? 'ok' : 'warn')), pill('Sin certificacion fisica', 'warn')),
        window.runlyHub.evidence(d.deviceId),
        el('div', { className: 'row' },
          ...(o.declared ?? []).filter((c) => !verified.has(c)).map((c) => btn(`Vi la prueba: ${CAP[c]} funciona`, async () => { if (await call(() => printCmd('labelConfirm', { deviceId: d.deviceId, capability: c }), 'Capacidad confirmada')) render() })),
          btn('Editar', () => area.replaceChildren(printerForm(win?.printers ?? [], ports?.ports ?? [], d, render))),
          btn('Quitar', async () => { if (await call(() => doc('deviceDisable', { deviceId: d.deviceId, version: d.version }), 'Impresora quitada')) render() }))))
    }
    if (!printers.length) out.append(el('div', { className: 'sub', textContent: 'Sin impresoras de etiquetas configuradas.' }))
    out.append(btn('Agregar impresora de etiquetas', () => area.replaceChildren(printerForm(win?.printers ?? [], ports?.ports ?? [], null, render)), false), area)
    if (printers.length && tpls) out.append(printPanel(printers, tpls.templates))
    return out
  }
  window.runlyHubLabels = { tab }
})()
