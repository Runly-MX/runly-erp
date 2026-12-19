// AirFlow closure D: quotes at the register. The central instance prices and keeps them (pos-quote-service); the
// register only asks it (quote_online, signed, online only) and, to charge one, builds a cart whose quoted lines keep
// the quoted price and cannot be edited. The import checks those lines against the quote and uses it once.
(() => {
  const P = window.runlyPos
  const $ = (id) => document.getElementById(id)
  const { h, btn } = window.RunlyPosUI
  const q = (action, args = {}) => window.__TAURI_INTERNALS__.invoke('quote_online', { action, args })
  Object.assign(P.ERR, {
    // Only quote codes: generic ones (CAPABILITY_DENIED...) keep the register-wide wording.
    QUOTE_ITEM_UNAVAILABLE: 'Un producto de la cotización no está en el catálogo de esta caja: sincroniza',
    QUOTE_INVALID: 'Cotización no válida', QUOTE_DUPLICATE_PRODUCT: 'La cotización repite un producto: corrígela en la instancia', QUOTE_EXPIRED: 'La cotización venció: actualízala con los precios de hoy',
    QUOTE_NOT_CHARGEABLE: 'La cotización ya se cobró o se canceló', QUOTE_LINE_LOCKED: 'Línea de cotización: cantidad y precio no se modifican',
  })
  const STATUS = { DRAFT: 'Borrador', SENT: 'Enviada', EXPIRED: 'Vencida', CONVERTED: 'Cobrada', CANCELLED: 'Cancelada' }
  const ops = new Map() // quoteId -> opId: a second "Cobrar" after a lost reply opens the same cart
  const out = () => $('tillout')
  const fail = (r) => { out().replaceChildren(h('li.sub.bad', {}, P.explain(r))); return null }
  const call = async (action, args) => { const r = await q(action, args).catch((e) => ({ ok: false, reason: String(e) })); return r?.ok ? r : fail(r) }

  async function charge(quote) {
    const c = P.current
    if (c && c.state !== 'DRAFT') return P.say('Termina o suspende la venta actual antes de cobrar una cotización', 'bad')
    if (c?.lines?.length) return P.say('La venta actual tiene productos: cóbrala o suspéndela primero', 'bad')
    const fresh = await call('get', { quoteId: quote.id }); if (!fresh) return // the central's current status, not the listed one
    if (!ops.has(quote.id)) ops.set(quote.id, crypto.randomUUID())
    const r = await P.run('fromQuote', { opId: ops.get(quote.id), quote: fresh.quote })
    if (!r) return
    P.render(r); P.say(`Cotización ${quote.number} en la venta: precios fijos`, 'ok')
    window.runlyAirflow?.closeSheet(); P.focusScan()
  }
  const act = (label, fn) => btn(label, fn, { size: 'sm' })
  function row(x) {
    const open = ['DRAFT', 'SENT'].includes(x.status)
    return h('li', {}, h('span', {}, `Cotización ${x.number} · ${STATUS[x.status] ?? x.status} · vence ${new Date(x.validUntilMs).toLocaleDateString('es-MX')}`),
      h('strong', {}, `$${x.totalAmount}`),
      h('span.row', {}, open ? act('Cobrar', () => charge(x)) : null,
        open || x.status === 'EXPIRED' ? act('Actualizar precios', async () => { const r = await call('refresh', { quoteId: x.id }); if (r) { P.say(`Cotización ${x.number} actualizada: $${r.quote.totalAmount}`, 'ok'); show() } }) : null,
        open || x.status === 'EXPIRED' ? act('Cancelar', async () => { const r = await call('cancel', { quoteId: x.id }); if (r) { P.say(`Cotización ${x.number} cancelada`, 'ok'); show() } }) : null))
  }
  async function show(number = '') {
    const c = P.current
    const head = h('li', {}, h('span.row', {},
      c?.state === 'DRAFT' && c.lines?.length && !c.lines.some((l) => l.quote) ? btn('Cotizar esta venta', async () => {
        const r = await call('create', { cartId: c.cartId }); if (!r) return
        P.say(`Cotización ${r.quote.number} creada por $${r.quote.totalAmount}`, 'ok'); show()
      }, { icon: 'file-text' }) : null,
      btn('Buscar por número', async () => { const n = await P.ask('Número de cotización (vacío = recientes)'); if (n != null) show(n.trim()) })))
    out().replaceChildren(head, h('li.sub', {}, 'Consultando la instancia...'))
    const r = await q('list', number ? { number: Number(number) } : {}).catch((e) => ({ ok: false, reason: String(e) }))
    if (!r?.ok) return out().replaceChildren(head, h('li.sub.bad', {}, `${P.explain(r)}. Las cotizaciones necesitan conexión con la instancia.`))
    out().replaceChildren(head, ...(r.quotes.length ? r.quotes.map(row) : [h('li.sub', {}, 'Sin cotizaciones')]))
  }
  $('tillQuotes').onclick = () => show()
})()
