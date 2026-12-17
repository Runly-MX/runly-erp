import { useEffect, useRef, useState } from 'react'
import { Btn, Dialog, Empty, Field, Icon, IconBtn, Seg } from './kit.jsx'
import { CATEGORIES, CUSTOMERS, PRODUCTS, byId } from './data.js'
import { countText, customerOf, money, qtyText, totals } from './engine.js'
import { Pic } from './art.jsx'
import { books, locked, useApp } from './state.jsx'
import { Operator, Status } from './shell.jsx'

const fold = (t) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
const found = (s) => PRODUCTS.filter((p) => (s.q ? fold(`${p.name} ${p.size} ${p.code}`).includes(fold(s.q)) : s.cat === 'all' || (s.cat === 'fav' ? p.fav : p.cat === s.cat)))
const priceOf = (p, s) => (customerOf(s.customer).group === 'Mayoreo' && p.may) || p.price

function SearchBox({ still }) {
  const { s, d } = useApp(), ref = useRef()
  // A touch device must not raise its virtual keyboard by itself; a counter with a keyboard starts ready to scan.
  useEffect(() => { if (!still && matchMedia('(pointer:fine)').matches && innerWidth > 1023) ref.current.focus({ preventScroll: true }) }, [still])
  const enter = (e) => {
    if (e.key !== 'Enter' || !s.q) return
    e.preventDefault() // or this same Enter would press the button the weight dialog focuses
    const hit = PRODUCTS.find((p) => p.code === s.q.trim()) ?? found(s)[0]
    if (hit) d({ type: 'pick', id: hit.id })
  }
  return (
    <div className="search"><Icon n="Search" size={22} />
      <input id={still ? undefined : 'search'} ref={ref} value={s.q} onChange={(e) => d({ type: 'set', patch: { q: e.target.value } })} onKeyDown={enter} placeholder="Busca o escanea un producto" aria-label="Busca o escanea un producto" autoComplete="off" enterKeyHint="search" />
      {s.q ? <IconBtn icon="X" label="Limpiar búsqueda" onClick={() => d({ type: 'set', patch: { q: '' } })} /> : <kbd>F2</kbd>}
    </div>
  )
}

/** Same sale, two ways to work. Switching never touches the cart, the customer or the payments. */
const ModeToggle = () => {
  const { s, d } = useApp(), last = s.cart.at(-1)?.id ?? null
  return <Seg label="Modo de venta" className="mode" value={s.mode} onChange={(mode) => d({ type: 'set', patch: { mode, sel: mode === 'counter' ? last : null, scanned: s.scanned ?? last } })} options={[{ id: 'visual', text: 'Visual', icon: 'LayoutGrid' }, { id: 'counter', text: 'Mostrador', icon: 'ScanBarcode' }]} />
}

const Categories = () => {
  const { s, d } = useApp()
  return <div className="cats" role="group" aria-label="Categorías">{CATEGORIES.map(([id, t]) => <button key={id} type="button" aria-pressed={!s.q && s.cat === id} onClick={() => d({ type: 'set', patch: { cat: id, q: '' } })}>{t}</button>)}</div>
}

const stockText = (p) => (!p.stock ? 'Agotado' : p.stock < 5 ? `Quedan ${p.stock}` : null)
function Tile({ p, inCart }) {
  const { s, d } = useApp(), low = stockText(p)
  return (
    <button type="button" className="tile" data-out={!p.stock || undefined} onClick={() => d({ type: 'pick', id: p.id })}>
      <span className="tile-art"><Pic p={p} />{inCart && <b className="tile-qty" key={inCart.milli}>{p.kg ? `${(inCart.milli / 1000).toFixed(3)} kg` : inCart.milli / 1000}</b>}{(low || p.promo) && <em data-low={low ? '' : undefined}>{low ?? p.promo.label.replace(' en leche', '')}</em>}</span>
      <span className="tile-name">{p.name}</span><span className="tile-size">{p.size}</span><span className="tile-price">{money(priceOf(p, s))}</span>
    </button>
  )
}

const NotFound = () => {
  const { s, d } = useApp()
  return <Empty icon="SearchX" title={`No encontramos «${s.q}»`} action={<Btn onClick={() => d({ type: 'set', patch: { q: '' } })}>Limpiar búsqueda</Btn>}>Revisa el código o busca por nombre. Si el producto es nuevo, pide al encargado que lo dé de alta.</Empty>
}

