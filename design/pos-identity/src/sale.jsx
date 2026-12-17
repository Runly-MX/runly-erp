import { useEffect, useRef, useState } from 'react'
import { Btn, Dialog, Empty, Field, Icon, IconBtn, Seg } from './kit.jsx'
import { CATEGORIES, CUSTOMERS, PRODUCTS, byId } from './data.js'
import { money, qtyText, totals } from './engine.js'
import { Art } from './art.jsx'
import { useApp } from './state.jsx'
import { Operator, Status } from './shell.jsx'

const plain = (t) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
export const found = (s) => PRODUCTS.filter((p) => (s.q ? plain(`${p.name} ${p.size} ${p.code}`).includes(plain(s.q)) : s.cat === 'all' || (s.cat === 'fav' ? p.fav : p.cat === s.cat)))

export function SearchBox() {
  const { s, d } = useApp(), ref = useRef()
  // A touch device must not raise its virtual keyboard by itself; a counter with a keyboard starts ready to scan.
  useEffect(() => { if (matchMedia('(pointer:fine)').matches && innerWidth > 1023) ref.current.focus({ preventScroll: true }) }, [])
  const enter = (e) => {
    if (e.key !== 'Enter' || !s.q) return
    e.preventDefault() // or this same Enter would press the button the weight dialog focuses
    const hit = PRODUCTS.find((p) => p.code === s.q.trim()) ?? found(s)[0]
    if (hit) d({ type: 'pick', id: hit.id })
  }
  return (
    <div className="search"><Icon n="Search" size={22} />
      <input id="search" ref={ref} value={s.q} onChange={(e) => d({ type: 'set', patch: { q: e.target.value } })} onKeyDown={enter} placeholder="Busca o escanea un producto" aria-label="Busca o escanea un producto" autoComplete="off" enterKeyHint="search" />
      {s.q ? <IconBtn icon="X" label="Limpiar búsqueda" onClick={() => d({ type: 'set', patch: { q: '' } })} /> : <kbd>F2</kbd>}
    </div>
  )
}

export const ViewToggle = () => {
  const { s, d } = useApp()
  return <Seg label="Forma de ver el catálogo" className="viewtoggle" value={s.view} onChange={(view) => d({ type: 'set', patch: { view } })} options={[{ id: 'grid', text: 'Catálogo', icon: 'LayoutGrid', hideText: true }, { id: 'list', text: 'Lista para lector', icon: 'ScanBarcode', hideText: true }]} />
}

export function Categories() {
  const { s, d } = useApp()
  return <div className="cats" role="group" aria-label="Categorías">{CATEGORIES.map(([id, t]) => <button key={id} type="button" aria-pressed={!s.q && s.cat === id} onClick={() => d({ type: 'set', patch: { cat: id, q: '' } })}>{t}</button>)}</div>
}

const stockText = (p) => (!p.stock ? 'Agotado' : p.stock < 5 ? `Quedan ${p.stock}` : null)

function Tile({ p, inCart }) {
  const { d } = useApp(), low = stockText(p)
  return (
    <button type="button" className="tile" style={{ '--p': p.c }} data-out={!p.stock || undefined} onClick={() => d({ type: 'pick', id: p.id })}>
      <span className="tile-art"><Art p={p} />{inCart && <b className="tile-qty" key={inCart.milli}>{p.kg ? (inCart.milli / 1000).toFixed(3) : inCart.milli / 1000}</b>}</span>
      <span className="tile-name">{p.name}</span><span className="tile-size">{p.size}</span>
      <span className="tile-price">{money(p.price)}</span>
      {(low || p.promo) && <span className={`tile-tag ${low ? 'tag-low' : 'tag-promo'}`}>{low ?? p.promo.label.replace(' en leche', '')}</span>}
    </button>
  )
}

export function LastScan() {
  const { s } = useApp(), p = byId[s.scanned]
  if (!p) return <div className="scan scan-idle"><Icon n="ScanBarcode" size={34} /><div><h3>Listo para escanear</h3><p>Pasa el código por el lector. El producto se agrega solo.</p></div></div>
  const l = s.cart.find((x) => x.id === p.id)
  return <div className="scan" key={`${p.id}${l?.milli}`} style={{ '--p': p.c }}><span className="scan-art"><Art p={p} /></span><div><p className="scan-ok"><Icon n="Check" size={16} />Agregado a la venta</p><h3>{p.name}</h3><p>{p.size}, código {p.code}</p></div><strong>{money(p.price)}</strong></div>
}

