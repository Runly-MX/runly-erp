// W6 customer portal sections, each its own designable block on the site's account pages: orders (detail, tracking,
// return/cancellation requests), addresses, favorites (+ a toggle for product pages), support requests and bookings.
// All data belongs to the signed-in account of THIS site (the server scopes by site + account); signed out shows a
// sign-in prompt. In the editor (no runtime config) each block shows a static sample.
import { createContext, useContext, useEffect, useState } from 'react'
import * as atlas from '@raulbellosom/atlas-web-builder'
import { readAtlasConfig } from './catalogPublicClient.js'
import { customer, fetchMyOrder, fetchMyOrders, fulfillmentText, money, orderStatusText, requestStatusText } from './commercePublicClient.js'
import { AddressFields } from './checkoutBlocks.jsx'
import { ACCENT, INK, LINE, MUTED, PAPER, SANS, SERIF, CARD_BG, RADIUS_LG, RADIUS_MD, RADIUS_PILL, SKELETON_BG, Styles, button } from './storeUi.jsx'

const { defineBlock } = atlas
const NoScope = createContext(null)
const live = () => Boolean(readAtlasConfig()?.apiUrl)
const box = { padding: 20, borderRadius: RADIUS_LG, background: CARD_BG, border: `1px solid ${LINE}`, display: 'grid', gap: 12 }
const h2 = { margin: 0, fontFamily: SERIF, fontWeight: 500, fontSize: 26, color: INK }
const text = { margin: 0, fontFamily: SANS, fontSize: 15, lineHeight: 1.6, color: MUTED }
const row = { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, fontFamily: SANS, color: INK, margin: 0 }
const linkBtn = { background: 'none', border: 0, padding: 0, minHeight: 44, fontFamily: SANS, fontSize: 14, fontWeight: 700, color: ACCENT, cursor: 'pointer', textAlign: 'left' }
const CSS = `.rp-input{width:100%;box-sizing:border-box;min-height:46px;padding:11px 14px;border-radius:${RADIUS_MD};border:1.5px solid ${LINE};background:${CARD_BG};color:${INK};font:inherit;font-family:${SANS}}.rp-input:focus,.rc-input:focus{outline:none;border-color:${ACCENT};box-shadow:0 0 0 3px color-mix(in srgb,${ACCENT} 22%,transparent)}.rc-input{width:100%;box-sizing:border-box;min-height:46px;padding:11px 14px;border-radius:${RADIUS_MD};border:1.5px solid ${LINE};background:${CARD_BG};color:${INK};font:inherit;font-family:${SANS}}.rs-btn:disabled{opacity:.55;cursor:not-allowed}`
const Section = ({ title, children }) => <section style={{ padding: 'clamp(24px, 4cqw, 48px) 24px', background: PAPER }}><Styles /><style>{CSS}</style><div style={{ maxWidth: 900, marginInline: 'auto', display: 'grid', gap: 16 }}>{title && <h2 style={h2}>{title}</h2>}{children}</div></section>
const Alert = ({ children }) => (children ? <p role="alert" style={{ ...text, color: '#b42318' }}>{children}</p> : null)

/** Loads account data; null while loading, 'signed-out' on 401, an Error message on failure. */
function useAccountData(load, sample, deps = []) {
  const [data, setData] = useState(live() ? null : sample)
  const [error, setError] = useState('')
  const reload = () => load().then(setData).catch((e) => { if (e.status === 401) setData('signed-out'); else setError(e.message || 'No pudimos cargar la información.') })
  useEffect(() => { if (live()) reload() }, deps) // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error, setError, reload, setData }
}
const SignedOut = ({ accountHref }) => <div style={box}><p style={text}>Inicia sesión para ver esta sección.</p><a className="rs-btn" href={accountHref || '/cuenta'} style={button(true)}>Iniciar sesión</a></div>
const Loading = () => <div aria-busy="true" style={{ minHeight: 120, borderRadius: RADIUS_LG, background: SKELETON_BG }} />

