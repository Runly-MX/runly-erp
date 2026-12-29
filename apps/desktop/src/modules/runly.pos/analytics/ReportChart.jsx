import { Skeleton } from '@runly/ui'
import ChartCard from './ChartCard.jsx'
import { ColumnChart, RankChart, TrendChart } from './charts.jsx'
import { PAGE, TIME_GROUPS, TOP, dayOrWeek, days, hasValues, hours, periodLabel, points, rank, sumBy } from './chart-data.js'
import { useAnalytics } from './useAnalytics'
import { fmtDate } from './analytics-format'

const FIRST = { page: 1, pageSize: PAGE }
const LAST_SHIFTS = 30

// The chart above each report. It reads its own figures (the table below is paged) with the same filters.
export default function ReportChart({ report, ...props }) {
  const Chart = { ventas: SalesChart, transacciones: HoursChart, devoluciones: RefundsChart, cancelaciones: RefundsChart, caja: CashChart, inventario: StockChart, mermas: WasteChart, rentabilidad: ProfitChart }[report]
  return Chart ? <Chart key={report} report={report} period={periodLabel(props.filters)} {...props} /> : null
}

// Nothing to draw: the table already says there are no results.
const Shown = ({ query, data, children }) => (query.isLoading ? <Skeleton className="h-72 w-full rounded-lg" /> : query.error || !hasValues(data) ? null : children)

function SalesChart({ group: chosen, groupLabel, filters, period, labelOf }) {
  const group = chosen === 'day' ? dayOrWeek(filters) : chosen
  const q = useAnalytics('sales', { ...filters, group, ...FIRST })
  const value = (r) => (group === 'payment' ? r.net : r.netTotal)
  const time = TIME_GROUPS.includes(group)
  // While another grouping loads, the previous rows stay on screen: they are not of this group yet.
  const rows = q.data?.group === group ? q.data.rows : []
  const data = group === 'day' ? days(rows, value, filters) : group === 'hour' ? hours(rows, value) : time ? points(rows, value) : rank(rows, value, labelOf)
  const title = `Ventas netas por ${group === chosen ? groupLabel.toLowerCase() : 'semana'}`
  return (
    <Shown query={{ isLoading: q.isLoading || q.data?.group !== group, error: q.error }} data={data}>
      <ChartCard title={title} period={period} subtitle={!time && q.data?.total > TOP ? `los ${TOP} mayores de ${q.data.total}` : null}>
        {!time ? <RankChart label={title} data={data} name="Ventas netas" /> : group === 'hour' ? <ColumnChart label={title} data={data} name="Ventas netas" /> : <TrendChart label={title} data={data} series={[{ key: 'value', name: 'Ventas netas', color: 'var(--viz-1)' }]} />}
      </ChartCard>
    </Shown>
  )
}

export function HoursChart({ filters, period }) {
  const q = useAnalytics('sales', { ...filters, group: 'hour', ...FIRST })
  const data = hours(q.data?.rows, (r) => r.transactions)
  return <Shown query={q} data={data}><ChartCard title="Ventas por hora del día" period={period} subtitle="número de ventas"><ColumnChart label="Número de ventas por hora del día" data={data} name="Ventas" money={false} /></ChartCard></Shown>
}

function RefundsChart({ report, filters, period }) {
  const group = dayOrWeek(filters)
  const q = useAnalytics('sales', { ...filters, group, ...FIRST })
  const [field, name] = report === 'devoluciones' ? ['returns', 'Devuelto'] : ['cancellations', 'Cancelado']
  const value = (r) => r[field].total
  const data = group === 'day' ? days(q.data?.rows, value, filters) : points(q.data?.rows, value)
  const title = `${name} por ${group === 'day' ? 'día' : 'semana'}`
  return <Shown query={q} data={data}><ChartCard title={title} period={period}><ColumnChart label={title} data={data} name={name} /></ChartCard></Shown>
}

function CashChart({ filters, period }) {
  const q = useAnalytics('cash', { ...filters, ...FIRST })
  const closed = (q.data?.rows ?? []).filter((r) => r.difference != null)
  const data = closed.slice(0, LAST_SHIFTS).reverse().map((r) => ({ key: r.id, label: fmtDate(r.closedAt).split(',')[0], value: Number(r.difference) }))
  return (
    <Shown query={q} data={data}>
      <ChartCard title="Diferencias al cerrar caja" period={period} subtitle={closed.length > LAST_SHIFTS ? `los últimos ${LAST_SHIFTS} cortes` : 'contado menos esperado'} legend={[{ label: 'Sobró', color: 'var(--viz-1)' }, { label: 'Faltó', color: 'var(--viz-2)' }]}>
        <ColumnChart label="Diferencia de cada corte de caja" data={data} name="Diferencia" signed />
      </ChartCard>
    </Shown>
  )
}

const COUNT = { page: 1, pageSize: 1 }
function StockChart({ filters }) {
  const all = useAnalytics('inventory', { ...filters, ...COUNT })
  const low = useAnalytics('inventory', { ...filters, ...COUNT, lowOnly: 'true' })
  const slow = useAnalytics('inventory', { ...filters, ...COUNT, lowRotationOnly: 'true' })
  const none = useAnalytics('inventory', { ...filters, ...COUNT, noSalesOnly: 'true' })
  const queries = [all, low, slow, none]
  const data = [['Todos', all], ['Stock bajo', low], ['Baja rotación', slow], ['Sin ventas', none]].map(([label, q]) => ({ key: label, label, value: q.data?.total ?? 0 }))
  return (
    <Shown query={{ isLoading: queries.some((q) => q.isLoading), error: queries.find((q) => q.error)?.error }} data={data}>
      <ChartCard title="Productos por estado" period="Existencias de hoy" subtitle="un producto puede estar en más de un estado"><RankChart label="Productos por estado de existencia" data={data} name="Productos" money={false} /></ChartCard>
    </Shown>
  )
}

function WasteChart({ filters, period, codes }) {
  const q = useAnalytics('waste', { ...filters, ...FIRST })
  const valued = Boolean(q.data?.totals)
  const data = sumBy(q.data?.rows, (r) => codes[r.code] ?? r.code, (r) => (valued ? Number(r.value ?? 0) : 1))
  const title = valued ? 'Valor de las mermas por motivo' : 'Mermas por motivo'
  return <Shown query={q} data={data}><ChartCard title={title} period={period} subtitle={q.data?.total > PAGE ? `las últimas ${PAGE} de ${q.data.total}` : null}><RankChart label={title} data={data} name={valued ? 'Valor' : 'Mermas'} money={valued} /></ChartCard></Shown>
}

function ProfitChart({ group, filters, period }) {
  const q = useAnalytics('profitability', { ...filters, group, ...FIRST })
  const data = rank(q.data?.rows, (r) => r.cost?.grossProfit)
  return <Shown query={q} data={data}><ChartCard title="Utilidad bruta" period={period} subtitle={q.data?.total > TOP ? `los ${TOP} mayores` : 'solo ventas con costo conocido'}><RankChart label="Utilidad bruta" data={data} name="Utilidad bruta" /></ChartCard></Shown>
}
