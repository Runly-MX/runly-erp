import { useEffect, useReducer } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { Ctx, initial, reducer } from './state.jsx'
import { Icon } from './kit.jsx'
import { MenuDialog, Nav, StatusDialog } from './shell.jsx'
import { CustomerDialog, DiscountDialog, Sale, WeightDialog } from './sale.jsx'
import { Charge, Done, VoidDialog } from './pay.jsx'
import { Analytics, Devices, Kit, Login, ProductDialog, Products, Setup, Soon } from './screens.jsx'
import { NOW } from './data.js'

const SCREENS = { login: Login, setup: Setup, sale: Sale, charge: Charge, done: Done, analytics: Analytics, devices: Devices, products: Products, kit: Kit, soon: Soon }
const DIALOGS = { menu: MenuDialog, status: StatusDialog, weight: WeightDialog, discount: DiscountDialog, customer: CustomerDialog, void: VoidDialog, product: ProductDialog }
const SOON = { F6: 'Entradas y salidas', F7: 'Corte de caja', F10: 'Ventas y devoluciones', F11: 'Impresiones', F12: 'Devolución' }

function App() {
  const [s, d] = useReducer(reducer, new URLSearchParams(location.search), initial)
  const set = (patch) => d({ type: 'set', patch })

  // The review lab drives theme, mode, connection, pictures and simulated scans without losing the current sale.
  useEffect(() => {
    const on = (e) => { if (e.source !== parent || !e.data?.runlyLab) return; const { patch, scan } = e.data; if (patch) set(patch); if (scan) d({ type: 'pick', id: scan }) }
    addEventListener('message', on)
    return () => removeEventListener('message', on)
  }, [])
  useEffect(() => { if (parent !== window) parent.postMessage({ runlyApp: true, screen: s.screen, mode: s.mode }, '*') }, [s.screen, s.mode])
  useEffect(() => { if (!s.toast) return; const t = setTimeout(() => set({ toast: null }), 4500); return () => clearTimeout(t) }, [s.toast])

  useEffect(() => {
    const on = (e) => {
      if (s.dialog || s.screen === 'login' || s.screen === 'setup') return
      const k = e.key, inField = e.target.matches?.('input'), i = s.cart.findIndex((l) => l.id === s.sel)
      const run = (fn) => { e.preventDefault(); fn() }
      if (s.screen === 'charge') { // the charge owns the keyboard while it is open, as in the installed app
        if (/^F\d/.test(k)) run(() => {})
        else if (k === 'Escape') run(() => d({ type: 'go', to: 'sale' }))
        else if (k === 'Enter' && (inField || e.target === document.body)) run(() => d({ type: 'apply' }))
        else if (/^[\d.]$/.test(k) && !inField) document.getElementById('amount')?.focus()
        return
      }
      if (SOON[k]) return run(() => set({ screen: 'soon', soon: SOON[k] }))
      if (k === 'F2') return run(() => { flushSync(() => set({ screen: 'sale' })); document.getElementById('search')?.focus() }) // in the same tick: a reader types right after
      if (k === 'F3') return run(() => d({ type: 'go', to: 'login' }))
      if (k === 'F4') return run(() => d({ type: 'hold' }))
      if (k === 'F8' || k === 'F9') return run(() => d({ type: 'go', to: 'charge' }))
      if (s.screen === 'done') {
        if (k === 'Enter' && e.target === document.body) run(() => set({ screen: 'sale', scanned: null }))
        else if (e.ctrlKey && k.toLowerCase() === 'p') run(() => set({ toast: { text: 'Demostración: aquí se imprimiría el ticket' } }))
      } else if (s.screen === 'sale') {
        if (k === 'Escape') return run(() => set({ q: '', cartOpen: false }))
        if (/^[\p{L}\d]$/u.test(k) && !inField && !e.ctrlKey && !e.metaKey && !e.altKey) return document.getElementById('search')?.focus() // typing or scanning anywhere searches
        if ((inField && e.target.value) || !s.cart.length) return
        if (k === 'ArrowDown' || k === 'ArrowUp') run(() => set({ sel: s.cart[(i + (k === 'ArrowDown' ? 1 : i < 0 ? 0 : -1) + s.cart.length) % s.cart.length].id }))
        else if (i >= 0 && (k === '+' || k === '-')) run(() => d({ type: 'qty', id: s.sel, d: k === '+' ? 1 : -1 }))
        else if (i >= 0 && k === 'Delete') run(() => d({ type: 'remove', id: s.sel }))
      }
    }
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  })
  useEffect(() => { if (s.screen === 'charge' && matchMedia('(pointer:fine)').matches) document.getElementById('amount')?.focus() }, [s.screen, s.pay.method])

  const Screen = SCREENS[s.screen] ?? Sale, D = s.dialog && DIALOGS[s.dialog.type], bare = s.screen === 'login' || s.screen === 'setup'
  return (
    <Ctx.Provider value={{ s, d }}>
      <div className="app" data-theme={s.theme} data-screen={s.screen} data-lite={s.lite || undefined} data-safe={s.safe || undefined}>
        {s.safe && <div className="sysbar" aria-hidden="true"><span>{NOW}</span><i /></div>}
        {!bare && <Nav />}
        <main key={s.screen}><Screen /></main>
        {D && <D key={s.dialog.type} id={s.dialog.id} onClose={() => set({ dialog: null })} />}
        {s.toast && <div className={`toast ${s.toast.bad ? 'toast-bad' : ''}`} role="status"><Icon n={s.toast.bad ? 'CircleAlert' : 'Check'} /><span>{s.toast.text}</span>{s.toast.undo && <button type="button" onClick={() => d({ type: 'undo' })}>Deshacer</button>}</div>}
        <span className="demo-tag">Demostración, datos ficticios</span>
      </div>
    </Ctx.Provider>
  )
}
createRoot(document.getElementById('root')).render(<App />)
