// What an administrator does on a register that is already linked: renew its authorization to sell and give someone a PIN.
// Both ask for the administrator's own account and use it once; Rust talks to the stored instance and keeps nothing of it.
(() => {
  const { h, icon, btn } = window.RunlyPosUI
  const { invoke } = window.runly
  let n = 0
  // An option is [value, text]; [group title, [options]] makes an optgroup.
  const option = ([value, text]) => (Array.isArray(text) ? h('optgroup', { label: value }, text.map(option)) : h('option', { value }, text))
  function field(label, { options, ...props }, hint) {
    const id = `acc${++n}`, input = options ? h('select', { id }, options.map(option)) : h('input.input', { id, autocomplete: 'off', ...props })
    return { input, node: h('div.field', {}, h('label', { htmlFor: id }, label), input, hint ? h('p', {}, hint) : null) }
  }
  /** A dialog with a form: fixed header and footer, the fields scroll. `submit` returns nothing when done, or throws. */
  function open({ ic, title, text, body, action, submit, keep = 'Cancelar' }) {
    const d = h('dialog.dialog', { attrs: { 'aria-label': title } }), msg = h('p.sub', { attrs: { role: 'status', 'aria-live': 'polite' } })
    const close = () => d.close()
    const ok = h('button.btn.btn-primary', { type: 'submit' }, action)
    const form = h('form.dialog-in', { onsubmit: async (e) => {
      e.preventDefault(); ok.disabled = true; msg.className = 'sub'; msg.textContent = 'Un momento…'
      try { await submit(); close() } catch (err) { msg.className = 'sub bad'; msg.textContent = window.runlyMessage(err) } finally { ok.disabled = false }
    } },
      h('header', {}, h('span.dialog-ic', {}, icon(ic, 22)), h('div', {}, h('h2', {}, title), h('p', {}, text)), h('button.iconbtn', { type: 'button', onclick: close, attrs: { 'aria-label': 'Cerrar' } }, icon('x'))),
      h('div.dialog-body', {}, ...body, msg), h('footer', {}, btn(keep, close), ok))
    d.append(form); d.onclose = () => d.remove()
    document.getElementById('app').append(d); d.showModal(); (form.querySelector('input,select') ?? ok).focus()
  }
  // type=text on purpose: a user name is valid too, and type=email would refuse it. inputMode gives phones the e-mail keyboard.
  const IDENTIFIER = { type: 'text', inputMode: 'email', autocomplete: 'username', autocapitalize: 'none', spellcheck: false, attrs: { autocorrect: 'off' } }
  const account = () => ({ user: field('Correo o usuario del administrador', { ...IDENTIFIER, required: true }), pass: field('Contraseña', { type: 'password', autocomplete: 'current-password', required: true }, 'Solo se usa esta vez; no se guarda en la caja.') })
  const done = (after) => { window.runly.refresh(); after?.() }

  function renew(after) {
    const a = account()
    open({ ic: 'refresh-cw', title: 'Renovar el permiso para vender', text: 'Tus ventas y tu configuración no cambian.', body: [a.user.node, a.pass.node], action: 'Renovar', submit: async () => {
      const r = await invoke('identity_renew', { apiUrl: '', identifier: a.user.input.value.trim(), password: a.pass.input.value })
      a.pass.input.value = ''
      done(after)
      if (r.status === 'REVOKED') throw new Error('REVOKED')
    } })
  }
  async function pin(after, userId) {
    const s = await invoke('identity_status'), users = s?.grant?.users ?? []
    const who = field('Persona', { options: users.map((u) => [u.userId, `${u.name ?? 'Usuario'}${u.enrolled ? '' : ' (sin PIN)'}`]) })
    const p1 = field('PIN nuevo', { type: 'password', inputMode: 'numeric', maxLength: 12, required: true }, '6 a 12 números, no todos iguales.'), p2 = field('Repite el PIN', { type: 'password', inputMode: 'numeric', maxLength: 12, required: true })
    who.input.value = userId ?? (users.find((u) => !u.enrolled) ?? users[0])?.userId ?? ''
    const a = account()
    open({ ic: 'key-round', title: 'Crear o cambiar un PIN', text: 'Un administrador lo autoriza con su cuenta. Hace falta internet.', body: [who.node, h('div.pair', {}, p1.node, p2.node), h('div.pair', {}, a.user.node, a.pass.node)], action: 'Guardar PIN', submit: async () => {
      if (!window.runlyPin.valid(p1.input.value)) throw new Error('PIN_FORMAT')
      if (p1.input.value !== p2.input.value) throw new Error('PIN_DIFFERENT')
      await invoke('identity_enroll', { identifier: a.user.input.value.trim(), password: a.pass.input.value, userId: who.input.value, pin: p1.input.value })
      window.runlyLogin.remember(who.input.value, p1.input.value.length)
      for (const f of [p1, p2, a.pass]) f.input.value = ''
      done(after)
    } })
  }
  /** Same rule as the runtime (identity::valid_pin): saying it early is kindness, Rust is who refuses. */
  window.runlyPin = { valid: (p) => /^\d{6,12}$/.test(p) && !/^(\d)\1+$/.test(p) }
  window.runlyAccount = { IDENTIFIER, renew, pin, dialog: open, field, account }
})()
