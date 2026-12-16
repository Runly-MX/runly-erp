import { useEffect, useState } from 'react'
import { Badge, SegmentedControl } from '@runly/ui'
import ReportTable from './ReportTable'
import TransactionDialog from './TransactionDialog'
import { useAnalytics } from './useAnalytics'
import { fmtDate, fmtMoney, fmtQuantities } from './analytics-format'

const R = { align: 'right' }
const money = (key, label) => ({ key, label, ...R, render: (r) => fmtMoney(r[key]) })
const GROUPS = [
  ['day', 'Día'], ['week', 'Semana'], ['month', 'Mes'], ['hour', 'Hora'], ['product', 'Producto'], ['category', 'Categoría'],
  ['outlet', 'Sucursal'], ['terminal', 'Terminal'], ['operator', 'Operador'], ['payment', 'Forma de pago'], ['channel', 'Origen'],
]
const CHANNELS = { 'IN_STORE/ONLINE': 'Mostrador', 'IN_STORE/EDGE': 'Mostrador (Edge)', 'IN_STORE/DEVICE': 'Mostrador (sin conexion)' }
const nested = (k, f) => ({ render: (r) => fmtMoney(r[k][f]) })

const salesCols = (group) => (group === 'payment' ? [
  { key: 'label', label: 'Forma de pago' }, money('collected', 'Cobrado'), money('refunded', 'Devuelto'), money('net', 'Neto'),
] : [
  { key: 'label', label: GROUPS.find((g) => g[0] === group)?.[1] ?? '', render: (r) => (group === 'channel' ? CHANNELS[r.key] ?? r.key : group === 'hour' ? `${r.key}:00` : r.label) },
  { key: 'transactions', label: 'Trans.', ...R }, { key: 'quantities', label: 'Cantidades', render: (r) => fmtQuantities(r.quantities) },
  money('grossSales', 'Brutas'), money('discounts', 'Descuentos'), { key: 'ret', label: 'Devoluciónes', ...R, ...nested('returns', 'total') },
  { key: 'can', label: 'Cancelaciónes', ...R, ...nested('cancellations', 'total') }, money('tax', 'Impuestos'), money('netTotal', 'Netas (c/imp.)'),
])

