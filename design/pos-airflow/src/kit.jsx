// Shared primitives. The look comes only from tokens and CSS.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import {
  Apple, ArrowLeft, ArrowLeftRight, ArrowRight, BadgePercent, Banknote, Calculator, Camera, ChartNoAxesColumn, Check, ChevronDown, CircleAlert, CircleCheck, CircleUserRound,
  Clock, CloudOff, Coffee, CreditCard, Croissant, CupSoda, Delete, FileText, Hourglass, House, Inbox, Landmark, LayoutGrid, LayoutTemplate, LifeBuoy, List, LockKeyhole, Milk, Minus, MonitorSmartphone, Package,
  PackageCheck, PauseCircle, Plus, Printer, ReceiptText, RotateCcw, Scale, ScanBarcode, Search, SearchX, ShoppingBag, Star, Store, Table2, Tag, Trash2, UserCog, Users,
  UtensilsCrossed, Wallet, Wheat, Wifi, X,
} from 'lucide-react'

const ICONS = {
  Apple, ArrowLeft, ArrowLeftRight, ArrowRight, BadgePercent, Banknote, Calculator, Camera, ChartNoAxesColumn, Check, ChevronDown, CircleAlert, CircleCheck, CircleUserRound,
  Clock, CloudOff, Coffee, CreditCard, Croissant, CupSoda, Delete, FileText, Hourglass, House, Inbox, Landmark, LayoutGrid, LayoutTemplate, LifeBuoy, List, LockKeyhole, Milk, Minus, MonitorSmartphone, Package,
  PackageCheck, PauseCircle, Plus, Printer, ReceiptText, RotateCcw, Scale, ScanBarcode, Search, SearchX, ShoppingBag, Star, Store, Table2, Tag, Trash2, UserCog, Users,
  UtensilsCrossed, Wallet, Wheat, Wifi, X,
}
export function Icon({ n, size = 20 }) { const C = ICONS[n]; return <C size={size} aria-hidden="true" /> }

export function Btn({ kind = 'soft', icon, kbd, className = '', children, size = '', ...rest }) {
  return (
    <button type="button" className={`btn btn-${kind} ${size && `btn-${size}`} ${className}`} {...rest}>
      {icon && <Icon n={icon} />}{children != null && <span>{children}</span>}{kbd && <kbd>{kbd}</kbd>}
    </button>
  )
}
export const IconBtn = ({ icon, label, className = '', ...rest }) => <button type="button" className={`iconbtn ${className}`} aria-label={label} title={label} {...rest}><Icon n={icon} /></button>

export function Field({ label, hint, error, ...input }) {
  const id = useId()
  return (
    <div className="field" data-error={error ? '' : undefined}>
      <label htmlFor={id}>{label}</label>
      <input id={id} className="input" aria-describedby={`${id}h`} aria-invalid={!!error} {...input} />
      {(error || hint) && <p id={`${id}h`}>{error ? <><Icon n="CircleAlert" size={16} />{error}</> : hint}</p>}
    </div>
  )
}

/** One choice out of a few, with real radio semantics and arrow keys. */
export function Seg({ label, value, onChange, options, className = '' }) {
  const move = (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
    if (!step) return
    e.preventDefault(); e.stopPropagation()
    const on = options.filter((o) => !o.disabled), i = on.findIndex((o) => o.id === value)
    const next = on[(i + step + on.length) % on.length]
    onChange(next.id); e.currentTarget.querySelector(`[data-id="${next.id}"]`)?.focus()
  }
  return (
    <div role="radiogroup" aria-label={label} className={`seg ${className}`} onKeyDown={move}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" data-id={o.id} aria-checked={o.id === value} tabIndex={o.id === value ? 0 : -1} disabled={o.disabled} onClick={() => onChange(o.id)} aria-label={o.hideText ? o.text : undefined} title={o.hideText ? o.text : undefined}>
          {o.icon && <Icon n={o.icon} />}{!o.hideText && <span>{o.text}{o.note && <small>{o.note}</small>}</span>}
        </button>
      ))}
    </div>
  )
}

/** Native <dialog>: focus trap, Esc and inert background come from the platform. Header and footer never scroll. */
export function Dialog({ title, sub, icon, onClose, children, footer, wide }) {
  const ref = useRef()
  useEffect(() => {
    if (!ref.current.open) ref.current.showModal()
    const q = (x) => ref.current.querySelector(x)
    ;((matchMedia('(pointer:fine)').matches ? q('.search input') : null) ?? q('.dialog-body [aria-pressed=true]') ?? q('input') ?? q('footer .btn-primary') ?? q('.dialog-body button'))?.focus() // Enter does the main thing; never land on "close"
  }, [])
  return (
    <dialog ref={ref} aria-label={title} className={`dialog ${wide ? 'dialog-wide' : ''}`} onCancel={(e) => { e.preventDefault(); onClose() }} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="dialog-in">
        <header>{icon && <span className="dialog-ic"><Icon n={icon} size={22} /></span>}<div><h2>{title}</h2>{sub && <p>{sub}</p>}</div><IconBtn icon="X" label="Cerrar" onClick={onClose} /></header>
        <div className="dialog-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </dialog>
  )
}

export const Empty = ({ icon, title, children, action }) => <div className="empty"><span className="empty-ic"><Icon n={icon} size={30} /></span><h3>{title}</h3><p>{children}</p>{action}</div>
export const State = ({ s, children }) => <span className={`state state-${s}`}><Icon n={{ ok: 'CircleCheck', bad: 'CircleAlert', warn: 'Hourglass', off: 'Minus' }[s]} size={16} />{children}</span>
export const Avatar = ({ o }) => <span className={`avatar av-${o.hue}`} aria-hidden="true">{o.name.split(' ').map((w) => w[0]).join('')}</span>

