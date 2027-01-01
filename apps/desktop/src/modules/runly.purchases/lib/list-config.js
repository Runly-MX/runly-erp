import { STATUS } from './purchases-constants.js'

const chips = (kind, keys) => [{ value: 'ALL', label: 'Todos' }, ...keys.map((key) => ({ value: key, label: STATUS[kind][key].label }))]

// Saved views shown as counters above the list: each is a status set the API filters on; the default leaves cancelled out.
// `needs`: capability of the counterpart; the view is hidden without it.
const view = (value, label, params, needs) => ({ value, label, params, ...(needs ? { needs } : {}) })
export const visibleViews = (views, has) => views.filter((v) => !v.needs || has(v.needs))

// API params of a view. A view without its own params is a single status.
export const viewParams = (chip) => chip?.params ?? (chip && chip.value !== 'ALL' ? { status: chip.value } : {})
const paramKeys = (chips) => [...new Set([...chips.flatMap((chip) => Object.keys(viewParams(chip))), 'supplierId'])]
// Every param any view of the section uses, blank when absent, so switching views clears the rest.
export const viewFilters = (chips, source = {}) => Object.fromEntries(paramKeys(chips).map((key) => [key, source[key] ?? '']))
export const filtersForView = (chips, value, supplierId = '') => viewFilters(chips, { ...viewParams(chips.find((c) => c.value === value)), supplierId })
// The view those filters describe, or null (e.g. after clearing the filters).
export function activeView(chips, filters = {}) {
  const keys = paramKeys(chips).filter((key) => key !== 'supplierId')
  return chips.find((chip) => keys.every((key) => (filters[key] ?? '') === (viewParams(chip)[key] ?? '')))?.value ?? null
}

// Control documental (company mode DOCUMENTARY): references instead of
// financial states. Historic financial documents still appear (Todas) with
// their own status; nothing is presented as "Por pagar".
export const DOCUMENTARY_SECTIONS = {
  orders: {
    title: 'Órdenes de compra', description: 'Referencias de órdenes, sus facturas y los activos que amparan.',
    chips: [
      view('LIVE', 'Vigentes', { status: 'REGISTERED,DRAFT,PENDING_APPROVAL,APPROVED,ISSUED,PARTIALLY_RECEIVED,RECEIVED,CLOSED' }),
      view('NO_INVOICE', 'Sin factura', { withoutInvoice: 'true', status: 'REGISTERED,PENDING_APPROVAL,APPROVED,ISSUED,PARTIALLY_RECEIVED,RECEIVED,CLOSED' }, 'invoices'),
      view('REGISTERED', 'Referencias', { status: 'REGISTERED' }),
      view('CANCELLED', 'Canceladas', { status: 'CANCELLED' }),
      view('ALL', 'Todas', {}),
    ],
    defaultStatus: 'LIVE',
    emptyTitle: 'Aún no hay órdenes', emptyDescription: 'Registra una orden con solo su referencia; lo demás puede esperar.',
  },
  invoices: {
    title: 'Facturas', description: 'Referencias de facturas, su orden si existe y los activos que amparan.',
    chips: [
      view('LIVE', 'Vigentes', { status: 'REGISTERED,DRAFT,PENDING_APPROVAL,PENDING,PARTIALLY_PAID,PAID' }),
      view('NO_ORDER', 'Sin orden', { withoutOrder: 'true', status: 'REGISTERED,DRAFT,PENDING_APPROVAL,PENDING,PARTIALLY_PAID,PAID' }, 'purchaseOrders'),
      view('REGISTERED', 'Referencias', { status: 'REGISTERED' }),
      view('CANCELLED', 'Canceladas', { status: 'CANCELLED' }),
      view('ALL', 'Todas', {}),
    ],
    defaultStatus: 'LIVE',
    emptyTitle: 'Aún no hay facturas', emptyDescription: 'Registra una factura con solo su referencia; no necesita orden.',
  },
}

