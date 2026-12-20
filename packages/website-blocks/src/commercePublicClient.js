// W6 client for the store, customer portal and services endpoints of a published site (same origin; the account session
// is the site's httpOnly cookie). The server quotes, reserves and confirms; this file only carries ids, choices and keys.
import { readAtlasConfig } from './catalogPublicClient.js'

export async function siteApi(path, { method = 'GET', body, headers = {} } = {}) {
  const cfg = readAtlasConfig()
  if (!cfg?.apiUrl || !cfg?.siteId) throw Object.assign(new Error('config-missing'), { code: 'CONFIG_MISSING' })
  const init = { method, credentials: 'same-origin', headers: { 'X-Site-Id': cfg.siteId, ...headers } }
  if (method !== 'GET') { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body ?? {}) }
  const res = await fetch(`${cfg.apiUrl}/public/website${path}`, init)
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(json.error || `HTTP ${res.status}`), { status: res.status, code: json.code, details: json.fields?.details ?? null })
  return json
}

const siteKey = (name) => `runly-${name}:${readAtlasConfig()?.siteId ?? 'site'}`
const store = {
  get(name) { try { return JSON.parse(window.localStorage.getItem(siteKey(name)) ?? 'null') } catch { return null } },
  set(name, value) { try { if (value == null) window.localStorage.removeItem(siteKey(name)); else window.localStorage.setItem(siteKey(name), JSON.stringify(value)) } catch { /* private mode */ } },
}

export const cartPayload = (lines) => lines.map((l) => ({ productId: l.productId, ...(l.variantId ? { variantId: l.variantId } : {}), qty: l.qty, ...(Number.isFinite(Number(l.price)) && l.price !== '' ? { expectedUnitPrice: Number(l.price) } : {}) }))
const cartHash = (lines, extra) => JSON.stringify([cartPayload(lines).map((l) => [l.productId, l.variantId ?? '', l.qty]), extra])

export const quoteCart = async (lines, { couponCode = null, shippingMethodId = null } = {}) =>
  (await siteApi('/cart/quote', { method: 'POST', body: { items: cartPayload(lines), couponCode, shippingMethodId } })).data

// One idempotency key per cart content + choices: a double click, a lost response or a retry reuses it and the server
// answers the same order instead of creating another (W6 risk 5). A changed cart gets a new key.
function attemptKey(hash) {
  const saved = store.get('checkout-attempt')
  if (saved?.hash === hash && saved.key) return saved.key
  const bytes = new Uint8Array(18); crypto.getRandomValues(bytes)
  const key = `w6-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`
  store.set('checkout-attempt', { hash, key })
  return key
}

