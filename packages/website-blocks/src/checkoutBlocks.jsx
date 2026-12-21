// W6 cart and checkout as separate, designable blocks that share one checkout state (no monolithic section): lines,
// coupon, shipping/pickup, customer details, summary + pay, and the receipt. Every number shown comes from the server
// quote; the browser keeps ids, quantities and the price the buyer last saw. The pay button stays off until the quote
// is payable, and the receipt empties the cart only for the order this browser started (W6 risks 1, 3, 5, 6).
import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import { defineBlock } from '@raulbellosom/atlas-web-builder'
import { readAtlasConfig } from './catalogPublicClient.js'
import { acceptPrices, clearCart, readCart, removeLine, replaceCart, setQty, useCartLines } from './storeCart.js'
import { confirmSession, customer, fetchReceipt, fulfillmentText, money, orderStatusText, pendingOrder, quoteCart, settlePending, startCheckout } from './commercePublicClient.js'
import { ACCENT, INK, LINE, MUTED, PAPER, SANS, SERIF, CARD_BG, RADIUS_LG, RADIUS_MD, RADIUS_PILL, SKELETON_BG, Styles, button, useHydrated } from './storeUi.jsx'

const box = { padding: 24, borderRadius: RADIUS_LG, background: CARD_BG, border: `1px solid ${LINE}`, display: 'grid', gap: 14 }
const h2 = { margin: 0, fontFamily: SERIF, fontWeight: 500, fontSize: 24, color: INK }
const text = { margin: 0, fontFamily: SANS, fontSize: 15, lineHeight: 1.6, color: MUTED }
const row = { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, fontFamily: SANS, color: INK, margin: 0 }
const INPUT_CSS = `.rc-input{width:100%;box-sizing:border-box;min-height:46px;padding:11px 14px;border-radius:${RADIUS_MD};border:1.5px solid ${LINE};background:${CARD_BG};color:${INK};font:inherit;font-family:${SANS}}.rc-input:focus{outline:none;border-color:${ACCENT};box-shadow:0 0 0 3px color-mix(in srgb,${ACCENT} 22%,transparent)}.rs-btn:disabled{opacity:.55;cursor:not-allowed;transform:none}`
// A block with nothing to show (empty cart: coupon, delivery, details, summary) leaves no padded band behind.
const Css = () => <><Styles /><style>{`${INPUT_CSS}.rs-section:has(> div:empty){display:none}`}</style></>
const live = () => Boolean(readAtlasConfig()?.apiUrl)

// ---- one checkout state for every block on the page
let state = { quote: null, loading: false, error: '', couponCode: '', shippingMethodId: '', contact: { email: '', name: '', phone: '' }, address: null, billingSame: true, billing: null, signedIn: null, addresses: [], acked: false }
const listeners = new Set()
const set = (patch) => { state = { ...state, ...patch }; listeners.forEach((l) => l()) }
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l) }
const useCheckout = () => useSyncExternalStore(subscribe, () => state, () => state)

let lastHash = '', quoteSeq = 0, saveTimer = null, accountChecked = false
async function requote(lines) {
  const hash = JSON.stringify([lines.map((l) => [l.productId, l.variantId, l.qty, l.price]), state.couponCode, state.shippingMethodId])
  if (hash === lastHash) return
  lastHash = hash
  if (!lines.length) { set({ quote: null, loading: false, error: '' }); return }
  const seq = ++quoteSeq
  set({ loading: true })
  try {
    const quote = await quoteCart(lines, { couponCode: state.couponCode || null, shippingMethodId: state.shippingMethodId || null })
    if (seq === quoteSeq) set({ quote, loading: false, error: '', acked: false })
  } catch (e) { if (seq === quoteSeq) set({ loading: false, error: e.code === 'CONFIG_MISSING' ? 'La tienda aún no tiene el pago configurado.' : e.message || 'No pudimos calcular tu carrito.' }) }
}
// Signed in: the saved cart joins this browser's cart once, then every change is saved (debounced) so it follows the account.
async function syncAccount() {
  if (accountChecked) return
  accountChecked = true
  try {
    const merged = await customer.mergeCart(readCart())
    replaceCart(merged.lines)
    set({ signedIn: true })
    customer.addresses().then((addresses) => set({ addresses })).catch(() => {})
  } catch { set({ signedIn: false }) }
}
function saveSoon(lines) {
  if (!state.signedIn) return
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => customer.saveCart(lines, { couponCode: state.couponCode || null, shippingMethodId: state.shippingMethodId || null }).catch(() => {}), 600)
}

