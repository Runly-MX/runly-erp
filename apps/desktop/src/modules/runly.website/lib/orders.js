// Presentation helpers of the Website "Pedidos" tab (W6 statuses, delivery steps and order history).
const STATUS = {
  pending: { label: 'Pendiente de pago', tone: 'warning' },
  paid: { label: 'Pagado', tone: 'success' },
  review: { label: 'En revisión', tone: 'danger' },
  partially_refunded: { label: 'Reembolso parcial', tone: 'brand' },
  refunded: { label: 'Reembolsado', tone: 'neutral' },
  failed: { label: 'Pago rechazado', tone: 'danger' },
  expired: { label: 'Pago vencido', tone: 'neutral' },
  cancelled: { label: 'Cancelado', tone: 'neutral' },
}
export const orderStatus = (status) => STATUS[status] ?? { label: 'En proceso', tone: 'neutral' }
// SelectField cannot select an empty value, so "all" is a sentinel the screen drops before calling the API.
export const ORDER_STATUS_OPTIONS = [{ value: 'all', label: 'Todos' }, ...Object.entries(STATUS).map(([value, { label }]) => ({ value, label }))]

const FULFILLMENT = {
  unfulfilled: 'Por preparar', preparing: 'En preparación', ready_for_pickup: 'Listo para recoger', shipped: 'Enviado',
  delivered: 'Entregado', picked_up: 'Recogido', cancelled: 'Entrega cancelada',
}
export const fulfillmentLabel = (status) => FULFILLMENT[status] ?? '—'
export const FULFILLMENT_OPTIONS = [{ value: 'all', label: 'Todas' }, ...Object.entries(FULFILLMENT).map(([value, label]) => ({ value, label }))]

// Next delivery steps the API accepts (same table as the server; it re-checks every move).
const MOVES = {
  unfulfilled: ['preparing', 'ready_for_pickup', 'shipped', 'cancelled'],
  preparing: ['ready_for_pickup', 'shipped', 'cancelled'],
  ready_for_pickup: ['picked_up'],
  shipped: ['delivered'],
}
export function nextFulfillment(order) {
  const kind = order?.shippingMethod?.kind
  if (!['paid', 'partially_refunded'].includes(order?.status)) return []
  return (MOVES[order?.fulfillmentStatus] ?? []).filter((to) => !(kind === 'pickup' && ['shipped', 'delivered'].includes(to)) && !(kind === 'delivery' && ['ready_for_pickup', 'picked_up'].includes(to)))
}

export const REQUEST_KIND = { return: 'Devolución', cancellation: 'Cancelación', support: 'Soporte' }
const REQUEST_STATUS = {
  open: { label: 'Nueva', tone: 'warning' },
  in_review: { label: 'En revisión', tone: 'brand' },
  approved: { label: 'Aprobada', tone: 'success' },
  rejected: { label: 'Rechazada', tone: 'danger' },
  resolved: { label: 'Resuelta', tone: 'success' },
  closed: { label: 'Cerrada', tone: 'neutral' },
}
export const requestStatus = (status) => REQUEST_STATUS[status] ?? { label: status ?? '—', tone: 'neutral' }
export const REQUEST_STATUS_OPTIONS = Object.entries(REQUEST_STATUS).map(([value, { label }]) => ({ value, label }))

export function eventLabel(event) {
  const d = event.data ?? {}
  switch (event.kind) {
    case 'order.created': return 'Pedido creado y piezas apartadas'
    case 'payment.paid': return 'Pago confirmado'
    case 'payment.review': return `Pago en revisión${d.reason ? ` (${d.reason})` : ''}`
    case 'fulfillment.changed': return `Entrega: ${fulfillmentLabel(d.from)} → ${fulfillmentLabel(d.to)}${d.tracking?.number ? ` · guía ${d.tracking.number}` : ''}`
    case 'note.added': return `Nota interna: ${d.body ?? ''}`
    case 'refund.issued': return `Reembolso de ${d.amount ?? ''}${d.restock?.length ? ' con reposición de inventario' : ''}`
    case 'refund.synced': return `Reembolso registrado en Stripe: ${d.amount ?? ''}`
    case 'request.return': return 'El cliente solicitó una devolución'
    case 'request.cancellation': return 'El cliente solicitó una cancelación'
    case 'request.support': return 'El cliente pidió soporte'
    case 'request.status': return `Solicitud n.º ${d.requestNumber ?? ''}: ${requestStatus(d.to).label}`
    default: {
      const [scope, status] = event.kind.split('.')
      if (['order', 'payment'].includes(scope) && STATUS[status]) return `${orderStatus(status).label}${d.released ? ' · inventario liberado' : ''}`
      return event.kind
    }
  }
}

export function formatMoney(amount, currency, locale = 'es-MX') {
  try { return new Intl.NumberFormat(locale, { style: 'currency', currency: String(currency).toUpperCase() }).format(amount) } catch { return `${Number(amount).toFixed(2)} ${String(currency ?? '').toUpperCase()}`.trim() }
}
