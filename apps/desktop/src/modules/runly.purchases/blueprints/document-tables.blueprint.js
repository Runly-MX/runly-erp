// TABLE blueprints of the purchase document lists, built from lib/list-config.js.
// The server pages and sorts (newest first), so no column offers a sort.
import { DOCUMENTARY_SECTIONS, LIST_SECTIONS, filtersForView, visibleViews } from '../lib/list-config.js'
import { KINDS, PRIORITY_OPTIONS, STATUS, TONES, toneColor } from '../lib/purchases-constants.js'
import { billingText, receptionText } from '../lib/order-progress-text.js'

const WITH_ITEMS = new Set(['orders', 'invoices', 'receipts'])
const ICONS = { orders: 'ClipboardList', invoices: 'ReceiptText', requests: 'FileQuestion', receipts: 'PackageCheck', cases: 'FileStack' }
const PRIORITY_COLOR = { HIGH: TONES.amber, URGENT: TONES.rose }
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

export function relatedText(kind, row) {
  if (kind !== 'orders') return row.orderNumber ? 'Con orden de compra' : 'Sin orden'
  if (row.billing?.count) return plural(row.billing.count, 'factura', 'facturas')
  return row.billing === null ? '' : 'Sin factura'
}
export const itemsCountText = (row) => (row.items?.count ? plural(row.items.count, 'activo', 'activos') : 'Sin activos')
export function itemsText(row) {
  const shown = (row.items?.preview ?? []).slice(0, 2).map((item) => item.assetTag || item.name)
  const rest = (row.items?.count ?? 0) - shown.length
  return shown.length ? `${shown.join(', ')}${rest > 0 ? ` +${rest}` : ''}` : ''
}

const col = (field, label, extra) => ({ field, label, sortable: false, ...extra })
const date = (field, label, extra) => col(field, label, { type: 'date', ...extra })
const money = (field, label, extra) => col(field, label, { type: 'currency', ...extra })
const supplier = col('supplierName', 'Proveedor')
const items = (extra) => col('items', 'Activos', { component: 'PurchaseItemsCell', text: itemsText, ...extra })
const ALERT_COLUMN = col('alerts', 'Por resolver', { type: 'alerts' })

function financialColumns(section, number, status, canReadInvoices) {
  switch (section) {
    case 'orders': return [
      number('Orden'), supplier, date('issueDate', 'Fecha'), date('expectedDate', 'Entrega', { defaultVisible: false }),
      col('receipt', 'Recepción', { component: 'PurchaseReceptionCell', text: (row) => receptionText(row.receipt).main }),
      canReadInvoices && col('billing', 'Factura', { component: 'PurchaseBillingCell', text: (row) => billingText(row.billing)?.main ?? '' }),
      items({ defaultVisible: false }), status, money('total', 'Total'),
    ].filter(Boolean)
    case 'invoices': return [
      number('Factura'), supplier, col('orderNumber', 'Orden'), date('dueDate', 'Vence'), date('issueDate', 'Emisión', { defaultVisible: false }),
      items({ defaultVisible: false }), status, ALERT_COLUMN, money('total', 'Total'), money('paidAmount', 'Pagado', { defaultVisible: false }), money('balance', 'Saldo'),
    ]
    case 'payments': return [
      number('Factura'), supplier, col('orderNumber', 'Orden'), date('dueDate', 'Vence'), items({ defaultVisible: false }),
      status, ALERT_COLUMN, money('total', 'Total'), money('paidAmount', 'Pagado'), money('balance', 'Saldo'),
    ]
    case 'requests': return [
      number('Solicitud', { subtitleFields: ['title'] }), date('neededBy', 'Se necesita'),
      col('priority', 'Prioridad', { type: 'select', options: PRIORITY_OPTIONS.map((o) => ({ ...o, color: PRIORITY_COLOR[o.value] ?? TONES.slate })) }),
      status, money('estimatedTotal', 'Estimado'),
    ]
    case 'receipts': return [number('Folio'), col('orderNumber', 'Orden'), supplier, date('receivedAt', 'Recibida'), items(), status]
    default: return [number('Expediente', { subtitleFields: ['title'] }), supplier, date('createdAt', 'Abierto'), status, money('estimatedTotal', 'Estimado')]
  }
}

const documentaryColumns = (kind, status) => [
  col('reference', 'Referencia', { link: true, component: 'PurchaseReferenceCell', text: (row) => row.reference ?? row.number }),
  supplier, date('issueDate', 'Fecha'),
  col('related', 'Relacionados', { component: 'PurchaseRelatedCell', text: (row) => relatedText(kind, row) }),
  col('items', 'Activos', { component: 'PurchaseItemsCountCell', text: itemsCountText }),
  status,
]

// The section's config and views as this company sees them.
export function sectionConfig(section, { documentary = false, has = () => true } = {}) {
  const base = LIST_SECTIONS[section] ?? LIST_SECTIONS.orders
  const merged = documentary && DOCUMENTARY_SECTIONS[section] ? { ...base, ...DOCUMENTARY_SECTIONS[section] } : base
  return { ...merged, chips: visibleViews(merged.chips, has), defaultStatus: merged.defaultStatus ?? 'ALL' }
}

export function documentTableBlueprint(section, { documentary = false, canReadInvoices = true, has } = {}) {
  const key = LIST_SECTIONS[section] ? section : 'orders'
  const config = sectionConfig(key, { documentary, has })
  const { kind } = config
  const isDocumentary = documentary && Boolean(DOCUMENTARY_SECTIONS[key])
  const status = col('status', 'Estado', {
    type: 'select',
    options: Object.entries(STATUS[kind]).map(([value, meta]) => ({ value, label: meta.label, color: toneColor(meta.tone) })),
  })
  const number = (label, extra) => col('number', label, { link: true, ...extra })
  const columns = isDocumentary ? documentaryColumns(kind, status) : financialColumns(key, number, status, canReadInvoices)
  const dateField = { orders: 'issueDate', invoices: 'dueDate', requests: 'neededBy', receipts: 'receivedAt', cases: 'createdAt' }[kind]
  const amount = { requests: 'estimatedTotal', cases: 'estimatedTotal', orders: 'total', invoices: 'total' }[kind]
  return {
    key: `purchases.${key}.table${isDocumentary ? '.documentary' : ''}`,
    kind: 'TABLE',
    schema: {
      apiPath: `/purchases/${kind}`,
      primaryField: isDocumentary ? 'reference' : 'number',
      statusField: 'status',
      pagination: { defaultPageSize: 25 },
      searchable: true,
      searchPlaceholder: documentary && WITH_ITEMS.has(kind) ? 'Referencia, folio o activo; varios separados por coma'
        : WITH_ITEMS.has(kind) ? 'Folio, número de activo, serie o modelo; varios separados por coma'
          : 'Buscar por folio, título o referencia',
      defaultFilters: filtersForView(config.chips, config.defaultStatus),
      columns,
      ...(columns.includes(ALERT_COLUMN) ? { alerts: [{ field: 'overdue', equals: true, label: 'Vencida', tone: 'bad' }] } : {}),
      card: {
        icon: ICONS[kind],
        subtitleFields: [kind === 'requests' || kind === 'cases' ? 'title' : 'supplierName'],
        footer: { start: isDocumentary ? 'issueDate' : dateField, ...(!isDocumentary && amount ? { end: amount } : {}) },
      },
      emptyState: {
        icon: ICONS[kind],
        title: config.emptyTitle,
        message: config.emptyDescription,
        actionLabel: KINDS[kind]?.newLabel,
      },
    },
  }
}