/** Drives quotes from the browser cart; every checkout block calls it, the work happens once per change. */
function useLiveCheckout() {
  const lines = useCartLines()
  const s = useCheckout()
  useEffect(() => { if (live()) syncAccount() }, [])
  useEffect(() => { if (live()) { requote(lines); saveSoon(lines) } }, [lines, s.couponCode, s.shippingMethodId])
  return { lines, s }
}

const SAMPLE = { currency: 'mxn', lines: [{ productId: 's1', name: 'Camisa de lino lavado', variantLabel: 'M', qty: 1, unitPrice: 890, discount: 0, lineTotal: 890, issues: [] }, { productId: 's2', name: 'Vela de soya', qty: 2, unitPrice: 320, discount: 64, lineTotal: 576, issues: [] }], subtotal: 1530, discount: 64, shipping: 99, total: 1565, shippingMethods: [{ id: 'd', name: 'Envío a domicilio', kind: 'delivery', price: 99 }, { id: 'p', name: 'Recoger en tienda', kind: 'pickup', price: 0 }], shippingMethod: { id: 'd', kind: 'delivery', price: 99 }, shippingRequired: true, issues: [], payable: true }
const useQuote = () => { const { lines, s } = useLiveCheckout(); return live() ? { lines, s, quote: s.quote } : { lines: SAMPLE.lines, s: { ...s, shippingMethodId: 'd' }, quote: SAMPLE, preview: true } }

function Issues({ issues }) {
  if (!issues?.length) return null
  return <ul style={{ margin: '6px 0 0', padding: 0, listStyle: 'none' }}>{issues.map((i) => <li key={i.code} role="alert" style={{ fontFamily: SANS, fontSize: 13, color: '#b42318' }}>{i.message}</li>)}</ul>
}

// ---- blocks
function CartLines({ shopHref, emptyTitle }) {
  const { quote, s, preview, lines } = useQuote()
  const hydrated = useHydrated()
  const items = quote?.lines ?? []
  if (!preview && hydrated && !lines.length) {
    return <div style={{ textAlign: 'center', padding: '8px 0' }}>
      <h2 style={{ ...h2, fontSize: 34 }}>{emptyTitle || 'Tu carrito está vacío'}</h2>
      <p style={text}>Agrega algo que te guste y vuelve aquí para pagar.</p>
      <a className="rs-btn" href={shopHref || '/productos'} style={{ ...button(true), marginTop: 12 }}>Explorar la tienda</a>
    </div>
  }
  if (!quote) return <div aria-busy="true" style={{ minHeight: 160, borderRadius: RADIUS_LG, background: SKELETON_BG }}>{s.error && <p role="alert" style={{ ...text, padding: 16, color: '#b42318' }}>{s.error}</p>}</div>
  const line = (l) => ({ productId: l.productId, variantId: l.variantId ?? '' })
  return <ul aria-busy={s.loading} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
    {items.map((l) => <li key={`${l.productId}-${l.variantId ?? ''}`} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto', gap: 12, padding: '16px 0', borderBottom: `1px solid ${LINE}` }}>
      <div>
        <p style={{ margin: 0, fontFamily: SERIF, fontSize: 19, color: INK }}>{l.name ?? 'Producto no disponible'}</p>
        {l.variantLabel && <p style={{ ...text, fontSize: 13 }}>{l.variantLabel}</p>}
        {l.unitPrice != null && <p style={{ ...text, fontSize: 13 }}>{money(l.unitPrice, quote.currency)} c/u{l.discount > 0 ? ` · descuento ${money(l.discount, quote.currency)}` : ''}</p>}
        <Issues issues={l.issues} />
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, marginTop: 8 }}>
          <button type="button" className="rs-chip" aria-label={`Menos ${l.name ?? ''}`} disabled={preview} onClick={() => setQty(line(l), l.qty - 1)} style={{ width: 44, height: 44, borderRadius: RADIUS_PILL, border: `1.5px solid ${LINE}`, background: 'transparent', color: INK, cursor: 'pointer' }}>−</button>
          <span aria-live="polite" style={{ minWidth: 28, textAlign: 'center', fontFamily: SANS, fontWeight: 700, color: INK }}>{l.qty}</span>
          <button type="button" className="rs-chip" aria-label={`Más ${l.name ?? ''}`} disabled={preview || (l.available != null && l.qty >= l.available)} onClick={() => setQty(line(l), l.qty + 1)} style={{ width: 44, height: 44, borderRadius: RADIUS_PILL, border: `1.5px solid ${LINE}`, background: 'transparent', color: INK, cursor: 'pointer' }}>+</button>
          {l.available != null && l.available > 0 && l.qty > l.available && <button type="button" className="rs-chip" onClick={() => setQty(line(l), l.available)} style={{ minHeight: 44, padding: '0 12px', border: 0, background: 'transparent', fontFamily: SANS, fontSize: 14, color: ACCENT, textDecoration: 'underline', cursor: 'pointer' }}>Ajustar a {l.available}</button>}
          <button type="button" className="rs-chip" disabled={preview} onClick={() => removeLine(line(l))} style={{ minHeight: 44, padding: '0 12px', border: 0, background: 'transparent', fontFamily: SANS, fontSize: 14, color: MUTED, textDecoration: 'underline', cursor: 'pointer' }}>Quitar</button>
        </div>
      </div>
      <p style={{ margin: 0, fontFamily: SANS, fontWeight: 700, color: INK, fontVariantNumeric: 'tabular-nums' }}>{l.lineTotal != null ? money(l.lineTotal, quote.currency) : ''}</p>
    </li>)}
  </ul>
}

