// Device Hub (F04-C): "Lectores". Readers that type like a keyboard (USB or Bluetooth HID) are shown as CAPTURE PROFILES:
// Windows does not tell this screen which physical reader typed a key, so no device is invented. The wizard records one
// test read with its own listener (the engine is paused meanwhile), shows exactly what arrived (suffix included), suggests a
// profile, tries consecutive reads through the real engine with the draft profile, and saves. Rust validates and stores;
// the value read in a test is never stored.
(() => {
  const P = window.runlyPos
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
  const doc = (action, args = {}) => invoke('pos_doc', { action, args })
  Object.assign(P.ERR, {
    'INVALID_ARG:suffix': 'Sufijo no valido', 'INVALID_ARG:maxGapMs': 'El tiempo entre caracteres debe estar entre 5 y 200 ms', 'INVALID_ARG:length': 'Revisa las longitudes minima y maxima',
    'INVALID_ARG:prefix': 'Prefijo no valido (hasta 8 caracteres visibles)', 'INVALID_ARG:symbologies': 'Simbologia no reconocida', TOO_MANY_PROFILES: 'Se alcanzo el maximo de 8 perfiles en esta caja', PROFILE_NOT_FOUND: 'Perfil no encontrado',
  })
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e }
  const btn = (text, onclick, secondary = true) => el('button', { type: 'button', textContent: text, onclick, className: secondary ? 'secondary' : '' })
  const field = (label, control) => { control.setAttribute('aria-label', label); return el('label', { className: 'sub' }, `${label} `, control) }
  const pill = (t, kind = '') => el('span', { className: `pill ${kind}`, textContent: t })
  async function call(fn, okMsg) {
    try { const r = await fn(); if (r?.ok === false && r.reason) { P.say(P.explain(r), 'bad'); return null } if (okMsg) P.say(okMsg, 'ok'); return r }
    catch (e) { P.say(P.explain(e), 'bad'); return null }
  }
  const SUFFIX = { ENTER: 'Enter', TAB: 'Tab', NONE: 'Ninguno (por pausa)' }
  const SOURCE = { KEYBOARD: 'Lector que escribe como teclado (USB o Bluetooth HID)', MANUAL: 'Captura manual' }
  const ORIGIN = { MANUAL: 'manual', KEYBOARD_PROFILE: 'perfil con prefijo', KEYBOARD_INFERRED: 'rafaga de teclado (inferida)', LAB_SIMULATED: 'simulada (laboratorio)' }
  const shown = (s) => [...s].map((c) => (c === '\t' ? '[Tab]' : c === '\r' || c === '\n' ? '[Enter]' : c)).join('')

  /** Records one read with its own listener: every key and its time, until a pause. Nothing is interpreted yet. */
  function record(box) {
    return new Promise((resolve) => {
      const keys = []
      const area = el('input', { placeholder: 'Escanea aqui un codigo de prueba', autocomplete: 'off' }); area.setAttribute('aria-label', 'Lectura de prueba')
      let timer
      const done = () => { window.runlyScan.pause(false); window.removeEventListener('keydown', on, true); resolve(keys) }
      const on = (e) => {
        if (e.ctrlKey || e.altKey || e.metaKey) return
        if (e.key === 'Escape') { clearTimeout(timer); keys.length = 0; done(); return }
        if (e.key.length === 1 || e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); keys.push({ k: e.key, t: performance.now() }); if (e.key.length === 1) area.value += e.key }
        clearTimeout(timer); timer = setTimeout(done, 400)
      }
      window.runlyScan.pause(true)
      window.addEventListener('keydown', on, true)
      timer = setTimeout(done, 20000) // nothing scanned (or the hub was closed): capture is never left paused
      box.append(area); area.focus()
    })
  }
  /** Suggestion only: what the test showed, never a claim about the reader. */
  function suggest(keys) {
    const chars = keys.filter((x) => x.k.length === 1), end = keys.at(-1)?.k
    const gaps = keys.slice(1).map((x, i) => x.t - keys[i].t)
    const maxGap = gaps.length ? Math.max(...gaps) : 0
    const value = chars.map((x) => x.k).join('')
    return { value, raw: value + (end === 'Enter' ? '\n' : end === 'Tab' ? '\t' : ''), suffix: end === 'Enter' ? 'ENTER' : end === 'Tab' ? 'TAB' : 'NONE', maxGap: Math.round(maxGap), length: value.length,
      // Typed by hand (slow) is not a reader: the gap tells, but only as a hint.
      looksLikeReader: chars.length >= 4 && maxGap <= 60, maxGapMs: Math.min(200, Math.max(35, Math.ceil(maxGap * 2))) }
  }

  async function wizard(out, rerender, existing) {
    out.textContent = ''
    const steps = el('ol', { className: 'scanwiz' }); out.append(el('strong', { textContent: existing ? `Editar perfil: ${existing.name}` : 'Configurar lector' }), steps)
    const step = (title, ...body) => { const li = el('li', {}, el('strong', { textContent: title }), ...body); steps.append(li); return li }
    // 1. type
    const source = el('select'); for (const [v, t] of Object.entries(SOURCE)) source.append(el('option', { value: v, textContent: t, selected: (existing?.source ?? 'KEYBOARD') === v }))
    step('1. Tipo de captura', field('Tipo', source), el('div', { className: 'sub', textContent: 'Android (intents) y camara no estan disponibles en esta caja Windows.' }))
    // 2-4. test read
    const result = el('div', { className: 'sub', role: 'status' })
    const s2 = step('2. Escanea un codigo de prueba', result)
    const name = el('input', { value: existing?.name ?? 'Lector de caja', maxLength: 60 })
    const prefix = el('input', { value: existing?.prefix ?? '', maxLength: 8, style: 'width:80px' })
    const suffix = el('select'); for (const [v, t] of Object.entries(SUFFIX)) suffix.append(el('option', { value: v, textContent: t, selected: (existing?.suffix ?? 'ENTER') === v }))
    const minL = el('input', { type: 'number', min: 1, max: 256, value: existing?.minLength ?? 4, style: 'width:70px' }), maxL = el('input', { type: 'number', min: 1, max: 256, value: existing?.maxLength ?? 128, style: 'width:70px' })
    const gap = el('input', { type: 'number', min: 5, max: 200, value: existing?.maxGapMs ?? 35, style: 'width:70px' })
    const upper = el('input', { type: 'checkbox', checked: !!existing?.normalize?.upper })
    const sound = el('input', { type: 'checkbox', checked: existing?.feedback?.sound !== false })
    const syms = window.__scanSymbologies ?? []
    const symBoxes = syms.map((s) => { const c = el('input', { type: 'checkbox', checked: (existing?.symbologies ?? []).includes(s), value: s }); return field(s, c) })
    let test = null
    s2.append(btn('Leer codigo de prueba', async () => {
      result.textContent = 'Escanea ahora (Esc para cancelar)...'
      const keys = await record(s2); if (!keys.length) { result.textContent = 'Sin lectura.'; return }
      test = suggest(keys)
      result.textContent = `Recibido: "${shown(test.raw)}" · ${test.length} caracteres · sufijo detectado: ${SUFFIX[test.suffix]} · pausa maxima entre teclas ${test.maxGap} ms · ${test.looksLikeReader ? 'parece un lector (sugerencia, no comprobado)' : 'parece escrito a mano'}`
      suffix.value = test.suffix; gap.value = test.maxGapMs
      if (test.length < Number(minL.value)) minL.value = Math.max(1, test.length)
    }, false))
    step('3. Ajusta el perfil', el('div', { className: 'row' }, field('Nombre', name), field('Prefijo', prefix), field('Sufijo', suffix)),
      el('div', { className: 'row' }, field('Longitud minima', minL), field('Longitud maxima', maxL), field('Pausa maxima entre caracteres (ms)', gap)),
      el('div', { className: 'row' }, field('Convertir a mayusculas', upper), field('Sonido', sound)),
      el('div', { className: 'sub', textContent: 'Simbologias admitidas (solo informativas: un lector que escribe como teclado no informa la simbologia):' }), el('div', { className: 'row' }, ...symBoxes),
      el('div', { className: 'sub', textContent: 'Los ceros iniciales, las mayusculas y los numeros de serie se conservan: no se eliminan caracteres.' }))
    const draft = () => ({ profileId: existing?.profileId, version: existing?.version, name: name.value.trim(), source: source.value, prefix: prefix.value, suffix: suffix.value, minLength: Number(minL.value), maxLength: Number(maxL.value), maxGapMs: Number(gap.value),
      symbologies: symBoxes.map((l) => l.querySelector('input')).filter((c) => c.checked).map((c) => c.value), normalize: { trim: true, upper: upper.checked }, autoConfirm: true, feedback: { sound: sound.checked, visual: true } })
    // 5. consecutive reads through the engine with the draft profile
    const seen = el('ul', { className: 'sub' })
    let reads = 0, release = null, off = null
    const stopTest = () => { release?.(); off?.(); release = off = null; window.runlyScan.useProfile(null) }
    step('4. Prueba lecturas consecutivas', btn('Iniciar prueba', () => {
      const c = window.runlyScanCore.checkProfile(draft()); if (!c.ok) { P.say(P.explain(c.reason), 'bad'); return }
      stopTest(); window.runlyScan.useProfile(c.profile, () => seen.isConnected); reads = 0; seen.textContent = ''
      // alive(): closing the hub without "Terminar prueba" hands reads back to the sale.
      release = window.runlyScan.engine.acquire({ id: 'hub.scanTest', kind: 'TEST', consumer: 'device-hub', normalize: c.profile.normalize, alive: () => seen.isConnected, onScan: (ev) => {
        reads++; seen.prepend(el('li', { textContent: `${reads}. "${ev.value}" · ${ev.value.length} car. · origen: ${ORIGIN[ev.origin] ?? ev.origin}` })); return { status: 'ACCEPTED' } } })
      P.say('Prueba activa: escanea varias veces; las lecturas no llegan a la venta.', 'ok')
    }), btn('Terminar prueba', stopTest), seen)
    // 6. save
    step('5. Guardar', btn('Guardar perfil', async () => {
      stopTest()
      const r = await call(() => doc('scanProfileSave', draft()), 'Perfil guardado'); if (!r) return
      if (test || reads) await call(() => doc('scanTest', { profileId: r.profile.profileId, length: test?.length ?? 0, suffix: test?.suffix ?? r.profile.suffix, gapMs: test?.maxGap ?? null, count: Math.max(1, reads) }))
      await window.runlyScan.loadProfiles(); rerender()
    }, false), btn('Cancelar', () => { stopTest(); rerender() }))
  }

  async function tab(rerender) {
    const out = el('div')
    const r = await call(() => doc('scanProfiles')); if (!r) return out
    window.__scanSymbologies = r.symbologies ?? []
    out.append(el('strong', { textContent: 'Lectores y perfiles de captura' }),
      el('div', { className: 'sub', textContent: 'Un lector USB o Bluetooth que escribe como teclado no se puede identificar individualmente aqui: se configura como perfil de captura por teclado. Ningun lector esta certificado fisicamente.' }))
    const ul = el('ul')
    for (const p of r.profiles) {
      const active = p.profileId === r.activeKeyboardProfile
      const lt = p.lastTest ? `Ultima prueba: ${new Date(p.lastTest.at).toLocaleString('es-MX')} · ${p.lastTest.length} car. · sufijo ${SUFFIX[p.lastTest.suffix] ?? p.lastTest.suffix} · ${p.lastTest.count} lectura(s)` : 'Sin prueba'
      ul.append(el('li', {}, el('span', { textContent: `${p.name} · ${SOURCE[p.source] ?? p.source} · sufijo ${SUFFIX[p.suffix]}${p.prefix ? ` · prefijo "${p.prefix}"` : ''} · ${p.minLength}-${p.maxLength} car. · pausa max. ${p.maxGapMs} ms · contexto: venta (agregar producto) · ${lt} · Perfil de captura, no certificado` }),
        pill(!p.enabled ? 'Desactivado' : active ? 'En uso' : 'Guardado', !p.enabled ? '' : active ? 'ok' : 'warn'),
        el('span', { className: 'row' }, ...(p.enabled ? [btn('Editar', () => wizard(out, rerender, p)), btn('Desactivar', async () => { if (await call(() => doc('scanProfileDisable', { profileId: p.profileId, version: p.version }), 'Perfil desactivado')) { await window.runlyScan.loadProfiles(); rerender() } })] : []))))
    }
    if (!r.profiles.length) ul.append(el('li', { className: 'sub', textContent: 'Sin perfiles: se usa el perfil por defecto (sufijo Enter, 4 a 128 caracteres, 35 ms entre caracteres).' }))
    const st = window.runlyScan.engine.stats(), last = window.runlyScan.last
    out.append(ul, btn('Configurar lector', () => wizard(out, rerender, null), false),
      el('div', { className: 'sub', textContent: `Diagnostico de esta sesion: entregadas ${st.delivered}, rechazadas ${st.rejected}, bloqueadas por una accion sensible ${st.blocked}, sin destino ${st.noContext}. Ultima: ${last ? `${ORIGIN[last.origin] ?? last.origin ?? '-'}, ${last.length} car., ${last.status}` : 'ninguna'}. No se guardan valores leidos.` }))
    return out
  }
  window.runlyHubScan = { tab }
})()
