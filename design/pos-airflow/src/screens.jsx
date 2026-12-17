import { useState } from 'react'
import { Avatar, Bars, Btn, Dialog, Empty, Field, HourChart, Icon, Keypad, Seg, State, applyKey } from './kit.jsx'
import { ANALYTICS as A, CATEGORIES, DEVICES, NOW, OPERATORS, PRODUCTS, STORE, TODAY, byId } from './data.js'
import { money, pesos, plain } from './engine.js'
import { Mark, Pic } from './art.jsx'
import { useApp } from './state.jsx'
import { PageHead } from './shell.jsx'

export function Login() {
  const { s, d } = useApp(), [pin, setPin] = useState(''), o = OPERATORS.find((x) => x.id === s.op)
  const key = (k) => {
    const next = k === 'back' ? pin.slice(0, -1) : pin.length < 6 ? applyKey(pin || '', k) || k : pin
    setPin(next)
    if (next.length === 6) setTimeout(() => d({ type: 'go', to: 'sale' }), 260)
  }
  const onKeyDown = (e) => { if (/^\d$/.test(e.key)) key(e.key); else if (e.key === 'Backspace') key('back') }
  return (
    <div className="login" onKeyDown={onKeyDown}>
      <section className="lg-aside"><div className="lg-brand"><Mark size={34} /><b>Runly POS</b></div><div className="lg-clock"><strong>{NOW}</strong><span>{TODAY}</span></div><div className="lg-store"><b>{STORE.name}</b><span>{STORE.branch}, {STORE.till}</span><State s="ok">Caja abierta desde las 8:02</State></div></section>
      <section className="lg-main">
        <h1>¿Quién atiende?</h1>
        <div className="lg-ops" role="radiogroup" aria-label="Cajero">{OPERATORS.map((x) => <button key={x.id} type="button" role="radio" aria-checked={x.id === s.op} onClick={() => { setPin(''); d({ type: 'set', patch: { op: x.id } }) }}><Avatar o={x} /><span>{x.name}<small>{x.role}</small></span></button>)}</div>
        <div className="lg-pin"><p>Escribe tu PIN, {o.name.split(' ')[0]}</p><div className="dots" role="status" aria-label={`${pin.length} de 6 dígitos`}>{[0, 1, 2, 3, 4, 5].map((i) => <i key={i} data-on={i < pin.length || undefined} />)}</div><Keypad dot={false} onKey={key} /><small className="lg-hint">Demostración: entra con 6 dígitos cualesquiera</small></div>
      </section>
    </div>
  )
}

const STEPS = [['Conecta tu negocio', 'Dirección y cuenta'], ['Elige la caja', 'Sucursal y equipo'], ['Agrega a tus cajeros', 'Quién puede vender aquí'], ['Prepara la caja', 'Productos y folios']]
export function Setup() {
  const { s, d } = useApp(), step = s.step, go = (n) => (n > 3 ? d({ type: 'go', to: 'login' }) : d({ type: 'set', patch: { step: n } }))
  const [branch, setBranch] = useState('centro'), [till, setTill] = useState('2')
  return (
    <div className="setup">
      <aside className="su-steps"><div className="lg-brand"><Mark size={34} /><b>Runly POS</b></div><ol>{STEPS.map(([t, n], i) => <li key={t} aria-current={i === step ? 'step' : undefined} data-done={i < step || undefined}><i>{i < step ? <Icon n="Check" size={16} /> : i + 1}</i><span>{t}<small>{n}</small></span></li>)}</ol></aside>
      <section className="su-main">
        <p className="su-count">Paso {step + 1} de 4</p>
        <div className="su-body" key={step}>
          <h1>{STEPS[step][0]}</h1>
          {step === 0 && <><p className="lead">Solo se hace una vez. Tu contraseña no se guarda en este equipo.</p><Field label="Dirección de tu negocio" defaultValue="nogal.runly.example" hint="Es la misma que usas para entrar a Runly" /><Field label="Correo del administrador" type="email" defaultValue="marco@nogal.example" /><Field label="Contraseña" type="password" defaultValue="demostracion" /></>}
          {step === 1 && <><p className="lead">Así sabremos de qué sucursal salen las ventas y el inventario.</p>
            <div className="field"><label>Sucursal</label><Seg label="Sucursal" className="seg-fill" value={branch} onChange={setBranch} options={[{ id: 'centro', text: 'Centro', note: '2 cajas' }, { id: 'norte', text: 'Plaza Norte', note: '3 cajas' }]} /></div>
            <div className="field"><label>Caja</label><Seg label="Caja" className="seg-fill" value={till} onChange={setTill} options={[{ id: '1', text: 'Caja 1', note: 'En uso', disabled: true }, { id: '2', text: 'Caja 2', note: 'Disponible' }]} /></div>
            <Field label="Nombre de este equipo" defaultValue="Mostrador principal" hint="Para reconocerlo si tienes varios" /></>}
          {step === 2 && <><p className="lead">Cada persona entra con su propio PIN de 6 dígitos o más.</p><ul className="su-people">{OPERATORS.map((o, i) => <li key={o.id}><Avatar o={o} /><span>{o.name}<small>{o.role}</small></span>{i < 3 ? <State s="ok">PIN listo</State> : <Btn size="sm">Crear PIN</Btn>}</li>)}</ul></>}
          {step === 3 && <><p className="lead">Guardamos lo necesario para que puedas vender aunque se vaya internet.</p><ul className="su-load"><li><State s="ok">Listo</State><span>1,284 productos y precios</span></li><li><State s="ok">Listo</State><span>Folios para esta caja</span></li><li><State s="warn">62 %</State><span>Existencias de la sucursal</span><span className="meter"><i style={{ width: '62%' }} /></span></li><li><State s="off">En espera</State><span>Diseño del ticket</span></li></ul></>}
        </div>
        <footer>{step > 0 && <Btn kind="ghost" size="xl" onClick={() => go(step - 1)}>Atrás</Btn>}<Btn kind="primary" size="xl" onClick={() => go(step + 1)}>{step === 3 ? 'Empezar a vender' : 'Continuar'}</Btn></footer>
      </section>
    </div>
  )
}

