// DEMO arithmetic only, so the prototype reacts. The real authority is the Rust runtime (pos_cart / pos_till) or the API.
import { CUSTOMERS, POINT, byId } from './data.js'

const fmt = new Intl.NumberFormat('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const money = (c) => `$${fmt.format(c / 100)}`
export const pesos = (v) => `$${new Intl.NumberFormat('es-MX').format(v)}`
export const plain = (c) => (c / 100).toFixed(2)
export const qtyText = (l) => (l.p.kg ? `${(l.milli / 1000).toFixed(3)} kg` : `${l.milli / 1000}`)
export const toCents = (s) => { const m = /^(\d{1,7})(?:\.(\d{0,2}))?$/.exec(s); return m ? +m[1] * 100 + +(m[2] ?? '').padEnd(2, '0') : 0 }
export const customerOf = (id) => CUSTOMERS.find((c) => c.id === id) ?? CUSTOMERS[0]

export function totals(cart, customer = null) {
  const group = customerOf(customer).group
  const lines = cart.map((l) => {
    const p = byId[l.id], special = group === 'Mayoreo' && p.may != null, price = special ? p.may : p.price
    const gross = Math.round((price * l.milli) / 1000), units = Math.floor(l.milli / 1000)
    const groups = p.promo && !p.kg ? Math.floor(units / p.promo.n) : 0
    const off = groups * (p.promo?.price != null ? Math.max(0, p.promo.n * price - p.promo.price) : p.promo ? (p.promo.n - p.promo.pay) * price : 0)
    const disc = Math.round(((gross - off) * (l.disc ?? 0)) / 100), net = gross - off - disc
    return { ...l, p, price, special, gross, off, disc, discPct: l.disc ?? 0, net, tax: p.iva ? net - Math.round(net / 1.16) : 0 }
  })
  const sum = (k) => lines.reduce((a, l) => a + l[k], 0)
  return { lines, pieces: lines.reduce((a, l) => a + (l.p.kg ? 0 : l.milli / 1000), 0), kg: lines.reduce((a, l) => a + (l.p.kg ? l.milli : 0), 0), gross: sum('gross'), save: sum('off') + sum('disc'), tax: sum('tax'), total: sum('net') }
}

/** Lines, pieces and weight are three different counts: "5 partidas, 7 piezas y 0.845 kg". Pieces and kilograms are never added. */
export function countText(t) {
  const n = (v, one, many) => `${v} ${v === 1 ? one : many}`
  const parts = [n(t.lines.length, 'partida', 'partidas'), t.pieces && n(t.pieces, 'pieza', 'piezas'), t.kg && `${(t.kg / 1000).toFixed(3)} kg`].filter(Boolean)
  return parts.length < 2 ? parts[0] : `${parts.slice(0, -1).join(', ')} y ${parts.at(-1)}`
}

export function addItem(cart, id, milli = 1000) {
  const i = cart.findIndex((l) => l.id === id)
  return i < 0 ? [...cart, { id, milli }] : cart.map((l, k) => (k === i ? { ...l, milli: l.milli + milli } : l))
}

/** Smallest practical amounts a customer would hand over: the exact total and the next round bills. */
export function suggestions(due) {
  const next = [5000, 10000, 20000, 50000, 100000].map((d) => Math.ceil(due / d) * d)
  return [due, ...next.filter((v, i, a) => v > due && a.indexOf(v) === i)].slice(0, 4)
}

// ---- payments ----------------------------------------------------------------------------------------------------
// status: ok (money in hand), recon (approved by the bank terminal while offline: counted, still to be matched), wait (transfer nobody has seen arrive: NOT counted)
export function ledger(total, paid) {
  const sum = (f) => paid.filter(f).reduce((a, p) => a + p.amount, 0), waiting = sum((p) => p.status === 'wait'), confirmed = sum((p) => p.status !== 'wait')
  return { total, confirmed, waiting, due: total - confirmed, left: total - confirmed - waiting }
}

/** Why a method cannot be used now, or null. Credit and points live in the central books: without internet they are off. */
export function blocked(method, { online, customer }) {
  if (method !== 'credit' && method !== 'points') return null
  const c = customerOf(customer)
  if (!c.id) return 'Elige un cliente'
  if (!online) return 'Necesita internet'
  if (method === 'credit') return c.credit ? null : 'Sin crédito'
  return c.points ? null : 'Sin puntos'
}

/** The most this method can take of what is left. Points only in whole points. */
export function cap(method, left, customer, paid = []) {
  const c = customerOf(customer), used = paid.filter((p) => p.method === method).reduce((a, p) => a + p.amount, 0)
  if (method === 'credit') return Math.max(0, Math.min(left, (c.credit ?? 0) - used))
  if (method === 'points') return Math.floor(Math.max(0, Math.min(left, (c.points ?? 0) * POINT - used)) / POINT) * POINT
  return left
}

/** A new payment, or { error } with what the cashier should do. */
export function payment({ method, entry, auth, ref, verified }, left, ctx) {
  const why = blocked(method, ctx), max = cap(method, left, ctx.customer, ctx.pay?.paid), typed = toCents(entry), given = typed || (method === 'cash' ? 0 : max)
  if (why) return { error: why }
  if (!max) return { error: 'Ya se usó todo el saldo disponible' }
  if (!given) return { error: 'Escribe cuánto recibiste' }
  if (method === 'cash') return { method, amount: Math.min(given, left), given, status: 'ok' }
  if (given > max) return { error: method === 'points' ? `Alcanza para ${money(max)}` : method === 'credit' && max < left ? `Le quedan ${money(max)} de crédito` : `Faltan solo ${money(max)}` }
  if (method === 'points' && given % POINT) return { error: 'Usa un importe que termine en decena de centavos' }
  if (method === 'card' && !/^[\dA-Za-z]{4,12}$/.test(auth)) return { error: 'Falta el número de autorización' }
  return { method, amount: given, given, status: method === 'transfer' && !verified ? 'wait' : method === 'card' && !ctx.online ? 'recon' : 'ok', auth: method === 'card' ? auth : undefined, ref: ref || undefined }
}
