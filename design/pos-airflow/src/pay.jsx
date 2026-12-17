import { Btn, Dialog, Field, Icon, IconBtn, Keypad, Seg, State, applyKey } from './kit.jsx'
import { POINT, STORE } from './data.js'
import { blocked, cap, customerOf, money, plain, qtyText, suggestions, toCents, totals } from './engine.js'
import { books, useApp } from './state.jsx'
import { Mark } from './art.jsx'
import { Sale } from './sale.jsx'

const METHOD = { cash: ['Efectivo', 'Banknote'], card: ['Tarjeta', 'CreditCard'], transfer: ['Transferencia', 'Landmark'], credit: ['Crédito', 'Wallet'], points: ['Puntos', 'Star'] }

function Amount({ label, placeholder }) {
  const { s, d } = useApp()
  return (
    <label className="amount"><span>{label}</span>
      {/* Our keypad is on screen, so Android must not cover the total with its own; phones show it only for cash. */}
      <span className="amount-in"><i>$</i><input id="amount" inputMode={s.pay.method !== 'cash' && innerWidth < 640 ? 'decimal' : 'none'} autoComplete="off" value={s.pay.entry} placeholder={placeholder} style={{ width: `${(s.pay.entry || placeholder).length + .4}ch` }} onChange={(e) => /^\d{0,7}(\.\d{0,2})?$/.test(e.target.value) && d({ type: 'pay', patch: { entry: e.target.value } })} /></span>
    </label>
  )
}

/** What is in hand, what nobody has seen arrive yet, and what is still missing. */
function Ledger() {
  const { s, d } = useApp(), b = books(s), { paid, recovered } = s.pay
  const drop = (p) => d(p.method === 'cash' || p.status === 'wait' ? { type: 'drop', id: p.id } : { type: 'set', patch: { dialog: { type: 'void', id: p.id } } })
  return (
    <section className="ledger" data-paid={paid.length || undefined} aria-label="Estado del cobro">
      <div className="due" aria-live="polite"><span>{paid.length ? 'Falta por confirmar' : 'Total a cobrar'}</span><strong>{money(b.due)}</strong></div>
      {paid.length > 0 && <>
        <span className="meter" role="img" aria-label={`Confirmado ${money(b.confirmed)} de ${money(b.total)}`}><i style={{ width: `${(b.confirmed / b.total) * 100}%` }} /><i data-wait="" style={{ width: `${(b.waiting / b.total) * 100}%` }} /></span>
        <dl className="books"><div><dt>Total</dt><dd>{money(b.total)}</dd></div><div data-ok=""><dt>Confirmado</dt><dd>{money(b.confirmed)}</dd></div>{b.waiting > 0 && <div data-wait=""><dt>Por verificar</dt><dd>{money(b.waiting)}</dd></div>}</dl>
        {recovered && <p className="note note-ok"><Icon n="RotateCcw" size={18} /><span>Recuperamos este cobro. Estos pagos ya están guardados, no los cobres otra vez.</span></p>}
        <ul className="paid">{paid.map((p) => {
          const name = METHOD[p.method][0]
          return (
            <li key={p.id}><span className="paid-ic"><Icon n={METHOD[p.method][1]} /></span><span>{name}<small>{p.auth ? `Autorización ${p.auth}` : p.ref ? `Referencia ${p.ref}` : 'Confirmado'}</small></span><b>{money(p.amount)}</b>
              <IconBtn icon="X" label={`Quitar pago, ${name.toLowerCase()}`} onClick={() => drop(p)} />
              {p.status === 'wait' && <div className="paid-more"><State s="warn">Por verificar</State><Btn size="sm" kind="primary" onClick={() => d({ type: 'received', id: p.id })}>Ya la recibí</Btn></div>}
              {p.status === 'recon' && <div className="paid-more"><State s="warn">Por conciliar</State></div>}</li>
          )
        })}</ul>
      </>}
    </section>
  )
}