export function Catalog() {
  const { s, d } = useApp(), list = found(s)
  if (s.loading) return <div className="catalog"><div className="grid" aria-label="Cargando productos" aria-busy="true">{Array.from({ length: 15 }, (_, i) => <span key={i} className="tile skel"><span className="tile-art" /><i /><i /></span>)}</div></div>
  if (!list.length) {
    return <div className="catalog"><Empty icon="SearchX" title={`No encontramos «${s.q}»`} action={<Btn onClick={() => d({ type: 'set', patch: { q: '' } })}>Ver todo el catálogo</Btn>}>Revisa el código o busca por nombre. Si el producto es nuevo, pide al encargado que lo dé de alta.</Empty></div>
  }
  return (
    <div className="catalog">
      {s.view === 'list' && <LastScan />}
      {s.view === 'grid' ? <div className="grid">{list.map((p) => <Tile key={p.id} p={p} inCart={s.cart.find((l) => l.id === p.id)} />)}</div> : (
        <ul className="rows">{list.map((p) => <li key={p.id}><button type="button" onClick={() => d({ type: 'pick', id: p.id })} data-out={!p.stock || undefined}><Art p={p} /><span className="r-name">{p.name}<small>{p.size}</small></span><span className="r-code">{p.code}</span><span className="r-stock">{stockText(p) ?? `${p.stock}${p.kg ? ' kg' : ''}`}</span><b>{money(p.price)}</b><Icon n="Plus" /></button></li>)}</ul>
      )}
    </div>
  )
}

