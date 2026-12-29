// Receipt layout v1 (F02-D): ONE algorithm that turns a receipt model into fixed-width monospace lines for 58/80 mm
// thermal paper. Used by the server (online POS print payloads, web preview), the future Edge, and ported line for line
// to Rust (apps/local-runtime/src-tauri/src/receipt.rs) for native printing; parity is pinned by shared vectors
// (src/__tests__/receipt-vectors.json, regenerated with scripts/make-receipt-vectors.mjs in apps/local-runtime).
// Amounts are never computed here except grouping digits and summing tax per rate in integer cents; every value
// comes from the immutable snapshot. Width is counted in Unicode code points (wide CJK glyphs are not handled).

export const RECEIPT_LAYOUT_VERSION = 1
export const PAPER = Object.freeze({ 58: { columns: 32, printableMm: 48 }, 80: { columns: 48, printableMm: 72 } })
export const MIN_COLUMNS = 24
export const MAX_COLUMNS = 64
const SYMBOL = { MXN: '$', USD: 'US$' }

const cp = (s) => [...s]
const len = (s) => cp(s).length
/** Control, C1 and bidi-override characters become spaces; runs of spaces collapse. */
/** F05-C0: the unit a measured quantity is shown with ("0.85 kg x 89.90"); a piece shows none. Same table as receipt.rs. */
export const unitSuffix = (u) => ({ KG: ' kg', L: ' L', M: ' m' })[u] ?? ''

export function clean(v) {
  return String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ').replace(/ {2,}/g, ' ').trim()
}
function chunks(word, w) { const c = cp(word), out = []; for (let i = 0; i < c.length; i += w) out.push(c.slice(i, i + w).join('')); return out }
export function wrap(v, w) {
  const out = []
  let cur = ''
  for (const word of clean(v).split(' ').filter(Boolean)) {
    for (const piece of len(word) > w ? chunks(word, w) : [word]) {
      if (!cur) cur = piece
      else if (len(cur) + 1 + len(piece) <= w) cur += ` ${piece}`
      else { out.push(cur); cur = piece }
    }
  }
  if (cur) out.push(cur)
  return out
}
export const right = (s, w) => ' '.repeat(Math.max(0, w - len(s))) + s
export const center = (s, w) => ' '.repeat(Math.floor(Math.max(0, w - len(s)) / 2)) + s
/** "Label ........ value" on one line when it fits; otherwise the label wraps and the value goes right-aligned below. */
export function pair(label, value, w) {
  // Labels are built here (user text inside them is already cleaned), so their leading indent is kept.
  const l = String(label), v = clean(value)
  if (len(l) + 1 + len(v) <= w) return [l + ' '.repeat(w - len(l) - len(v)) + v]
  return [...wrap(l, w), ...wrap(v, w).map((x) => right(x, w))]
}
const MONEY = /^(-?)(\d+)\.(\d{2})$/
/** "1234567.89" -> "1,234,567.89"; anything that is not a 2-decimal amount is printed as received. */
export function groupAmount(v) {
  const m = MONEY.exec(String(v ?? ''))
  if (!m) return clean(v)
  return `${m[1]}${m[2].replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${m[3]}`
}
export const withSymbol = (v, currency) => (SYMBOL[currency] ? `${SYMBOL[currency]}${groupAmount(v)}` : `${groupAmount(v)}${currency ? ` ${currency}` : ''}`)
export const toCents = (v) => { const m = MONEY.exec(String(v ?? '')); return m ? (m[1] ? -1n : 1n) * (BigInt(m[2]) * 100n + BigInt(m[3])) : null }
export const fromCents = (c) => { const n = c < 0n ? -c : c; return `${c < 0n ? '-' : ''}${n / 100n}.${String(n % 100n).padStart(2, '0')}` }
/** "16.0000" -> "16", "8.5000" -> "8.5" (rates are percentages, as in the catalog). */
export function ratePercent(v) {
  const s = String(v ?? '')
  if (!/^\d+(\.\d+)?$/.test(s)) return clean(s)
  const [i, f = ''] = s.split('.')
  const t = f.replace(/0+$/, '')
  return t ? `${i}.${t}` : i
}