function CartCoupon({ title, placeholder }) {
  const { lines, quote, s, preview } = useQuote()
  const [draft, setDraft] = useState(s.couponCode)
  const id = useId()
  if (!preview && !lines.length) return null // an empty cart has nothing to discount
  const apply = (e) => { e.preventDefault(); set({ couponCode: draft.trim().toUpperCase().slice(0, 40) }) }
  return <form onSubmit={apply} style={box}>
    <label htmlFor={id} style={{ ...h2, fontSize: 18 }}>{title || 'Código de descuento'}</label>
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      <input id={id} className="rc-input" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={placeholder || 'Escribe tu código'} autoComplete="off" maxLength={40} style={{ flex: '1 1 160px', width: 'auto' }} disabled={preview} />
      <button type="submit" className="rs-btn" disabled={preview || !draft.trim()} style={button(false)}>Aplicar</button>
      {s.couponCode && <button type="button" className="rs-btn" onClick={() => { setDraft(''); set({ couponCode: '' }) }} style={button(false)}>Quitar</button>}
    </div>
    {quote?.coupon && <p role={quote.coupon.valid ? 'status' : 'alert'} style={{ ...text, color: quote.coupon.valid ? INK : '#b42318' }}>{quote.coupon.valid ? `Cupón ${quote.coupon.code} aplicado: ${money(quote.couponDiscount, quote.currency)} de descuento.` : quote.coupon.reason}</p>}
  </form>
}

function CartShipping({ title }) {
  const { quote, s, preview } = useQuote()
  const methods = quote?.shippingMethods ?? []
  if (!methods.length) return null
  const chosen = preview ? 'd' : s.shippingMethodId
  return <fieldset style={{ ...box, margin: 0 }}>
    <legend style={{ ...h2, fontSize: 18, padding: 0, float: 'left', width: '100%', marginBottom: 6 }}>{title || 'Entrega'}</legend>
    {methods.map((m) => <label key={m.id} style={{ display: 'flex', gap: 12, alignItems: 'center', minHeight: 44, padding: '8px 12px', borderRadius: RADIUS_MD, border: `1.5px solid ${chosen === m.id ? INK : LINE}`, fontFamily: SANS, color: INK, cursor: 'pointer' }}>
      <input type="radio" name="runly-shipping" checked={chosen === m.id} disabled={preview} onChange={() => set({ shippingMethodId: m.id })} />
      <span style={{ flex: 1 }}><strong>{m.name}</strong>{m.description ? <span style={{ display: 'block', fontSize: 13, color: MUTED }}>{m.description}</span> : null}{m.freeOver != null && m.price > 0 ? <span style={{ display: 'block', fontSize: 13, color: MUTED }}>Gratis desde {money(m.freeOver, quote.currency)}</span> : null}</span>
      <span style={{ fontWeight: 700 }}>{m.price > 0 ? money(m.price, quote.currency) : 'Gratis'}</span>
    </label>)}
    {quote.issues?.some((i) => i.code === 'shipping_invalid') && <p role="alert" style={{ ...text, color: '#b42318' }}>El método elegido ya no está disponible. Elige otro.</p>}
  </fieldset>
}

