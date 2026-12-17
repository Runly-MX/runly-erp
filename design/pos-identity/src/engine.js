// DEMO arithmetic only, so the prototype reacts. The real authority is the Rust runtime (pos_cart / pos_till) or the API.
import { byId } from './data.js'

const fmt = new Intl.NumberFormat('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const money = (c) => `$${fmt.format(c / 100)}`
export const pesos = (v) => `$${new Intl.NumberFormat('es-MX').format(v)}`
export const qtyText = (l) => (l.p.kg ? `${(l.milli / 1000).toFixed(3)} kg` : `${l.milli / 1000}`)
export const toCents = (s) => { const m = /^(\d{1,7})(?:\.(\d{0,2}))?$/.exec(s); return m ? +m[1] * 100 + +(m[2] ?? '').padEnd(2, '0') : 0 }

export function totals(cart) {
  const lines = cart.map((l) => {
    const p = byId[l.id]
    const gross = Math.round((p.price * l.milli) / 1000)
    const units = Math.floor(l.milli / 1000)
    let off = 0, hint = null
    if (p.promo && !p.kg) {
      const groups = Math.floor(units / p.promo.n)
      off = groups * (p.promo.price != null ? p.promo.n * p.price - p.promo.price : (p.promo.n - p.promo.pay) * p.price)
      if (units % p.promo.n === p.promo.n - 1) hint = `Agrega 1 más: ${p.promo.label}`
    }
    const disc = Math.round(((gross - off) * (l.disc ?? 0)) / 100)
    const net = gross - off - disc
    return { ...l, p, gross, off, disc, discPct: l.disc ?? 0, hint, net, tax: p.iva ? net - Math.round(net / 1.16) : 0 }
  })
  const sum = (k) => lines.reduce((a, l) => a + l[k], 0)
  return { lines, count: lines.reduce((a, l) => a + (l.p.kg ? 1 : l.milli / 1000), 0), gross: sum('gross'), save: sum('off') + sum('disc'), tax: sum('tax'), total: sum('net') }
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
