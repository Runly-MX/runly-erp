// F04-D customer display (second window). Passive: it has no capability and never calls the runtime. Rust pushes a closed
// projection (runly.customer-display/v1) built from state it authorized; this page only renders it with textContent.
(() => {
  const screen = document.getElementById('screen')
  const dark = matchMedia('(prefers-color-scheme: dark)'), theme = () => { document.body.dataset.theme = dark.matches ? 'dark' : 'light' } // AirFlow theme follows the system
  theme(); dark.addEventListener('change', theme)
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = String(text); return e }
  let lastSeq = 0, timer = null, welcome = { title: 'Bienvenido', message: '' }
  const UNIT = { KG: 'kg', L: 'L', M: 'm' }
  const money = (v, cur) => (v == null ? '' : `$${String(v).replace(/\B(?<!\.\d*)(?=(\d{3})+(?!\d))/g, ',')}${cur ? ` ${cur}` : ''}`)

  function showWelcome() {
    const c = el('div', 'center')
    screen.replaceChildren(c)
    c.append(el('h1', '', welcome.title || 'Bienvenido'))
    if (welcome.message) c.append(el('div', 'sub', welcome.message))
    screen.dataset.phase = 'WELCOME'
  }
  function cart(p, heading) {
    const box = el('div', 'lines')
    if (p.hiddenLines) box.append(el('div', 'sub', `y ${p.hiddenLines} artículos más`))
    for (const l of p.lines ?? []) {
      const row = el('div', 'line')
      const name = el('div', '', l.name ?? '')
      if (l.variant) name.append(el('div', 'sub', l.variant))
      if (l.discount) name.append(el('div', 'sub', `Descuento -${money(l.discount)}`))
      row.append(name, el('div', 'qty num', `${l.qty}${UNIT[l.unit] ? ` ${UNIT[l.unit]}` : ''} x ${money(l.unitPrice)}`), el('div', 'num', money(l.total)))
      box.append(row)
    }
    const t = p.totals ?? {}
    const tot = el('div', 'totals')
    const add = (k, v, cls = '') => { if (v != null) tot.append(el('div', cls, k), el('div', `num ${cls}`, v)) }
    add('Subtotal', money(t.subtotal)); if (t.discount) add('Descuentos', `-${money(t.discount)}`); add('Impuestos', money(t.tax)); add('Total', money(t.total, p.currency), 'total')
    screen.replaceChildren(el('h1', '', heading), box, tot)
    if (p.note) screen.append(el('div', 'note', p.note))
  }

  window.__runlyDisplay = (p) => {
    if (!p || typeof p !== 'object' || !(p.seq > lastSeq)) return
    lastSeq = p.seq
    clearTimeout(timer)
    if (p.welcome) welcome = p.welcome
    screen.dataset.phase = p.phase
    switch (p.phase) {
      case 'CART': cart(p, 'Su compra'); break
      case 'REVIEW': cart(p, 'Revise su compra'); break
      case 'PENDING': cart(p, 'Esperando el pago'); break
      case 'PROCESSING': cart(p, 'Procesando la venta...'); break
      case 'TEST': cart(p, 'Prueba de pantalla'); screen.prepend(el('div', 'tag', 'Prueba: no es una venta')); break
      case 'CONFIRMED': {
        const c = el('div', 'center')
        c.append(el('h1', 'ok', 'Gracias por su compra'), el('div', 'total', money(p.totals?.total, p.currency)))
        if (p.payment?.tendered && p.payment.tendered !== '0.00') c.append(el('div', '', `Efectivo recibido: ${money(p.payment.tendered)}`)) // a sale paid only by card hands over no cash
        if (p.payment?.change) c.append(el('div', 'total', `Cambio: ${money(p.payment.change)}`))
        screen.replaceChildren(c)
        timer = setTimeout(showWelcome, Number(p.returnAfterMs) || 8000)
        break
      }
      default: showWelcome()
    }
  }
  showWelcome()
})()