const ADDRESS_FIELDS = [['recipient', 'Nombre de quien recibe', 'name'], ['line1', 'Calle y número', 'address-line1'], ['line2', 'Colonia, interior (opcional)', 'address-line2', false], ['city', 'Ciudad', 'address-level2'], ['region', 'Estado', 'address-level1', false], ['postalCode', 'Código postal', 'postal-code'], ['phone', 'Teléfono (opcional)', 'tel', false]]
export function AddressFields({ value, onChange, disabled }) {
  return <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))' }}>
    {ADDRESS_FIELDS.map(([key, label, auto, required = true]) => <label key={key} style={{ display: 'grid', gap: 6, fontFamily: SANS, fontSize: 14, fontWeight: 600, color: INK }}>{label}
      <input className="rc-input" required={required} autoComplete={auto} disabled={disabled} value={value?.[key] ?? ''} maxLength={key === 'postalCode' ? 20 : 200} onChange={(e) => onChange({ ...(value ?? {}), [key]: e.target.value })} />
    </label>)}
  </div>
}

function CheckoutDetails({ title }) {
  const { lines, quote, s, preview } = useQuote()
  const delivery = (quote?.shippingMethod?.kind ?? (preview ? 'delivery' : null)) === 'delivery'
  const contact = (key, label, type, auto) => <label style={{ display: 'grid', gap: 6, fontFamily: SANS, fontSize: 14, fontWeight: 600, color: INK }}>{label}
    <input className="rc-input" type={type} autoComplete={auto} disabled={preview} required={key !== 'phone'} value={s.contact[key]} maxLength={key === 'email' ? 254 : 120} onChange={(e) => set({ contact: { ...s.contact, [key]: e.target.value } })} />
  </label>
  if (!preview && !lines.length) return null // no personal data is asked for an empty cart
  return <div style={box}>
    <h2 style={{ ...h2, fontSize: 18 }}>{title || 'Tus datos'}</h2>
    {s.signedIn ? <p style={text}>Usaremos el correo de tu cuenta.</p> : <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))' }}>{contact('email', 'Correo', 'email', 'email')}{contact('name', 'Nombre', 'text', 'name')}{contact('phone', 'Teléfono (opcional)', 'tel', 'tel')}</div>}
    {delivery && <>
      <h3 style={{ ...h2, fontSize: 16 }}>Dirección de entrega</h3>
      {s.addresses.length > 0 && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>{s.addresses.filter((a) => a.kind === 'shipping').map((a) => <button key={a.id} type="button" className="rs-chip" onClick={() => set({ address: a })} style={{ ...button(s.address?.id === a.id), minHeight: 40, padding: '0 14px' }}>{a.label || a.line1}</button>)}</div>}
      <AddressFields value={s.address} onChange={(address) => set({ address })} disabled={preview} />
    </>}
  </div>
}

