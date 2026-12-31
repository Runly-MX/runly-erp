// Forms of the register: one way to label a field, one way to ask something inside the panel and one way to have a
// supervisor authorize (chosen by name, never by typing an id). Rust still decides every authorization and amount.
(() => {
  const { h, icon, btn } = window.RunlyPosUI
  const waiting = new Set() // questions on screen: closing the panel answers all of them with "no"

  /** Label above its control. `name` is the accessible name when the visible label is friendlier than the technical one. */
  function labeled(label, control, { hint, name } = {}) {
    control.setAttribute('aria-label', name ?? label)
    if (control.type === 'checkbox') return h('label.chk', {}, control, h('span', {}, label, hint ? h('small', {}, hint) : null))
    return h('label.fld', {}, h('span', {}, label), control, hint ? h('small', {}, hint) : null)
  }
  /** Big money field: the figure the person is counting is the first thing they see. */
  function amount(label, value = '') {
    const input = h('input', { inputMode: 'decimal', autocomplete: 'off', placeholder: '0.00', value, attrs: { 'aria-label': label } })
    return { input, node: h('label.amount', {}, h('span', {}, label), h('span.amount-in', {}, h('i', {}, '$'), input)) }
  }
  /** One of a few options, all visible. */
  function choice(label, options, value, onchange) {
    const node = h('div.seg.seg-fill', { attrs: { role: 'radiogroup', 'aria-label': label } })
    const set = (v) => { for (const b of node.children) { const on = b.dataset.v === v; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1 } }
    node.append(...options.map(([v, t, ic]) => h('button', { type: 'button', dataset: { v }, attrs: { role: 'radio' }, onclick: () => { set(v); onchange(v) } }, ic ? icon(ic, 18) : null, t)))
    node.onkeydown = (e) => { const i = [...node.children].indexOf(document.activeElement); const n = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (i < 0 || !n) return; e.preventDefault(); const b = node.children[(i + n + node.children.length) % node.children.length]; b.click(); b.focus() }
    set(value); return node
  }
  /** Titled block. Every settings screen is a stack of these. */
  const card = (title, text, ...kids) => h('section.panel', {}, h('div.panel-head', {}, h('h3', {}, title), text ? h('p.sub', {}, text) : null), ...kids)
  const more = (title, ...kids) => h('details.fold', {}, h('summary', {}, title), h('div.fold-in', {}, ...kids))

  /** Who can authorize here: another person with a PIN on this register, supervisor and allowed to do this very thing. */
  function supervisors(capability) {
    const s = window.runly?.identity, me = typeof s?.operator === 'string' ? s.operator : s?.operator?.userId
    return (s?.grant?.users ?? []).filter((u) => u.enrolled && u.userId !== me && u.capabilities?.includes('device.recover') && (!capability || u.capabilities.includes(`pos.${capability}`)))
  }
  function supervisorFields(capability) {
    const users = supervisors(capability)
    const who = h('select', {}, users.map((u) => h('option', { value: u.userId }, u.name ?? `Supervisor ${u.userId.slice(-6)}`)))
    const pin = h('input', { type: 'password', inputMode: 'numeric', autocomplete: 'off', maxLength: 12, placeholder: '6 a 12 números' })
    const node = users.length
      ? h('div.row', {}, labeled('Quién autoriza', who, { name: 'Supervisor' }), labeled('Su PIN', pin, { name: 'PIN del supervisor' }))
      : h('div.note', {}, icon('info', 18), h('span', {}, 'Hace falta otra persona que pueda autorizar y que tenga PIN en esta caja. Un administrador lo crea en Más > Crear o cambiar un PIN.'))
    return { node, pin, any: users.length > 0, get value() { return who.value && pin.value ? { userId: who.value, pin: pin.value } : null } }
  }

  /** A question inside the panel (or wherever the person is looking). Resolves true with the primary button or Enter. */
  function prompt({ into = document.getElementById('tillform'), title, text, fields = [], action = 'Aceptar', keep = 'Cancelar', valid = () => true }) {
    return new Promise((resolve) => {
      const err = h('p.sub.bad', { attrs: { role: 'alert' } })
      const end = (v) => { waiting.delete(end); form.remove(); resolve(v) }
      const form = h('form.panel.ask', { noValidate: true, dataset: { scanSensitive: '1' }, onsubmit: (e) => { e.preventDefault(); e.stopPropagation(); const v = valid(); if (v === true) end(true); else err.textContent = v } },
        h('div.panel-head', {}, h('h3', {}, title), text ? h('p.sub', {}, text) : null), ...fields, err,
        h('div.acts', {}, h('button', { type: 'submit' }, action), btn(keep, () => end(false))))
      form.onkeydown = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false) } else if (e.key === 'Enter') e.stopPropagation() }
      waiting.add(end); into.append(form)
      form.scrollIntoView({ block: 'nearest' }); form.querySelector('input:not([type=checkbox]), textarea, select')?.focus()
    })
  }
  /** One line of text. null when the person changes their mind. */
  async function text(label, { into, hint, value = '', action, optional = false } = {}) {
    const input = h('input', { autocomplete: 'off', maxLength: 200, value })
    input.setAttribute('aria-label', label) // the title of the question is its visible label
    const ok = await prompt({ into, title: label, text: hint, action, fields: [input], valid: () => optional || !!input.value.trim() || 'Escríbelo para continuar.' })
    return ok ? input.value.trim() : null
  }
  /** { userId, pin } for one call; never stored. */
  async function supervisor(capability, { into, text: why = 'Otra persona con permiso escribe su PIN. Solo sirve para esta acción.' } = {}) {
    const s = supervisorFields(capability)
    if (!s.any) { window.runlyPos?.say('Nadie más puede autorizar en esta caja: falta otra persona con PIN y permiso', 'bad'); return null }
    const p = prompt({ into, title: 'Autorización de un supervisor', text: why, fields: [s.node], action: 'Autorizar', valid: () => !!s.value || 'Escribe el PIN de quien autoriza.' })
    s.pin.focus()
    return (await p) ? s.value : null
  }
  /** A card charged on the terminal connected to this register: its approval is the 10 characters Runly gives, a bank's has fewer. */
  const byTerminal = (x) => /^[A-Z0-9]{10}$/.test(x?.authCode ?? '')
  /** Returns a charge a supervisor just took out of the sale. [text, tone]: if it fails, it stays in Conciliación with its money. */
  async function returnCharge(attemptId, x) {
    const r = await window.runly.invoke('tender_online', { action: 'cardRefund', args: { attemptId, authCode: x.authCode, amount: x.amount } }).catch((e) => ({ ok: false, reason: String(e) }))
    return r?.ok === false ? ['No se pudo devolver a la tarjeta. Quedó en Conciliación, en Runly: devuélvelo desde ahí o revierte el cargo en la terminal.', 'bad'] : ['El dinero regresa a la tarjeta', 'ok']
  }
  window.runlyForms = { byTerminal, returnCharge, labeled, amount, choice, card, more, supervisors, supervisorFields, prompt, text, supervisor, cancelAll() { for (const end of [...waiting]) end(false) } }
})()