// ---- orders
const SAMPLE_ORDERS = [{ number: 1024, status: 'paid', fulfillmentStatus: 'shipped', total: 1565, currency: 'mxn', createdAt: '2026-12-01T10:00:00Z' }]
// Public order events (server: payment.*, order.*, fulfillment.changed, refund.*, request.*) as customer-facing text.
function eventText(e, currency) {
  if (e.kind === 'payment.paid') return 'Pago confirmado'
  if (e.kind === 'fulfillment.changed') return fulfillmentText(e.data?.to) || null
  if (e.kind === 'refund.issued' || e.kind === 'refund.synced') return e.data?.amount != null ? `Reembolso de ${money(e.data.amount, currency)}` : 'Reembolso emitido'
  if (/^(order|payment)\.(cancelled|expired|failed)$/.test(e.kind)) return orderStatusText(e.kind.split('.')[1])
  return { 'request.return': 'Solicitaste una devolución', 'request.cancellation': 'Solicitaste una cancelación', 'request.status': 'Tu solicitud cambió de estado' }[e.kind] ?? null
}

function RequestForm({ order, onDone }) {
  const returnable = ['shipped', 'delivered', 'picked_up'].includes(order.fulfillmentStatus)
  const kind = returnable ? 'return' : 'cancellation'
  const [qty, setQty] = useState({})
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      await customer.createRequest({ kind, orderNumber: order.number, message, lines: kind === 'return' ? Object.entries(qty).filter(([, q]) => q > 0).map(([lineId, quantity]) => ({ lineId, quantity })) : [] })
      onDone()
    } catch (err) { setError(err.message); setBusy(false) }
  }
  return <form onSubmit={submit} style={{ display: 'grid', gap: 10 }}>
    <h4 style={{ margin: 0, fontFamily: SANS, color: INK }}>{kind === 'return' ? 'Solicitar devolución' : 'Solicitar cancelación'}</h4>
    {kind === 'return' && (order.lines ?? []).map((l) => <label key={l.id} style={{ ...row, alignItems: 'center' }}><span>{l.name}{l.variantLabel ? ` (${l.variantLabel})` : ''}</span>
      <input className="rp-input" type="number" min="0" max={l.quantity - (l.refundedQuantity ?? 0)} value={qty[l.id] ?? 0} onChange={(e) => setQty({ ...qty, [l.id]: Math.max(0, Number(e.target.value) || 0) })} style={{ width: 90 }} aria-label={`Piezas a devolver de ${l.name}`} /></label>)}
    <textarea className="rp-input" required maxLength={4000} rows={3} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Cuéntanos el motivo" />
    <Alert>{error}</Alert>
    <button type="submit" className="rs-btn" disabled={busy || !message.trim()} style={button(true)}>{busy ? 'Enviando…' : 'Enviar solicitud'}</button>
  </form>
}

function OrderDetail({ number, onBack }) {
  const { data: order, error, reload } = useAccountData(() => fetchMyOrder(number), null, [number])
  const [asking, setAsking] = useState(false)
  const [sent, setSent] = useState(false)
  if (error) return <Alert>{error}</Alert>
  if (!order || order === 'signed-out') return <Loading />
  const canAsk = ['paid', 'partially_refunded'].includes(order.status) && order.fulfillmentStatus !== 'cancelled'
  return <div style={box}>
    <button type="button" onClick={onBack} style={linkBtn}>← Mis pedidos</button>
    <h3 style={{ ...h2, fontSize: 22 }}>Pedido n.º {order.number}</h3>
    <p style={text}>{orderStatusText(order.status)} · {fulfillmentText(order.fulfillmentStatus)}</p>
    {order.tracking?.url && /^https:\/\//.test(order.tracking.url) && <p style={text}>Guía {order.tracking.carrier ?? ''} {order.tracking.number ?? ''} · <a href={order.tracking.url} target="_blank" rel="noopener noreferrer" style={{ color: ACCENT }}>Rastrear envío</a></p>}
    {!order.tracking?.url && order.tracking?.number && <p style={text}>Guía {order.tracking.carrier ?? ''} {order.tracking.number}</p>}
    <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
      {(order.lines ?? []).map((l) => <li key={l.id} style={row}><span>{l.quantity} × {l.name}{l.variantLabel ? ` (${l.variantLabel})` : ''}</span><strong>{money((l.unitPrice != null ? Math.round(l.unitPrice * l.quantity * 100) / 100 : l.lineTotal), order.currency)}</strong></li>)}
      {order.discount > 0 && <li style={row}><span>Descuentos</span><strong>−{money(order.discount, order.currency)}</strong></li>}
      {order.shipping > 0 && <li style={row}><span>Envío</span><strong>{money(order.shipping, order.currency)}</strong></li>}
      <li style={{ ...row, borderTop: `1px solid ${LINE}`, paddingTop: 8 }}><span>Total</span><strong>{money(order.total, order.currency)}</strong></li>
      {order.refunded > 0 && <li style={row}><span>Reembolsado</span><strong>{money(order.refunded, order.currency)}</strong></li>}
    </ul>
    {order.events?.some((e) => eventText(e, order.currency)) && <ol aria-label="Seguimiento" style={{ margin: 0, paddingLeft: 18, fontFamily: SANS, fontSize: 14, color: MUTED }}>{order.events.filter((e) => eventText(e, order.currency)).map((e, i) => <li key={i}>{eventText(e, order.currency)} · {new Date(e.at).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })}</li>)}</ol>}
    {sent && <p role="status" style={text}>Recibimos tu solicitud. Te responderemos en la sección de solicitudes.</p>}
    {canAsk && !sent && (asking ? <RequestForm order={order} onDone={() => { setAsking(false); setSent(true); reload() }} /> : <button type="button" onClick={() => setAsking(true)} style={linkBtn}>¿Problema con este pedido? Solicitar devolución o cancelación</button>)}
  </div>
}