function Line({ l, sel }) {
  const { d } = useApp(), saved = l.off + l.disc
  return (
    <li className="line" data-sel={sel || undefined} id={`line-${l.id}`}>
      <button type="button" className="line-main" aria-expanded={sel} onClick={() => d({ type: 'set', patch: { sel: sel ? null : l.id } })}>
        <span className="line-art" style={{ '--p': l.p.c }}><Art p={l.p} /></span>
        <span className="line-name">{l.p.name}<small>{l.p.kg ? `${money(l.p.price)} por kg` : l.p.size}</small></span>
        <span className="line-qty">{qtyText(l)}</span><span className="line-unit">{money(l.p.price)}</span>
        <span className="line-net">{money(l.net)}{saved > 0 && <s>{money(l.gross)}</s>}</span>
      </button>
      {saved > 0 && <p className="line-promo"><Icon n="BadgePercent" size={16} />{l.off ? l.p.promo.label : `Descuento de ${l.discPct} %`}, ahorra {money(saved)}</p>}
      {!saved && l.hint && <button type="button" className="line-promo is-hint" onClick={() => d({ type: 'qty', id: l.id, d: 1 })}><Icon n="Plus" size={16} />{l.hint}</button>}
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

export function Cart({ frozen }) {
  const { s, d } = useApp(), t = totals(s.cart)
  const customer = CUSTOMERS.find((c) => c.id === s.customer)
  useEffect(() => { if (s.scanned) document.getElementById(`line-${s.scanned}`)?.scrollIntoView({ block: 'nearest' }) }, [s.scanned, s.cart])
  return (
    <aside className="cart" data-open={s.cartOpen || undefined} aria-label="Venta actual">
      <header className="cart-head">
        <IconBtn icon="ArrowLeft" label="Volver al catálogo" className="cart-back" onClick={() => d({ type: 'set', patch: { cartOpen: false } })} />
        <button type="button" className="customer" disabled={frozen} onClick={() => d({ type: 'set', patch: { dialog: { type: 'customer' } } })}><Icon n="CircleUserRound" /><span>{customer.name}{customer.note && <small>{customer.note}</small>}</span><Icon n="ChevronDown" size={16} /></button>
        {s.held.length > 0 && !frozen && <Btn size="sm" icon="Clock" onClick={() => d({ type: 'resume' })}>{s.held.length} en espera</Btn>}
        {!frozen && <IconBtn icon="PauseCircle" label="Dejar en espera (F4)" disabled={!s.cart.length} onClick={() => d({ type: 'hold' })} />}
      </header>
      {t.lines.length > 0 && <div className="cart-cols" aria-hidden="true"><span>Producto</span><span>Cantidad</span><span>Precio</span><span>Importe</span></div>}
      <ul className="lines">
        {t.lines.map((l) => <Line key={l.id} l={l} sel={!frozen && s.sel === l.id} />)}
        {!t.lines.length && <li className="lines-empty"><Empty icon="ShoppingBag" title="Empieza una venta">Escanea un producto, búscalo por nombre o tócalo en el catálogo.</Empty></li>}
      </ul>
      <div className="sum">
        <div className="sum-rows">
          {t.save > 0 && <div className="sum-row sum-save"><span>Ahorro del cliente</span><span>−{money(t.save)}</span></div>}
          {t.tax > 0 && <div className="sum-row"><span>IVA incluido</span><span>{money(t.tax)}</span></div>}
        </div>
        <div className="sum-total"><span>Total<small>{t.count} {t.count === 1 ? 'artículo' : 'artículos'}</small></span><strong key={t.total}>{money(t.total)}</strong></div>
        {!frozen && <Btn kind="pay" size="xl" disabled={!t.total} onClick={() => d({ type: 'go', to: 'charge' })} kbd="F9">Cobrar</Btn>}
      </div>
    </aside>
  )
}

/** Phones: the total and the way to charge never leave the screen. */
export function CartBar() {
  const { s, d } = useApp(), t = totals(s.cart)
  if (!s.cart.length) return null
  return (
    <div className="cartbar">
      <button type="button" className="cartbar-open" onClick={() => d({ type: 'set', patch: { cartOpen: true } })}><span className="cartbar-thumbs">{t.lines.slice(-3).map((l) => <i key={l.id} style={{ '--p': l.p.c }}><Art p={l.p} /></i>)}</span><span><strong>{money(t.total)}</strong><small>{t.count} artículos, ver venta</small></span></button>
      <Btn kind="pay" onClick={() => d({ type: 'go', to: 'charge' })}>Cobrar</Btn>
    </div>
  )
}

const KEYS = [['F2', 'Buscar'], ['F3', 'Cajero'], ['F4', 'En espera'], ['F6', 'Entrada o salida'], ['F7', 'Corte'], ['F10', 'Ventas'], ['F11', 'Impresiones'], ['F12', 'Devolución']]
export const KeyBar = () => <div className="keybar">{KEYS.map(([k, t]) => <button key={k} type="button" onClick={() => dispatchEvent(new KeyboardEvent('keydown', { key: k }))}><kbd>{k}</kbd>{t}</button>)}</div>

export function Sale() {
  const { s } = useApp(), studio = s.concept === 'studio'
  return (
    <div className="sale" data-view={s.view}>
      <header className="sale-top"><SearchBox /><ViewToggle />{!studio && <><Status /><Operator /></>}</header>
      {studio && s.view === 'list' ? <section className="cat-zone"><LastScan /></section> : <section className="cat-zone"><Categories /><Catalog /></section>}
      <Cart /><CartBar />{studio && <KeyBar />}
    </div>
  )
}

// ---- dialogs -----------------------------------------------------------------------------------------------------
export function WeightDialog({ id, onClose }) {
  const { s, d } = useApp(), p = byId[id], has = s.cart.some((l) => l.id === id), [kg, setKg] = useState('0.845'), [manual, setManual] = useState(false)
  const milli = Math.round(Number(kg.replace(',', '.')) * 1000), ok = milli > 0 && milli <= 50000
  return (
    <Dialog title={p.name} icon="Scale" sub={`${money(p.price)} por kg`} onClose={onClose}
      footer={<><Btn kind="ghost" onClick={onClose}>Cancelar</Btn><Btn kind="primary" disabled={!ok} onClick={() => d({ type: has ? 'weight' : 'pick', id, milli })}>{has ? 'Actualizar peso' : 'Agregar a la venta'}</Btn></>}>
      <div className="weigh">
        <span className="weigh-art" style={{ '--p': p.c }}><Art p={p} /></span>
        {manual ? <Field label="Peso en kilogramos" value={kg} inputMode="decimal" autoFocus onChange={(e) => setKg(e.target.value)} error={ok ? null : 'Escribe un peso mayor que cero, por ejemplo 0.750'} />
          : <div className="weigh-read"><p className="scan-ok"><Icon n="Check" size={16} />Peso estable en la báscula</p><strong>{kg}<small>kg</small></strong></div>}
        <div className="weigh-sum"><span>Importe</span><strong>{ok ? money(Math.round((p.price * milli) / 1000)) : '$0.00'}</strong></div>
        <button type="button" className="linkbtn" onClick={() => setManual(!manual)}>{manual ? 'Usar el peso de la báscula' : 'Escribir el peso a mano'}</button>
      </div>
    </Dialog>
  )
}

export function DiscountDialog({ id, onClose }) {
  const { s, d } = useApp(), p = byId[id], l = totals(s.cart).lines.find((x) => x.id === id), [v, setV] = useState(10)
  if (!l) return null
  return (
    <Dialog title="Descuento" icon="BadgePercent" sub={p.name} onClose={onClose} footer={<><Btn kind="ghost" onClick={() => d({ type: 'disc', id, v: 0 })}>Sin descuento</Btn><Btn kind="primary" onClick={() => d({ type: 'disc', id, v })}>Aplicar {v} %</Btn></>}>
      <Seg label="Porcentaje" className="seg-fill" value={v} onChange={setV} options={[5, 10, 15, 20].map((n) => ({ id: n, text: `${n} %` }))} />
      <dl className="facts"><div><dt>Precio actual</dt><dd>{money(l.gross - l.off)}</dd></div><div><dt>Con descuento</dt><dd><b>{money(Math.round((l.gross - l.off) * (1 - v / 100)))}</b></dd></div></dl>
      {v > 10 && <p className="note"><Icon n="LockKeyhole" size={18} />Más de 10 % necesita el PIN de una supervisora.</p>}
    </Dialog>
  )
}

export function CustomerDialog({ onClose }) {
  const { s, d } = useApp()
  return (
    <Dialog title="Cliente" icon="CircleUserRound" sub="Asigna la venta para sumar puntos o usar su crédito" onClose={onClose}>
      <ul className="picklist">{CUSTOMERS.map((c) => <li key={c.name}><button type="button" aria-pressed={s.customer === c.id} onClick={() => d({ type: 'set', patch: { customer: c.id, dialog: null } })}><span>{c.name}{c.note && <small>{c.note}</small>}</span>{s.customer === c.id && <Icon n="Check" />}</button></li>)}</ul>
    </Dialog>
  )
}