export function Analytics() {
  const [range, setRange] = useState('hoy')
  const up = ((A.total / A.beforeSameTime - 1) * 100).toFixed(1)
  return (
    <div className="page an">
      <PageHead title="Analítica" sub={`${TODAY}, hasta las ${NOW}`}><Seg label="Periodo" value={range} onChange={setRange} options={[{ id: 'hoy', text: 'Hoy' }, { id: 'semana', text: 'Semana', disabled: true }, { id: 'mes', text: 'Mes', disabled: true }]} /></PageHead>
      <div className="an-grid">
        <section className="panel an-hero"><h2>Ventas de hoy</h2><strong className="figure">{pesos(A.total)}</strong><p className="delta"><b>+{up} %</b> contra el jueves pasado a esta hora</p></section>
        <section className="panel an-kpi"><h2>Tickets</h2><strong>{A.tickets}</strong><p>{A.tickets - A.ticketsBefore} más que el jueves pasado</p></section>
        <section className="panel an-kpi"><h2>Ticket promedio</h2><strong>{pesos(Math.round(A.total / A.tickets))}</strong><p>Antes {pesos(Math.round(A.beforeSameTime / A.ticketsBefore))}</p></section>
        <section className="panel an-kpi"><h2>Devoluciones</h2><strong>{pesos(A.refunds)}</strong><p>{A.refundCount} ventas</p></section>
        <section className="panel an-hours"><h2>Ventas por hora</h2><HourChart today={A.today} before={A.before} fmt={pesos} height={250} /></section>
        <section className="panel an-pay"><h2>Cómo pagaron</h2><Bars fmt={pesos} rows={A.pay.map(([name, v]) => ({ name, v }))} /><p className="note"><Icon n="CreditCard" size={18} /><span>{A.reconcile.n} pagos con tarjeta por conciliar, {pesos(A.reconcile.v)}</span></p></section>
        <section className="panel an-top"><h2>Lo más vendido</h2><Bars fmt={pesos} art rows={A.top.map(([id, n, v]) => ({ name: byId[id].name, sub: `${n} ${byId[id].kg ? 'kg' : 'piezas'}`, v, art: <Pic p={byId[id]} /> }))} /></section>
      </div>
    </div>
  )
}