function CustomerOrders({ title, accountHref }) {
  const { data, error } = useAccountData(fetchMyOrders, SAMPLE_ORDERS)
  const [open, setOpen] = useState(null)
  return <Section title={title}>
    <Alert>{error}</Alert>
    {data === 'signed-out' ? <SignedOut accountHref={accountHref} /> : !data ? <Loading /> : open ? <OrderDetail number={open} onBack={() => setOpen(null)} />
      : !data.length ? <p style={text}>Aún no tienes pedidos.</p>
        : <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>{data.map((o) => <li key={o.number}><button type="button" disabled={!live()} onClick={() => setOpen(o.number)} style={{ ...box, width: '100%', textAlign: 'left', cursor: 'pointer', gridTemplateColumns: 'minmax(0,1fr) auto', alignItems: 'center' }}>
          <span style={{ fontFamily: SANS, color: INK }}><strong>Pedido n.º {o.number}</strong><span style={{ display: 'block', fontSize: 13, color: MUTED }}>{new Date(o.createdAt).toLocaleDateString('es-MX', { dateStyle: 'medium' })} · {orderStatusText(o.status)}{o.status === 'paid' ? ` · ${fulfillmentText(o.fulfillmentStatus)}` : ''}</span></span>
          <strong style={{ fontFamily: SANS, color: INK }}>{money(o.total, o.currency)}</strong>
        </button></li>)}</ul>}
  </Section>
}

// ---- addresses
const SAMPLE_ADDRESSES = [{ id: 's', label: 'Casa', kind: 'shipping', isDefault: true, recipient: 'Ana López', line1: 'Av. Reforma 100', city: 'Ciudad de México', postalCode: '06600', country: 'MX' }]
function CustomerAddresses({ title, accountHref }) {
  const { data, error, setError, reload } = useAccountData(customer.addresses, SAMPLE_ADDRESSES)
  const [editing, setEditing] = useState(null)
  const [busy, setBusy] = useState(false)
  const save = async (e) => {
    e.preventDefault(); setBusy(true); setError('')
    try { await customer.saveAddress(editing.id ?? null, editing); setEditing(null); reload() } catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  const remove = async (id) => { try { await customer.deleteAddress(id); reload() } catch (err) { setError(err.message) } }
  return <Section title={title}>
    <Alert>{error}</Alert>
    {data === 'signed-out' ? <SignedOut accountHref={accountHref} /> : !data ? <Loading /> : editing ? <form onSubmit={save} style={box}>
      <label style={{ display: 'grid', gap: 6, fontFamily: SANS, fontSize: 14, fontWeight: 600, color: INK }}>Nombre de la dirección (opcional)<input className="rp-input" maxLength={60} value={editing.label ?? ''} onChange={(e) => setEditing({ ...editing, label: e.target.value })} /></label>
      <AddressFields value={editing} onChange={(v) => setEditing({ ...editing, ...v })} />
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44, fontFamily: SANS, color: INK }}><input type="checkbox" checked={editing.kind === 'billing'} onChange={(e) => setEditing({ ...editing, kind: e.target.checked ? 'billing' : 'shipping' })} />Es dirección de facturación</label>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44, fontFamily: SANS, color: INK }}><input type="checkbox" checked={editing.isDefault === true} onChange={(e) => setEditing({ ...editing, isDefault: e.target.checked })} />Usar como predeterminada</label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><button type="submit" className="rs-btn" disabled={busy} style={button(true)}>Guardar</button><button type="button" className="rs-btn" onClick={() => setEditing(null)} style={button(false)}>Cancelar</button></div>
    </form> : <>
      {!data.length && <p style={text}>No tienes direcciones guardadas.</p>}
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>{data.map((a) => <li key={a.id} style={box}>
        <p style={{ ...text, color: INK }}><strong>{a.label || (a.kind === 'billing' ? 'Facturación' : 'Envío')}</strong>{a.isDefault ? ' · Predeterminada' : ''}</p>
        <p style={text}>{a.recipient}, {a.line1}{a.line2 ? `, ${a.line2}` : ''}, {a.city}, CP {a.postalCode}</p>
        <div style={{ display: 'flex', gap: 16 }}><button type="button" disabled={!live()} onClick={() => setEditing(a)} style={linkBtn}>Editar</button><button type="button" disabled={!live()} onClick={() => remove(a.id)} style={{ ...linkBtn, color: MUTED }}>Eliminar</button></div>
      </li>)}</ul>
      <button type="button" className="rs-btn" disabled={!live()} onClick={() => setEditing({ kind: 'shipping', country: 'MX' })} style={button(false)}>Agregar dirección</button>
    </>}
  </Section>
}