function Catalog() {
  const { s } = useApp(), list = found(s)
  if (s.loading) return <div className="catalog"><div className="grid" aria-label="Cargando productos" aria-busy="true">{Array.from({ length: 15 }, (_, i) => <span key={i} className="tile skel"><span className="tile-art" /><i /><i /></span>)}</div></div>
  return <div className="catalog">{list.length ? <div className="grid">{list.map((p) => <Tile key={p.id} p={p} inCart={s.cart.find((l) => l.id === p.id)} />)}</div> : <NotFound />}</div>
}

/** Counter mode: typing opens matches over the sale; the sale itself never leaves the screen. */
function Matches() {
  const { s, d } = useApp(), list = found(s).slice(0, 6)
  if (!s.q) return null
  return (
    <div className="matches">{list.length ? <ul>{list.map((p, i) => (
      <li key={p.id}><button type="button" data-first={!i || undefined} data-out={!p.stock || undefined} onClick={() => d({ type: 'pick', id: p.id })}><Pic p={p} /><span>{p.name}<small>{p.size}, {p.code}</small></span><small>{stockText(p) ?? `Hay ${p.stock}${p.kg ? ' kg' : ''}`}</small><b>{money(priceOf(p, s))}</b></button></li>
    ))}</ul> : <NotFound />}</div>
  )
}

function LastScan() {
  const { s } = useApp(), p = byId[s.scanned], l = p && s.cart.find((x) => x.id === p.id)
  if (!l) return <div className="scan" data-idle=""><Icon n="ScanBarcode" size={38} /><h3>Listo para escanear</h3><p>Pasa el código por el lector. El producto se agrega solo.</p></div>
  const t = totals([l], s.customer).lines[0]
  return <div className="scan" key={`${p.id}${l.milli}`}><Pic p={p} /><div><p className="scan-ok"><Icon n="Check" size={16} />Agregado a la venta</p><h3>{p.name}</h3><p>{p.size}</p></div><strong>{money(t.price)}<small>{qtyText(t)} en la venta</small></strong></div>
}

function Line({ l, sel, still }) {
  const { s, d } = useApp(), saved = l.off + l.disc
  const note = saved > 0 ? `${l.off ? l.p.promo.label : `Descuento de ${l.discPct} %`}, ahorra ${money(saved)}` : l.special ? 'Precio de mayoreo' : null
  return (
    <li className="line" data-sel={sel || undefined} id={still ? undefined : `line-${l.id}`}>
      <button type="button" className="line-main" aria-expanded={sel} onClick={() => d({ type: 'set', patch: { sel: sel && s.mode === 'visual' ? null : l.id } })}>
        <Pic p={l.p} /><span className="line-name">{l.p.name}<small>{l.p.size}</small></span>
        <span className="line-qty">{qtyText(l)}</span><span className="line-unit">{money(l.price)}</span>
        <span className="line-net">{money(l.net)}{saved > 0 && <s>{money(l.gross)}</s>}</span>
        {note && <span className="line-note"><Icon n="BadgePercent" size={15} />{note}</span>}
      </button>
      {sel && (
        <div className="line-acts">
          {l.p.kg ? <Btn size="sm" icon="Scale" onClick={() => d({ type: 'set', patch: { dialog: { type: 'weight', id: l.id } } })}>Pesar de nuevo</Btn>
            : <span className="stepper"><IconBtn icon="Minus" label="Quitar uno" onClick={() => d({ type: 'qty', id: l.id, d: -1 })} /><output aria-live="polite">{l.milli / 1000}</output><IconBtn icon="Plus" label="Agregar uno" onClick={() => d({ type: 'qty', id: l.id, d: 1 })} /></span>}
          <Btn size="sm" icon="BadgePercent" onClick={() => d({ type: 'set', patch: { dialog: { type: 'discount', id: l.id } } })}>Descuento</Btn>
          <IconBtn icon="Trash2" label={`Quitar ${l.p.name}`} className="danger" onClick={() => d({ type: 'remove', id: l.id })} />
        </div>
      )}
    </li>
  )
}

function CustomerRow() {
  const { s, d } = useApp(), c = customerOf(s.customer), lock = locked(s)
  return (
    <header className="cart-head">
      <IconBtn icon="ArrowLeft" label="Volver al catálogo" className="cart-back" onClick={() => d({ type: 'set', patch: { cartOpen: false } })} />
      <button type="button" className="customer" disabled={lock} onClick={() => d({ type: 'set', patch: { dialog: { type: 'customer' } } })}><Icon n="CircleUserRound" size={22} /><span>{c.name}{c.group && <small>Precios de {c.group.toLowerCase()}</small>}</span>{!lock && <Icon n="ChevronDown" size={16} />}</button>
      {s.held.length > 0 && <Btn size="sm" icon="Clock" onClick={() => d({ type: 'resume' })}>{s.held.length} en espera</Btn>}
      <IconBtn icon="PauseCircle" label="Dejar en espera (F4)" disabled={!s.cart.length} onClick={() => d({ type: 'hold' })} />
    </header>
  )
}