/**
 * model: { kind: 'SALE'|'REFUND'|'CASH_CLOSE', folio: { text, legacyRef }, localTime, copy, copyNote,
 *   header: { businessName, address, phone, taxId, outletName, terminalName, cashierName, logo },
 *   lines: [{ quantity, name, variantLabel, sku, unitPrice, discountAmount, taxRate, taxAmount, totalAmount }],
 *   totals: { netBase, taxAmount, totalAmount, currency, extra: [[label, amount]] }, payments: [{ label, amount, tendered, change }],
 *   refs: [[label, value]] (server only, e.g. order number), rows: [[label, value]] (CASH_CLOSE), messages: [text], notice, documentId,
 *   options: { showLogo, showSku, showTaxBreakdown, showCashier } }
 * returns [{ t, b }] (t <= columns code points, b = bold) and at most one { logo } entry first.
 */
export function layoutReceipt(model, columns) {
  const w = Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, Number(columns) || PAPER[58].columns))
  const h = model.header ?? {}, o = model.options ?? {}, cur = model.totals?.currency ?? null
  const out = []
  const push = (lines, b = 0) => { for (const t of lines) out.push({ t, b }) }
  const rule = () => push(['-'.repeat(w)])
  if (o.showLogo && h.logo) out.push({ logo: h.logo })
  push(wrap(h.businessName, w).map((x) => center(x, w)), 1)
  for (const v of [h.address, h.phone, h.taxId ? `RFC ${h.taxId}` : null, h.outletName]) push(wrap(v, w).map((x) => center(x, w)))
  rule()
  const title = { SALE: 'VENTA', REFUND: 'DEVOLUCION', CANCELLATION: 'VENTA CANCELADA', CASH_CLOSE: 'CORTE DE CAJA' }[model.kind] ?? 'DOCUMENTO'
  push([center(title, w)], 1)
  if (model.kind === 'CANCELLATION') push([center('*** CANCELADO ***', w)], 1)
  if (model.copy) push([center('*** COPIA ***', w)], 1)
  if (model.copy && model.copyNote) push(wrap(model.copyNote, w).map((x) => center(x, w)))
  push(pair('Folio', model.folio?.text ?? '', w), 1)
  if (model.folio?.legacyRef) push(pair('Ref. anterior', model.folio.legacyRef, w))
  for (const [label, value] of model.refs ?? []) push(pair(label, value, w))
  if (model.localTime) push(pair('Fecha', model.localTime, w))
  if (h.terminalName) push(pair('Caja', h.terminalName, w))
  if (o.showCashier !== false && h.cashierName) push(pair('Cajero', h.cashierName, w))
  rule()
  if (model.kind === 'CASH_CLOSE') {
    for (const [label, value] of model.rows ?? []) push(pair(label, value, w))
  } else {
    for (const l of model.lines ?? []) {
      push(wrap(`${clean(l.name)}${l.variantLabel ? ` (${clean(l.variantLabel)})` : ''}`, w))
      push(pair(`  ${clean(l.quantity)}${unitSuffix(l.unit)} x ${groupAmount(l.unitPrice)}`, groupAmount(l.totalAmount), w))
      if (o.showSku && l.sku) push(wrap(`SKU ${clean(l.sku)}`, w - 2).map((x) => `  ${x}`))
      const d = toCents(l.discountAmount)
      if (d !== null && d !== 0n) push(pair('  Descuento', `-${groupAmount(l.discountAmount)}`, w))
    }
    rule()
    push(pair('Subtotal', groupAmount(model.totals?.netBase), w))
    const byRate = new Map()
    for (const l of model.lines ?? []) { const c = toCents(l.taxAmount); if (c !== null && c !== 0n) byRate.set(ratePercent(l.taxRate), (byRate.get(ratePercent(l.taxRate)) ?? 0n) + c) }
    if (o.showTaxBreakdown && byRate.size) for (const [rate, c] of [...byRate].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) push(pair(`Impuesto ${rate}%`, groupAmount(fromCents(c)), w))
    else push(pair('Impuestos', groupAmount(model.totals?.taxAmount), w))
    push(pair(`TOTAL${cur ? ` ${cur}` : ''}`, withSymbol(model.totals?.totalAmount, cur), w), 1)
    for (const [label, value] of model.totals?.extra ?? []) push(pair(label, groupAmount(value), w))
    rule()
    for (const p of model.payments ?? []) {
      push(pair(p.label ?? 'Pago', withSymbol(p.amount, cur), w))
      if (p.tendered != null) push(pair('Recibido', withSymbol(p.tendered, cur), w))
      if (p.change != null) push(pair('Cambio', withSymbol(p.change, cur), w))
    }
    rule()
  }
  for (const m of model.messages ?? []) push(wrap(m, w).map((x) => center(x, w)))
  if (model.notice) push(wrap(model.notice, w).map((x) => center(x, w)))
  if (model.documentId) push(wrap(`Id ${model.documentId}`, w).map((x) => center(x, w)))
  return out
}

