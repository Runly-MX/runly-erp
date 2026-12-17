import { Btn, Field, Icon, IconBtn, Keypad, Seg, applyKey } from './kit.jsx'
import { CUSTOMERS, STORE } from './data.js'
import { money, qtyText, suggestions, toCents, totals } from './engine.js'
import { remaining, useApp } from './state.jsx'
import { Mark } from './art.jsx'
import { Cart, Catalog } from './sale.jsx'

const METHOD = { cash: ['Efectivo', 'Banknote'], card: ['Tarjeta', 'CreditCard'], transfer: ['Transferencia', 'Landmark'] }
const BILLS = [1000, 500, 200, 100, 50, 20]

function Amount({ label, placeholder }) {
  const { s, d } = useApp()
  return (
    <label className="amount"><span>{label}</span>
      {/* Our keypad is on screen, so Android must not cover the total with its own; phones show it only for cash. */}
      <span className="amount-in"><i>$</i><input id="amount" inputMode={s.pay.method !== 'cash' && innerWidth < 640 ? 'decimal' : 'none'} style={{ width: `${Math.max((s.pay.entry || placeholder).length, 2) * 0.66}em` }} autoComplete="off" value={s.pay.entry} placeholder={placeholder} onChange={(e) => /^\d{0,7}(\.\d{0,2})?$/.test(e.target.value) && d({ type: 'pay', patch: { entry: e.target.value } })} /></span>
    </label>
  )
}

export function Charge() {
  const { s, d } = useApp(), due = remaining(s), total = totals(s.cart).total
  const { method, entry, ref, paid } = s.pay, cash = method === 'cash', typed = toCents(entry)
  const applied = cash ? typed : typed || due
  const partial = applied > 0 && applied < due, over = !cash && applied > due
  const plain = (c) => (c / 100).toFixed(2)
  const set = (patch) => d({ type: 'pay', patch })
  const label = over ? 'Revisa el importe' : partial ? `Abonar ${money(applied)}` : cash ? 'Confirmar cobro' : `Registrar ${money(due)}`
  return (
    <div className="charge-page">
      {s.concept === 'flow' && <div className="ch-behind" inert aria-hidden="true"><Catalog /></div>}
      <section className="charge" aria-label="Cobro">
        <header className="ch-head"><IconBtn icon="ArrowLeft" label="Volver a la venta (Esc)" onClick={() => d({ type: 'go', to: 'sale' })} /><h1>Cobrar</h1></header>
        <div className="ch-due" aria-live="polite">
          <span>{paid.length ? 'Falta por cobrar' : 'Total a cobrar'}</span><strong>{money(due)}</strong>
          {paid.length > 0 && <div className="ch-paid"><span className="meter"><i style={{ width: `${((total - due) / total) * 100}%` }} /></span>
            <ul>{paid.map((p, i) => <li key={i}><Icon n={METHOD[p.method][1]} size={18} />{METHOD[p.method][0]}<b>{money(p.amount)}</b><IconBtn icon="X" label={`Quitar pago en ${METHOD[p.method][0]}`} onClick={() => set({ paid: paid.filter((_, k) => k !== i) })} /></li>)}</ul></div>}
        </div>
        <Seg label="¿Cómo paga?" className="ch-methods" value={method} onChange={(m) => set({ method: m, entry: '', ref: '' })}
          options={Object.entries(METHOD).map(([id, [text, icon]]) => ({ id, text, icon, disabled: id !== 'cash' && !s.online, note: id !== 'cash' && !s.online ? 'Necesita internet' : null }))} />
        <div className="ch-body" data-typed={cash ? undefined : ''}>
          <div className="ch-left">
            <Amount label={cash ? 'Recibido' : 'Importe'} placeholder={cash ? '0.00' : plain(due)} />
            {cash ? <>
              <div className="sugs">{suggestions(due).map((v, i) => <Btn key={v} onClick={() => set({ entry: plain(v) })}>{i ? money(v).replace('.00', '') : 'Exacto'}</Btn>)}</div>
              <div className="bills" role="group" aria-label="Suma los billetes que recibes">{BILLS.map((b) => <button key={b} type="button" className={`bill bill-${b}`} onClick={() => set({ entry: plain(typed + b * 100) })}><small>$</small>{b.toLocaleString('es-MX')}</button>)}</div>
              <div className={`change ${typed >= due ? 'change-ok' : ''}`} aria-live="polite"><span>{typed && typed < due ? 'Faltan' : 'Cambio'}</span><strong>{typed ? money(Math.abs(typed - due)) : '$0.00'}</strong></div>
              {partial && <p className="ch-tip">Puedes completar los {money(due - typed)} con otro método de pago.</p>}
            </> : <>
              <p className="ch-tip">{method === 'card' ? `Cobra ${money(applied)} en la terminal bancaria. Cuando la apruebe, registra aquí el pago.` : 'Confirma que el depósito ya llegó a tu cuenta y registra aquí el pago.'}</p>
              <Field label={method === 'card' ? 'Número de autorización' : 'Referencia'} hint={method === 'card' ? 'Son los 6 dígitos del comprobante del banco' : 'Aparece en el comprobante del cliente'} value={ref} inputMode="numeric" onChange={(e) => set({ ref: e.target.value })} />
              {over && <p className="ch-tip bad"><Icon n="CircleAlert" size={18} />El importe no puede ser mayor que lo que falta: {money(due)}.</p>}
            </>}
          </div>
          <Keypad onKey={(k) => set({ entry: applyKey(entry, k) })} />
        </div>
        <footer className="ch-foot"><Btn kind="pay" size="xl" kbd="Enter" disabled={!applied || over} onClick={() => d({ type: 'apply' })}>{label}</Btn></footer>
      </section>
      <Cart frozen />
    </div>
  )
}