function Entry({ left, max }) {
  const { s, d } = useApp(), { method, entry, auth, ref, verified, paid } = s.pay, typed = toCents(entry), set = (patch) => d({ type: 'pay', patch }), c = customerOf(s.customer)
  if (method === 'cash') {
    return <>
      <Amount label="Recibido" placeholder="0.00" />
      <div className="sugs">{suggestions(left).map((v, i) => <Btn key={v} onClick={() => set({ entry: plain(v) })}>{i ? money(v).replace('.00', '') : 'Exacto'}</Btn>)}</div>
      <div className="change" data-ok={typed >= left || undefined} aria-live="polite"><span>{typed && typed < left ? 'Faltan' : 'Cambio'}</span><strong>{typed ? money(Math.abs(typed - left)) : '$0.00'}</strong></div>
      {typed > 0 && typed < left && <p className="help">Guarda este pago y completa lo que falta con otra forma de pago.</p>}
    </>
  }
  const bank = Math.round((typed || max) / POINT), free = cap('credit', Infinity, s.customer, paid)
  return <>
    <Amount label="Importe" placeholder={plain(max)} />
    {method === 'card' && <><p className="help">Cobra primero en tu terminal bancaria. Aquí solo registras el pago que el banco ya aprobó.</p>
      <div className="pair"><Field label="Autorización" value={auth} maxLength={12} onChange={(e) => set({ auth: e.target.value.trim() })} hint="Está en el comprobante" /><Field label="Referencia" value={ref} maxLength={24} onChange={(e) => set({ ref: e.target.value })} hint="Opcional" /></div>
      {!s.online && <p className="note"><Icon n="CloudOff" size={18} /><span>Se guardará por conciliar, para compararlo con el corte de tu terminal bancaria.</span></p>}</>}
    {method === 'transfer' && <><Field label="Referencia" value={ref} maxLength={24} onChange={(e) => set({ ref: e.target.value })} hint="La que aparece en tu banco" />
      <Seg label="¿Ya llegó el dinero?" className="seg-fill" value={verified ? 'si' : 'no'} onChange={(v) => set({ verified: v === 'si' })} options={[{ id: 'no', text: 'Aún no la veo' }, { id: 'si', text: 'Ya la recibí' }]} />
      <p className="help">{verified ? 'Confírmalo solo si ya viste el depósito en tu banco.' : 'Mientras no la verifiques, no cuenta como cobrada y la venta no se cierra.'}</p></>}
    {method === 'credit' && <dl className="facts"><div><dt>Límite</dt><dd>{money(c.limit)}</dd></div><div><dt>Disponible</dt><dd>{money(free)}</dd></div><div><dt>Quedará disponible</dt><dd>{money(Math.max(0, free - (typed || max)))}</dd></div></dl>}
    {method === 'points' && <dl className="facts"><div><dt>Tiene</dt><dd>{c.points.toLocaleString('es-MX')} puntos</dd></div><div><dt>Equivalen a</dt><dd>{money(c.points * POINT)}</dd></div><div><dt>Usará</dt><dd>{bank.toLocaleString('es-MX')} puntos</dd></div></dl>}
  </>
}

export function Charge() {
  const { s, d } = useApp(), b = books(s), { method, entry, paid, verified } = s.pay, max = cap(method, b.left, s.customer, paid), typed = toCents(entry)
  const now = method === 'cash' ? Math.min(typed, b.left) : typed || max, wait = method === 'transfer' && !verified, closes = now === b.due && !wait, done = b.left === 0
  const label = done ? `Falta verificar ${money(b.waiting)}` : !now ? (method === 'cash' ? 'Escribe cuánto recibiste' : 'Sin saldo disponible') : closes ? 'Cobrar y terminar' : wait ? `Guardar por verificar ${money(now)}` : `Agregar pago de ${money(now)}`
  return (
    <div className="charge-page">
      <div className="behind" inert aria-hidden="true"><Sale still /></div>
      <section className="charge" aria-label="Cobro">
        <header className="ch-head"><IconBtn icon="ArrowLeft" label="Volver a la venta (Esc)" onClick={() => d({ type: 'go', to: 'sale' })} /><h1>Cobrar</h1><span className="ch-who"><Icon n="CircleUserRound" size={18} />{customerOf(s.customer).name}</span></header>
        <Ledger />
        {done ? (
          <div className="entry entry-wait"><span className="empty-ic"><Icon n="Hourglass" size={30} /></span><h2>Esperando la transferencia</h2><p>Cuando veas el depósito en tu banco, toca «Ya la recibí». Si va a tardar, deja la venta en espera y atiende a otro cliente.</p><Btn size="lg" icon="PauseCircle" onClick={() => d({ type: 'hold' })}>Dejar la venta en espera</Btn></div>
        ) : (
          <div className="entry" data-method={method}>
            <Seg label="¿Cómo paga?" className="methods" value={method} onChange={(id) => d({ type: 'method', id })} options={Object.entries(METHOD).map(([id, [text, icon]]) => { const why = blocked(id, s); return { id, text, icon, disabled: !!why, note: why } })} />
            <div className="entry-form"><Entry left={b.left} max={max} /></div>
            <Keypad onKey={(k) => d({ type: 'pay', patch: { entry: applyKey(entry, k) } })} />
          </div>
        )}
        <footer className="ch-foot"><Btn kind="pay" size="xl" kbd="Enter" disabled={done || !now} onClick={() => d({ type: 'apply' })}>{label}</Btn></footer>
      </section>
    </div>
  )
}

