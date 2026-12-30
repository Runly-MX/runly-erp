// F05-A: local analytics of THIS register (analytics-v1 computed by Rust over its own sealed documents). It shows what
// Rust returns; the only logic here is choosing the period and writing the CSV. It is the register's data, never the company's.
(() => {
  const { money: fmt, when: fmtWhen, day: fmtDay } = window.RunlyPosUI
  const P = window.runlyPos
  const $ = (id) => document.getElementById(id)
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e }
  const btn = (text, onclick, secondary = true) => el('button', { type: 'button', textContent: text, onclick, className: secondary ? 'secondary' : '' })
  const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x }
  const PERIODS = {
    today: ['Hoy', () => [startOfDay(new Date()), null]],
    d7: ['7 días', () => { const d = startOfDay(new Date()); d.setDate(d.getDate() - 6); return [d, null] }],
    d30: ['30 días', () => { const d = startOfDay(new Date()); d.setDate(d.getDate() - 29); return [d, null] }],
    month: ['Este mes', () => { const d = startOfDay(new Date()); d.setDate(1); return [d, null] }],
  }
  let period = 'today'
  let last = null
  const UNITS = { PIECE: 'pz', KILOGRAM: 'kg', GRAM: 'g', LITER: 'L', MILLILITER: 'ml', METER: 'm', CENTIMETER: 'cm' }
  const METHODS = { CASH: 'Efectivo', CARD: 'Tarjeta', TRANSFER: 'Transferencia' }
  const csvCell = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`; return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }

  function range() {
    const [from] = PERIODS[period][1]()
    const to = startOfDay(new Date()); to.setDate(to.getDate() + 1) // end of today, exclusive
    return { from: from.getTime(), to: to.getTime() }
  }
  const stat = (label, value, sub) => el('div', { className: 'panel' }, el('span', { className: 'sub', textContent: label }), el('strong', { className: 'tot', textContent: value }), ...(sub ? [el('span', { className: 'sub', textContent: sub })] : []))
  const section = (title, rows, empty) => [el('li', { className: 'list-title', textContent: title }), ...(rows.length ? rows : [el('li', { className: 'sub', textContent: empty })])]
  const line = (left, right) => el('li', {}, el('span', { textContent: left }), el('strong', { textContent: right }))

  function render(a) {
    last = a
    const c = a.current, s = a.scope
    const out = $('tillout'); out.textContent = ''
    const head = el('li', {}, el('span', { className: 'pill warn', textContent: s.restrictedToOwn ? 'Información local · solo tus operaciones' : 'Información local de esta caja' }))
    out.append(head)
    const sync = []
    if (s.pendingSync > 0) sync.push(`${s.pendingSync} operaciones pendientes de sincronizar: las cifras pueden cambiar al consolidar`)
    if (s.attention > 0) sync.push(`${s.attention} requieren atención`)
    if (s.capped) sync.push('periodo demasiado grande: elige menos días, el resultado está incompleto')
    sync.push(s.lastSyncAt ? `última sincronización ${fmtWhen(s.lastSyncAt)}` : 'sin sincronización registrada')
    out.append(el('li', { className: 'sub', textContent: sync.join(' · ') }))
    const grid = el('li', { className: 'stats' },
      stat('Ventas netas', `$${fmt(c.netTotal)}`, `Brutas $${fmt(c.salesTotal)}`), stat('Transacciones', String(c.transactions), `Ticket promedio ${c.avgTicket == null ? '-' : `$${fmt(c.avgTicket)}`}`),
      stat('Descuentos', `$${fmt(c.discounts)}`), stat('Devoluciones', `$${fmt(c.returns.total)}`, `${c.returns.documents} documentos`), stat('Cancelaciones', `$${fmt(c.cancellations.total)}`, `${c.cancellations.documents} documentos`), stat('Impuestos (netos)', `$${fmt(c.netTax)}`))
    out.append(grid, el('li', { className: 'sub', textContent: `Costo y utilidad: se consultan en Runly.` }))
    out.append(...section('Ventas por día', a.series.map((d) => line(`${new Date(`${d.key}T12:00:00`).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })} · ${d.transactions} ${d.transactions === 1 ? 'venta' : 'ventas'}`, `$${fmt(d.netTotal)}`)), 'Sin ventas en el periodo'))
    out.append(...section('Formas de pago', a.payments.map((p) => line(METHODS[p.method] ?? p.method, `cobrado $${fmt(p.collected)} · devuelto $${fmt(p.refunded)} · neto $${fmt(p.net)}`)), 'Sin cobros'))
    out.append(...section('Productos', a.topProducts.map((p) => line(p.label || p.key, `${Number(p.net)} ${UNITS[p.unit] ?? p.unit} · $${fmt(p.netTotal)}`)), 'Sin productos vendidos'))
    out.append(...section('Cantidades por unidad', a.quantities.map((q) => line(UNITS[q.unit] ?? q.unit, `vendidas ${Number(q.sold)} · devueltas ${Number(q.returned)} · neto ${Number(q.net)}`)), 'Sin cantidades'))
    if (a.operators) out.append(...section('Operadores', a.operators.map((o) => line(o.key.slice(-6), `${o.transactions} trans. · $${fmt(o.netTotal)}`)), 'Sin operadores'))
    out.append(...section('Cortes de caja', a.sessions.map((x) => line(`${fmtWhen(x.openedAt)} · ${x.state === 'CLOSED' ? 'cerrada' : 'abierta'}`,
      `apertura $${fmt(x.opening)} · cobros $${fmt(x.cashSales)} · entradas $${fmt(x.cashIn)} · retiros $${fmt(x.cashOut)} · dev. $${fmt(x.refundOut)} · esperado ${x.expected == null ? 'oculto' : `$${fmt(x.expected)}`} · contado ${x.counted == null ? '-' : `$${fmt(x.counted)}`} · dif. ${x.difference == null ? '-' : `$${fmt(x.difference)}`}`)), 'Sin cortes en el periodo'))
    if (a.inventory) out.append(...section('Existencia autorizada a esta caja (parte de la sucursal, no adicional)', a.inventory.rows.map((r) => line(`${r.name ?? r.itemId} (${r.sku ?? '-'})`, `${Number(r.available)} ${UNITS[r.unit] ?? r.unit} disponibles de ${Number(r.assigned)}`)), 'Sin cuotas asignadas'))
  }

  function csv() {
    if (!last) return
    const a = last, c = a.current
    const rows = [['Reporte', 'Analítica local de la caja'], ['Periodo', `${fmtDay(a.from)} a ${fmtDay(a.to - 1)}`], ['Alcance', `Local (terminal ${a.scope.terminalId})${a.scope.partial ? ' - parcial' : ''}${a.scope.pendingSync ? `, ${a.scope.pendingSync} operaciones pendientes de sincronizar` : ''}`], [],
      ['Día', 'Transacciones', 'Brutas', 'Descuentos', 'Impuestos', 'Devoluciones', 'Cancelaciones', 'Netas (c/imp.)'],
      ...a.series.map((d) => [d.key, d.transactions, d.grossSales, d.discounts, d.tax, d.returns.total, d.cancellations.total, d.netTotal]),
      ['Total', c.transactions, c.grossSales, c.discounts, c.tax, c.returns.total, c.cancellations.total, c.netTotal], [],
      ['Producto', 'Unidad', 'Vendido', 'Devuelto', 'Neto', 'Venta neta (c/imp.)'], ...a.topProducts.map((p) => [p.label, p.unit, p.sold, p.returned, p.net, p.netTotal])]
    const url = URL.createObjectURL(new Blob([`﻿${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' }))
    const link = el('a', { href: url, download: `analitica-local-${new Date(a.from).toLocaleDateString('sv-SE')}.csv` }); document.body.append(link); link.click(); link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  async function load() {
    const live = window.runlySheet.live()
    try {
      const a = await invoke('pos_till', { action: 'analytics', args: range() })
      if (!live()) return
      if (a?.ok === false) { P.say(P.explain(a), 'bad'); return }
      render(a)
    } catch (e) { P.say(P.explain(e), 'bad') }
  }
  $('tillAnalytics').onclick = () => {
    const f = $('tillform'); f.textContent = ''
    f.append(el('div', { className: 'row' },
      ...Object.entries(PERIODS).map(([k, [label]]) => { const b = btn(label, () => { period = k; [...f.querySelectorAll('[data-period]')].forEach((x) => x.classList.toggle('secondary', x.dataset.period !== k)); load() }, k !== period); b.dataset.period = k; return b }),
      btn('Exportar CSV', csv), btn('Imprimir', () => window.print())))
    load()
  }
})()