const buyer = (sale) => CUSTOMERS.find((c) => c.id === sale.customer)

export function Receipt({ sale }) {
  const t = totals(sale.cart)
  return (
    <div className="receipt" aria-label="Comprobante">
      <div className="rc-head"><Mark size={30} /><b>{STORE.name}</b><span>{STORE.branch}, {STORE.till}</span><span>17/12/2026 15:42</span><span>Folio {sale.folio}</span>{sale.customer && <span>Cliente: {buyer(sale).name}</span>}</div>
      <ul>{t.lines.map((l) => <li key={l.id}><span>{l.p.name}<small>{qtyText(l)} x {money(l.p.price)}</small></span><span>{money(l.gross)}</span>{l.off + l.disc > 0 && <em>{l.off ? l.p.promo.label : 'Descuento'}<i>−{money(l.off + l.disc)}</i></em>}</li>)}</ul>
      <dl><div className="rc-total"><dt>Total</dt><dd>{money(t.total)}</dd></div>{sale.paid.map((p, i) => <div key={i}><dt>{METHOD[p.method][0]}</dt><dd>{money(p.given)}</dd></div>)}<div><dt>Cambio</dt><dd>{money(sale.paid.reduce((a, p) => a + p.given - p.amount, 0))}</dd></div><div><dt>IVA incluido</dt><dd>{money(t.tax)}</dd></div></dl>
      <p>Gracias por tu compra</p><p className="rc-demo">Comprobante de demostración</p>
    </div>
  )
}

export function Done() {
  const { s, d } = useApp(), { sale } = s
  const change = sale.paid.reduce((a, p) => a + p.given - p.amount, 0), total = sale.paid.reduce((a, p) => a + p.amount, 0)
  return (
    <div className="done">
      <section className="done-main">
        <svg className="tick" viewBox="0 0 72 72" aria-hidden="true"><circle cx="36" cy="36" r="33" /><path d="M22 37l10 10 19-21" /></svg>
        <h1>Venta cobrada</h1>
        <div className="done-change"><span>{change ? 'Entrega de cambio' : 'Cobro exacto, sin cambio'}</span><strong>{money(change || total)}</strong></div>
        <dl className="facts"><div><dt>Total</dt><dd>{money(total)}</dd></div>{sale.paid.map((p, i) => <div key={i}><dt>{METHOD[p.method][0]}</dt><dd>{money(p.given)}</dd></div>)}{sale.customer && <div><dt>Cliente</dt><dd>{buyer(sale).name}</dd></div>}<div><dt>Folio</dt><dd>{sale.folio}</dd></div></dl>
        <div className="done-acts"><Btn kind="primary" size="xl" kbd="Enter" onClick={() => d({ type: 'set', patch: { screen: 'sale', scanned: null } })}>Nueva venta</Btn><Btn size="xl" icon="Printer" onClick={() => d({ type: 'set', patch: { toast: { text: 'Demostración: aquí se imprimiría el ticket' } } })}>Imprimir ticket</Btn></div>
        {!s.online && <p className="note"><Icon n="CloudOff" size={18} />Guardada en esta caja. Se enviará sola cuando vuelva internet.</p>}
      </section>
      <div className="done-receipt"><Receipt sale={sale} /></div>
    </div>
  )
}