// ---- favorites
const SAMPLE_FAVORITES = [{ productId: 's', name: 'Camisa de lino lavado', slug: 'camisa', price: 890, currency: 'mxn' }]
function CustomerFavorites({ title, accountHref, detailHref }) {
  const { data, error, setError, reload } = useAccountData(customer.favorites, SAMPLE_FAVORITES)
  const href = /^\/(?!\/)/.test(detailHref ?? '') ? detailHref : '/producto'
  return <Section title={title}>
    <Alert>{error}</Alert>
    {data === 'signed-out' ? <SignedOut accountHref={accountHref} /> : !data ? <Loading /> : !data.length ? <p style={text}>Aún no guardas favoritos.</p>
      : <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 240px), 1fr))' }}>{data.map((f) => <li key={f.productId} style={box}>
        <a href={`${href}?p=${encodeURIComponent(f.slug)}`} style={{ fontFamily: SERIF, fontSize: 19, color: INK, textDecoration: 'none' }}>{f.name}</a>
        <p style={text}>{money(f.price, f.currency)}</p>
        <button type="button" disabled={!live()} onClick={() => customer.setFavorite(f.productId, false).then(reload).catch((e) => setError(e.message))} style={{ ...linkBtn, color: MUTED }}>Quitar de favoritos</button>
      </li>)}</ul>}
  </Section>
}

// Inside the product page scope (W5 ProductDetailTemplateBlock) or with ?p= resolved by that scope's controls.
function FavoriteToggle({ ctx, accountHref }) {
  const controls = useContext(atlas.DataScopeContext ?? NoScope)?.controls ?? null
  const productId = controls?.product?.id
  const [on, setOn] = useState(false)
  const [state2, setState2] = useState('idle')
  useEffect(() => { if (live() && productId) customer.favorites().then((list) => setOn(list.some((f) => f.productId === productId))).catch(() => {}) }, [productId])
  const toggle = async () => {
    if (!live() || !productId) return
    setState2('busy')
    try { await customer.setFavorite(productId, !on); setOn(!on); setState2('idle') } catch (e) { setState2(e.status === 401 ? 'signed-out' : 'idle') }
  }
  return <div data-atlas-block={ctx?.blockId} style={{ display: 'grid', gap: 4 }}>
    <button type="button" aria-pressed={on} disabled={state2 === 'busy'} onClick={toggle} style={{ ...button(false), gap: 8 }}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 20s-7-4.4-9.3-8.6C1 8.2 3 4.5 6.6 4.5c2 0 3.4 1.1 4.4 2.6 1-1.5 2.4-2.6 4.4-2.6 3.6 0 5.6 3.7 3.9 6.9C19 15.6 12 20 12 20Z" /></svg>
      {on ? 'En favoritos' : 'Guardar en favoritos'}
    </button>
    {state2 === 'signed-out' && <a href={accountHref || '/cuenta'} style={{ fontFamily: SANS, fontSize: 13, color: ACCENT }}>Inicia sesión para guardar favoritos</a>}
  </div>
}

