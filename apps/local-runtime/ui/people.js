// Cajeros: who may use this register. Anyone can read the list; adding or taking someone out asks for an administrator's own
// account, used once. A cashier can be picked or created here (saved in Recursos Humanos); Runly users, their permissions
// and their password live in Runly on the web.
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
      h('div.dialog-body', {}, h('ul.config-list', { id: 'peopleList' }, users.map(row)), h('p.sub', {}, 'Con Agregar cajero puedes elegir a alguien de Recursos Humanos o crear a una persona nueva.')),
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
      const taken = new Set([...here, ...(r.users ?? []).map((u) => u.userId)]), employees = (r.employees ?? []).filter((e) => !taken.has(e.personId))
      if (!rest.length && !employees.length && !r.canCreate) throw new Error('NOBODY_TO_ADD')
      choose(who, rest, employees, r.canCreate, (r.employees ?? []).length >= 30)
    } })
  }

  function choose(who, rest, employees, canCreate, capped) {
    const groups = [
      ['Ya pueden vender', rest.map((u) => [u.userId, `${u.name ?? 'Sin nombre'} · ${role(u)}`])],
      ['De Recursos Humanos', employees.map((e) => [e.id, [e.name, e.jobTitle].filter(Boolean).join(' · ')])],
    ].filter(([, list]) => list.length)
    const person = A.field('Persona', { options: groups }), p = newPin()
    let mode = groups.length ? 'pick' : 'new'
    const as = A.field('Función', { options: [['CASHIER', 'Cajero: vende y cobra'], ['SUPERVISOR', 'Supervisor: también autoriza']] })
    const first = A.field('Nombre', { type: 'text', maxLength: 80 }), last = A.field('Apellidos', { type: 'text', maxLength: 80 }, 'La persona también se guarda en Recursos Humanos.')
    const names = h('div.pair', {}, first.node, last.node)
    const isNew = () => mode === 'new', employee = () => !isNew() && employees.some((e) => e.id === person.input.value)
    const how = groups.length && canCreate ? window.runlyForms.choice('Cómo agregarla', [['pick', 'Elegir a alguien', 'users'], ['new', 'Crear persona nueva', 'user-plus']], mode, (v) => { mode = v; sync() }) : null
    const note = canCreate ? (capped ? 'Se muestran 30 personas de Recursos Humanos. A las demás agrégalas en Runly: Punto de venta > Administración > Cajeros.' : null) : 'Para crear a una persona nueva desde aquí, Runly debe estar actualizado y tu cuenta debe poder configurar Punto de venta. También puedes crearla en la web: Punto de venta > Administración > Cajeros.'
    const sync = () => {
      person.node.hidden = isNew(); as.node.hidden = !(isNew() || employee()); names.hidden = !isNew()
      first.input.required = last.input.required = isNew()
    }
    person.input.onchange = sync; sync()
    // Set once the person is saved as cashier: pressing the button again never creates them twice.
    let hired = null
    A.dialog({ ic: 'user-plus', title: 'Agregar cajero', text: 'Podrá entrar a esta caja con su PIN.', body: [how, person.node, names, as.node, h('div.pair', {}, p.a.node, p.b.node), note ? h('p.sub', {}, note) : null].filter(Boolean), action: 'Agregar a esta caja', submit: async () => {
      const pin = p.a.input.value
      if (!window.runlyPin.valid(pin)) throw new Error('PIN_FORMAT')
      if (pin !== p.b.input.value) throw new Error('PIN_DIFFERENT')
      if (!hired && (isNew() || employee())) {
        const hire = { role: as.input.value, ...(isNew() ? { firstName: first.input.value.trim(), lastName: last.input.value.trim() } : { employeeId: person.input.value }) }
        hired = (await invoke('identity_people', { ...who, hire }).catch((e) => { throw /VALIDATION_ERROR/.test(String(e)) ? new Error('PERSON_INVALID') : e })).userId
        for (const b of [...(how?.children ?? []), ...[person, as, first, last].map((f) => f.input)]) b.disabled = true
      }
      const userId = hired ?? person.input.value
      await invoke('identity_people', { ...who, add: userId, pin })
      window.runlyLogin.remember(userId, pin.length)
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
