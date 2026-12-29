// Configuración de la caja: what a person may review or change after linking, in one place. Devices are saved again through
// the same commands their screens use, so an imported file passes exactly the same checks (Rust decides); it never carries
// PINs, keys, the authorization or sales, and importing never links a register.
(() => {
  const { h, icon, btn } = window.RunlyPosUI
  const { invoke } = window.runly
  const doc = (action, args = {}) => invoke('pos_doc', { action, args }), print = (action, args = {}) => invoke('pos_print', { action, args })
  const KIND = 'runly-pos-config', VERSION = 1, MAX = 256 * 1024
  const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined && o[k] !== null).map((k) => [k, o[k]]))
  const PRINTER = ['kind', 'name', 'transport', 'target', 'host', 'port', 'connectTimeoutMs', 'writeTimeoutMs', 'profile', 'columns', 'paper', 'marginMm']
  const DRAWER = ['kind', 'name', 'drawerPin', 'pulseOnMs', 'pulseOffMs', 'openOn', 'manualOpen', 'manualNeedsSupervisor']
  const PERIPHERAL = ['kind', 'name', 'transport', 'target', 'host', 'port', 'options']
  const SCANNER = ['name', 'source', 'prefix', 'suffix', 'minLength', 'maxLength', 'maxGapMs', 'symbologies', 'normalize', 'autoConfirm', 'feedback']
  const LABEL = { PRINTER: 'Impresora', DRAWER: 'Cajón de dinero', SCALE: 'Báscula', LABEL_PRINTER: 'Impresora de etiquetas', DISPLAY: 'Pantalla del cliente' }

  async function build() {
    const [reg, per, scan, prefs, id] = await Promise.all([doc('deviceRegistry'), print('peripherals'), doc('scanProfiles'), invoke('shell_prefs'), invoke('identity_status')])
    for (const r of [reg, per, scan]) if (r?.ok === false) throw new Error(r.reason ?? 'BAD_RESPONSE')
    const printers = (reg.devices ?? []).filter((d) => d.kind === 'PRINTER'), nameOf = (x) => printers.find((p) => p.deviceId === x)?.name
    return { kind: KIND, version: VERSION, createdAt: new Date().toISOString(), instanceUrl: id.instanceUrl ?? null, prefs,
      devices: [...printers.map((d) => pick(d, PRINTER)), ...(reg.devices ?? []).filter((d) => d.kind === 'DRAWER').map((d) => ({ ...pick(d, DRAWER), printer: nameOf(d.parentDeviceId) ?? null }))],
      roles: (reg.roles ?? []).map((r) => ({ purpose: r.purpose, printer: nameOf(r.deviceId), alternate: nameOf(r.alternateDeviceId) ?? null })).filter((r) => r.printer),
      peripherals: (per.devices ?? []).map((d) => pick(d, PERIPHERAL)), scanners: (scan.profiles ?? []).map((p) => pick(p, SCANNER)) }
  }
  async function save() {
    const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(await build(), null, 2)], { type: 'application/json' })), download: `runly-pos-configuracion-${new Date().toLocaleDateString('sv-SE')}.json` })
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30_000)
  }

  /** Only the shape is checked here; every value is checked again by the command that saves it. */
  function parse(text) {
    let v; try { v = JSON.parse(text) } catch { throw new Error('CONFIG_INVALID') }
    if (v?.kind !== KIND) throw new Error('CONFIG_INVALID')
    if (v.version !== VERSION) throw new Error('CONFIG_VERSION')
    const list = (k) => { const x = v[k] ?? []; if (!Array.isArray(x) || x.length > 32 || x.some((i) => typeof i !== 'object' || !i)) throw new Error('CONFIG_INVALID'); return x }
    let url = null; try { url = v.instanceUrl ? new URL(v.instanceUrl) : null } catch { throw new Error('CONFIG_INVALID') }
    if (url && !['https:', 'http:'].includes(url.protocol)) throw new Error('CONFIG_INVALID')
    return { instanceUrl: url ? url.href.replace(/\/+$/, '') : null, prefs: typeof v.prefs === 'object' && v.prefs ? v.prefs : {}, devices: list('devices'), roles: list('roles'), peripherals: list('peripherals'), scanners: list('scanners') }
  }
  function chooseFile() {
    return new Promise((resolve, reject) => {
      const i = h('input', { type: 'file', accept: '.json,application/json', id: 'configFile', hidden: true })
      i.oncancel = () => { i.remove(); resolve(null) }
      i.onchange = async () => { const f = i.files[0]; i.remove(); if (!f) return resolve(null); if (f.size > MAX) return reject(new Error('CONFIG_INVALID')); try { resolve(parse(await f.text())) } catch (e) { reject(e) } }
      document.getElementById('app').append(i); i.click()
    })
  }
  async function applyPrefs(prefs) { await invoke('shell_prefs', { set: prefs }); for (const [k, v] of Object.entries(prefs)) localStorage.setItem(`runly.pos.${k}`, v) }

  /** What already exists with the same name is left as it is: importing adds, it never overwrites. */
  async function apply(cfg) {
    const out = [], [reg, per, scan] = await Promise.all([doc('deviceRegistry'), print('peripherals'), doc('scanProfiles')])
    const ids = new Map((reg.devices ?? []).filter((d) => d.kind === 'PRINTER').map((d) => [d.name, d.deviceId]))
    const add = async (label, exists, fn) => {
      if (exists) return out.push({ label, ok: true, text: 'Ya estaba' })
      try { const r = await fn(); if (r?.ok === false) throw new Error(r.reason); out.push({ label, ok: true, text: 'Agregado' }); return r } catch (e) { out.push({ label, ok: false, text: reason(e) }); return null }
    }
    for (const d of cfg.devices.filter((x) => x.kind === 'PRINTER')) { const r = await add(`Impresora ${d.name}`, ids.has(d.name), () => print('deviceSave', pick(d, PRINTER))); if (r?.device) ids.set(d.name, r.device.deviceId) }
    for (const d of cfg.devices.filter((x) => x.kind === 'DRAWER')) await add(`Cajón ${d.name}`, (reg.devices ?? []).some((x) => x.kind === 'DRAWER'), () => print('deviceSave', { ...pick(d, DRAWER), parentDeviceId: ids.get(d.printer) }))
    for (const r of cfg.roles) if (ids.has(r.printer) && !(reg.roles ?? []).some((x) => x.purpose === r.purpose)) await doc('roleSet', { purpose: r.purpose, deviceId: ids.get(r.printer), alternateDeviceId: ids.get(r.alternate) ?? null }).catch(() => null)
    for (const d of cfg.peripherals) await add(`${LABEL[d.kind] ?? 'Equipo'} ${d.name}`, (per.devices ?? []).some((x) => x.kind === d.kind && x.name === d.name), () => print('peripheralSave', pick(d, PERIPHERAL)))
    for (const p of cfg.scanners) await add(/^lector/i.test(p.name) ? p.name : `Lector ${p.name}`, (scan.profiles ?? []).some((x) => x.name === p.name), () => doc('scanProfileSave', pick(p, SCANNER)))
    try { await applyPrefs(cfg.prefs); out.push({ label: 'Tema y tamaño de controles', ok: true, text: 'Aplicado' }) } catch { out.push({ label: 'Tema y tamaño de controles', ok: false, text: 'El archivo trae un valor que no reconocemos' }) }
    return out
  }
  const reason = (e) => ({ PRINTER_NOT_ALLOWED: 'Esa impresora no está instalada en este equipo', DEST_UNRESOLVED: 'No se encontró en la red', SCALE_PORT_NOT_AVAILABLE: 'Ese puerto no existe en este equipo', BT_PORT_NOT_AVAILABLE: 'Ese puerto no existe en este equipo', DISPLAY_MONITOR_NOT_AVAILABLE: 'Esa pantalla no está conectada' }[String(e?.message ?? e).split(':')[0]] ?? window.runlyPos?.explain?.({ reason: String(e?.message ?? e) }) ?? 'No se pudo agregar')

  async function load() {
    const cfg = await chooseFile(); if (!cfg) return
    const total = [...cfg.devices, ...cfg.peripherals, ...cfg.scanners], results = h('div')
    window.runlyAccount.dialog({ ic: 'file-up', title: 'Cargar configuración', text: 'Se agrega lo que falte. Lo que ya tienes no cambia.', action: total.length ? `Agregar ${total.length} ${total.length === 1 ? 'equipo' : 'equipos'}` : 'Aplicar', body: [
      h('ul.setup-check', {}, total.map((d) => h('li', {}, h('span', {}, d.name ?? 'Sin nombre'), h('span.pill', {}, LABEL[d.kind] ?? 'Lector'))), h('li', {}, h('span', {}, 'Tema y tamaño de controles'), h('span.pill', {}, 'Apariencia'))), results],
    submit: async () => {
      const out = await apply(cfg)
      window.runlyAccount.dialog({ ic: 'check', title: out.every((r) => r.ok) ? 'Configuración lista' : 'Faltó algo por agregar', text: 'Imprime una prueba para confirmar tus impresoras.', action: 'Listo', body: [h('ul.setup-check', { id: 'configResult' }, out.map((r) => h('li', {}, h('span', {}, r.label), h(`span.pill.${r.ok ? 'ok' : 'warn'}`, {}, r.text))))], submit: async () => location.reload() })
    } })
  }

  async function reset() {
    const s = await invoke('identity_status'), linked = s.provisioned && !s.revoked, a = window.runlyAccount.account()
    const sure = h('input', { type: 'checkbox', id: 'resetSure' })
    if (s.operator) { a.user.input.required = a.pass.input.required = false }
    window.runlyAccount.dialog({ ic: 'rotate-ccw', title: 'Empezar de cero', text: 'Este equipo olvida la tienda, los PIN y sus equipos, como recién instalado.', action: 'Empezar de cero', body: [
      h('p.sub', {}, 'Solo se puede con la caja cerrada y todas las ventas enviadas. Si quieres conservar impresoras y lectores, guarda antes la configuración.'),
      ...(linked ? [a.user.node, a.pass.node, h('p.sub', {}, s.operator ? 'Con la cuenta de un administrador también la desconectamos de Runly. Sin internet, deja los dos campos vacíos: lo autoriza el supervisor que está en la caja.' : 'La cuenta de un administrador lo autoriza y desconecta la caja de Runly.')] : []),
      h('label.config-sure', {}, sure, h('span', {}, 'Entiendo que esta caja no podrá vender hasta conectarla de nuevo.'))],
    submit: async () => {
      if (!sure.checked) throw new Error('RESET_CONFIRM')
      const r = await invoke('register_reset', { identifier: a.user.input.value.trim() || null, password: a.pass.input.value || null })
      a.pass.input.value = ''
      localStorage.removeItem('runly.instanceUrl'); localStorage.removeItem('runly.place'); localStorage.removeItem('runly.pinLength')
      if (!r.disconnected) sessionStorage.setItem('runly.resetNote', '1')
      location.reload()
    } })
  }

  const day = (ms) => new Date(ms).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })
  async function open() {
    const s = await invoke('identity_status'), d = h('dialog.dialog', { attrs: { 'aria-label': 'Configuración de la caja' } }), msg = h('p.sub', { attrs: { role: 'status', 'aria-live': 'polite' } })
    const fail = (e) => { msg.className = 'sub bad'; msg.textContent = window.runlyMessage(e) }
    const run = (fn, close = true) => async () => { try { if (close) d.close(); await fn() } catch (e) { if (close) open().then(() => window.runlyPos?.say(window.runlyMessage(e), 'bad')); else fail(e) } }
    const row = (ic, title, text, label, fn) => h('li', {}, icon(ic), h('span', {}, h('b', {}, title), h('small', {}, text)), btn(label, fn))
    const people = (s.grant?.users ?? []).filter((u) => u.enrolled).length
    d.append(h('div.dialog-in', {},
      h('header', {}, h('span.dialog-ic', {}, icon('settings', 22)), h('div', {}, h('h2', {}, 'Configuración de la caja'), h('p', {}, s.instanceUrl ? s.instanceUrl.replace(/^https?:\/\/|\/api$/g, '') : 'Sin conectar')), h('button.iconbtn', { type: 'button', onclick: () => d.close(), attrs: { 'aria-label': 'Cerrar' } }, icon('x'))),
      h('div.dialog-body', {}, h('ul.config-list', {},
        s.provisioned ? row('refresh-cw', 'Permiso para vender', s.grant.exp > Date.now() ? `Vence el ${day(s.grant.exp)}` : 'Venció', 'Renovar', run(async () => window.runlyAccount.renew())) : null,
        s.provisioned ? row('users', 'Personas con PIN', `${people} ${people === 1 ? 'persona puede' : 'personas pueden'} entrar`, 'Crear o cambiar un PIN', run(async () => window.runlyAccount.pin())) : null,
        s.operator ? row('download', 'Guardar configuración', 'Impresoras, lectores, báscula y apariencia. Nunca incluye PIN ni ventas.', 'Guardar archivo', async () => { try { await save(); msg.className = 'sub ok'; msg.textContent = 'Archivo guardado en tus descargas.' } catch (e) { fail(e) } }) : null,
        s.operator ? row('file-up', 'Cargar configuración', 'Desde un archivo guardado en esta u otra caja.', 'Elegir archivo', run(load, false)) : null,
        row('life-buoy', 'Ayuda', 'Qué hacer cuando algo no funciona.', 'Ver ayuda', run(async () => window.runlyHelp.open())),
        row('rotate-ccw', 'Empezar de cero', 'Para usar este equipo con otra empresa u otro Runly.', 'Empezar de cero', run(reset))), msg)))
    d.onclose = () => d.remove()
    document.getElementById('app').append(d); d.showModal()
  }
  /** Before linking: the address and the look come from the file; devices are added once somebody has signed in. */
  async function loadAddress() { const cfg = await chooseFile(); if (!cfg) return null; await applyPrefs(cfg.prefs).catch(() => {}); return cfg }
  window.runlyConfig = { open, reset, loadAddress, parse, build, apply }
})()
