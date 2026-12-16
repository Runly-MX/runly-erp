import { useEffect, useState } from 'react'
import { Badge, SegmentedControl } from '@runly/ui'
import CostsTab from './CostsTab'
import ReportTable from './ReportTable'
import TransactionDialog from './TransactionDialog'
import { useAnalytics } from './useAnalytics'
import { fmtDate, fmtMoney, fmtQuantities } from './analytics-format'

const R = { align: 'right' }
const money = (key, label) => ({ key, label, ...R, render: (r) => fmtMoney(r[key]) })
const GROUPS = [
  ['day', 'Día'], ['week', 'Semana'], ['month', 'Mes'], ['hour', 'Hora'], ['product', 'Producto'], ['category', 'Categoría'], ['brand', 'Marca'],
  ['outlet', 'Sucursal'], ['terminal', 'Terminal'], ['operator', 'Operador'], ['payment', 'Forma de pago'], ['channel', 'Origen'],
]
const CHANNELS = { 'IN_STORE/ONLINE': 'Mostrador', 'IN_STORE/EDGE': 'Mostrador (Edge)', 'IN_STORE/DEVICE': 'Mostrador (sin conexion)' }
const nested = (k, f) => ({ render: (r) => fmtMoney(r[k][f]) })

const salesCols = (group) => (group === 'payment' ? [
  { key: 'label', label: 'Forma de pago' }, money('collected', 'Cobrado'), money('refunded', 'Devuelto'), money('net', 'Neto'),
] : [
  { key: 'label', label: GROUPS.find((g) => g[0] === group)?.[1] ?? '', render: (r) => (group === 'channel' ? CHANNELS[r.key] ?? r.key : group === 'hour' ? `${r.key}:00` : r.label) },
  { key: 'transactions', label: 'Trans.', ...R }, { key: 'quantities', label: 'Cantidades', render: (r) => fmtQuantities(r.quantities) },
  money('grossSales', 'Brutas'), money('discounts', 'Descuentos'), { key: 'ret', label: 'Devoluciones', ...R, ...nested('returns', 'total') },
  { key: 'can', label: 'Cancelaciones', ...R, ...nested('cancellations', 'total') }, money('tax', 'Impuestos'), money('netTotal', 'Netas (c/imp.)'),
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
const costCell = (key, fmt) => ({ key, ...R, render: (r) => (r.cost?.[key] == null ? '-' : fmt(r.cost[key])) })
const STATUS = { COMPLETE: <Badge variant="secondary">Completo</Badge>, PARTIAL: <Badge variant="outline">Costo parcial</Badge>, UNAVAILABLE: <Badge variant="outline">Sin costo</Badge> }
const invCols = (valued) => [
  { key: 'name', label: 'Producto' }, { key: 'sku', label: 'SKU', render: (r) => r.sku ?? '-' }, { key: 'brand', label: 'Marca', render: (r) => r.brand ?? '-' }, { key: 'category', label: 'Categoría', render: (r) => r.category ?? '-' },
  { key: 'stock', label: 'Existencia actual', ...R }, { key: 'minStock', label: 'Mínimo', ...R, render: (r) => r.minStock ?? '-' }, { key: 'delegated', label: 'Delegado (incluido)', ...R }, { key: 'availableCentral', label: 'Disponible central', ...R },
  { key: 'soldInPeriod', label: 'Vendido en el periodo', ...R },
  { key: 'flags', label: 'Estado', render: (r) => (r.low ? <Badge variant="destructive">Stock bajo</Badge> : r.noSales ? <Badge variant="secondary">Sin ventas</Badge> : r.lowRotation ? <Badge variant="outline">Baja rotación</Badge> : 'Normal') },
  ...(valued ? [{ key: 'unitCost', label: 'Costo actual', ...R, render: (r) => (r.unitCost == null ? 'Sin costo' : fmtMoney(r.unitCost)) }, { key: 'value', label: 'Valor', ...R, render: (r) => (r.value == null ? '-' : fmtMoney(r.value)) }] : []),
]
const WASTE_CODES = { EXPIRED: 'Caducidad', DAMAGED: 'Daño o rotura', THEFT: 'Robo o extravío', INTERNAL_USE: 'Consumo interno', OTHER: 'Otro' }
const wasteCols = (valued) => [
  { key: 'at', label: 'Fecha', render: (r) => fmtDate(r.at) }, { key: 'outlet', label: 'Sucursal' }, { key: 'product', label: 'Producto' }, { key: 'brand', label: 'Marca', render: (r) => r.brand ?? '-' },
  { key: 'quantity', label: 'Cantidad', ...R, render: (r) => `${Number(r.quantity)} ${r.unit === 'PIECE' ? 'pz' : r.unit.toLowerCase()}` }, { key: 'code', label: 'Motivo', render: (r) => WASTE_CODES[r.code] ?? r.code },
  { key: 'note', label: 'Nota', render: (r) => r.note ?? '-' }, { key: 'by', label: 'Registró', render: (r) => r.by ?? '-' },
  ...(valued ? [{ key: 'unitCost', label: 'Costo', ...R, render: (r) => (r.unitCost == null ? 'Sin costo' : fmtMoney(r.unitCost)) }, { key: 'value', label: 'Valor', ...R, render: (r) => (r.value == null ? '-' : fmtMoney(r.value)) }] : []),
]
const profitCols = [
  { key: 'label', label: 'Elemento' }, money('netSales', 'Ingreso neto (sin imp.)'),
  { ...costCell('cost', fmtMoney), label: 'Costo histórico' }, { ...costCell('grossProfit', fmtMoney), label: 'Utilidad bruta' },
  { ...costCell('margin', (v) => `${v}%`), label: 'Margen' }, { ...costCell('coverage', (v) => `${v}%`), label: 'Cobertura' },
  { key: 'costStatus', label: 'Información', render: (r) => STATUS[r.cost?.status] ?? '-' },
]

const REPORTS = {
  ventas: { call: 'sales', empty: 'No hay ventas para los filtros elegidos.' },
  transacciones: { call: 'transactions', search: true },
  devoluciones: { call: 'returns' }, cancelaciones: { call: 'cancellations' }, caja: { call: 'cash' }, inventario: { call: 'inventory', search: true }, rentabilidad: { call: 'profitability' }, mermas: { call: 'waste', empty: 'No hay mermas registradas en el periodo.' }, costos: { call: 'costs' },
}

export default function ReportsTab({ report, filters }) {
  if (report === 'costos') return <CostsTab />
  return <ReportsBody report={report} filters={filters} />
}

function ReportsBody({ report, filters }) {
  const spec = REPORTS[report]
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [search, setSearch] = useState('')
  const [text, setText] = useState('')
  const [group, setGroup] = useState('day')
  const [sort, setSort] = useState({ key: 'paidAt', dir: 'desc' })
  const [open, setOpen] = useState(null)
  const [invFilter, setInvFilter] = useState('all')
  useEffect(() => { const t = setTimeout(() => { setSearch(text.trim()); setPage(1) }, 300); return () => clearTimeout(t) }, [text])
  useEffect(() => setPage(1), [report, group, filters])
  const q = useAnalytics(spec.call, { ...filters, page, pageSize, ...(spec.search ? { search } : {}), ...(report === 'inventario' && invFilter !== 'all' ? { [invFilter]: 'true' } : {}), ...(report === 'ventas' || report === 'rentabilidad' ? { group: report === 'ventas' ? group : (['product', 'category', 'brand', 'outlet'].includes(group) ? group : 'product') } : {}), ...(report === 'transacciones' ? { sort: sort.key, dir: sort.dir } : {}) })
  const data = q.data
  const columns = { ventas: salesCols(group), transacciones: txCols, devoluciones: docCols(false), cancelaciones: docCols(true), caja: cashCols, inventario: invCols(Boolean(data?.valuation)), mermas: wasteCols(Boolean(data?.totals)), rentabilidad: profitCols }[report]
  return (
    <div className="flex flex-col gap-3">
      {report === 'ventas' || report === 'rentabilidad' ? (
        <SegmentedControl ariaLabel="Agrupar por" value={group} onChange={setGroup} size="sm" options={(report === 'ventas' ? GROUPS : GROUPS.filter((g) => ['product', 'category', 'brand', 'outlet'].includes(g[0]))).map(([value, label]) => ({ value, label }))} />
      ) : null}
      {report === 'inventario' ? (
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl ariaLabel="Filtro de inventario" size="sm" value={invFilter} onChange={(v) => { setInvFilter(v); setPage(1) }}
            options={[{ value: 'all', label: 'Todos' }, { value: 'lowOnly', label: 'Stock bajo' }, { value: 'lowRotationOnly', label: 'Baja rotación' }, { value: 'noSalesOnly', label: 'Sin ventas' }]} />
          {data?.valuation ? <p className="text-sm text-[hsl(var(--muted-foreground))]">Valor actual del inventario: <strong className="text-[hsl(var(--foreground))]">{fmtMoney(data.valuation.totalValue)}</strong>{data.valuation.productsWithoutCost ? ` · ${data.valuation.productsWithoutCost} productos con existencia y sin costo no se valoran` : ''}</p> : null}
        </div>
      ) : null}
      {report === 'mermas' && data?.totals ? <p className="text-sm text-[hsl(var(--muted-foreground))]">Valor de las mermas del periodo: <strong className="text-[hsl(var(--foreground))]">{fmtMoney(data.totals.value)}</strong>{data.totals.movementsWithoutCost ? ` · ${data.totals.movementsWithoutCost} sin costo no se valoran` : ''}</p> : null}
      <ReportTable columns={columns} rows={data?.rows} total={data?.total ?? 0} page={page} pageSize={pageSize} onPage={setPage} onPageSize={(n) => { setPageSize(n); setPage(1) }}
        loading={q.isLoading || q.isFetching && !data} error={q.error} onRetry={q.refetch} search={spec.search ? text : undefined} onSearch={spec.search ? setText : undefined}
        sort={sort.key} dir={sort.dir} onSort={report === 'transacciones' ? (key) => setSort((s) => ({ key, dir: s.key === key && s.dir === 'desc' ? 'asc' : 'desc' })) : undefined}
        onRow={report === 'transacciones' ? (r) => setOpen(r.id) : undefined} empty={spec.empty ? { description: spec.empty } : undefined}
        footerNote={data?.note} />
      <TransactionDialog id={open} onClose={() => setOpen(null)} />
    </div>
  )
}