/** Device snapshot (runly.receipt-snapshot/v1 or v2) -> model. The same mapping exists in Rust. */
export function modelFromDeviceSnapshot(r, { copy = false, copyNote = null, localTime = null } = {}) {
  const h = r.header ?? {}, p = r.presentation ?? {}
  return {
    kind: 'SALE', copy, copyNote, folio: { text: r.folio?.text ?? '', legacyRef: null }, localTime: r.localTime ?? localTime,
    header: { businessName: h.businessName ?? null, address: h.address ?? null, phone: h.phone ?? null, taxId: h.taxId ?? null, outletName: h.outletName ?? null, terminalName: h.terminalName ?? null, cashierName: r.cashier?.name ?? null, logo: h.logoSha256 ?? null },
    lines: (r.lines ?? []).map((l) => ({ quantity: l.quantity, unit: l.unit, name: l.snapshot?.name, variantLabel: l.snapshot?.variantLabel ?? null, sku: l.snapshot?.sku ?? null, unitPrice: l.snapshot?.unitPrice, discountAmount: l.discountAmount, taxRate: l.snapshot?.tax?.rate, taxAmount: l.taxAmount, totalAmount: l.totalAmount })),
    totals: { netBase: r.totals?.netBase, taxAmount: r.totals?.taxAmount, totalAmount: r.totals?.totalAmount, currency: r.currency ?? null, extra: [] },
    payments: (r.payments ?? []).map((x) => ({ label: x.method === 'CASH' ? 'Efectivo' : x.method, amount: x.applied, tendered: x.tendered ?? null, change: x.change ?? null })),
    messages: [p.thanks, p.promo, p.returnPolicy].filter(Boolean), texts: { thanks: p.thanks ?? null, promo: p.promo ?? null, returnPolicy: p.returnPolicy ?? null }, notice: r.notice ?? null, documentId: r.saleId ?? null,
    options: { showLogo: p.showLogo !== false, showSku: Boolean(p.showSku), showTaxBreakdown: Boolean(p.showTaxBreakdown), showCashier: p.showCashier !== false },
  }
}

/**
 * F02-E2: device refund snapshot (runly.refund-snapshot/v1) -> model. A separate document with its own folio that
 * names the original sale; the sale's snapshot is never touched. Amounts are what was refunded (cumulative allocation).
 */
export function modelFromDeviceRefund(r, { copy = false, copyNote = null, localTime = null } = {}) {
  const h = r.header ?? {}, p = r.presentation ?? {}
  const refs = [['Venta original', r.saleFolio ?? ''], ['Motivo', r.reason?.label ?? r.reason?.code ?? '']]
  if (r.approver?.name || r.approver?.id) refs.push(['Autorizo', r.approver.name ?? String(r.approver.id).slice(0, 8)])
  return {
    kind: 'REFUND', copy, copyNote, folio: { text: r.folio?.text ?? '', legacyRef: null }, refs: refs.filter(([, v]) => v), localTime: r.localTime ?? localTime,
    header: { businessName: h.businessName ?? null, address: h.address ?? null, phone: h.phone ?? null, taxId: h.taxId ?? null, outletName: h.outletName ?? null, terminalName: h.terminalName ?? null, cashierName: r.cashier?.name ?? null, logo: h.logoSha256 ?? null },
    lines: (r.lines ?? []).map((l) => ({ quantity: l.quantity, name: l.snapshot?.name, variantLabel: l.snapshot?.variantLabel ?? null, sku: l.snapshot?.sku ?? null, unitPrice: l.snapshot?.unitPrice, discountAmount: '0.00', taxRate: l.snapshot?.tax?.rate, taxAmount: l.taxAmount, totalAmount: l.amount })),
    totals: { netBase: r.totals?.netBase, taxAmount: r.totals?.taxAmount, totalAmount: r.totals?.totalAmount, currency: r.currency ?? null, extra: [] },
    payments: (r.payments ?? []).map((x) => ({ label: x.method === 'CASH' ? 'Reembolso en efectivo' : x.method, amount: x.amount, tendered: null, change: null })),
    messages: [], texts: { thanks: p.thanks ?? null, promo: p.promo ?? null, returnPolicy: p.returnPolicy ?? null }, notice: r.notice ?? null, documentId: r.refundId ?? null,
    options: { showLogo: p.showLogo !== false, showSku: Boolean(p.showSku), showTaxBreakdown: Boolean(p.showTaxBreakdown), showCashier: p.showCashier !== false },
  }
}