function CartSummary({ checkoutLabel, note }) {
  const { lines, quote, s, preview } = useQuote()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!preview && !lines.length) return null
  const changed = quote?.lines?.filter((l) => l.issues?.some((i) => i.code === 'price_changed')) ?? []
  const delivery = quote?.shippingMethod?.kind === 'delivery'
  const needsDetails = !s.signedIn && !(s.contact.email && s.contact.name)
  const needsAddress = delivery && !(s.address?.recipient && s.address?.line1 && s.address?.city && s.address?.postalCode)
  const blockers = [quote?.shippingRequired && !quote?.shippingMethod ? 'Elige cómo quieres recibir tu pedido.' : null, needsDetails ? 'Escribe tu correo y tu nombre.' : null, needsAddress ? 'Completa la dirección de entrega.' : null].filter(Boolean)
  const canPay = !preview && quote?.payable && !blockers.length && !busy && !s.loading
  const pay = async () => {
    setBusy(true); setError('')
    try {
      await startCheckout({ lines, couponCode: s.couponCode || null, shippingMethodId: s.shippingMethodId || null, customer: s.signedIn ? {} : s.contact, shippingAddress: delivery ? s.address : null, billingAddress: null })
    } catch (e) {
      // The server re-quoted (price, stock or coupon changed meanwhile): show the fresh numbers instead of a generic error.
      if (e.details) { lastHash = ''; set({ quote: e.details }) }
      setError(e.code === 'CONFIG_MISSING' ? 'La tienda aún no tiene el pago configurado.' : e.message || 'No se pudo iniciar el pago.')
      setBusy(false)
    }
  }
  const q = quote ?? { subtotal: 0, discount: 0, shipping: 0, total: 0 }
  return <aside style={box} aria-busy={s.loading}>
    <h2 style={h2}>Resumen</h2>
    <p style={row}><span>Subtotal</span><strong>{money(q.subtotal, q.currency)}</strong></p>
    {q.discount > 0 && <p style={row}><span>Descuentos</span><strong>−{money(q.discount, q.currency)}</strong></p>}
    {q.shippingMethod && <p style={row}><span>{q.shippingMethod.kind === 'pickup' ? 'Recoger en tienda' : 'Envío'}</span><strong>{q.shipping > 0 ? money(q.shipping, q.currency) : 'Gratis'}</strong></p>}
    <p style={{ ...row, fontSize: 20, borderTop: `1px solid ${LINE}`, paddingTop: 12 }}><span>Total</span><strong style={{ fontVariantNumeric: 'tabular-nums' }}>{money(q.total, q.currency)}</strong></p>
    {changed.length > 0 && <div role="alert" style={{ padding: 12, borderRadius: RADIUS_MD, border: '1px solid #e5484d', background: 'rgba(229,72,77,.06)' }}>
      <p style={{ ...text, color: INK }}>Algunos precios cambiaron desde que los agregaste. El total de arriba ya usa los precios actuales.</p>
      <button type="button" className="rs-btn" onClick={() => acceptPrices(quote.lines)} style={{ ...button(false), marginTop: 8 }}>Entendido, continuar</button>
    </div>}
    {quote?.issues?.filter((i) => i.code === 'mixed_currency').map((i) => <p key={i.code} role="alert" style={{ ...text, color: '#b42318' }}>{i.message}</p>)}
    {blockers.length > 0 && quote && <ul style={{ margin: 0, paddingLeft: 18, fontFamily: SANS, fontSize: 14, color: MUTED }}>{blockers.map((b) => <li key={b}>{b}</li>)}</ul>}
    <button type="button" className="rs-btn" disabled={!canPay} onClick={pay} style={{ ...button(true), width: '100%' }}>{busy ? 'Abriendo el pago seguro…' : checkoutLabel || 'Pagar'}</button>
    <p role="alert" style={{ ...text, minHeight: 20, color: '#b42318' }}>{error || s.error}</p>
    {note && <p style={{ ...text, fontSize: 13 }}>{note}</p>}
  </aside>
}

