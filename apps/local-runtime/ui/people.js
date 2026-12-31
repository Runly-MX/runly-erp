// Cajeros: who may use this register. Anyone can read the list; adding or taking someone out asks for an administrator's own
// account, used once. New users, their permissions and their password live in Runly on the web.
(() => {
  const { h, icon, btn } = window.RunlyPosUI
  const { invoke } = window.runly
  const A = window.runlyAccount
  const role = (u) => (u.capabilities?.includes('device.recover') ? 'Puede autorizar' : 'Caja')
  const named = (b, u) => { b.setAttribute('aria-label', `${b.textContent}: ${u.name ?? 'Sin nombre'}`); return b }
  const newPin = () => ({ a: A.field('PIN nuevo', { type: 'password', inputMode: 'numeric', maxLength: 12, required: true }, 'De 6 a 12 números, no todos iguales. Pídele que lo escriba.'), b: A.field('Repite el PIN', { type: 'password', inputMode: 'numeric', maxLength: 12, required: true }) })
  const done = () => { window.runly.refresh(); open() }

  async function open() {
    const s = await invoke('identity_status'), users = s?.grant?.users ?? []
    const d = h('dialog.dialog', { attrs: { 'aria-label': 'Cajeros' } })
    const go = (fn) => () => { d.close(); fn() }
    const row = (u) => h('li', {}, icon('user-round'), h('span', {}, h('b', {}, u.name ?? 'Sin nombre'), h('small', {}, `${role(u)} · ${u.enrolled ? 'con PIN' : 'sin PIN, todavía no puede entrar'}`)),
      named(btn(u.enrolled ? 'Cambiar PIN' : 'Crear PIN', go(() => A.pin(open, u.userId))), u),
      users.length > 1 ? named(btn('Quitar', go(() => remove(u))), u) : null)
    d.append(h('div.dialog-in', {},
      h('header', {}, h('span.dialog-ic', {}, icon('users', 22)), h('div', {}, h('h2', {}, 'Cajeros'), h('p', {}, 'Quién puede entrar a esta caja')), h('button.iconbtn', { type: 'button', onclick: () => d.close(), attrs: { 'aria-label': 'Cerrar' } }, icon('x'))),
      h('div.dialog-body', {}, h('ul.config-list', { id: 'peopleList' }, users.map(row)), h('p.sub', {}, 'Si alguien todavía no aparece, agrégalo primero en Runly: Punto de venta > Administración > Cajeros.')),
      h('footer', {}, btn('Cerrar', () => d.close()), btn('Agregar cajero', go(find), { kind: 'primary' }))))
    d.onclose = () => d.remove()
    document.getElementById('app').append(d); d.showModal()
  }

  function find() {
    const a = A.account()
    A.dialog({ ic: 'user-plus', title: 'Agregar cajero', text: 'Entra con una cuenta de administrador para ver quién puede vender.', body: [a.user.node, a.pass.node], action: 'Buscar personas', submit: async () => {
      const who = { identifier: a.user.input.value.trim(), password: a.pass.input.value }
      const [r, s] = await Promise.all([invoke('identity_people', who), invoke('identity_status')])
      a.pass.input.value = ''
      const here = new Set((s?.grant?.users ?? []).map((u) => u.userId)), rest = (r.users ?? []).filter((u) => !here.has(u.userId))
      if (!rest.length) throw new Error('NOBODY_TO_ADD')
      choose(who, rest)
    } })
  }

  function choose(who, rest) {
    const person = A.field('Persona', { options: rest.map((u) => [u.userId, `${u.name ?? 'Sin nombre'} · ${role(u)}`]) }), p = newPin()
    A.dialog({ ic: 'user-plus', title: 'Elige a la persona', text: 'Podrá entrar a esta caja con su PIN.', body: [person.node, h('div.pair', {}, p.a.node, p.b.node)], action: 'Agregar a esta caja', submit: async () => {
      const pin = p.a.input.value
      if (!window.runlyPin.valid(pin)) throw new Error('PIN_FORMAT')
      if (pin !== p.b.input.value) throw new Error('PIN_DIFFERENT')
      await invoke('identity_people', { ...who, add: person.input.value, pin })
      window.runlyLogin.remember(person.input.value, pin.length)
      p.a.input.value = p.b.input.value = ''; who.password = ''
      done()
    } })
  }

  function remove(u) {
    const a = A.account()
    A.dialog({ ic: 'user-minus', title: `Quitar a ${u.name ?? 'esta persona'}`, text: 'Dejará de entrar a esta caja. Sus ventas se conservan y sigue en Runly.', body: [a.user.node, a.pass.node], action: 'Quitar de esta caja', submit: async () => {
      await invoke('identity_people', { identifier: a.user.input.value.trim(), password: a.pass.input.value, remove: u.userId })
      a.pass.input.value = ''
      done()
    } })
  }
  window.runlyPeople = { open }
})()