/** "YYYY-MM-DD HH:MM" in an IANA zone; null without a zone or with one this runtime does not know. */
function zonedTime(date, timeZone) {
  if (!timeZone) return null
  try { return new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(date) } catch { return null }
}

/** Server receipt document (schemaVersion 1, pos-receipt-documents.js) -> model. The new series folio is primary. */
export function modelFromServerDocument(doc, { copy = false, profile = null } = {}) {
  const h = doc.header ?? {}, p = profile ?? {}
  const issued = h.issuedAt ? new Date(h.issuedAt) : null
  return {
    kind: ['REFUND', 'CANCELLATION'].includes(doc.kind) ? doc.kind : 'SALE', copy,
    // A cancellation shows the folio of the sale it cancels; a legacy sale without a series shows its own receipt number.
    folio: h.folioText ? { text: h.folioText, legacyRef: doc.kind === 'CANCELLATION' ? null : `#${h.receiptNumber}` } : { text: `#${doc.kind === 'CANCELLATION' ? (h.originalReceiptNumber ?? h.receiptNumber) : h.receiptNumber}`, legacyRef: null },
    refs: [...(h.orderNumber != null ? [['Orden', `#${h.orderNumber}`]] : []), ...(doc.cancellation?.reason ? [['Motivo', doc.cancellation.reason]] : [])],
    // eslint-disable-next-line no-restricted-syntax -- an historical document without a stored time zone: the UTC value is shown and labelled UTC on purpose
    localTime: issued && !Number.isNaN(issued.getTime()) ? zonedTime(issued, h.timezone) ?? `${issued.toISOString().slice(0, 16).replace('T', ' ')} UTC` : null,
    header: { businessName: p.businessName ?? h.companyName ?? 'Comprobante historico', address: p.address ?? null, phone: p.phone ?? null, taxId: p.taxId ?? null, outletName: h.outletName ?? null, terminalName: h.terminalName ?? null, cashierName: null, logo: null },
    lines: (doc.lines ?? []).map((l) => ({ quantity: String(l.quantity).replace(/\.000$/, ''), name: l.name, variantLabel: l.variantLabel, sku: l.sku, unitPrice: l.unitPrice, discountAmount: l.discountAmount, taxRate: null, taxAmount: l.taxAmount, totalAmount: l.totalAmount })),
    totals: { netBase: doc.totals?.subtotalAmount, taxAmount: doc.totals?.taxAmount, totalAmount: doc.totals?.totalAmount, currency: h.currency ?? null,
      extra: doc.kind === 'SALE' ? [['Pagado', doc.totals.capturedAmount], ['Devuelto', doc.totals.refundedAmount], ['Neto pagado', doc.totals.netPaidAmount]] : [] },
    payments: (doc.payments ?? []).map((x) => ({ label: x.name ?? x.kind, amount: x.amount, tendered: x.tenderedAmount, change: x.changeAmount })),
    messages: [p.thanks, p.promo, p.returnPolicy].filter(Boolean), texts: { thanks: p.thanks ?? null, promo: p.promo ?? null, returnPolicy: p.returnPolicy ?? null }, notice: doc.notice ?? null, documentId: null,
    options: { showLogo: false, showSku: Boolean(p.showSku), showTaxBreakdown: false, showCashier: false },
  }
}

