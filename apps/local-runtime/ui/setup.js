// First start of Runly POS on a new terminal. An administrator links it without typing ids: address of their Runly and
// their account (used for these calls only, never stored), outlet and register, then who will use it with a PIN each.
// Then the first download runs here with its result shown. Every step can go back without losing what was typed. Nothing
// is sold until the runtime has every required resource (it refuses sales otherwise; this screen only explains why).
(() => {
  const { invoke } = window.runly
  const { h, icon } = window.RunlyPosUI
  const $ = (id) => document.getElementById(id)
  const KEY = 'runly.instanceUrl'
  const STEPS = [['Conectar', 'Tu Runly y tu cuenta', 'Conecta esta caja'], ['Elegir la caja', 'Sucursal y equipo', '¿Qué caja es este equipo?'], ['Personas', 'Un PIN para cada quien', '¿Quién usará esta caja?'], ['Preparar', 'Productos y folios', 'Preparando la caja']]
  const fresh = () => ({ url: localStorage.getItem(KEY) ?? '', fp: '', user: '', pass: '', picked: new Map() })
  let draft = fresh(), creds = null, options = null

  const field = (label, input, hint) => h('label.field', {}, h('span', {}, label), input, hint ? h('small', {}, hint) : null)
  const action = (text, onclick, cls = 'btn-primary') => h(`button.btn.${cls}.btn-lg`, { type: 'button', onclick, textContent: text })
  const submitBtn = (text) => h('button.btn.btn-primary.btn-lg', { type: 'submit', textContent: text })
  const back = (to) => h('button.btn.btn-soft.btn-lg', { type: 'button', textContent: 'Atrás', onclick: () => { status(''); to() } })
  function show(step, ...nodes) {
    $('setupTitle').textContent = STEPS[step][2]
    $('setupCount').textContent = `Paso ${step + 1} de ${STEPS.length}`
    $('setupSteps').replaceChildren(...STEPS.map(([t, sub], i) => h('li', { attrs: { 'aria-current': i === step ? 'step' : null, 'data-done': i < step } }, h('i', {}, i < step ? icon('check', 16) : String(i + 1)), h('span', {}, t, h('small', {}, sub)))))
    $('setupBody').replaceChildren(...nodes.filter(Boolean))
    $('setupBody').parentElement.scrollTop = 0
  }
  function status(text, cls = '') { const s = $('setupMsg'); s.textContent = text; s.className = `sub ${cls}` }
  const fail = (err) => status(window.runlyMessage(err), 'bad')

  // A disconnected register keeps its sales on disk; its way out is the supervised recovery on the Conexión screen. The
  // wizard steps aside (skip) or the recovery form stays covered.
  const recoveryButton = () => h('button.btn.btn-soft.btn-lg', { type: 'button', id: 'setupRecovery', textContent: 'Recuperar ventas pendientes',
    onclick: async () => { delete $('setup').dataset.after; delete $('setup').dataset.relink; $('setup').dataset.skip = '1'; await window.runly.refresh(); window.runlyAirflow?.go('sync') } })

  function stepConnect() {
    creds = null
    const url = h('input', { id: 'setupUrl', value: draft.url, autocomplete: 'off', autocapitalize: 'none', spellcheck: false, inputMode: 'url', placeholder: 'tu-tienda.com', attrs: { autocorrect: 'off' } })
    // F03-A: only for a Runly Edge (local server of the outlet). Hidden for everybody else: they never need it.
    const fp = h('input', { id: 'setupFingerprint', value: draft.fp, autocomplete: 'off', spellcheck: false })
    const user = h('input', { id: 'setupUser', value: draft.user, ...window.runlyAccount.IDENTIFIER })
    const pass = h('input', { id: 'setupPass', value: draft.pass, type: 'password', autocomplete: 'current-password' })
    const go = submitBtn('Conectar')
    const form = h('form.setup-grid', { noValidate: true },
      field('Dirección de tu Runly', url, 'La que ves en el navegador cuando entras a Runly, con o sin https.'),
      h('details.su-more', { open: !!draft.fp }, h('summary', {}, 'Mi tienda tiene su propio servidor local'), field('Huella del servidor', fp, 'Aparece en la administración del servidor local. Si no sabes qué es, déjala vacía.')),
      field('Correo o usuario del administrador', user), field('Contraseña', pass, 'Solo se usa para conectar la caja; no se guarda aquí.'), h('div.row', {}, go))
    form.onsubmit = async (e) => {
      e.preventDefault()
      Object.assign(draft, { url: url.value.trim(), fp: fp.value.trim(), user: user.value.trim(), pass: pass.value })
      if (!draft.url || !draft.user || !draft.pass) return status('Escribe la dirección, tu correo o usuario y tu contraseña.', 'bad')
      go.disabled = true; status('Conectando con tu Runly…')
      const input = { apiUrl: draft.url.replace(/\/+$/, ''), identifier: draft.user, password: draft.pass, edgeFingerprint: draft.fp || null }
      try {
        if (input.edgeFingerprint) await invoke('edge_probe', { apiUrl: input.apiUrl, fingerprint: input.edgeFingerprint })
        options = await invoke('identity_provision_options', { input })
        if (!options.companies?.length) throw new Error('PERMISSION_DENIED')
        creds = { ...input, apiUrl: options.apiUrl ?? input.apiUrl } // the runtime found the API behind whatever page address was pasted
        status('')
        if (options.companies.length === 1) await pickCompany(options.companies[0].id); else stepCompany()
      } catch (err) { fail(err); if (/WRONG_INSTANCE/.test(String(err)) && !$('setupReset')) go.after(h('button.btn.btn-soft.btn-lg', { type: 'button', id: 'setupReset', textContent: 'Empezar de cero', onclick: () => window.runlyConfig.reset() })) } finally { go.disabled = false }
    }
    // A second register of the same shop, or this one after starting over: the file brings the address, never the account.
    const fromFile = h('button.linkbtn', { type: 'button', id: 'setupFile', textContent: 'Tengo un archivo de configuración', onclick: async () => {
      try { const cfg = await window.runlyConfig.loadAddress(); if (!cfg) return; if (cfg.instanceUrl) { url.value = cfg.instanceUrl.replace(/\/api$/, ''); draft.url = url.value } status('Listo. Cuando la caja esté conectada, carga el mismo archivo en Más > Configuración de la caja para agregar tus impresoras y lectores.', 'ok') } catch (e) { fail(e) }
    } })
    show(0, form, h('div.row', {}, fromFile))
    if (sessionStorage.getItem('runly.resetNote')) { sessionStorage.removeItem('runly.resetNote'); form.before(h('div.note', {}, h('span', {}, 'Este equipo quedó como nuevo. Cuando puedas, desconecta también la caja anterior en Runly: Identidad > Cajas conectadas.'))) }
    invoke('identity_status').then((id) => { if (id?.revoked && form.isConnected) form.before(h('div.note', {}, h('span', {}, h('strong', {}, 'Esta caja fue desconectada desde Runly. '), 'Tus ventas siguen guardadas aquí. Si quedó alguna sin enviar, recupérala primero.'), recoveryButton())) }).catch(() => {})
    if (matchMedia('(pointer:fine)').matches) url.focus()
  }

  function stepCompany() {
    const sel = h('select', { id: 'setupCompany' }, options.companies.map((c) => h('option', { value: c.id }, c.name ?? c.id)))
    if (draft.companyId) sel.value = draft.companyId
    show(1, h('div.setup-grid', {}, field('Empresa', sel), h('div.row', {}, back(stepConnect), action('Continuar', () => pickCompany(sel.value)))))
  }

  async function pickCompany(companyId) {
    status('Buscando tus sucursales y cajas…')
    try {
      const companies = options.companies
      options = { ...(await invoke('identity_provision_options', { input: { ...creds, companyId } })), companyId, companies }
      if (draft.companyId !== companyId) Object.assign(draft, { companyId, branchId: null, terminalId: null, label: null, picked: new Map() })
      status(''); stepTerminal()
    } catch (err) { fail(err) }
  }

  const toCompany = () => (options.companies.length > 1 ? stepCompany() : stepConnect())
  function stepTerminal() {
    if (!options.outlets?.length) return show(1, h('div.note', {}, 'Esta empresa todavía no tiene sucursales. Crea una en Runly: Punto de venta > Administración > Sucursales. Después vuelve aquí.'), h('div.row', {}, back(toCompany), action('Ya la creé, buscar otra vez', () => pickCompany(options.companyId))))
    const outlet = h('select', { id: 'setupOutlet' }, options.outlets.map((o) => h('option', { value: o.id }, o.name)))
    const terminal = h('select', { id: 'setupTerminal' }), warn = h('div.sub')
    const label = h('input', { id: 'setupLabel', maxLength: 80 })
    const validity = h('select', { id: 'setupValidity' }, [['7d', '7 días'], ['15d', '15 días'], ['30d', '30 días'], ['24h', '24 horas']].map(([value, t]) => h('option', { value }, t)))
    const next = action('Continuar', () => { keep(); if (terminal.value) stepOperators() })
    const keep = () => Object.assign(draft, { branchId: outlet.value, terminalId: terminal.value, label: label.value.trim(), validity: validity.value })
    const sync = () => {
      const t = options.terminals.find((x) => x.id === terminal.value)
      label.value = t ? `${t.name} (${/Android/i.test(navigator.userAgent) ? 'Android' : 'Windows'})` : ''
      warn.textContent = !t ? 'Esta sucursal todavía no tiene cajas. Crea una en Runly: Punto de venta > Administración > Cajas.' : t.deviceSeries ? `Sus tickets empezarán con ${t.deviceSeries}` : 'A esta caja le faltan sus folios. Créalos en Runly: Punto de venta > Administración > Cajas, botón "Crear folios". Sin ellos no podrá cobrar.'
      warn.className = `sub ${t?.deviceSeries ? 'ok' : 'warn'}`; next.disabled = !t
    }
    const fill = () => { terminal.replaceChildren(...options.terminals.filter((t) => t.outletId === outlet.value).map((t) => h('option', { value: t.id }, t.name))); sync() }
    outlet.onchange = fill; terminal.onchange = sync
    if (options.outlets.some((o) => o.id === draft.branchId)) outlet.value = draft.branchId
    fill()
    if (options.terminals.some((t) => t.id === draft.terminalId && t.outletId === outlet.value)) { terminal.value = draft.terminalId; sync(); if (draft.label) label.value = draft.label }
    if (draft.validity) validity.value = draft.validity
    show(1, h('div.setup-grid', {}, field('Sucursal', outlet), field('Caja', terminal), warn, field('Nombre de este equipo', label), field('Puede vender sin internet durante', validity, 'Al terminar ese tiempo, un administrador renueva el permiso con su cuenta.'),
      h('div.row', {}, back(() => { keep(); toCompany() }), next)))
  }

  function stepOperators() {
    const users = options.users ?? []
    if (!users.length) return show(2, h('div.note', {}, 'Nadie en esta empresa puede vender todavía. Agrega a tu cajero en Runly: Punto de venta > Administración > Cajeros. Después vuelve aquí.'), h('div.row', {}, back(stepTerminal), action('Ya lo agregué, buscar otra vez', () => pickCompany(options.companyId))))
    const rows = users.map((u) => {
      const kept = draft.picked.get(u.userId)
      const pinInput = (placeholder, i) => h('input', { type: 'password', inputMode: 'numeric', autocomplete: 'off', placeholder, maxLength: 12, disabled: !kept, value: kept?.[i] ?? '', attrs: { 'aria-label': `${placeholder} de ${u.name ?? 'usuario'}` } })
      const on = h('input', { type: 'checkbox', checked: !!kept }), pin = pinInput('PIN', 0), pin2 = pinInput('Repite el PIN', 1), err = h('small.bad'), pins = h('span.row', { hidden: !kept }, pin, pin2)
      on.onchange = () => { pins.hidden = pin.disabled = pin2.disabled = !on.checked; err.textContent = ''; if (on.checked) pin.focus() }
      const sup = u.capabilities.includes('device.recover') ? ' · puede autorizar' : ''
      return { u, on, pin, pin2, err, node: h('li', {}, h('label.row', {}, on, h('span', {}, `${u.name ?? 'Usuario'}${sup}`)), pins, err) }
    })
    const keep = () => { draft.picked = new Map(rows.filter((r) => r.on.checked).map((r) => [r.u.userId, [r.pin.value, r.pin2.value]])) }
    const nameOf = (list, id) => list?.find((x) => x.id === id)?.name, shop = [nameOf(options.outlets, draft.branchId), nameOf(options.terminals, draft.terminalId)].filter(Boolean).join(' · ')
    const go = action('Conectar esta caja', async () => {
      const chosen = rows.filter((r) => r.on.checked)
      if (!chosen.length) return fail('NO_OPERATORS')
      let bad = null
      for (const r of chosen) { const e = !window.runlyPin.valid(r.pin.value) ? 'PIN_FORMAT' : r.pin.value !== r.pin2.value ? 'PIN_DIFFERENT' : null; r.err.textContent = e ? window.runlyMessage(e) : ''; if (e) bad ??= r }
      if (bad) { status(`Revisa el PIN de ${bad.u.name ?? 'la persona marcada'}.`, 'bad'); return bad.pin.focus() }
      go.disabled = true; status('Conectando la caja…')
      try {
        await invoke('identity_provision', { input: { ...creds, companyId: options.companyId, branchId: draft.branchId, terminalId: draft.terminalId, label: draft.label || 'Caja', validity: draft.validity, operators: chosen.map((r) => ({ userId: r.u.userId, pin: r.pin.value })) } })
        $('setup').dataset.after = '1'; delete $('setup').dataset.relink
        localStorage.setItem(KEY, creds.apiUrl)
        localStorage.setItem('runly.place', shop) // only a label; the authority is the identity
        for (const r of chosen) window.runlyLogin.remember(r.u.userId, r.pin.value.length)
        creds = null; draft = fresh() // passwords and PINs leave memory with it
        await firstDownload()
      } catch (err) { fail(err); go.disabled = false; if (/RECOVER_PENDING_FIRST/.test(String(err)) && !$('setupRecovery')) go.after(recoveryButton()) }
    })
    // What is about to be linked, in one line, with the way back to correct it.
    const place = [nameOf(options.companies, options.companyId), shop].filter(Boolean).join(' · ')
    show(2, h('div.setup-review', { id: 'setupReview' }, icon('store', 20), h('span', {}, h('b', {}, place), h('small', {}, `${draft.label || 'Caja'} · permiso de ${{ '7d': '7 días', '15d': '15 días', '30d': '30 días', '24h': '24 horas' }[draft.validity] ?? draft.validity}`)), h('button.linkbtn', { type: 'button', textContent: 'Cambiar', onclick: () => { keep(); stepTerminal() } })),
      h('p.sub', {}, 'Marca a cada persona y pídele que escriba su PIN: de 6 a 12 números que no sean todos iguales.'), h('ul.setup-users', {}, rows.map((r) => r.node)), h('div.row', {}, back(() => { keep(); stepTerminal() }), go))
  }

  // Last step: download what is missing (idempotent, safe to repeat after an interruption), then explain every check with
  // the way out. "Ir a la caja" is only enabled when nothing needs a new link; the runtime refuses sales anyway.
  async function firstDownload() {
    status('Descargando productos, folios y formato de comprobante…')
    let r
    try { r = await invoke('sync_run', { baseUrl: '', real: true }) } catch (err) { r = { error: String(err) } } // empty: the address kept in the identity (D1)
    await readinessStep(r)
  }

  async function readinessStep(run = null) {
    const identity = await invoke('identity_status').catch(() => null)
    const st = (await invoke('sync_status').catch(() => null))?.status
    const c = run?.summary?.commercial ?? {}
    const folio = c.folio ? { error: c.folio.error, series: c.folio.ok ? [{ remaining: c.folio.remaining ?? Math.max(0, (c.folio.to ?? 0) - (c.folio.from ?? 0) + 1) }] : [] } : undefined
    const r = window.runlyReadiness.readiness(identity, st, { online: navigator.onLine, folio, quotasError: c.quotas?.error, mode: identity?.edge ? 'EDGE' : 'CENTRAL' })
    const why = run && !run.summary ? window.runlyMessage(run.error ?? 'UNREACHABLE') : null
    const FIX = { renew: ['Renovar', () => window.runlyAccount.renew(firstDownload)], pin: ['Crear PIN', () => window.runlyAccount.pin(readinessStep)] }
    const HELP = { identity: 'reconectar', authority: 'renovar', cashiers: 'pin', sync: 'enviar', connection: 'internet' }
    const failing = r.items.filter((i) => !i.ok), good = r.items.filter((i) => i.ok)
    const row = (i) => h('li', {}, h('span', {}, i.label), h(`span.pill.${i.ok ? 'ok' : i.blocking ? 'bad' : 'warn'}`, {}, i.detail), i.ok || !i.fix ? null : h('span.sub', {}, i.fix), !i.ok && FIX[i.action] ? h('button.btn.btn-soft', { type: 'button', textContent: FIX[i.action][0], onclick: FIX[i.action][1] }) : null, !i.ok && HELP[i.key] && !(i.key === 'identity' && !identity?.revoked) ? h('button.linkbtn', { type: 'button', textContent: 'Cómo se resuelve', onclick: () => window.runlyHelp.open(HELP[i.key]) }) : null)
    show(3, h('p', { className: `lead ${r.ready ? 'ok' : ''}` }, r.ready ? 'La caja está lista. Cada persona entra con su PIN.' : `Falta un paso para poder vender: ${r.blocking.map((b) => b.label.toLowerCase()).join(', ')}.${why ? ` ${why}` : ''}`),
      h('ul.setup-check', {}, [...failing, ...good].map(row)),
      h('div.row', {}, h(`button.btn.btn-lg.${r.ready ? 'btn-soft' : 'btn-primary'}`, { type: 'button', textContent: 'Reintentar descarga', onclick: firstDownload }),
        identity?.revoked ? recoveryButton() : null,
        r.needsLink ? h('button.btn.btn-soft.btn-lg', { type: 'button', textContent: 'Conectar de nuevo', onclick: () => { delete $('setup').dataset.after; $('setup').dataset.relink = '1'; draft = fresh(); stepConnect() } }) : null,
        h(`button.btn.btn-lg.${r.ready ? 'btn-primary' : 'btn-soft'}`, { type: 'button', textContent: 'Ir a la caja', disabled: r.needsLink, onclick: () => { delete $('setup').dataset.after; $('setup').dataset.skip = '1'; window.runly.refresh() } })))
    if (r.ready) $('setupTitle').textContent = 'Todo listo para vender'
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
