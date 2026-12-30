// AirFlow closure D: quotes at the register. The central instance prices and keeps them (pos-quote-service); the
// register only asks it (quote_online, signed, online only) and, to charge one, builds a cart whose quoted lines keep
// the quoted price and cannot be edited. The import checks those lines against the quote and uses it once.
(() => {
  const { money: fmt, day: fmtDay } = window.RunlyPosUI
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
    return h('li', {}, h('span.two', {}, h('b', {}, `Cotización ${x.number}`), h('small', {}, `${STATUS[x.status] ?? x.status} · vence ${fmtDay(x.validUntilMs)}`)),
      h('strong', {}, `$${fmt(x.totalAmount)}`),
      h('span.row', {}, open ? act('Cobrar', () => charge(x)) : null,
        open || x.status === 'EXPIRED' ? act('Actualizar precios', async () => { const r = await call('refresh', { quoteId: x.id }); if (r) { P.say(`Cotización ${x.number} actualizada: $${fmt(r.quote.totalAmount)}`, 'ok'); show() } }) : null,
        open || x.status === 'EXPIRED' ? act('Cancelar', async () => { const r = await call('cancel', { quoteId: x.id }); if (r) { P.say(`Cotización ${x.number} cancelada`, 'ok'); show() } }) : null))
  }
  async function show(number = '') {
    const c = P.current, live = window.runlySheet.live(), F = window.runlyForms
    const field = h('input', { inputMode: 'numeric', autocomplete: 'off', placeholder: 'Déjalo vacío para ver las recientes', value: number })
    $('tillform').replaceChildren(h('form.finder', { dataset: { scanFree: '1' }, onsubmit: (e) => { e.preventDefault(); show(field.value.trim()) } }, F.labeled('Número de cotización', field), h('button.secondary', { type: 'submit' }, 'Buscar')),
      ...(c?.state === 'DRAFT' && c.lines?.length && !c.lines.some((l) => l.quote) ? [h('div.note.calm', {}, h('span', {}, `La venta abierta suma $${fmt(c.totals?.totalAmount ?? '')}. Guárdala como cotización para cobrarla otro día.`), btn('Cotizar esta venta', async () => {
        const r = await call('create', { cartId: c.cartId }); if (!r) return
        P.say(`Cotización ${r.quote.number} creada por $${fmt(r.quote.totalAmount)}`, 'ok'); show()
      }, { icon: 'file-text', kind: 'primary' }))] : []))
    out().replaceChildren(h('li.sub', {}, 'Buscando…'))
    const r = await q('list', number ? { number: Number(number) } : {}).catch((e) => ({ ok: false, reason: String(e) }))
    if (!live()) return
    const none = (ic, title, text) => h('li.none', {}, window.RunlyPosUI.empty(ic, title, text))
    if (!r?.ok) return out().replaceChildren(none('cloud-off', 'No pudimos consultar las cotizaciones', `${P.explain(r)}. Las cotizaciones necesitan internet.`))
    out().replaceChildren(...(r.quotes.length ? r.quotes.map(row) : [none('file-text', 'Sin cotizaciones', 'Agrega productos a una venta y vuelve aquí para cotizarla.')]))
  }
  $('tillQuotes').onclick = () => show()
})()
