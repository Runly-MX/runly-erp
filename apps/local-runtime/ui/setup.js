// F02-F: first start of Runly POS on a new terminal. An administrator of the instance links the terminal without
// typing ids or using scripts: instance URL and their credentials (used for these calls only, never stored), company,
// outlet, terminal, validity and the operators who will use it, each enrolling a PIN on this device. Then the first
// download (catalog, folios, quotas, receipt profile) runs here with its result shown; nothing is sold until the
// runtime has every required resource (it refuses sales otherwise; this screen only explains why).
(() => {
  const { invoke } = window.runly
  const $ = (id) => document.getElementById(id)
  const KEY = 'runly.instanceUrl'
  const ERR = {
    HTTPS_REQUIRED: 'La direccion debe empezar con https://', UNREACHABLE: 'No se pudo conectar con la instancia. Revisa la direccion y la red.',
    TLS_CERTIFICATE_REJECTED: 'El certificado de la instancia no es valido para esa direccion. No se envio nada.', TIMEOUT: 'La instancia no respondio a tiempo.',
    LOGIN_FAILED: 'Correo o contrasena incorrectos.', PERMISSION_DENIED: 'Tu usuario no puede aprovisionar dispositivos en esa empresa.',
    SCHEMA_INCOMPATIBLE: 'La instancia necesita actualizarse antes de vincular cajas.', WRONG_INSTANCE: 'Esta caja ya pertenece a otra instancia.',
    PIN_FORMAT: 'Cada PIN debe tener de 6 a 12 digitos y no repetir el mismo digito.', NO_CAPABILITIES: 'La aplicacion no tiene capacidades offline en esta instancia.',
    REVOKED: 'Ese dispositivo fue revocado.', BAD_RESPONSE: 'Respuesta inesperada de la instancia.',
    EDGE_FINGERPRINT_INVALID: 'La huella del servidor debe tener 64 caracteres hexadecimales (como la muestra la administracion del Edge).',
    EDGE_MISMATCH: 'El servidor no corresponde a la huella o a la empresa indicadas. No se vinculo nada.', EDGE_LINKED: 'Esta caja ya esta vinculada a otro Edge; solo un administrador puede desvincularla.',
    EDGE_SCOPE: 'El Edge solo vincula cajas de su propia empresa y sucursal.',
  }
  const msg = (e) => { const c = String(e).replace(/^Error: /, ''); return ERR[c] ?? `No se pudo completar (${c}).` }
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e }
  const field = (label, input) => el('label', { className: 'field' }, el('span', { textContent: label }), input)
  let creds = null, options = null

  function show(...nodes) { const box = $('setupBody'); box.textContent = ''; box.append(...nodes) }
  function status(text, cls = '') { const s = $('setupMsg'); s.textContent = text; s.className = `sub ${cls}` }

  // A revoked register keeps its sales on disk; its way out is the supervised recovery on the Conexión screen. The wizard
  // steps aside (skip) or the recovery form stays covered.
  const recoveryButton = () => el('button', { type: 'button', id: 'setupRecovery', className: 'secondary', textContent: 'Recuperar ventas pendientes',
    onclick: async () => { delete $('setup').dataset.after; delete $('setup').dataset.relink; $('setup').dataset.skip = '1'; await window.runly.refresh(); window.runlyAirflow?.go('sync') } })
  function stepConnect() {
    const url = el('input', { value: localStorage.getItem(KEY) ?? 'https://', autocomplete: 'off', spellcheck: false })
    const user = el('input', { autocomplete: 'username', placeholder: 'correo@empresa.mx' })
    const pass = el('input', { type: 'password', autocomplete: 'current-password' })
    // F03-A: only for a Runly Edge (local server of the outlet). Empty = the usual instance with public certificates.
    const fp = el('input', { autocomplete: 'off', spellcheck: false, placeholder: 'Solo si te conectas a un Edge local' })
    const go = el('button', { type: 'submit', textContent: 'Conectar' })
    const form = el('form', { className: 'setup-grid' }, field('Direccion de la instancia', url), field('Huella del servidor (Edge)', fp), field('Correo del administrador', user), field('Contrasena', pass), el('div', { className: 'row' }, go))
    form.onsubmit = async (e) => {
      e.preventDefault(); go.disabled = true; status('Conectando...')
      creds = { apiUrl: url.value.trim().replace(/\/+$/, ''), identifier: user.value.trim(), password: pass.value, edgeFingerprint: fp.value.trim() || null }
      try {
        if (creds.edgeFingerprint) {
          const p = await invoke('edge_probe', { apiUrl: creds.apiUrl, fingerprint: creds.edgeFingerprint })
          status(`Edge verificado: ${p.name} (${p.mode === 'PERMANENT' ? 'instalacion local' : 'hibrido'}).`, 'ok')
        }
        options = await invoke('identity_provision_options', { input: creds })
        if (!options.companies?.length) throw new Error('PERMISSION_DENIED')
        status('')
        if (options.companies.length === 1) return pickCompany(options.companies[0].id)
        stepCompany()
      } catch (err) { status(msg(err), 'bad') } finally { go.disabled = false }
    }
    show(el('p', { className: 'sub', textContent: 'Un administrador de la instancia vincula esta caja una sola vez. Sus datos de acceso solo se usan para esta vinculacion y no se guardan en el equipo.' }), form)
    invoke('identity_status').then((id) => { if (id?.revoked && form.isConnected) form.before(el('div', { className: 'alert' }, el('strong', { textContent: 'Esta caja fue revocada.' }), ' Sus ventas siguen guardadas y no se pierden: recupéralas con una autorización del ERP antes de vincularla de nuevo.', el('div', { className: 'row' }, recoveryButton()))) }).catch(() => {})
    url.focus()
  }

  function stepCompany() {
    const sel = el('select', {}, ...options.companies.map((c) => el('option', { value: c.id, textContent: c.name ?? c.id })))
    const go = el('button', { type: 'button', textContent: 'Continuar', onclick: () => pickCompany(sel.value) })
    show(el('div', { className: 'setup-grid' }, field('Empresa', sel), el('div', { className: 'row' }, go)))
  }

  async function pickCompany(companyId) {
    status('Leyendo sucursales, cajas y usuarios...')
    try { options = { ...(await invoke('identity_provision_options', { input: { ...creds, companyId } })), companyId }; status(''); stepTerminal() } catch (err) { status(msg(err), 'bad') }
  }

  function stepTerminal() {
    if (!options.outlets?.length) { show(el('div', { className: 'alert', textContent: 'La empresa no tiene sucursales del punto de venta. Crea una en el ERP (Punto de venta > Administracion) y vuelve a conectar.' })); return }
    const outlet = el('select', {}, ...options.outlets.map((o) => el('option', { value: o.id, textContent: o.name })))
    const terminal = el('select')
    const warn = el('div', { className: 'sub' })
    const label = el('input', { maxLength: 80 })
    const validity = el('select', {}, ...[['7d', '7 dias'], ['15d', '15 dias'], ['30d', '30 dias'], ['24h', '24 horas']].map(([v, t]) => el('option', { value: v, textContent: t })))
    const fill = () => {
      const ts = options.terminals.filter((t) => t.outletId === outlet.value)
      terminal.textContent = ''; terminal.append(...ts.map((t) => el('option', { value: t.id, textContent: t.name })))
      sync()
    }
    const sync = () => {
      const t = options.terminals.find((x) => x.id === terminal.value)
      label.value = t ? `${t.name} (Windows)` : ''
      warn.textContent = !t ? 'Esta sucursal no tiene cajas: crea una en el ERP.' : t.deviceSeries ? `Serie de folios del dispositivo: ${t.deviceSeries}` : 'Esta caja no tiene serie de folios del dispositivo: creala en el ERP (Punto de venta > Folios y cupos) antes de vender sin conexion.'
      warn.className = `sub ${t?.deviceSeries ? 'ok' : 'warn'}`
    }
    outlet.onchange = fill; terminal.onchange = sync; fill()
    const next = el('button', { type: 'button', textContent: 'Continuar', onclick: () => { if (!terminal.value) return; stepOperators({ branchId: outlet.value, terminalId: terminal.value, label: label.value.trim() || 'Caja', validity: validity.value }) } })
    show(el('div', { className: 'setup-grid' }, field('Sucursal', outlet), field('Caja', terminal), warn, field('Nombre de este equipo', label), field('Vigencia sin conexion', validity), el('div', { className: 'row' }, next)))
  }

  function stepOperators(target) {
    const users = options.users ?? []
    if (!users.length) { show(el('div', { className: 'alert', textContent: 'Nadie en esta empresa tiene permisos del punto de venta. Asigna un rol con permisos de caja en el ERP.' })); return }
    const rows = users.map((u) => {
      const on = el('input', { type: 'checkbox' })
      const pin = el('input', { type: 'password', inputMode: 'numeric', autocomplete: 'off', placeholder: 'PIN', maxLength: 12, disabled: true })
      const pin2 = el('input', { type: 'password', inputMode: 'numeric', autocomplete: 'off', placeholder: 'Repite el PIN', maxLength: 12, disabled: true })
      on.onchange = () => { pin.disabled = pin2.disabled = !on.checked; if (on.checked) pin.focus() }
      const sup = u.capabilities.includes('pos.session.close') || u.capabilities.includes('pos.return.create') ? ' · puede autorizar' : ''
      return { u, on, pin, pin2, node: el('li', {}, el('label', { className: 'row' }, on, el('span', { textContent: `${u.name ?? 'Usuario'}${sup}` })), el('span', { className: 'row' }, pin, pin2)) }
    })
    const go = el('button', { type: 'button', textContent: 'Vincular esta caja' })
    go.onclick = async () => {
      const chosen = rows.filter((r) => r.on.checked)
      if (!chosen.length) return status('Elige al menos un operador.', 'bad')
      const bad = chosen.find((r) => r.pin.value !== r.pin2.value)
      if (bad) return status(`Los PIN de ${bad.u.name ?? 'un operador'} no coinciden.`, 'bad')
      go.disabled = true; status('Vinculando la caja con la instancia...')
      try {
        await invoke('identity_provision', { input: { ...creds, companyId: options.companyId, ...target, operators: chosen.map((r) => ({ userId: r.u.userId, pin: r.pin.value })) } })
        for (const r of rows) { r.pin.value = ''; r.pin2.value = '' }
        $('setup').dataset.after = '1'; delete $('setup').dataset.relink
        localStorage.setItem(KEY, creds.apiUrl)
        creds = null
        await firstDownload()
      } catch (err) { status(msg(err), 'bad'); go.disabled = false }
    }
    show(el('p', { className: 'sub', textContent: 'Elige quien usara esta caja. Cada persona escribe su PIN en este equipo (6 a 12 digitos).' }), el('ul', { className: 'setup-users' }, ...rows.map((r) => r.node)), el('div', { className: 'row' }, go))
  }

  // Readiness step: download what is missing (idempotent, safe to repeat after an interruption), then explain every
  // check with the way out. "Ir a la caja" is only enabled when nothing blocking is left; the runtime refuses sales anyway.
  async function firstDownload() {
    const url = localStorage.getItem(KEY) ?? '' // empty: the runtime uses the address kept in the identity (D1)
    status('Descargando catalogo, folios, cupos y formato de comprobante...')
    let r
    try { r = await invoke('sync_run', { baseUrl: url, real: true }) } catch (err) { r = { error: String(err) } }
    await readinessStep(r)
  }

  async function readinessStep(run = null) {
    const identity = await invoke('identity_status').catch(() => null)
    const st = (await invoke('sync_status').catch(() => null))?.status
    const c = run?.summary?.commercial ?? {}
    const folio = c.folio ? { series: c.folio.ok ? [{ remaining: Math.max(0, (c.folio.to ?? 0) - (c.folio.from ?? 0) + 1) }] : [] } : undefined
    const r = window.runlyReadiness.readiness(identity, st, { online: navigator.onLine, folio, quotasError: c.quotas?.error, mode: identity?.edge ? 'EDGE' : 'CENTRAL' })
    const why = run && !run.summary ? msg(run.error ?? 'UNREACHABLE') : null
    show(el('ul', { className: 'setup-check' }, ...r.items.map((i) => el('li', {}, el('span', { textContent: i.label }), el('span', { className: `pill ${i.ok ? 'ok' : i.blocking ? 'bad' : 'warn'}`, textContent: i.detail }), i.ok || !i.fix ? '' : el('span', { className: 'sub', textContent: i.fix })))),
      el('p', { className: `sub ${r.ready ? 'ok' : 'warn'}`, textContent: r.ready ? 'La caja esta lista. Un operador inicia sesion con su PIN.' : `La caja no vendera hasta resolver: ${r.blocking.map((b) => b.label.toLowerCase()).join(', ')}.${why ? ` ${why}` : ''}` }),
      el('div', { className: 'row' }, el('button', { type: 'button', className: r.ready ? 'secondary' : '', textContent: 'Reintentar descarga', onclick: firstDownload }),
        identity?.revoked ? recoveryButton() : '',
        r.needsLink ? el('button', { type: 'button', className: 'secondary', textContent: 'Vincular de nuevo', onclick: () => { delete $('setup').dataset.after; $('setup').dataset.relink = '1'; stepConnect() } }) : '',
        el('button', { type: 'button', textContent: 'Ir a la caja', disabled: r.needsLink, onclick: () => { delete $('setup').dataset.after; $('setup').dataset.skip = '1'; window.runly.refresh() } })))
    status('')
  }

  // The wizard shows while the terminal is not linked, while its first download is on screen, and again at start when a
  // linked terminal still lacks something blocking (an interrupted setup resumes here instead of a silent empty cashier).
  async function toggle(st) {
    const box = $('setup')
    const pos = st?.appId === 'runly.pos'
    let resume = false
    if (pos && st.provisioned && !box.dataset.skip && box.dataset.after !== '1' && !box.dataset.relink) {
      const sync = (await invoke('sync_status').catch(() => null))?.status
      resume = !window.runlyReadiness.readiness(st, sync, { online: navigator.onLine }).ready
    }
    const recovering = st?.revoked && box.dataset.skip === '1' // a revoked register on its way to the supervised recovery
    const on = pos && ((!st.provisioned && !recovering) || box.dataset.after === '1' || box.dataset.relink === '1' || resume)
    const was = !box.hidden
    box.hidden = !on
    if (on) $('pos').hidden = true
    if (on && !was) { if (!st.provisioned || box.dataset.relink) stepConnect(); else readinessStep() }
  }
  window.runlySetup = { show: toggle, firstDownload }
  window.runlyRefreshed.push((st) => { window.runlySetup.show(st) })
})()
