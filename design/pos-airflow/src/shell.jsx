import { Avatar, Btn, Dialog, Icon } from './kit.jsx'
import { AREAS, OPERATORS, STORE } from './data.js'
import { Mark } from './art.jsx'
import { useApp } from './state.jsx'

const NAV = [['ShoppingBag', 'Vender', 'sale'], ['Package', 'Productos', 'products'], ['ChartNoAxesColumn', 'Analítica', 'analytics'], ['Printer', 'Equipos', 'devices']]

export function Status() {
  const { s, d } = useApp()
  return (
    <button type="button" className="status" data-off={!s.online || undefined} aria-label={s.online ? 'En línea, ver conexión' : 'Sin internet, ver conexión'} onClick={() => d({ type: 'set', patch: { dialog: { type: 'status' } } })}>
      <Icon n={s.online ? 'Wifi' : 'CloudOff'} /><span>{s.online ? 'En línea' : 'Sin internet'}</span>
    </button>
  )
}
export function Operator() {
  const { s, d } = useApp(), o = OPERATORS.find((x) => x.id === s.op)
  return <button type="button" className="operator" onClick={() => d({ type: 'go', to: 'login' })} title="Cambiar de cajero (F3)"><Avatar o={o} /><span>{o.name.split(' ')[0]}<small>{STORE.till}</small></span></button>
}

/** A labelled rail on wide screens and a docked bar below on tablets and phones. It always has its own space: it never covers content. */
export function Nav() {
  const { s, d } = useApp()
  return (
    <nav className="nav" aria-label="Principal">
      <span className="nav-mark"><Mark size={28} /></span>
      {NAV.map(([i, t, to]) => <button key={to} type="button" aria-current={s.screen === to || (to === 'sale' && ['charge', 'done'].includes(s.screen)) ? 'page' : undefined} onClick={() => d({ type: 'go', to })}><i><Icon n={i} size={22} /></i>{t}</button>)}
      <button type="button" aria-current={s.screen === 'soon' ? 'page' : undefined} onClick={() => d({ type: 'set', patch: { dialog: { type: 'menu' } } })}><i><Icon n="LayoutGrid" size={22} /></i>Más</button>
    </nav>
  )
}

export const PageHead = ({ title, sub, children }) => <header className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div><div className="page-acts">{children}<Status /><Operator /></div></header>

export function MenuDialog({ onClose }) {
  const { d } = useApp()
  return (
    <Dialog wide title="Ir a" icon="LayoutGrid" sub="Todo lo que puedes hacer desde esta caja" onClose={onClose}>
      <div className="areas">
        {AREAS.map(([g, items]) => <section key={g}><h3>{g}</h3>{items.map(([i, t, to, k]) => <button key={t} type="button" onClick={() => (to ? d({ type: 'go', to }) : d({ type: 'set', patch: { screen: 'soon', soon: t, dialog: null } }))}><Icon n={i} /><span>{t}</span>{k && <kbd>{k}</kbd>}</button>)}</section>)}
      </div>
    </Dialog>
  )
}

export function StatusDialog({ onClose }) {
  const { s, d } = useApp()
  return (
    <Dialog title={s.online ? 'Todo está al día' : 'Sin internet'} icon={s.online ? 'Wifi' : 'CloudOff'} sub={s.online ? 'Tus ventas ya están guardadas en la tienda.' : 'Puedes seguir vendiendo. Todo se guarda en esta caja.'} onClose={onClose}
      footer={<><Btn kind="ghost" onClick={() => d({ type: 'set', patch: { screen: 'soon', soon: 'Conexión y soporte', dialog: null } })}>Detalles para soporte</Btn><Btn kind="primary" onClick={onClose}>Entendido</Btn></>}>
      <dl className="facts">
        <div><dt>Ventas por enviar</dt><dd>{s.pending || 'Ninguna'}</dd></div>
        <div><dt>Productos y precios</dt><dd>Actualizados hoy a las 15:30</dd></div>
        <div><dt>Puedes cobrar con</dt><dd>{s.online ? 'Todas las formas de pago' : 'Efectivo, tarjeta en tu terminal bancaria y transferencia verificada'}</dd></div>
        {!s.online && <div><dt>Vuelve con internet</dt><dd>Crédito y puntos</dd></div>}
      </dl>
    </Dialog>
  )
}
