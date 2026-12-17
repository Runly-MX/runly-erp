// Prototype state. Every screen is reachable by URL so the lab and the capture script can open it directly.
import { createContext, useContext } from 'react'
import { START_CART, byId } from './data.js'
import { addItem, customerOf, ledger, payment, totals } from './engine.js'

export const Ctx = createContext(null)
export const useApp = () => useContext(Ctx)

const ENTRY = { method: 'cash', entry: '', auth: '', ref: '', verified: false }, PAY0 = { ...ENTRY, paid: [], recovered: false }
const CASH200 = { id: 1, method: 'cash', amount: 20000, given: 20000, status: 'ok' }
const PAY_DEMO = {
  cash: { ...PAY0, entry: '500' }, card: { ...PAY0, method: 'card', auth: '084213' }, transfer: { ...PAY0, method: 'transfer', ref: '5520187' }, credit: { ...PAY0, method: 'credit' }, points: { ...PAY0, method: 'points' },
  mixed: { ...PAY0, method: 'card', paid: [CASH200] }, approved: { ...PAY0, paid: [{ id: 1, method: 'card', amount: 20000, given: 20000, auth: '084213', status: 'ok' }] }, wait: { ...PAY0, paid: [CASH200, { id: 2, method: 'transfer', amount: 24397, given: 24397, status: 'wait', ref: '5520187' }] }, recover: { ...PAY0, method: 'card', paid: [CASH200], recovered: true },
}

export function initial(q) {
  const cart = q.get('cart') === 'empty' ? [] : START_CART, customer = q.get('cust'), total = totals(cart, customer).total, online = q.get('net') !== 'off'
  return {
    theme: q.get('t') ?? 'light', screen: q.get('s') ?? 'login', lite: q.get('lite') === '1', safe: q.get('safe') === '1', online, pending: online ? 0 : 3, loading: q.get('loading') === '1',
    mode: q.get('mode') ?? 'visual', pics: q.get('pics') ?? 'photo', custom: {}, op: 'sofia', cart, customer, sel: q.get('sel'), held: [], q: q.get('q') ?? '', cat: 'all', cartOpen: q.get('open') === '1',
    dialog: q.get('d') ? { type: q.get('d'), id: q.get('id') } : null, toast: null, scanned: q.get('mode') === 'counter' && cart.length ? 'agua' : null, step: Number(q.get('step') ?? 0), pay: PAY_DEMO[q.get('pay')] ?? PAY0, folio: 1248,
    sale: { cart, customer, folio: 'C2-001247', paid: q.get('pay') === 'mixed' ? [CASH200, { id: 2, method: 'card', amount: total - 20000, given: total - 20000, auth: '084213', status: online ? 'ok' : 'recon' }] : [{ id: 1, method: 'cash', amount: total, given: 50000, status: 'ok' }] },
  }
}
export const books = (s) => ledger(totals(s.cart, s.customer).total, s.pay.paid)
export const locked = (s) => s.pay.paid.length > 0
const LOCKED = { text: 'Esta venta ya tiene pagos. Termina el cobro o quítalos para cambiarla.', bad: true }

/** The sale closes only when confirmed money covers it. */
const settle = (s) => {
  if (books(s).due > 0) return s
  return { ...s, sale: { cart: s.cart, customer: s.customer, paid: s.pay.paid, folio: `C2-00${s.folio}` }, folio: s.folio + 1, cart: [], sel: null, customer: null, scanned: null, pay: PAY0, screen: 'done', dialog: null, cartOpen: false, pending: s.online ? 0 : s.pending + 1 }
}

export function reducer(s, a) {
  if (locked(s) && ['pick', 'weight', 'qty', 'remove', 'disc', 'customer'].includes(a.type)) return { ...s, dialog: null, toast: LOCKED }
  switch (a.type) {
    case 'set': return { ...s, ...a.patch }
    case 'go':
      if (a.to === 'charge' && !s.cart.length) return s
      return { ...s, screen: a.to, dialog: null, cartOpen: false }
    case 'pick': { // tapped, searched or scanned
      const p = byId[a.id]
      if (!p.stock) return { ...s, toast: { text: `${p.name}: sin existencias`, bad: true } }
      if (p.kg && !a.milli) return { ...s, dialog: { type: 'weight', id: a.id } }
      return { ...s, cart: addItem(s.cart, a.id, a.milli), scanned: a.id, dialog: null, q: '', screen: 'sale', sel: s.mode === 'counter' ? a.id : null }
    }
    case 'weight': return { ...s, cart: s.cart.map((l) => (l.id === a.id ? { ...l, milli: a.milli } : l)), dialog: null }
    case 'qty': {
      const cart = s.cart.map((l) => (l.id === a.id ? { ...l, milli: l.milli + a.d * 1000 } : l)).filter((l) => l.milli > 0)
      return { ...s, cart, sel: cart.some((l) => l.id === s.sel) ? s.sel : null }
    }
    case 'remove': return { ...s, cart: s.cart.filter((l) => l.id !== a.id), sel: null, toast: { text: `${byId[a.id].name} se quitó de la venta`, undo: s.cart } }
    case 'disc': return { ...s, cart: s.cart.map((l) => (l.id === a.id ? { ...l, disc: a.v } : l)), dialog: null }
    case 'customer': { const g = customerOf(a.id).group, had = customerOf(s.customer).group; return { ...s, customer: a.id, dialog: null, toast: g !== had ? { text: g ? `Se aplicaron los precios de ${g}` : 'Se aplicaron los precios normales' } : null } }
    case 'hold': return s.cart.length ? { ...s, held: [...s.held, { cart: s.cart, customer: s.customer, pay: s.pay }], cart: [], customer: null, pay: PAY0, sel: null, scanned: null, cartOpen: false, screen: 'sale', toast: { text: 'La venta quedó en espera' } } : s
    case 'resume': { if (!s.held.length) return s; const h = s.held.at(-1), rest = s.held.slice(0, -1); return { ...s, ...h, held: s.cart.length ? [...rest, { cart: s.cart, customer: s.customer, pay: s.pay }] : rest, screen: h.pay.paid.length ? 'charge' : 'sale' } }
    case 'undo': return { ...s, cart: s.toast?.undo ?? s.cart, toast: null }
    case 'pay': return { ...s, pay: { ...s.pay, ...a.patch } }
    case 'method': return { ...s, pay: { ...s.pay, ...ENTRY, method: a.id } }
    case 'apply': {
      const left = books(s).left, p = left > 0 ? payment(s.pay, left, s) : { error: 'Falta verificar la transferencia' }
      if (p.error) return { ...s, toast: { text: p.error, bad: true } }
      const paid = [...s.pay.paid, { id: (s.pay.paid.at(-1)?.id ?? 0) + 1, ...p }]
      return settle({ ...s, pay: { ...s.pay, ...ENTRY, method: p.method === 'cash' ? 'card' : 'cash', paid } })
    }
    case 'received': return settle({ ...s, pay: { ...s.pay, paid: s.pay.paid.map((p) => (p.id === a.id ? { ...p, status: 'ok' } : p)) } })
    case 'drop': return { ...s, dialog: null, pay: { ...s.pay, recovered: false, paid: s.pay.paid.filter((p) => p.id !== a.id) } }
    default: return s
  }
}