export function Devices() {
  const { d } = useApp(), [id, setId] = useState('scale'), [w, setW] = useState(80), x = DEVICES.find((v) => v.id === id)
  return (
    <div className="page dv">
      <PageHead title="Equipos" sub="Lo que está conectado a esta caja" />
      <div className="dv-grid">
        <ul className="dv-list">{DEVICES.map((v) => <li key={v.id}><button type="button" aria-pressed={v.id === id} onClick={() => setId(v.id)}><span className="dv-ic"><Icon n={v.icon} size={24} /></span><span className="dv-name">{v.name}<small>{v.model}</small></span><State s={v.state}>{v.label}</State></button></li>)}</ul>
        <section className="panel dv-detail" key={id}>
          <header><span className="dv-ic"><Icon n={x.icon} size={28} /></span><div><h2>{x.name}</h2><p>{x.model}</p></div><State s={x.state}>{x.label}</State></header>
          <p className={x.state === 'bad' ? 'callout' : 'lead'}>{x.text}</p>
          {id === 'printer' && <><div className="field"><label>Ancho del papel</label><Seg label="Ancho del papel" className="seg-fill" value={w} onChange={setW} options={[{ id: 58, text: '58 mm' }, { id: 80, text: '80 mm' }]} /></div><Toggle label="Imprimir el ticket al cobrar" on /><Toggle label="Cortar el papel al terminar" on /></>}
          {id === 'scale' && <><Field label="Puerto" defaultValue="COM3" hint="Cámbialo solo si conectaste la báscula en otro lugar" /><Toggle label="Pedir peso estable antes de agregar" on /></>}
          {id === 'scanner' && <><Toggle label="Sonido al leer un código" on /><Toggle label="Agregar el producto sin confirmar" on /></>}
          {id === 'drawer' && <Toggle label="Abrir al cobrar en efectivo" on />}
          <footer><Btn kind="primary" size="lg" onClick={() => d({ type: 'set', patch: { toast: { text: `Demostración: ${x.test.toLowerCase()}` } } })}>{x.test}</Btn></footer>
        </section>
      </div>
    </div>
  )
}
function Toggle({ label, on }) {
  const [v, set] = useState(on)
  return <button type="button" role="switch" aria-checked={v} className="toggle" onClick={() => set(!v)}><span>{label}</span><i /></button>
}

const stateOf = (p) => (!p.stock ? ['bad', 'Agotado'] : p.stock < 10 && !p.kg ? ['warn', 'Por agotarse'] : ['ok', 'Disponible'])
const catName = (p) => CATEGORIES.find((c) => c[0] === p.cat)[1]
export function Products() {
  const { d } = useApp(), [f, setF] = useState('todos'), list = PRODUCTS.filter((p) => f === 'todos' || stateOf(p)[0] !== 'ok')
  return (
    <div className="page pr">
      <PageHead title="Productos" sub={`${PRODUCTS.length} productos en ${STORE.branch}`}><Seg label="Filtro" value={f} onChange={setF} options={[{ id: 'todos', text: 'Todos' }, { id: 'bajos', text: 'Por surtir' }]} /></PageHead>
      <div className="panel table-wrap"><table className="table"><thead><tr><th>Producto</th><th>Código</th><th>Categoría</th><th className="num">Existencias</th><th className="num">Precio</th><th className="num">Mayoreo</th><th>Estado</th></tr></thead>
        <tbody>{list.map((p) => <tr key={p.id}><td><button type="button" className="cell" onClick={() => d({ type: 'set', patch: { dialog: { type: 'product', id: p.id } } })}><Pic p={p} /><span>{p.name}<small>{p.size}</small></span></button></td><td>{p.code}</td><td>{catName(p)}</td><td className="num">{p.stock}{p.kg ? ' kg' : ''}</td><td className="num"><b>{money(p.price)}</b></td><td className="num">{p.may ? money(p.may) : 'Igual'}</td><td><State s={stateOf(p)[0]}>{stateOf(p)[1]}</State></td></tr>)}</tbody></table></div>
    </div>
  )
}