/** Runly did not charge the card, so it cannot undo it either. */
export function VoidDialog({ id, onClose }) {
  const { s, d } = useApp(), p = s.pay.paid.find((x) => String(x.id) === String(id))
  if (!p) return null
  const card = p.method === 'card'
  return (
    <Dialog title={card ? 'Cancela primero en la terminal' : 'Quitar este pago'} icon={METHOD[p.method][1]} sub={`${METHOD[p.method][0]}, ${money(p.amount)}${p.auth ? `, autorización ${p.auth}` : ''}`} onClose={onClose}
      footer={<><Btn kind="danger" onClick={() => d({ type: 'drop', id: p.id })}>{card ? 'Ya lo cancelé, quitarlo' : 'Quitar pago'}</Btn><Btn kind="primary" onClick={onClose}>Conservar el pago</Btn></>}>
      <p>{card ? 'El banco ya aprobó este cobro. Cancélalo en tu terminal bancaria antes de quitarlo aquí, o el cliente pagará de más.' : p.method === 'transfer' ? 'Ya confirmaste que este dinero llegó. Si lo quitas, devuélvelo al cliente desde tu banco.' : 'El saldo regresará a la cuenta del cliente.'}</p>
    </Dialog>
  )
}

function Receipt({ sale }) {
  const t = totals(sale.cart, sale.customer), c = customerOf(sale.customer)
  return (
    <div className="receipt" aria-label="Comprobante">
      <div className="rc-head"><Mark size={30} /><b>{STORE.name}</b><span>{STORE.branch}, {STORE.till}</span><span>17/12/2026 15:42</span><span>Folio {sale.folio}</span>{c.id && <span>Cliente: {c.name}</span>}</div>
      <ul>{t.lines.map((l) => <li key={l.id}><span>{l.p.name}<small>{qtyText(l)} x {money(l.price)}</small></span><span>{money(l.gross)}</span>{l.off + l.disc > 0 && <em>{l.off ? l.p.promo.label : 'Descuento'}<i>−{money(l.off + l.disc)}</i></em>}</li>)}</ul>
      <dl><div className="rc-total"><dt>Total</dt><dd>{money(t.total)}</dd></div>{sale.paid.map((p) => <div key={p.id}><dt>{METHOD[p.method][0]}{p.auth && ` aut. ${p.auth}`}</dt><dd>{money(p.given)}</dd></div>)}<div><dt>Cambio</dt><dd>{money(sale.paid.reduce((a, p) => a + p.given - p.amount, 0))}</dd></div><div><dt>IVA incluido</dt><dd>{money(t.tax)}</dd></div></dl>
      <p>Gracias por tu compra</p><p className="rc-demo">Comprobante de demostración</p>
    </div>
  )
}

export function Done() {
  const { s, d } = useApp(), { sale } = s, change = sale.paid.reduce((a, p) => a + p.given - p.amount, 0), total = sale.paid.reduce((a, p) => a + p.amount, 0), c = customerOf(sale.customer), recon = sale.paid.some((p) => p.status === 'recon')
  return (
    <div className="done">
      <section className="done-main">
        <svg className="tick" viewBox="0 0 72 72" aria-hidden="true"><circle cx="36" cy="36" r="33" /><path d="M22 37l10 10 19-21" /></svg>
        <h1>Venta cobrada</h1>
        <div className="done-change"><span>{change ? 'Entrega de cambio' : 'Cobro exacto, sin cambio'}</span><strong>{money(change || total)}</strong></div>
        <dl className="facts"><div><dt>Total</dt><dd>{money(total)}</dd></div>{sale.paid.map((p) => <div key={p.id}><dt>{METHOD[p.method][0]}</dt><dd>{p.status === 'recon' && <State s="warn">Por conciliar</State>}{money(p.given)}</dd></div>)}{c.id && <div><dt>Cliente</dt><dd>{c.name}</dd></div>}<div><dt>Folio</dt><dd>{sale.folio}</dd></div></dl>
        {(recon || !s.online) && <p className="note"><Icon n={s.online ? 'CreditCard' : 'CloudOff'} size={18} /><span>{!s.online && 'La venta está guardada en esta caja y se enviará sola cuando vuelva internet. '}{recon && 'Compara el pago con tarjeta con el corte de tu terminal bancaria.'}</span></p>}
        <div className="done-acts"><Btn kind="primary" size="xl" kbd="Enter" onClick={() => d({ type: 'set', patch: { screen: 'sale', scanned: null } })}>Nueva venta</Btn><Btn size="xl" icon="Printer" onClick={() => d({ type: 'set', patch: { toast: { text: 'Demostración: aquí se imprimiría el ticket' } } })}>Imprimir</Btn></div>
      </section>
      <div className="done-receipt"><Receipt sale={sale} /></div>
    </div>
  )
}