// Receipt: the server (which asks Stripe, and is also told by the webhook) says whether the order is paid. The cart is
// emptied only when that paid order is the one this browser started; an old or shared receipt never touches the cart.
function OrderReceipt({ shopHref, accountHref }) {
  const [order, setOrder] = useState(live() ? null : { number: 1024, status: 'paid', fulfillmentStatus: 'unfulfilled', total: 1565, currency: 'mxn', discount: SAMPLE.discount, shipping: SAMPLE.shipping, lines: SAMPLE.lines.map((l) => ({ name: l.name, variantLabel: l.variantLabel, quantity: l.qty, unitPrice: l.unitPrice, lineTotal: l.lineTotal })) })
  const [state2, setState2] = useState(live() ? 'loading' : 'ready')
  useEffect(() => {
    if (!live()) return undefined
    const q = new URLSearchParams(window.location.search)
    const sessionId = q.get('session_id'), number = q.get('pedido'), token = q.get('t')
    let alive = true, tries = 0, timer
    const load = async () => {
      try {
        // confirm asks Stripe (and settles the order if the webhook is late); the receipt then carries the full order.
        let data = /^cs_[A-Za-z0-9_]{8,200}$/.test(sessionId ?? '') ? await confirmSession(sessionId).catch(() => null) : null
        if (token && number) data = await fetchReceipt(number, token)
        if (!alive) return
        if (!data) { setState2('missing'); return }
        setOrder(data); setState2('ready')
        if (data.status === 'paid' && settlePending(data.number)) clearCart()
        // The bank may confirm a few seconds after the redirect: ask again for a while, then say what is happening.
        if (data.status === 'pending' && tries++ < 6) timer = setTimeout(load, 2500 * tries)
      } catch { if (alive) setState2('missing') }
    }
    load()
    return () => { alive = false; clearTimeout(timer) }
  }, [])
  if (state2 === 'loading') return <div aria-busy="true" style={{ minHeight: 200 }}><p style={text}>Confirmando tu pedido…</p></div>
  if (state2 === 'missing' || !order) return <div style={{ textAlign: 'center', padding: '40px 0' }}><h1 style={{ ...h2, fontSize: 34 }}>No encontramos este pedido</h1><p style={text}>Revisa el enlace de tu correo o entra a tu cuenta.</p><a className="rs-btn" href={accountHref || '/cuenta'} style={{ ...button(true), marginTop: 12 }}>Ir a mi cuenta</a></div>
  const paid = ['paid', 'partially_refunded', 'refunded'].includes(order.status)
  return <div style={{ display: 'grid', gap: 18, maxWidth: 640, marginInline: 'auto' }}>
    <h1 style={{ ...h2, fontSize: 'clamp(30px, 4.6cqw, 48px)' }}>{paid ? 'Gracias por tu compra' : order.status === 'pending' ? 'Estamos confirmando tu pago' : 'Tu pedido no se completó'}</h1>
    <p style={text}>Pedido n.º {order.number} · {orderStatusText(order.status)}{paid && order.fulfillmentStatus ? ` · ${fulfillmentText(order.fulfillmentStatus)}` : ''}</p>
    {order.status === 'pending' && <p role="status" style={text}>El banco aún no nos confirma el pago. No hace falta pagar de nuevo: te avisaremos por correo en cuanto se acredite.</p>}
    {['expired', 'failed', 'cancelled'].includes(order.status) && <p role="status" style={text}>No se hizo ningún cargo y tu carrito sigue disponible.</p>}
    <ul style={{ listStyle: 'none', margin: 0, padding: 0, ...box }}>
      {(order.lines ?? []).map((l, i) => <li key={i} style={row}><span>{l.quantity} × {l.name}{l.variantLabel ? ` (${l.variantLabel})` : ''}</span><strong>{money((l.unitPrice != null ? Math.round(l.unitPrice * l.quantity * 100) / 100 : l.lineTotal), order.currency)}</strong></li>)}
      {/* Lines at list price, then the order's discounts and delivery, so the receipt adds up to the total. */}
      {order.discount > 0 && <li style={row}><span>Descuentos</span><strong>−{money(order.discount, order.currency)}</strong></li>}
      {order.shipping > 0 && <li style={row}><span>Envío</span><strong>{money(order.shipping, order.currency)}</strong></li>}
      <li style={{ ...row, borderTop: `1px solid ${LINE}`, paddingTop: 10, fontSize: 18 }}><span>Total</span><strong>{money(order.total, order.currency)}</strong></li>
    </ul>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
      <a className="rs-btn" href={shopHref || '/productos'} style={button(true)}>Seguir comprando</a>
      {accountHref && <a className="rs-btn" href={accountHref} style={button(false)}>Ver mis pedidos</a>}
    </div>
  </div>
}

