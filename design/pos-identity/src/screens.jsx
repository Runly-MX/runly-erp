import { useState } from 'react'
import { Avatar, Btn, Empty, Field, HourChart, Icon, Keypad, Seg, Split, State, applyKey } from './kit.jsx'
import { ANALYTICS as A, CATEGORIES, DEVICES, NOW, OPERATORS, PRODUCTS, STORE, TODAY, byId } from './data.js'
import { money, pesos } from './engine.js'
import { Art, Mark } from './art.jsx'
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
  const { s } = useApp(), [range, setRange] = useState('hoy'), max = A.top[0][2]
  const up = ((A.total / A.beforeSameTime - 1) * 100).toFixed(1)
  return (
    <div className="page an">
      <PageHead title="Analítica" sub={`${TODAY}, hasta las ${NOW}`}><Seg label="Periodo" value={range} onChange={setRange} options={[{ id: 'hoy', text: 'Hoy' }, { id: 'semana', text: 'Semana', disabled: true }, { id: 'mes', text: 'Mes', disabled: true }]} /></PageHead>
      <div className="an-grid">
        <section className="panel an-hero"><h2>Ventas de hoy</h2><strong className="figure">{pesos(A.total)}</strong><p className="delta"><b>+{up} %</b> contra el jueves pasado a esta hora</p></section>
        <section className="panel an-kpi"><h2>Tickets</h2><strong>{A.tickets}</strong><p>{A.tickets - A.ticketsBefore} más que el jueves pasado</p></section>
        <section className="panel an-kpi"><h2>Ticket promedio</h2><strong>{pesos(Math.round(A.total / A.tickets))}</strong><p>Antes {pesos(Math.round(A.beforeSameTime / A.ticketsBefore))}</p></section>
        <section className="panel an-kpi"><h2>Devoluciones</h2><strong>{pesos(A.refunds)}</strong><p>{A.refundCount} ventas</p></section>
        <section className="panel an-hours"><h2>Ventas por hora</h2><HourChart today={A.today} before={A.before} fmt={pesos} height={s.concept === 'air' ? 260 : 232} /></section>
        <section className="panel an-pay"><h2>Cómo pagaron</h2><Split parts={A.pay} fmt={pesos} /></section>
        <section className="panel an-top"><h2>Lo más vendido</h2><ol className="bars">{A.top.map(([id, n, v]) => <li key={id}><Art p={byId[id]} /><span>{byId[id].name}<small>{n} {byId[id].kg ? 'kg' : 'piezas'}</small></span><b>{pesos(v)}</b><i><u style={{ width: `${(v / max) * 100}%` }} /></i></li>)}</ol></section>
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

export function Products() {
  const [f, setF] = useState('todos'), state = (p) => (!p.stock ? ['bad', 'Agotado'] : p.stock < 10 && !p.kg ? ['warn', 'Por agotarse'] : ['ok', 'Disponible'])
  const list = PRODUCTS.filter((p) => f === 'todos' || state(p)[0] !== 'ok')
  return (
    <div className="page pr">
      <PageHead title="Productos" sub={`${PRODUCTS.length} productos en ${STORE.branch}`}><Seg label="Filtro" value={f} onChange={setF} options={[{ id: 'todos', text: 'Todos' }, { id: 'bajos', text: 'Por surtir' }]} /></PageHead>
      <div className="panel table-wrap"><table className="table"><thead><tr><th>Producto</th><th>Código</th><th>Categoría</th><th className="num">Existencias</th><th className="num">Precio</th><th>Estado</th></tr></thead>
        <tbody>{list.map((p) => <tr key={p.id}><td><span className="cell"><Art p={p} /><span>{p.name}<small>{p.size}</small></span></span></td><td>{p.code}</td><td>{CATEGORIES.find((c) => c[0] === p.cat)[1]}</td><td className="num">{p.stock}{p.kg ? ' kg' : ''}</td><td className="num"><b>{money(p.price)}</b></td><td><State s={state(p)[0]}>{state(p)[1]}</State></td></tr>)}</tbody></table></div>
    </div>
  )
}

export function Soon() {
  const { s, d } = useApp()
  return <div className="page"><PageHead title={s.soon ?? 'Más'} /><Empty icon="LayoutTemplate" title="Esta pantalla no está dibujada todavía" action={<Btn kind="primary" onClick={() => d({ type: 'go', to: 'sale' })}>Volver a vender</Btn>}>La demostración incluye venta, cobro, productos, analítica y equipos. El resto se diseñará con la dirección que elijas.</Empty></div>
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
        <section className="panel"><h2>Estados</h2><div className="kit-row"><State s="ok">Lista</State><State s="warn">Por agotarse</State><State s="bad">No responde</State><State s="off">Sin configurar</State></div><p className="callout">La báscula no responde. Revisa el cable o escribe el peso a mano.</p><div className="kit-skel"><span className="tile skel"><span className="tile-art" /><i /><i /></span><span className="tile skel"><span className="tile-art" /><i /><i /></span></div></section>
        <section className="panel kit-keys"><h2>Teclado</h2><div className="amount"><span>Recibido</span><span className="amount-in"><i>$</i><b>{k || '0'}</b></span></div><Keypad onKey={(x) => setK(applyKey(k, x))} /></section>
      </div>
    </div>
  )
}