const txCols = [
  { key: 'number', label: 'No.', sort: true, render: (r) => `#${r.orderNumber}` }, { key: 'folio', label: 'Folio', render: (r) => r.folio ?? '-' },
  { key: 'paidAt', label: 'Fecha', sort: true, render: (r) => fmtDate(r.paidAt) }, { key: 'outlet', label: 'Sucursal' }, { key: 'terminal', label: 'Terminal' }, { key: 'operator', label: 'Operador' },
  money('discount', 'Desc.'), money('tax', 'Imp.'), { key: 'total', label: 'Total', sort: true, ...R, render: (r) => fmtMoney(r.total) },
  money('returned', 'Devuelto'),
  { key: 'status', label: 'Estado', render: (r) => (r.status === 'CANCELLED' ? <Badge variant="destructive">Cancelada</Badge> : r.status === 'REFUNDED' ? <Badge variant="secondary">Devuelta</Badge> : <Badge variant="outline">Confirmada</Badge>) },
]
const docCols = (cancel) => [
  { key: 'createdAt', label: 'Fecha', render: (r) => fmtDate(r.createdAt) }, { key: 'folio', label: 'Folio', render: (r) => r.folio ?? '-' },
  { key: 'sale', label: 'Venta original', render: (r) => `${r.saleFolio ?? `#${r.orderNumber}`} · ${fmtDate(r.saleAt)}` },
  { key: 'outlet', label: 'Sucursal' }, { key: 'terminal', label: 'Terminal' }, { key: 'documentOperator', label: 'Registro' },
  { key: 'reason', label: 'Motivo' }, { key: 'quantities', label: 'Cantidades', render: (r) => fmtQuantities(r.quantities) },
  ...(cancel ? [] : [{ key: 'coverage', label: 'Alcance', render: (r) => (r.coverage === 'TOTAL' ? 'Total' : 'Parcial') }]),
  money('tax', 'Imp.'), money('amount', cancel ? 'Cancelado' : 'Devuelto'),
]
const cashCols = [
  { key: 'openedAt', label: 'Apertura', render: (r) => fmtDate(r.openedAt) }, { key: 'closedAt', label: 'Cierre', render: (r) => fmtDate(r.closedAt) },
  { key: 'terminal', label: 'Terminal', render: (r) => `${r.outlet} · ${r.terminal}` }, { key: 'openedBy', label: 'Abrio' },
  money('opening', 'Apertura $'), money('cashSales', 'Cobros efectivo'), money('cashIn', 'Entradas'), money('cashOut', 'Retiros'), money('refundOut', 'Dev. efectivo'),
  money('expected', 'Esperado'), { key: 'counted', label: 'Contado', ...R, render: (r) => (r.counted == null ? '-' : fmtMoney(r.counted)) },
  { key: 'difference', label: 'Diferencia', ...R, render: (r) => (r.difference == null ? '-' : fmtMoney(r.difference)) },
  { key: 'status', label: 'Estado', render: (r) => (r.status === 'OPEN' ? <Badge variant="default">Abierta</Badge> : r.consistent ? <Badge variant="secondary">Cerrada</Badge> : <Badge variant="destructive">Revisar</Badge>) },
]
const invCols = [
  { key: 'name', label: 'Producto' }, { key: 'sku', label: 'SKU', render: (r) => r.sku ?? '-' }, { key: 'category', label: 'Categoría', render: (r) => r.category ?? '-' },
  { key: 'stock', label: 'Existencia actual', ...R }, { key: 'delegated', label: 'Delegado (incluido)', ...R }, { key: 'availableCentral', label: 'Disponible central', ...R },
  { key: 'soldInPeriod', label: 'Vendido en el periodo', ...R }, { key: 'noSales', label: 'Rotación', render: (r) => (r.noSales ? <Badge variant="secondary">Sin ventas</Badge> : 'Con ventas') },
]
const profitCols = [
  { key: 'label', label: 'Elemento' }, money('netSales', 'Ingreso neto (sin imp.)'),
  { key: 'cost', label: 'Costo historico', ...R, render: () => 'No disponible' }, { key: 'grossProfit', label: 'Utilidad bruta', ...R, render: () => '-' },
  { key: 'margin', label: 'Margen', ...R, render: () => '-' }, { key: 'costStatus', label: 'Información', render: () => <Badge variant="secondary">Costo incompleto</Badge> },
]

const REPORTS = {
  ventas: { call: 'sales', empty: 'No hay ventas para los filtros elegidos.' },
  transacciones: { call: 'transactions', search: true },
  devoluciónes: { call: 'returns' }, cancelaciónes: { call: 'cancellations' }, caja: { call: 'cash' }, inventario: { call: 'inventory', search: true }, rentabilidad: { call: 'profitability' },
}

export default function ReportsTab({ report, filters }) {
  const spec = REPORTS[report]
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [search, setSearch] = useState('')
  const [text, setText] = useState('')
  const [group, setGroup] = useState('day')
  const [sort, setSort] = useState({ key: 'paidAt', dir: 'desc' })
  const [open, setOpen] = useState(null)
  useEffect(() => { const t = setTimeout(() => { setSearch(text.trim()); setPage(1) }, 300); return () => clearTimeout(t) }, [text])
  useEffect(() => setPage(1), [report, group, filters])
  const q = useAnalytics(spec.call, { ...filters, page, pageSize, ...(spec.search ? { search } : {}), ...(report === 'ventas' || report === 'rentabilidad' ? { group: report === 'ventas' ? group : (['product', 'category', 'outlet'].includes(group) ? group : 'product') } : {}), ...(report === 'transacciones' ? { sort: sort.key, dir: sort.dir } : {}) })
  const columns = { ventas: salesCols(group), transacciones: txCols, devoluciónes: docCols(false), cancelaciónes: docCols(true), caja: cashCols, inventario: invCols, rentabilidad: profitCols }[report]
  const data = q.data
  return (
    <div className="flex flex-col gap-3">
      {report === 'ventas' || report === 'rentabilidad' ? (
        <SegmentedControl ariaLabel="Agrupar por" value={group} onChange={setGroup} size="sm" options={(report === 'ventas' ? GROUPS : GROUPS.filter((g) => ['product', 'category', 'outlet'].includes(g[0]))).map(([value, label]) => ({ value, label }))} />
      ) : null}
      <ReportTable columns={columns} rows={data?.rows} total={data?.total ?? 0} page={page} pageSize={pageSize} onPage={setPage} onPageSize={(n) => { setPageSize(n); setPage(1) }}
        loading={q.isLoading || q.isFetching && !data} error={q.error} onRetry={q.refetch} search={spec.search ? text : undefined} onSearch={spec.search ? setText : undefined}
        sort={sort.key} dir={sort.dir} onSort={report === 'transacciones' ? (key) => setSort((s) => ({ key, dir: s.key === key && s.dir === 'desc' ? 'asc' : 'desc' })) : undefined}
        onRow={report === 'transacciones' ? (r) => setOpen(r.id) : undefined} empty={spec.empty ? { description: spec.empty } : undefined}
        footerNote={data?.note} />
      <TransactionDialog id={open} onClose={() => setOpen(null)} />
    </div>
  )
}