const wrapSection = (children, padded = true) => <section className="rs-section" style={{ padding: padded ? 'clamp(24px, 4cqw, 48px) 24px' : 0, background: PAPER }}><Css /><div style={{ maxWidth: 1100, marginInline: 'auto' }}>{children}</div></section>
const link = (label) => ({ type: 'link', label })
const txt = (label) => ({ type: 'text', label })

export const CartLinesBlock = defineBlock({ type: 'CartLinesBlock', label: 'Carrito: productos', category: 'atlas-ecommerce', defaultProps: { shopHref: '/productos', emptyTitle: 'Tu carrito está vacío' }, fields: { shopHref: link('Enlace a la tienda'), emptyTitle: txt('Título del carrito vacío') }, groups: [{ label: 'Contenido', fields: ['shopHref', 'emptyTitle'] }], render: (p) => wrapSection(<CartLines {...p} />) })
export const CartCouponBlock = defineBlock({ type: 'CartCouponBlock', label: 'Carrito: cupón', category: 'atlas-ecommerce', defaultProps: { title: 'Código de descuento', placeholder: 'Escribe tu código' }, fields: { title: txt('Título'), placeholder: txt('Texto de ayuda') }, groups: [{ label: 'Contenido', fields: ['title', 'placeholder'] }], render: (p) => wrapSection(<CartCoupon {...p} />) })
export const CartShippingBlock = defineBlock({ type: 'CartShippingBlock', label: 'Carrito: envío o recogida', category: 'atlas-ecommerce', defaultProps: { title: 'Entrega' }, fields: { title: txt('Título') }, groups: [{ label: 'Contenido', fields: ['title'] }], render: (p) => wrapSection(<CartShipping {...p} />) })
export const CheckoutDetailsBlock = defineBlock({ type: 'CheckoutDetailsBlock', label: 'Pago: datos y dirección', category: 'atlas-ecommerce', defaultProps: { title: 'Tus datos' }, fields: { title: txt('Título') }, groups: [{ label: 'Contenido', fields: ['title'] }], render: (p) => wrapSection(<CheckoutDetails {...p} />) })
export const CartSummaryBlock = defineBlock({ type: 'CartSummaryBlock', label: 'Carrito: resumen y pago', category: 'atlas-ecommerce', defaultProps: { checkoutLabel: 'Pagar', note: 'Pago seguro con tarjeta. Reservamos tus productos mientras completas el pago.' }, fields: { checkoutLabel: txt('Texto del botón de pago'), note: txt('Nota bajo el botón (vacío la oculta)') }, groups: [{ label: 'Contenido', fields: ['checkoutLabel', 'note'] }], render: (p) => wrapSection(<CartSummary {...p} />) })
export const OrderReceiptBlock = defineBlock({ type: 'OrderReceiptBlock', label: 'Confirmación del pedido', category: 'atlas-ecommerce', defaultProps: { shopHref: '/productos', accountHref: '/cuenta' }, fields: { shopHref: link('Enlace a la tienda'), accountHref: link('Enlace a mi cuenta (vacío lo oculta)') }, groups: [{ label: 'Contenido', fields: ['shopHref', 'accountHref'] }], render: (p) => wrapSection(<OrderReceipt {...p} />) })

/** The all-in-one cart page (W4 block) on the same W6 pieces, so existing sites get the server quote and the safe receipt. */
export function CartPageW6({ mode, checkoutLabel, shopHref, promoNote }) {
  if (mode === 'thanks') return wrapSection(<OrderReceipt shopHref={shopHref} accountHref="/cuenta" />)
  return wrapSection(<div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 'clamp(24px, 4cqw, 56px)', alignItems: 'start' }}>
    <CartLines shopHref={shopHref} />
    <div style={{ display: 'grid', gap: 16 }}>
      {promoNote !== '' && <CartCoupon />}
      <CartShipping />
      <CheckoutDetails />
      <CartSummary checkoutLabel={checkoutLabel} note={promoNote && promoNote !== '¿Tienes un código? Lo ingresas al pagar.' ? promoNote : ''} />
    </div>
  </div>)
}
export const pendingCheckoutOrder = pendingOrder

export const checkoutBlocks = [CartLinesBlock, CartCouponBlock, CartShippingBlock, CheckoutDetailsBlock, CartSummaryBlock, OrderReceiptBlock]