// ---- support requests
const SAMPLE_REQUESTS = [{ number: 3, kind: 'support', status: 'in_review', subject: 'Duda sobre tallas', createdAt: '2026-12-02T10:00:00Z' }]
const KIND = { return: 'Devolución', cancellation: 'Cancelación', support: 'Soporte' }
function RequestThread({ number, onBack }) {
  const { data, error, setError, reload } = useAccountData(() => customer.request(number), null, [number])
  const [reply, setReply] = useState('')
  if (error) return <Alert>{error}</Alert>
  if (!data || data === 'signed-out') return <Loading />
  const closed = ['resolved', 'closed', 'rejected'].includes(data.status)
  const send = async (e) => { e.preventDefault(); try { await customer.replyRequest(number, reply); setReply(''); reload() } catch (err) { setError(err.message) } }
  return <div style={box}>
    <button type="button" onClick={onBack} style={linkBtn}>← Mis solicitudes</button>
    <h3 style={{ ...h2, fontSize: 22 }}>{data.subject}</h3>
    <p style={text}>{KIND[data.kind]} n.º {data.number} · {requestStatusText(data.status)}</p>
    <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>{data.messages.map((m, i) => <li key={i} style={{ padding: 12, borderRadius: RADIUS_MD, background: m.author === 'customer' ? 'rgba(31,26,23,.05)' : '#fff', border: `1px solid ${LINE}` }}>
      <p style={{ ...text, fontSize: 12 }}>{m.author === 'customer' ? 'Tú' : 'Tienda'} · {new Date(m.at).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })}</p>
      <p style={{ ...text, color: INK, whiteSpace: 'pre-wrap' }}>{m.body}</p>
    </li>)}</ol>
    {!closed && <form onSubmit={send} style={{ display: 'grid', gap: 8 }}><textarea className="rp-input" rows={3} maxLength={4000} required value={reply} onChange={(e) => setReply(e.target.value)} aria-label="Tu respuesta" /><button type="submit" className="rs-btn" disabled={!reply.trim()} style={button(true)}>Responder</button></form>}
  </div>
}
function CustomerRequests({ title, accountHref }) {
  const { data, error, setError, reload } = useAccountData(customer.requests, SAMPLE_REQUESTS)
  const [open, setOpen] = useState(null)
  const [draft, setDraft] = useState(null)
  const create = async (e) => {
    e.preventDefault()
    try { const r = await customer.createRequest({ kind: 'support', subject: draft.subject, message: draft.message, ...(draft.orderNumber ? { orderNumber: Number(draft.orderNumber) } : {}) }); setDraft(null); reload(); setOpen(r.number) } catch (err) { setError(err.message) }
  }
  return <Section title={title}>
    <Alert>{error}</Alert>
    {data === 'signed-out' ? <SignedOut accountHref={accountHref} /> : !data ? <Loading /> : open ? <RequestThread number={open} onBack={() => setOpen(null)} /> : draft ? <form onSubmit={create} style={box}>
      <label style={{ display: 'grid', gap: 6, fontFamily: SANS, fontSize: 14, fontWeight: 600, color: INK }}>Asunto<input className="rp-input" required maxLength={160} value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} /></label>
      <label style={{ display: 'grid', gap: 6, fontFamily: SANS, fontSize: 14, fontWeight: 600, color: INK }}>Número de pedido (opcional)<input className="rp-input" inputMode="numeric" pattern="[0-9]*" maxLength={10} value={draft.orderNumber} onChange={(e) => setDraft({ ...draft, orderNumber: e.target.value })} /></label>
      <label style={{ display: 'grid', gap: 6, fontFamily: SANS, fontSize: 14, fontWeight: 600, color: INK }}>Mensaje<textarea className="rp-input" required rows={4} maxLength={4000} value={draft.message} onChange={(e) => setDraft({ ...draft, message: e.target.value })} /></label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><button type="submit" className="rs-btn" style={button(true)}>Enviar</button><button type="button" className="rs-btn" onClick={() => setDraft(null)} style={button(false)}>Cancelar</button></div>
    </form> : <>
      {!data.length && <p style={text}>No tienes solicitudes.</p>}
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>{data.map((r) => <li key={r.number}><button type="button" disabled={!live()} onClick={() => setOpen(r.number)} style={{ ...box, width: '100%', textAlign: 'left', cursor: 'pointer' }}>
        <span style={{ fontFamily: SANS, color: INK }}><strong>{r.subject}</strong><span style={{ display: 'block', fontSize: 13, color: MUTED }}>{KIND[r.kind]} · {requestStatusText(r.status)} · {new Date(r.createdAt).toLocaleDateString('es-MX', { dateStyle: 'medium' })}</span></span>
      </button></li>)}</ul>
      <button type="button" className="rs-btn" disabled={!live()} onClick={() => setDraft({ subject: '', message: '', orderNumber: '' })} style={button(false)}>Nueva solicitud de soporte</button>
    </>}
  </Section>
}

