// Prototype state. Every screen is reachable by URL so the review lab and the capture script can open it directly.
import { createContext, useContext } from 'react'
import { START_CART, byId } from './data.js'
import { addItem, toCents, totals } from './engine.js'

export const Ctx = createContext(null)
export const useApp = () => useContext(Ctx)

const PAY0 = { method: 'cash', entry: '', ref: '', paid: [] }
const PAY_DEMO = {
  cash: { ...PAY0, entry: '500' }, card: { ...PAY0, method: 'card', ref: '084213' }, transfer: { ...PAY0, method: 'transfer', ref: '5520187' },
  mixed: { ...PAY0, method: 'card', paid: [{ method: 'cash', amount: 20000, given: 20000 }] },
}

const SPLIT_DEMO = [{ method: 'cash', amount: 20000, given: 20000 }, { method: 'card', amount: 24397, given: 24397, ref: '084213' }]

export function initial(q) {
  return {
    concept: q.get('c') ?? 'air', theme: q.get('t') ?? 'light', screen: q.get('s') ?? 'login', lite: q.get('lite') === '1', online: q.get('net') !== 'off', loading: q.get('loading') === '1',
    safe: q.get('safe') === '1', pending: q.get('net') === 'off' ? 3 : 0, op: 'sofia', cart: q.get('cart') === 'empty' ? [] : START_CART, sel: q.get('sel'), held: [], q: q.get('q') ?? '', cat: 'all',
    view: q.get('view') ?? 'grid', dialog: q.get('d') ? { type: q.get('d'), id: q.get('id') } : null, cartOpen: q.get('cartopen') === '1', customer: q.get('cust'), toast: null,
    scanned: q.get('view') === 'list' ? 'agua' : null, step: Number(q.get('step') ?? 0), pay: PAY_DEMO[q.get('pay')] ?? PAY0, folio: 1248,
    sale: { cart: START_CART, paid: q.get('pay') === 'mixed' ? SPLIT_DEMO : [{ method: 'cash', amount: 44397, given: 50000 }], customer: q.get('cust'), folio: 'C2-001247' },
  }
}
export const remaining = (s) => totals(s.cart).total - s.pay.paid.reduce((a, p) => a + p.amount, 0)

export function reducer(s, a) {
  switch (a.type) {
    case 'set': return { ...s, ...a.patch }
    case 'go':
      if (a.to === 'charge' && !s.cart.length) return s
      return { ...s, screen: a.to, dialog: null, cartOpen: false, pay: a.to === 'charge' ? PAY0 : s.pay }
    case 'pick': { // tapped, searched or scanned
      const p = byId[a.id]
      if (!p.stock) return { ...s, toast: { text: `${p.name}: sin existencias`, bad: true } }
      if (p.kg && !a.milli) return { ...s, dialog: { type: 'weight', id: a.id } }
      return { ...s, cart: addItem(s.cart, a.id, a.milli), scanned: a.id, dialog: null, q: '', screen: 'sale', sel: s.concept === 'studio' ? a.id : s.sel }
    }
    case 'weight': return { ...s, cart: s.cart.map((l) => (l.id === a.id ? { ...l, milli: a.milli } : l)), dialog: null }
    case 'qty': {
      const cart = s.cart.map((l) => (l.id === a.id ? { ...l, milli: l.milli + a.d * 1000 } : l)).filter((l) => l.milli > 0)
      return { ...s, cart, sel: cart.some((l) => l.id === s.sel) ? s.sel : null }
    }
    case 'remove': return { ...s, cart: s.cart.filter((l) => l.id !== a.id), sel: null, toast: { text: `${byId[a.id].name} se quitó de la venta`, undo: s.cart } }
    case 'disc': return { ...s, cart: s.cart.map((l) => (l.id === a.id ? { ...l, disc: a.v } : l)), dialog: null }
    case 'hold': return s.cart.length ? { ...s, held: [...s.held, s.cart], cart: [], sel: null, cartOpen: false, toast: { text: 'La venta quedó en espera' } } : s
    case 'resume': return s.held.length ? { ...s, cart: s.held.at(-1), held: [...s.held.slice(0, -1), ...(s.cart.length ? [s.cart] : [])] } : s
    case 'undo': return { ...s, cart: s.toast?.undo ?? s.cart, toast: null }
    case 'pay': return { ...s, pay: { ...s.pay, ...a.patch } }
    case 'apply': {
      const due = remaining(s), typed = toCents(s.pay.entry), cash = s.pay.method === 'cash'
      const given = typed || (cash ? 0 : due)
      if (!given || (!cash && given > due)) return s
      const paid = [...s.pay.paid, { method: s.pay.method, amount: Math.min(given, due), given, ref: s.pay.ref }]
      if (given < due) return { ...s, pay: { ...PAY0, method: s.online && cash ? 'card' : 'cash', paid } }
      return { ...s, sale: { cart: s.cart, paid, customer: s.customer, folio: `C2-00${s.folio}` }, folio: s.folio + 1, cart: [], sel: null, pay: PAY0, screen: 'done', cartOpen: false, customer: null, pending: s.online ? 0 : s.pending + 1 }
    }
    default: return s
  }
}
