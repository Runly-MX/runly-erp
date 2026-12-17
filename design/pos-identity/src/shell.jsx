import { Avatar, Btn, Dialog, Icon, State } from './kit.jsx'
import { AREAS, OPERATORS, STORE } from './data.js'
import { Mark } from './art.jsx'
import { useApp } from './state.jsx'

const NAV = [['ShoppingBag', 'Vender', 'sale'], ['Package', 'Productos', 'products'], ['ChartNoAxesColumn', 'Analítica', 'analytics'], ['Printer', 'Equipos', 'devices']]
const TITLES = { sale: 'Venta', products: 'Productos', analytics: 'Analítica', devices: 'Equipos', charge: 'Cobro', done: 'Venta', kit: 'Componentes', soon: 'Más' }

export function Status() {
  const { s, d } = useApp()
  return (
    <button type="button" className={`status ${s.online ? '' : 'status-off'}`} onClick={() => d({ type: 'set', patch: { dialog: { type: 'status' } } })}>
      <Icon n={s.online ? 'Wifi' : 'CloudOff'} size={18} /><span>{s.online ? 'En línea' : 'Sin internet'}</span>
    </button>
  )
}
export function Operator() {
  const { s, d } = useApp(), o = OPERATORS.find((x) => x.id === s.op)
  return <button type="button" className="operator" onClick={() => d({ type: 'go', to: 'login' })} title="Cambiar de cajero (F3)"><Avatar o={o} /><span>{o.name.split(' ')[0]}<small>{STORE.till}</small></span></button>
}

/** Air: labelled side rail. Flow: floating dock. Studio: no permanent navigation, one launcher with every area. */
export function Nav() {
  const { s, d } = useApp()
  const menu = () => d({ type: 'set', patch: { dialog: { type: 'menu' } } })
  if (s.concept === 'studio') {
    return (
      <header className="st-head">
        <button type="button" className="launcher" onClick={menu} aria-label={`${TITLES[s.screen]}, cambiar de área`}><Mark size={26} /><span>{TITLES[s.screen]}</span><Icon n="ChevronDown" size={18} /></button>
        <span className="st-store">{STORE.name}<small>{STORE.branch}</small></span><Status /><Operator />
      </header>
    )
  }
  return (
    <nav className="nav" aria-label="Principal">
      <span className="nav-mark"><Mark size={30} /></span>
      {NAV.map(([i, t, to]) => <button key={to} type="button" aria-current={s.screen === to || (to === 'sale' && ['charge', 'done'].includes(s.screen)) ? 'page' : undefined} onClick={() => d({ type: 'go', to })}><Icon n={i} size={22} /><span>{t}</span></button>)}
      <button type="button" aria-current={s.screen === 'soon' ? 'page' : undefined} onClick={menu}><Icon n="LayoutGrid" size={22} /><span>Más</span></button>
    </nav>
  )
}

export function PageHead({ title, sub, children }) {
  const { s } = useApp()
  return <header className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div><div className="page-acts">{children}{s.concept !== 'studio' && <><Status /><Operator /></>}</div></header>
}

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
    <Dialog title={s.online ? 'Todo está al día' : 'Sin internet'} icon={s.online ? 'Wifi' : 'CloudOff'} sub={s.online ? 'Tus ventas ya están guardadas en la tienda.' : 'Puedes seguir vendiendo en efectivo con normalidad.'} onClose={onClose}
      footer={<><Btn kind="ghost" onClick={() => d({ type: 'set', patch: { screen: 'soon', soon: 'Conexión y soporte', dialog: null } })}>Detalles para soporte</Btn><Btn kind="primary" onClick={onClose}>Entendido</Btn></>}>
      <dl className="facts">
        <div><dt>Ventas por enviar</dt><dd>{s.pending || 'Ninguna'}</dd></div>
        <div><dt>Productos y precios</dt><dd>Actualizados hoy a las 15:30</dd></div>
        <div><dt>Cobros disponibles</dt><dd>{s.online ? 'Efectivo, tarjeta y transferencia' : 'Efectivo'}</dd></div>
      </dl>
      {!s.online && <p className="note"><State s="warn">Se enviarán solas</State>Cuando vuelva la conexión no tienes que hacer nada.</p>}
    </Dialog>
  )
}