// ---- bookings
const BOOKING_STATUS = { PENDING: 'Solicitud por confirmar', CONFIRMED: 'Confirmada', CANCELLED: 'Cancelada', COMPLETED: 'Atendida', NO_SHOW: 'No asististe' }
function CustomerBookings({ title, accountHref }) {
  const { data, error } = useAccountData(customer.bookings, { bookings: [{ service: 'Corte de cabello', page: 'Estética', status: 'CONFIRMED', startsAt: '2026-12-28T17:00:00Z' }], emailVerified: true })
  return <Section title={title}>
    <Alert>{error}</Alert>
    {data === 'signed-out' ? <SignedOut accountHref={accountHref} /> : !data ? <Loading /> : !data.emailVerified ? <p style={text}>Confirma tu correo para ver aquí las reservas hechas con él.</p> : !data.bookings.length ? <p style={text}>No tienes reservas en este sitio.</p>
      : <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>{data.bookings.map((b, i) => <li key={i} style={box}>
        <p style={{ ...text, color: INK }}><strong>{b.service}</strong> · {b.page}</p>
        <p style={text}>{new Date(b.startsAt).toLocaleString('es-MX', { dateStyle: 'full', timeStyle: 'short' })} · {BOOKING_STATUS[b.status] ?? b.status}</p>
      </li>)}</ul>}
    <p style={{ ...text, fontSize: 13 }}>Para cancelar o cambiar una cita usa el enlace del correo de confirmación.</p>
  </Section>
}

const f = { accountHref: { type: 'link', label: 'Página de inicio de sesión' }, title: { type: 'text', label: 'Título' } }
const portal = (type, label, title, Comp, extra = {}) => defineBlock({ type, label, category: 'atlas-ecommerce', defaultProps: { title, accountHref: '/cuenta', ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, v.default])) }, fields: { ...f, ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, v.field])) }, groups: [{ label: 'Contenido', fields: ['title', 'accountHref', ...Object.keys(extra)] }], render: (p) => <Comp {...p} /> })

export const CustomerOrdersBlock = portal('CustomerOrdersBlock', 'Mi cuenta: pedidos', 'Mis pedidos', CustomerOrders)
export const CustomerAddressesBlock = portal('CustomerAddressesBlock', 'Mi cuenta: direcciones', 'Mis direcciones', CustomerAddresses)
export const CustomerFavoritesBlock = portal('CustomerFavoritesBlock', 'Mi cuenta: favoritos', 'Mis favoritos', CustomerFavorites, { detailHref: { default: '/producto', field: { type: 'link', label: 'Página de detalle del producto' } } })
export const CustomerRequestsBlock = portal('CustomerRequestsBlock', 'Mi cuenta: solicitudes y soporte', 'Mis solicitudes', CustomerRequests)
export const CustomerBookingsBlock = portal('CustomerBookingsBlock', 'Mi cuenta: reservas', 'Mis reservas', CustomerBookings)
export const FavoriteToggleBlock = defineBlock({ type: 'FavoriteToggleBlock', label: 'Botón de favorito', category: 'atlas-ecommerce', defaultProps: { accountHref: '/cuenta' }, fields: { accountHref: f.accountHref }, groups: [{ label: 'Contenido', fields: ['accountHref'] }], render: (p) => <FavoriteToggle {...p} /> })

export const portalBlocks = [CustomerOrdersBlock, CustomerAddressesBlock, CustomerFavoritesBlock, CustomerRequestsBlock, CustomerBookingsBlock, FavoriteToggleBlock]