export async function startCheckout({ lines, couponCode = null, shippingMethodId = null, customer = {}, shippingAddress = null, billingAddress = null }) {
  const key = attemptKey(cartHash(lines, [couponCode, shippingMethodId]))
  const json = await siteApi('/checkout', { method: 'POST', headers: { 'Idempotency-Key': key }, body: { items: cartPayload(lines), couponCode, shippingMethodId, customer, shippingAddress, billingAddress } })
  if (!/^https:\/\//.test(json.url ?? '')) throw Object.assign(new Error('checkout-failed'), { code: 'CHECKOUT_FAILED' })
  // The receipt page empties the cart only for this exact order (W6 risk 6).
  store.set('pending-order', { number: json.orderNumber, token: json.accessToken, hash: cartHash(lines, [couponCode, shippingMethodId]) })
  window.location.assign(json.url)
}

export const pendingOrder = () => store.get('pending-order')
export function settlePending(number) {
  const pending = store.get('pending-order')
  if (pending && Number(pending.number) === Number(number)) { store.set('pending-order', null); store.set('checkout-attempt', null); return true }
  return false
}

export const confirmSession = async (sessionId) => (await siteApi(`/checkout/confirm?session_id=${encodeURIComponent(sessionId)}`)).data
export const fetchReceipt = async (number, token) => (await siteApi(`/orders/receipt?pedido=${encodeURIComponent(number)}&t=${encodeURIComponent(token)}`)).data
export const fetchMyOrders = async () => (await siteApi('/orders/mine')).data
export const fetchMyOrder = async (number) => (await siteApi(`/orders/mine/${encodeURIComponent(number)}`)).data

export const customer = {
  cart: async () => (await siteApi('/customer/cart')).data,
  saveCart: async (lines, extra = {}) => (await siteApi('/customer/cart', { method: 'PUT', body: { lines: cartPayload(lines), ...extra } })).data,
  mergeCart: async (lines) => (await siteApi('/customer/cart/merge', { method: 'POST', body: { lines: cartPayload(lines) } })).data,
  addresses: async () => (await siteApi('/customer/addresses')).data,
  saveAddress: async (id, body) => (await siteApi(id ? `/customer/addresses/${id}` : '/customer/addresses', { method: id ? 'PATCH' : 'POST', body })).data,
  deleteAddress: (id) => siteApi(`/customer/addresses/${id}`, { method: 'DELETE' }),
  favorites: async () => (await siteApi('/customer/favorites')).data,
  setFavorite: async (productId, on) => (await siteApi(`/customer/favorites/${productId}`, { method: on ? 'PUT' : 'DELETE' })).data,
  requests: async () => (await siteApi('/customer/requests')).data,
  request: async (number) => (await siteApi(`/customer/requests/${number}`)).data,
  createRequest: async (body) => (await siteApi('/customer/requests', { method: 'POST', body })).data,
  replyRequest: async (number, message) => (await siteApi(`/customer/requests/${number}/messages`, { method: 'POST', body: { message } })).data,
  bookings: async () => (await siteApi('/customer/bookings')).data,
}

export const services = {
  list: async () => (await siteApi('/services')).data,
  page: async (slug) => (await siteApi(`/services/${encodeURIComponent(slug)}`)).data,
  availability: async (slug, query) => (await siteApi(`/services/${encodeURIComponent(slug)}/availability?${new URLSearchParams(query)}`)).data,
  reserve: async (slug, body, key) => siteApi(`/services/${encodeURIComponent(slug)}/reservations`, { method: 'POST', body, headers: { 'Idempotency-Key': key } }),
  booking: async (token) => (await siteApi('/services/booking', { headers: { 'X-Booking-Token': token } })).data,
  manageAvailability: async (token, query) => (await siteApi(`/services/booking/availability?${new URLSearchParams(query)}`, { headers: { 'X-Booking-Token': token } })).data,
  cancel: async (token, key) => (await siteApi('/services/booking/cancel', { method: 'POST', headers: { 'X-Booking-Token': token, 'Idempotency-Key': key } })).data,
  reschedule: async (token, body, key) => (await siteApi('/services/booking/reschedule', { method: 'POST', body, headers: { 'X-Booking-Token': token, 'Idempotency-Key': key } })).data,
}

export function newKey(prefix = 'w6') {
  const bytes = new Uint8Array(18); crypto.getRandomValues(bytes)
  return `${prefix}-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`
}

const STATUS = { pending: 'Pendiente de pago', paid: 'Pagado', failed: 'Pago rechazado', expired: 'Pago vencido', cancelled: 'Cancelado', review: 'En revisión', refunded: 'Reembolsado', partially_refunded: 'Reembolso parcial' }
const FULFILLMENT = { unfulfilled: 'Por preparar', preparing: 'En preparación', ready_for_pickup: 'Listo para recoger', shipped: 'Enviado', delivered: 'Entregado', picked_up: 'Recogido', cancelled: 'Cancelado' }
const REQUEST = { open: 'Abierta', in_review: 'En revisión', approved: 'Aprobada', rejected: 'Rechazada', resolved: 'Resuelta', closed: 'Cerrada' }
export const orderStatusText = (s) => STATUS[s] ?? 'En proceso'
export const fulfillmentText = (s) => FULFILLMENT[s] ?? ''
export const requestStatusText = (s) => REQUEST[s] ?? s
export function money(value, currency) {
  try { return new Intl.NumberFormat('es-MX', { style: 'currency', currency: String(currency || 'MXN').toUpperCase() }).format(Number(value) || 0) } catch { return `${Number(value || 0).toFixed(2)} ${String(currency ?? '').toUpperCase()}` }
}