function Lines({ still }) {
  const { s } = useApp(), t = totals(s.cart, s.customer), lock = locked(s)
  useEffect(() => { if (s.scanned && !still) document.getElementById(`line-${s.scanned}`)?.scrollIntoView({ block: 'nearest' }) }, [s.scanned, s.cart, still])
  return <>
    {t.lines.length > 0 && <div className="cart-cols" aria-hidden="true"><span>Producto</span><span>Cantidad</span><span>Precio</span><span>Importe</span></div>}
    <ul className="lines">
      {t.lines.map((l) => <Line key={l.id} l={l} still={still} sel={!lock && s.sel === l.id} />)}
      {!t.lines.length && <li className="lines-empty"><Empty icon="ShoppingBag" title="Empieza una venta">{s.mode === 'counter' ? 'Escanea un producto o escribe su nombre.' : 'Escanea un producto, búscalo por nombre o tócalo en el catálogo.'}</Empty></li>}
    </ul>
  </>
}

/** The total and the way to charge, in the same corner in both modes. */
function Sum() {
  const { s, d } = useApp(), t = totals(s.cart, s.customer), b = books(s), lock = locked(s)
  return (
    <div className="sum">
      {lock ? <div className="sum-row sum-ok"><span>Ya confirmado</span><span>{money(b.confirmed)}</span></div> : <>
        {t.save > 0 && <div className="sum-row sum-ok"><span>Ahorro del cliente</span><span>−{money(t.save)}</span></div>}
        {t.tax > 0 && <div className="sum-row"><span>IVA incluido</span><span>{money(t.tax)}</span></div>}</>}
      <div className="sum-total"><span>{lock ? 'Falta' : 'Total'}<small>{s.cart.length ? countText(t) : 'Sin productos'}</small></span><strong key={b.due}>{money(b.due)}</strong></div>
      <Btn kind="pay" size="xl" disabled={!t.total} onClick={() => d({ type: 'go', to: 'charge' })} kbd="F9">{lock ? 'Seguir cobrando' : 'Cobrar'}</Btn>
    </div>
  )
}

/** Phones: one job per screen. The total and the way to charge stay docked under the catalogue, in their own space. */
function CartBar() {
  const { s, d } = useApp(), t = totals(s.cart, s.customer)
  if (!s.cart.length) return null
  return (
    <div className="cartbar">
      <button type="button" className="cartbar-open" disabled={s.mode === 'counter'} onClick={() => d({ type: 'set', patch: { cartOpen: true } })}><span><strong>{money(books(s).due)}</strong><small>{countText(t)}</small></span>{s.mode === 'visual' && <em aria-label="Ver venta"><Icon n="ChevronDown" size={22} /></em>}</button>
      <Btn kind="pay" onClick={() => d({ type: 'go', to: 'charge' })}>Cobrar</Btn>
    </div>
  )
}

// Same keys as the installed app (apps/local-runtime/ui): F8 prepares and opens the charge, F9 charges.
const KEYS = [['F2', 'Buscar'], ['F3', 'Cajero'], ['F4', 'En espera'], ['F6', 'Entrada o salida'], ['F7', 'Corte'], ['F10', 'Ventas'], ['F11', 'Impresiones'], ['F12', 'Devolución']]
const KeyBar = () => <div className="keybar">{KEYS.map(([k, t]) => <button key={k} type="button" onClick={() => dispatchEvent(new KeyboardEvent('keydown', { key: k }))}><kbd>{k}</kbd>{t}</button>)}</div>

export function Sale({ still }) {
  const { s } = useApp(), counter = s.mode === 'counter'
  return (
    <div className="sale" data-mode={s.mode}>
      <section className="stage">
        <div className="strip"><div className="topbar"><SearchBox still={still} /><ModeToggle /><Status /><Operator /></div>{!counter && <Categories />}</div>
        {counter ? <div className="desk"><CustomerRow /><Lines still={still} /><Matches /></div> : <Catalog />}
      </section>
      {counter ? <aside className="side" aria-label="Última lectura y total"><LastScan /><Sum /></aside>
        : <aside className="side cart" data-open={s.cartOpen || undefined} aria-label="Venta actual"><CustomerRow /><Lines still={still} /><Sum /></aside>}
      <CartBar />{counter && <KeyBar />}
    </div>
  )
}