/** Products are edited in the central catalogue: without internet this is read only. */
export function ProductDialog({ id, onClose }) {
  const { s, d } = useApp(), p = byId[id], off = !s.online, [unit, setUnit] = useState(p.kg ? 'kg' : 'pz'), [iva, setIva] = useState(p.iva ? '16' : '0')
  const demo = (text) => d({ type: 'set', patch: { dialog: null, toast: { text } } })
  return (
    <Dialog wide title={p.name} icon="Package" sub={`${catName(p)}, ${p.size}`} onClose={onClose} footer={<><Btn kind="ghost" onClick={onClose}>{off ? 'Cerrar' : 'Cancelar'}</Btn>{!off && <Btn kind="primary" onClick={() => demo('Demostración: aquí se guardaría el producto')}>Guardar cambios</Btn>}</>}>
      {off && <p className="note"><Icon n="CloudOff" size={18} /><span>Puedes consultar el producto. Para cambiarlo necesitas internet.</span></p>}
      <div className="pd">
        <div className="pd-pic"><Pic p={p} /><Btn icon="Camera" disabled={off} onClick={() => demo('Demostración: aquí elegirías la fotografía')}>Cambiar foto</Btn><State s={stateOf(p)[0]}>{stateOf(p)[1]}, {p.stock}{p.kg ? ' kg' : ' piezas'}</State></div>
        <fieldset disabled={off} className="pd-form"><Field label="Nombre" defaultValue={p.name} /><Field label="Código de barras" defaultValue={p.code} inputMode="numeric" /><Field label="Precio con impuestos" defaultValue={plain(p.price)} inputMode="decimal" /><Field label="Precio de mayoreo" defaultValue={p.may ? plain(p.may) : ''} placeholder="Igual al normal" inputMode="decimal" />
          <div className="field"><label>Se vende por</label><Seg label="Se vende por" className="seg-fill" value={unit} onChange={setUnit} options={[{ id: 'pz', text: 'Pieza' }, { id: 'kg', text: 'Peso' }]} /></div>
          <div className="field"><label>IVA</label><Seg label="IVA" className="seg-fill" value={iva} onChange={setIva} options={[{ id: '16', text: '16 %' }, { id: '0', text: 'Tasa 0 %' }]} /></div></fieldset>
      </div>
    </Dialog>
  )
}

export function Soon() {
  const { s, d } = useApp()
  return <div className="page"><PageHead title={s.soon ?? 'Más'} /><Empty icon="LayoutTemplate" title="Esta pantalla no está dibujada todavía" action={<Btn kind="primary" onClick={() => d({ type: 'go', to: 'sale' })}>Volver a vender</Btn>}>La demostración incluye venta, cobro, productos, analítica y equipos. El resto usará estos mismos componentes.</Empty></div>
}

const SWATCH = [['--bg', 'Fondo'], ['--surface', 'Superficie'], ['--sunken', 'Hundido'], ['--ink', 'Texto'], ['--ink-2', 'Texto secundario'], ['--primary', 'Acción'], ['--pay', 'Cobrar'], ['--ok', 'Correcto'], ['--warn', 'Aviso'], ['--bad', 'Error']]
export function Kit() {
  const [a, setA] = useState('1'), [k, setK] = useState('250')
  return (
    <div className="page kit">
      <PageHead title="Componentes" sub="Las piezas con las que se arma todo el producto" />
      <div className="kit-grid">
        <section className="panel kit-color"><h2>Color</h2><div className="swatches">{SWATCH.map(([v, t]) => <span key={v}><i style={{ background: `var(${v})` }} />{t}</span>)}</div></section>
        <section className="panel kit-type"><h2>Tipografía</h2><p className="t-display">$1,284.50</p><p className="t-title">Aceite de oliva</p><p>Puedes seguir vendiendo en efectivo con normalidad.</p><p className="t-small">Actualizado hoy a las 15:30</p></section>
        <section className="panel"><h2>Botones</h2><div className="kit-row"><Btn kind="pay" size="lg">Cobrar</Btn><Btn kind="primary" size="lg">Guardar</Btn><Btn size="lg" icon="Printer">Imprimir</Btn><Btn kind="ghost" size="lg">Cancelar</Btn><Btn kind="danger" size="lg">Cancelar venta</Btn><Btn kind="primary" size="lg" disabled>Guardar</Btn></div></section>
        <section className="panel"><h2>Formularios</h2><Field label="Nombre del producto" defaultValue="Miel de azahar" hint="Así aparece en el ticket" /><Field label="Precio" defaultValue="0" error="Escribe un precio mayor que cero" /><Seg label="Opciones" className="seg-fill" value={a} onChange={setA} options={[{ id: '1', text: 'Pieza' }, { id: '2', text: 'Peso' }, { id: '3', text: 'Litro' }]} /><Toggle label="Vender sin existencias" /></section>
        <section className="panel"><h2>Estados</h2><div className="kit-row"><State s="ok">Lista</State><State s="warn">Por agotarse</State><State s="bad">No responde</State><State s="off">Sin configurar</State></div><p className="callout">La báscula no responde. Revisa el cable o escribe el peso a mano.</p><div className="kit-pics"><Pic p={byId.masa} /><Pic p={byId.tomate} /><Pic p={byId.agua} /><Pic p={byId.pilas} /></div></section>
        <section className="panel kit-keys"><h2>Teclado</h2><div className="amount"><span>Recibido</span><span className="amount-in"><i>$</i><b>{k || '0'}</b></span></div><Keypad onKey={(x) => setK(applyKey(k, x))} /></section>
      </div>
    </div>
  )
}
