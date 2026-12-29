// AirFlow D2: choose the sale's customer from the store's synced list (name and price group only). Rust re-prices the
// cart with the customer's group and records the customer on the sale; store credit and points are never offered here.
(() => {
  const { h, icon, btn } = window.RunlyPosUI
  const $ = (id) => document.getElementById(id)
  const P = window.runlyPos
  const button = $('customerBtn')
  let enabled = false

  /** The button shows only where the instance imports customers (the grant says so) and the sale can still change. */
  function update(c) {
    const show = enabled && (!c || (c.state === 'DRAFT' && !c.review?.length))
    if (button.hidden === show) button.hidden = !show
    button.setAttribute('aria-pressed', String(Boolean(c?.customer)))
    button.title = c?.customer ? `Cliente: ${c.customer.name}` : 'Elegir cliente'
  }
  async function refresh() {
    const r = await P.cart('customers', { query: '' }).catch(() => null)
    enabled = r?.enabled === true
    update(P.current)
  }
  async function choose(c, customerId) {
    const r = await P.run('setCustomer', { cartId: c.cartId, customerId })
    if (r) { P.render(r); P.say(customerId ? `Cliente: ${r.customer?.name ?? ''}` : 'Venta sin cliente', 'ok') }
    window.runlySheet.close()
  }
  async function open() {
    const c = await P.ensureCart(); if (!c) return
    if (!window.runlySheet.open('customer')) return
    const input = h('input', { type: 'search', autocomplete: 'off', placeholder: 'Nombre del cliente', attrs: { 'aria-label': 'Buscar cliente' } })
    const list = h('ul.pick-list', { attrs: { 'aria-label': 'Clientes' } })
    const search = async () => {
      const r = await P.cart('customers', { query: input.value.trim() }).catch((e) => ({ ok: false, reason: e }))
      if (r?.ok === false) { list.replaceChildren(h('li.sub.bad', {}, P.explain(r))); return }
      const found = r?.customers ?? []
      list.replaceChildren(...(found.length ? found.map((x) => h('li', {}, h('button.pick', { type: 'button', onclick: () => choose(c, x.id) },
        icon('user-round', 18), h('span', {}, x.name, x.priceGroup ? h('small', {}, ` · Grupo ${x.priceGroup}`) : null)))) : [h('li.sub', {}, 'Sin clientes con ese nombre')]))
    }
    let timer = null
    input.oninput = () => { clearTimeout(timer); timer = setTimeout(search, 150) }
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); list.querySelector('button.pick')?.click() } }
    const row = h('div.stack', {}, window.runlyForms.labeled('Nombre del cliente', input, { name: 'Buscar cliente' }), c.customer ? h('div.note.calm', {}, h('span', {}, `Ahora: ${c.customer.name}`), btn('Quitar cliente', () => choose(c, null), { icon: 'user-round-x' })) : null, list)
    row.dataset.scanSensitive = '1' // a barcode read never types into the customer search
    $('tillform').append(row); input.focus(); search()
  }
  button.onclick = open
  window.runlyRefreshed.push(() => refresh())
  window.runlyCustomer = { update, open }
})()