// One list screen, many sections. `kind` is the API collection; the columns
// are declared in blueprints/document-tables.blueprint.js.
export const LIST_SECTIONS = {
  orders: {
    kind: 'orders', title: 'Órdenes de compra', capability: 'purchaseOrders',
    description: 'Compromisos con tus proveedores, de la emisión a la recepción.',
    chips: [
      view('OPEN', 'Abiertas', { status: 'DRAFT,PENDING_APPROVAL,APPROVED,ISSUED,PARTIALLY_RECEIVED,RECEIVED' }),
      view('NO_INVOICE', 'Sin factura', { withoutInvoice: 'true', status: 'PENDING_APPROVAL,APPROVED,ISSUED,PARTIALLY_RECEIVED,RECEIVED,CLOSED' }, 'invoices'),
      view('TO_RECEIVE', 'Por recibir', { status: 'ISSUED,PARTIALLY_RECEIVED' }),
      view('DRAFT', 'Borradores', { status: 'DRAFT' }),
      view('CLOSED', 'Cerradas', { status: 'CLOSED' }),
      view('CANCELLED', 'Canceladas', { status: 'CANCELLED' }),
      view('ALL', 'Todas', {}),
    ],
    defaultStatus: 'OPEN',
    supplierFilter: true, emptyTitle: 'Aún no hay órdenes', emptyDescription: 'Crea una orden para formalizar una compra con tu proveedor.',
  },
  invoices: {
    kind: 'invoices', title: 'Facturas de proveedor', capability: 'invoices',
    description: 'Comprobantes recibidos, su saldo y las órdenes que cubren.',
    chips: [
      view('ACTIVE', 'Vigentes', { status: 'DRAFT,PENDING_APPROVAL,PENDING,PARTIALLY_PAID,PAID' }),
      view('NO_ORDER', 'Sin orden', { withoutOrder: 'true', status: 'DRAFT,PENDING_APPROVAL,PENDING,PARTIALLY_PAID,PAID' }, 'purchaseOrders'),
      view('OPEN', 'Por pagar', { status: 'PENDING,PARTIALLY_PAID' }),
      view('OVERDUE', 'Vencidas', { overdue: 'true' }),
      view('CAPTURE', 'En captura', { status: 'DRAFT,PENDING_APPROVAL' }),
      view('PAID', 'Pagadas', { status: 'PAID' }),
      view('CANCELLED', 'Canceladas', { status: 'CANCELLED' }),
      view('ALL', 'Todas', {}),
    ],
    defaultStatus: 'ACTIVE',
    supplierFilter: true, emptyTitle: 'Aún no hay facturas', emptyDescription: 'Registra la factura de un proveedor para darle seguimiento.',
  },
  requests: {
    kind: 'requests', title: 'Solicitudes de compra', capability: 'requests',
    description: 'Lo que las áreas necesitan, antes de convertirse en orden.',
    chips: chips('requests', ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'ORDERED']),
    supplierFilter: false, emptyTitle: 'Aún no hay solicitudes', emptyDescription: 'Una solicitud describe qué se necesita y para cuándo.',
  },
  receipts: {
    kind: 'receipts', title: 'Recepciones', capability: 'receipts',
    description: 'Mercancía recibida contra órdenes, incluso en entregas parciales.',
    chips: chips('receipts', ['DRAFT', 'COMPLETED', 'CANCELLED']),
    supplierFilter: true, emptyTitle: 'Aún no hay recepciones', emptyDescription: 'Registra una recepción desde el detalle de una orden emitida.',
  },
  cases: {
    kind: 'cases', title: 'Expedientes', capability: null,
    description: 'Cada compra de principio a fin: solicitud, cotizaciones, orden, factura y pago.',
    chips: chips('cases', ['OPEN', 'IN_PROGRESS', 'CLOSED', 'CANCELLED']),
    supplierFilter: true, emptyTitle: 'Aún no hay expedientes', emptyDescription: 'Los expedientes se crean solos al registrar documentos, o puedes abrir uno.',
  },
  payments: {
    kind: 'invoices', title: 'Por pagar', capability: 'payments',
    description: 'Facturas por pagar, pagos parciales y lo ya liquidado.',
    chips: [
      { value: 'OPEN', label: 'Por pagar', params: { status: 'PENDING,PARTIALLY_PAID' } },
      { value: 'OVERDUE', label: 'Vencidas', params: { overdue: 'true' } },
      { value: 'PAID', label: 'Pagadas', params: { status: 'PAID' } },
      { value: 'ALL', label: 'Todas', params: { status: 'PENDING,PARTIALLY_PAID,PAID' } },
    ],
    defaultStatus: 'OPEN',
    supplierFilter: true, emptyTitle: 'Nada en esta vista', emptyDescription: 'Las facturas aparecen aquí cuando quedan por pagar.',
  },
}