export function Keypad({ onKey, dot = true }) {
  return (
    <div className="keypad">
      {['1', '2', '3', '4', '5', '6', '7', '8', '9', dot ? '.' : '', '0', 'back'].map((k) => (k === ''
        ? <span key="gap" />
        : <button key={k} type="button" onClick={() => onKey(k)} aria-label={k === 'back' ? 'Borrar' : k === '.' ? 'Punto decimal' : k}>{k === 'back' ? <Icon n="Delete" size={24} /> : k}</button>))}
    </div>
  )
}
export function applyKey(s, k) {
  if (k === 'back') return s.slice(0, -1)
  if (k === '.') return s.includes('.') ? s : `${s || '0'}.`
  return /\.\d\d$/.test(s) || s.length > 8 ? s : s === '0' ? k : s + k
}

// ---- charts ------------------------------------------------------------------------------------------------------
function useWidth() {
  const ref = useRef(), [w, set] = useState(640)
  useLayoutEffect(() => { const o = new ResizeObserver(([e]) => set(Math.max(240, e.contentRect.width))); o.observe(ref.current); return () => o.disconnect() }, [])
  return [ref, w]
}

export function HourChart({ today, before, fmt, height = 240 }) {
  const [ref, w] = useWidth(), [hi, setHi] = useState(null), [table, setTable] = useState(false)
  const L = 46, R = 22, T = 12, B = 28, max = 3000
  const x = (h) => L + ((h - 8) / 12) * (w - L - R), y = (v) => T + (1 - v / max) * (height - T - B)
  const path = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.h).toFixed(1)} ${y(p.v).toFixed(1)}`).join('')
  const last = today.at(-1), at = hi == null ? null : { t: today.find((p) => p.h === hi), b: before.find((p) => p.h === hi) }
  const clamp = (h) => Math.min(20, Math.max(8, h))
  const onMove = (e) => setHi(clamp(Math.round(8 + ((e.clientX - ref.current.getBoundingClientRect().left - L) / (w - L - R)) * 12)))
  const onKey = (e) => { const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (step) { e.preventDefault(); e.stopPropagation(); setHi((h) => clamp((h ?? 15) + step)) } }
  return (
    <figure className="chart">
      <figcaption><span className="key key-a">Hoy</span><span className="key key-b">Jueves pasado</span>
        <button type="button" className="linkbtn" onClick={() => setTable(!table)} aria-pressed={table}><Icon n={table ? 'ChartNoAxesColumn' : 'Table2'} size={16} />{table ? 'Ver gráfica' : 'Ver tabla'}</button></figcaption>
      <div ref={ref} style={{ height }} className={table ? 'chart-table' : 'chart-plot'}>
        {table ? (
          <table><thead><tr><th>Hora</th><th>Hoy</th><th>Jueves pasado</th></tr></thead><tbody>{before.map((p, i) => <tr key={p.h}><td>{p.h}:00</td><td>{today[i] ? fmt(today[i].v) : 'Aún no'}</td><td>{fmt(p.v)}</td></tr>)}</tbody></table>
        ) : <>
          <svg width={w} height={height} tabIndex={0} role="img" aria-label="Ventas por hora. Hoy el punto más alto fue a las 13:00, con $2,860." onPointerMove={onMove} onPointerLeave={() => setHi(null)} onKeyDown={onKey} onBlur={() => setHi(null)}>
            {[0, 1000, 2000, 3000].map((v) => <g key={v}><line x1={L} x2={w - R} y1={y(v)} y2={y(v)} className="grid-l" /><text x={L - 8} y={y(v) + 4} textAnchor="end">{v.toLocaleString('es-MX')}</text></g>)}
            {(w < 420 ? [8, 12, 16, 20] : [8, 10, 12, 14, 16, 18, 20]).map((h) => <text key={h} x={x(h)} y={height - 6} textAnchor="middle">{h}:00</text>)}
            <path d={path(before)} className="line-b" /><path d={`${path(today)}L${x(last.h)} ${y(0)}L${x(8)} ${y(0)}Z`} className="area-a" /><path d={path(today)} className="line-a" />
            {hi != null && <line x1={x(hi)} x2={x(hi)} y1={T} y2={y(0)} className="cross" />}
            {at?.b && <circle cx={x(hi)} cy={y(at.b.v)} r="4.5" className="dot-b" />}
            <circle cx={x(at?.t ? hi : last.h)} cy={y((at?.t ?? last).v)} r="5" className="dot-a" />
          </svg>
          {at && <div className="tip" style={{ left: Math.min(w - 170, Math.max(0, x(hi) + 12)) }}><b>{hi}:00</b><span><i className="sw-a" />{at.t ? fmt(at.t.v) : 'Aún no hay ventas'}</span><span><i className="sw-b" />{fmt(at.b.v)}</span></div>}
        </>}
      </div>
    </figure>
  )
}

/** Magnitudes of the same thing: one hue, the number always written. */
export function Bars({ rows, fmt, art }) {
  const max = Math.max(...rows.map((r) => r.v))
  return <ul className="bars">{rows.map((r) => <li key={r.name} data-art={art ? '' : undefined}>{r.art}<span>{r.name}{r.sub && <small>{r.sub}</small>}</span><b>{fmt(r.v)}</b><i><u style={{ width: `${(r.v / max) * 100}%` }} /></i></li>)}</ul>
}