const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
/** Static HTML (no scripts, no remote resources). The logo, if any, must be a data: URL the caller already validated. */
export function receiptHtml(lines, { title = 'Comprobante', columns = 32, logoDataUrl = null } = {}) {
  // b is a bit set: 1 bold, 2 double height (F05-B). A code line prints its text form; the code itself is ESC/POS only.
  const text = (l) => { const t = l.b & 1 ? `<b>${esc(l.t)}</b>` : esc(l.t); return l.b & 2 ? `<span class="t">${t}</span>` : l.code ? `<span class="c">${t}</span>` : t }
  const body = lines.map((l) => (l.logo ? (logoDataUrl && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(logoDataUrl) ? `<img alt="" src="${logoDataUrl}">` : '') : text(l))).join('\n')
  return `<!doctype html><html lang="es"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>${esc(clean(title))}</title>`
    + `<style>body{margin:0;padding:8px;background:#fff;color:#000}pre{font:13px/1.25 Consolas,"Courier New",monospace;width:${columns}ch;margin:0;white-space:pre}img{display:block;max-width:${columns}ch;margin:0 auto 4px}.t{display:inline-block;transform:scaleY(2);transform-origin:bottom;margin-top:1.25em}.c{text-decoration:underline dotted}</style><body><pre>${body}</pre></body></html>`
}
/** Plain text; `ascii` transliterates for transports that cannot carry UTF-8 (accents dropped, others become '?'). */
export function receiptText(lines, { ascii = false } = {}) {
  const t = lines.filter((l) => !l.logo).map((l) => l.t).join('\n')
  return ascii ? t.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7e\n]/g, '?') : t
}
/** Reference ESC/POS bytes (init, bold, feed, partial cut) over ASCII text. Generation only: no printer was certified with it. */
export function receiptEscPos(lines) {
  const bytes = [0x1b, 0x40]
  for (const l of lines) {
    if (l.logo) continue
    const text = receiptText([l], { ascii: true })
    if (l.b & 1) bytes.push(0x1b, 0x45, 1)
    for (const ch of text) bytes.push(ch.charCodeAt(0))
    if (l.b & 1) bytes.push(0x1b, 0x45, 0)
    bytes.push(0x0a)
  }
  bytes.push(0x1b, 0x64, 4, 0x1d, 0x56, 0x42, 0)
  return Uint8Array.from(bytes)
}

/**
 * Cash close snapshot (runly.cash-close/v1 or v2) -> model. v2 adds header, local times and operator names; v1 closes
 * print ids instead (nothing that was never stored is invented). The same mapping exists in Rust.
 */
export function modelFromCashClose(c, { copy = false, copyNote = null, syncLabel = null } = {}) {
  const s = c.summary ?? {}, names = c.names ?? {}, h = c.header ?? {}
  const who = (id) => (id ? names[id] ?? String(id).slice(0, 8) : null)
  const rows = [['Sesion', c.sessionId], ['Apertura', c.openedLocal ?? null], ['Cierre', c.closedLocal ?? null], ['Abrio', who(c.openedBy)], ['Cerro', who(c.closedBy)],
    ['Fondo inicial', groupAmount(s.opening)], [`Ventas efectivo (${s.salesCount ?? 0})`, groupAmount(s.cashSales)], ['Entradas', groupAmount(s.cashIn)], ['Retiros', groupAmount(s.cashOut)]]
  // F02-E2: refunds paid from this drawer (closes before refunds never carry the field).
  if (s.refundsOut && s.refundsOut !== '0.00') rows.push([`Devoluciones (${s.refundsCount ?? 0})`, groupAmount(s.refundsOut)])
  if (s.correctionsIn && s.correctionsIn !== '0.00') rows.push(['Correcciones +', groupAmount(s.correctionsIn)])
  if (s.correctionsOut && s.correctionsOut !== '0.00') rows.push(['Correcciones -', groupAmount(s.correctionsOut)])
  rows.push(['Efectivo esperado', groupAmount(s.expected)], ['Efectivo contado', groupAmount(c.counted)], ['Diferencia', groupAmount(c.difference)])
  if (c.reason) rows.push(['Motivo', c.reason])
  if (c.approvedBy) rows.push(['Autorizo', who(c.approvedBy)])
  rows.push(['Movimientos', String(s.movements ?? 0)])
  if (syncLabel) rows.push(['Estado', syncLabel])
  return {
    kind: 'CASH_CLOSE', copy, copyNote, folio: { text: `CORTE-${String(c.sessionId ?? '').slice(0, 8)}`, legacyRef: null }, localTime: c.closedLocal ?? null,
    header: { businessName: h.businessName ?? null, address: h.address ?? null, phone: h.phone ?? null, taxId: h.taxId ?? null, outletName: h.outletName ?? null, terminalName: h.terminalName ?? null, cashierName: null, logo: h.logoSha256 ?? null },
    rows: rows.filter(([, v]) => v !== null && v !== undefined && v !== ''), messages: [], notice: 'Documento interno de caja. No es un comprobante fiscal.', documentId: null,
    options: { showLogo: Boolean(h.logoSha256), showCashier: false },
  }
}