// ---- dialogs -----------------------------------------------------------------------------------------------------
export function WeightDialog({ id, onClose }) {
  const { s, d } = useApp(), p = byId[id], price = priceOf(p, s), has = s.cart.some((l) => l.id === id), [kg, setKg] = useState('0.845'), [manual, setManual] = useState(false)
  const milli = Math.round(Number(kg.replace(',', '.')) * 1000), ok = milli > 0 && milli <= 50000
  return (
    <Dialog title={p.name} icon="Scale" sub={`${money(price)} por kg`} onClose={onClose}
      footer={<><Btn kind="ghost" onClick={onClose}>Cancelar</Btn><Btn kind="primary" disabled={!ok} onClick={() => d({ type: has ? 'weight' : 'pick', id, milli })}>{has ? 'Actualizar peso' : 'Agregar a la venta'}</Btn></>}>
      <div className="weigh">
        <Pic p={p} />
        {manual ? <Field label="Peso en kilogramos" value={kg} inputMode="decimal" autoFocus onChange={(e) => setKg(e.target.value)} error={ok ? null : 'Escribe un peso mayor que cero, por ejemplo 0.750'} />
          : <div className="weigh-read"><p className="scan-ok"><Icon n="Check" size={16} />Peso estable en la báscula</p><strong>{kg}<small>kg</small></strong></div>}
        <div className="weigh-sum"><span>Importe</span><strong>{ok ? money(Math.round((price * milli) / 1000)) : '$0.00'}</strong></div>
        <button type="button" className="linkbtn" onClick={() => setManual(!manual)}>{manual ? 'Usar el peso de la báscula' : 'Escribir el peso a mano'}</button>
      </div>
    </Dialog>
  )
}

export function DiscountDialog({ id, onClose }) {
  const { s, d } = useApp(), l = totals(s.cart, s.customer).lines.find((x) => x.id === id), [v, setV] = useState(10)
  if (!l) return null
  return (
    <Dialog title="Descuento" icon="BadgePercent" sub={l.p.name} onClose={onClose} footer={<><Btn kind="ghost" onClick={() => d({ type: 'disc', id, v: 0 })}>Sin descuento</Btn><Btn kind="primary" onClick={() => d({ type: 'disc', id, v })}>Aplicar {v} %</Btn></>}>
      <Seg label="Porcentaje" className="seg-fill" value={v} onChange={setV} options={[5, 10, 15, 20].map((n) => ({ id: n, text: `${n} %` }))} />
      <dl className="facts"><div><dt>Precio actual</dt><dd>{money(l.gross - l.off)}</dd></div><div><dt>Con descuento</dt><dd>{money(Math.round((l.gross - l.off) * (1 - v / 100)))}</dd></div></dl>
      {v > 10 && <p className="note"><Icon n="LockKeyhole" size={18} /><span>Más de 10 % necesita el PIN de una supervisora.</span></p>}
    </Dialog>
  )
}

export function CustomerDialog({ id, onClose }) {
  const { s, d } = useApp(), [q, setQ] = useState(id ?? ''), list = CUSTOMERS.filter((c) => (q ? c.id && fold(`${c.name} ${c.tel}`).includes(fold(q)) : true))
  return (
    <Dialog title="Cliente" icon="CircleUserRound" sub="Sus precios se aplican al elegirlo" onClose={onClose}>
      <div className="search"><Icon n="Search" /><input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && q && list[0]) { e.preventDefault(); d({ type: 'customer', id: list[0].id }) } }} placeholder="Nombre o final del teléfono" aria-label="Buscar cliente" autoComplete="off" /></div>
      {!s.online && <p className="note"><Icon n="CloudOff" size={18} /><span>Solo aparecen los clientes guardados en esta caja. El crédito y los puntos vuelven con internet.</span></p>}
      <ul className="picklist">{list.map((c) => (
        <li key={c.name}><button type="button" aria-pressed={s.customer === c.id} onClick={() => d({ type: 'customer', id: c.id })}>
          <span>{c.name}{c.tel && <small>Teléfono con final {c.tel}</small>}</span>
          <span className="pick-tags">{c.group && <b data-group="">{c.group}</b>}{s.online && c.points && <b>{c.points.toLocaleString('es-MX')} puntos</b>}{s.online && c.credit && <b>Crédito {money(c.credit).replace('.00', '')}</b>}</span>
        </button></li>
      ))}</ul>
      {!list.length && <Empty icon="SearchX" title="No encontramos a ese cliente">Prueba con otro nombre o con los últimos 4 números de su teléfono.</Empty>}
    </Dialog>
  )
}
