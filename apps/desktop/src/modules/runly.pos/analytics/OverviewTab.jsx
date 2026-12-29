import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import { Receipt, TrendingDown, TrendingUp } from 'lucide-react'
import { EmptyState, Skeleton } from '@runly/ui'
import { ChartTooltip, vizColor } from '../../runly.inventory/components/dashboard/dashboard-theme.jsx'
import { POS_CARD } from '../components/PosListPage.jsx'
import ChartCard from './ChartCard.jsx'
import { HoursChart } from './ReportChart.jsx'
import { RankChart, TrendChart } from './charts.jsx'
import { days, keyLabel, periodLabel } from './chart-data.js'
import { UNIT_LABELS, deltaPct, fmtInt, fmtMoney, fmtQuantities } from './analytics-format'

// lead: the few figures an owner reads first. No icons: they clipped on phones and added nothing.
function Kpi({ label, value, trend, lead, onOpen }) {
  const body = (
    <>
      <span className="block text-xs text-[hsl(var(--muted-foreground))] sm:text-sm">{label}</span>
      <span className={`block break-words font-bold tabular-nums ${lead ? 'mt-1 text-2xl sm:text-3xl' : 'text-base'}`}>{value}</span>
      {lead && trend != null ? (
        <span className={`mt-1 flex items-center gap-1 text-xs font-medium ${trend === 0 ? 'text-[hsl(var(--muted-foreground))]' : trend > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
          {trend === 0 ? 'Sin cambio' : <>{trend > 0 ? <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" /> : <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />}{Math.abs(trend)}%<span className="sr-only">{trend > 0 ? ' más' : ' menos'} que el periodo anterior</span></>}
        </span>
      ) : null}
    </>
  )
  const box = `rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] text-left ${lead ? 'p-4 sm:p-5' : 'px-4 py-3'}`
  return onOpen ? <button type="button" onClick={onOpen} className={`${box} transition-colors hover:bg-[hsl(var(--muted))]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]`} aria-label={`${label}: ver detalle`}>{body}</button> : <div className={box}>{body}</div>
}

function Breakdown({ title, period, rows, onPick }) {
  const max = Math.max(1, ...rows.map((r) => Number(r.netTotal)))
  return (
    <ChartCard title={title} period={period}>
      {!rows.length ? <EmptyState title="Sin datos en el periodo" description="Ajusta los filtros o el periodo." /> : (
        <ul className="space-y-2.5">{rows.slice(0, 8).map((r) => {
          const v = Number(r.netTotal)
          const body = (<><span className="flex items-center justify-between gap-2 text-sm"><span className="truncate">{r.label}</span><span className="shrink-0 tabular-nums text-[hsl(var(--muted-foreground))]">{fmtMoney(v)}</span></span>
            <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-[hsl(var(--muted))]"><span className="block h-full rounded-full bg-(--viz-1)" style={{ width: `${Math.max(2, (v / max) * 100)}%` }} /></span></>)
          return <li key={r.key}>{r.key === 'none' ? body : <button type="button" onClick={() => onPick(r)} title={`Ver solo ${r.label}`} className="block w-full rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]">{body}</button>}</li>
        })}</ul>
      )}
    </ChartCard>
  )
}

export default function OverviewTab({ data, loading, filters, onOpenReport, onFilter }) {
  if (loading && !data) return <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-28 rounded-2xl" />)}</div>
  const c = data.current, p = data.previous
  const period = periodLabel(filters)
  const gross = days(data.series, (s) => s.salesTotal, filters)
  const series = days(data.series, (s) => s.netTotal, filters).map((d, i) => ({ ...d, gross: gross[i].value }))
  const hasSales = c.transactions > 0 || Number(c.returns.total) > 0
  const trend = (k) => deltaPct(c[k], p[k])
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi lead label="Ventas netas" value={fmtMoney(c.netTotal)} trend={trend('netTotal')} onOpen={() => onOpenReport('ventas')} />
        <Kpi lead label="Transacciones" value={fmtInt(c.transactions)} trend={deltaPct(c.transactions, p.transactions)} onOpen={() => onOpenReport('transacciones')} />
        <Kpi lead label="Ticket promedio" value={c.avgTicket == null ? '-' : fmtMoney(c.avgTicket)} trend={deltaPct(c.avgTicket, p.avgTicket)} />
        {data.cost
          ? <Kpi lead label="Utilidad bruta" value={data.cost.grossProfit == null ? 'No disponible' : fmtMoney(data.cost.grossProfit)} onOpen={() => onOpenReport('rentabilidad')} />
          : <Kpi lead label="Ventas brutas" value={fmtMoney(c.salesTotal)} trend={trend('salesTotal')} onOpen={() => onOpenReport('ventas')} />}
      </div>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {data.cost ? <Kpi label="Ventas brutas" value={fmtMoney(c.salesTotal)} onOpen={() => onOpenReport('ventas')} /> : null}
        <Kpi label="Descuentos" value={fmtMoney(c.discounts)} />
        <Kpi label="Devoluciones" value={fmtMoney(c.returns.total)} onOpen={() => onOpenReport('devoluciones')} />
        <Kpi label="Cancelaciones" value={fmtMoney(c.cancellations.total)} onOpen={() => onOpenReport('cancelaciones')} />
        <Kpi label="Impuestos (netos)" value={fmtMoney(c.netTax)} />
        {data.cost ? (
          <>
            <Kpi label="Costo histórico" value={data.cost.cost == null ? 'No disponible' : fmtMoney(data.cost.cost)} onOpen={() => onOpenReport('rentabilidad')} />
            <Kpi label="Margen" value={data.cost.margin == null ? '-' : `${data.cost.margin}%`} onOpen={() => onOpenReport('rentabilidad')} />
            <Kpi label="Cobertura de costo" value={data.cost.coverage == null ? '-' : `${data.cost.coverage}%`} onOpen={() => onOpenReport('costos')} />
          </>
        ) : null}
      </div>
      {data.cost && data.cost.status !== 'COMPLETE' ? (
        <p className="text-xs text-[hsl(var(--muted-foreground))]" role="status">
          {data.cost.status === 'UNAVAILABLE' ? 'Ninguna venta del periodo tiene costo histórico; la utilidad no se calcula.' : 'Utilidad y margen consideran solo las ventas con costo histórico; las demás se excluyen, no se cuentan como costo cero.'}
        </p>
      ) : null}
      {!hasSales ? <EmptyState icon={Receipt} title="Sin ventas en el periodo" description="Cuando haya ventas confirmadas verás aquí su evolución, formas de pago y productos." /> : (
        <>
          <ChartCard title="Evolución de ventas" period={period} subtitle={`${keyLabel(data.previousPeriod.from)} a ${keyLabel(data.previousPeriod.to)} fueron ${fmtMoney(p.netTotal)} netas`} legend={[{ label: 'Netas', color: 'var(--viz-1)' }, { label: 'Brutas', color: 'var(--viz-2)' }]}>
            <TrendChart label="Ventas netas y brutas por día" data={series} series={[{ key: 'gross', name: 'Brutas', color: 'var(--viz-2)' }, { key: 'value', name: 'Netas', color: 'var(--viz-1)' }]} />
          </ChartCard>
          <HoursChart filters={filters} period={period} />
          <div className="grid gap-4 lg:grid-cols-2">
            <ChartCard title="Formas de pago" period={period} subtitle="cobros menos devoluciones">
              {data.payments.length ? (
                <div className="grid items-center gap-4 sm:grid-cols-[10rem_1fr]">
                  <div className="h-40" role="img" aria-label="Distribución por forma de pago">
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 1, height: 1 }}>
                      <PieChart><Pie data={data.payments.map((x) => ({ name: x.name, value: Math.max(0, Number(x.net)) }))} dataKey="value" innerRadius={42} outerRadius={68} stroke="hsl(var(--card))" strokeWidth={2} isAnimationActive={false}>
                        {data.payments.map((x, i) => <Cell key={x.id} fill={vizColor(i)} />)}</Pie><Tooltip content={<ChartTooltip formatter={fmtMoney} />} /></PieChart>
                    </ResponsiveContainer>
                  </div>
                  <ul className="space-y-1.5 text-sm">{data.payments.map((x, i) => (
                    <li key={x.id}><button type="button" onClick={() => onFilter({ paymentMethodId: x.id })} title={`Ver solo ${x.name}`} className="flex w-full items-center justify-between gap-2 rounded-sm text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]">
                      <span className="flex min-w-0 items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: vizColor(i) }} /><span className="truncate">{x.name}</span></span>
                      <span className="tabular-nums">{fmtMoney(x.net)}</span></button></li>))}</ul>
                </div>
              ) : <EmptyState title="Sin cobros" description="No hay cobros en el periodo." />}
            </ChartCard>
            <ChartCard title="Productos más vendidos" period={period} subtitle="venta neta con impuestos">
              {data.topProducts.length ? <RankChart label="Productos más vendidos" name="Ventas netas" data={data.topProducts.slice(0, 8).map((x) => ({ key: x.key, label: x.label, value: Number(x.netTotal) }))} />
                : <EmptyState title="Sin productos" description="No hay productos vendidos en el periodo." />}
            </ChartCard>
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <Breakdown title="Categorías" period={period} rows={data.categories} onPick={(r) => onFilter({ categoryId: r.key })} />
            <Breakdown title="Sucursales" period={period} rows={data.outlets} onPick={(r) => onFilter({ outletId: r.key })} />
            <Breakdown title="Cajas" period={period} rows={data.terminals} onPick={(r) => onFilter({ terminalId: r.key })} />
          </div>
          <section className={`p-4 sm:p-5 ${POS_CARD}`}>
            <h2 className="text-base font-semibold">Cantidades vendidas</h2>
            <p className="mb-4 text-sm text-[hsl(var(--muted-foreground))]">Cada unidad por separado: piezas, kilos y litros no se suman entre sí.</p>
            <dl className="flex flex-wrap gap-x-10 gap-y-3 text-sm">{data.quantities.map((u) => (
              <div key={u.unit}><dt className="sr-only">{UNIT_LABELS[u.unit] ?? u.unit}</dt>
                <dd className="text-lg font-semibold tabular-nums">{fmtQuantities({ [u.unit]: u.net })}</dd><dd className="text-[hsl(var(--muted-foreground))]">{Number(u.sold)} vendidas, {Number(u.returned)} devueltas</dd></div>))}</dl>
          </section>
        </>
      )}
    </div>
  )
}
