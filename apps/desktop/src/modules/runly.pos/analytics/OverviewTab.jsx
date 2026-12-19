import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Banknote, Coins, Percent, Receipt, RotateCcw, ShoppingBag, Store, Tag, TrendingUp, Ban, CreditCard, Boxes, Monitor } from 'lucide-react'
import { EmptyState, Skeleton, StatCard } from '@runly/ui'
import { ChartTooltip, Panel, vizColor } from '../../runly.inventory/components/dashboard/dashboard-theme.jsx'
import { UNIT_LABELS, deltaPct, fmtCompact, fmtInt, fmtMoney, fmtQuantities } from './analytics-format'

const axis = { fontSize: 11, fill: 'hsl(var(--muted-foreground))' }
const DAY = new Intl.DateTimeFormat('es-MX', { day: '2-digit', month: 'short', timeZone: 'UTC' })
const dayLabel = (k) => (/^\d{4}-\d{2}-\d{2}$/.test(k) ? DAY.format(new Date(`${k}T00:00:00Z`)) : k)

function Kpi({ onOpen, ...props }) {
  const card = <StatCard {...props} className="h-full text-left" />
  return onOpen ? <button type="button" onClick={onOpen} className="block rounded-2xl text-left transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]" aria-label={`${props.label}: ver detalle`}>{card}</button> : card
}

function Breakdown({ title, icon, rows, labelOf, onPick }) {
  const max = Math.max(1, ...rows.map((r) => Number(r.netTotal ?? r.net)))
  return (
    <Panel title={title} icon={icon}>
      {!rows.length ? <EmptyState title="Sin datos en el periodo" description="Ajusta los filtros o el periodo." /> : (
        <ul className="space-y-2.5">{rows.slice(0, 8).map((r, i) => {
          const v = Number(r.netTotal ?? r.net)
          const body = (<><div className="flex items-center justify-between gap-2 text-sm"><span className="truncate">{labelOf(r)}</span><span className="shrink-0 tabular-nums text-[hsl(var(--muted-foreground))]">{fmtMoney(v)}</span></div>
            <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-[hsl(var(--muted))]"><span className="block h-full rounded-full" style={{ width: `${Math.max(2, (v / max) * 100)}%`, backgroundColor: vizColor(i) }} /></span></>)
          return <li key={r.key ?? r.id}>{onPick ? <button type="button" onClick={() => onPick(r)} className="block w-full text-left">{body}</button> : body}</li>
        })}</ul>
      )}
    </Panel>
  )
}

export default function OverviewTab({ data, loading, onOpenReport, onFilter, canCosts }) {
  if (loading && !data) return <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-28 rounded-2xl" />)}</div>
  const c = data.current, p = data.previous
  const series = data.series.map((s) => ({ ...s, label: dayLabel(s.key), neto: Number(s.netTotal), bruta: Number(s.salesTotal) }))
  const hasSales = c.transactions > 0 || Number(c.returns.total) > 0
  const trend = (k) => deltaPct(c[k], p[k])
  return (
    <div className="flex flex-col gap-4">
      {/* Two per row on phones (smaller figures there): the four priority figures fit the first screen. */}
      <div className="grid grid-cols-2 gap-3 max-sm:[&_.text-3xl]:text-xl sm:gap-4 xl:grid-cols-4">
        <Kpi label="Ventas netas" value={fmtMoney(c.netTotal)} icon={Banknote} trend={trend('netTotal')} onOpen={() => onOpenReport('ventas')} />
        <Kpi label="Ventas brutas" value={fmtMoney(c.salesTotal)} icon={TrendingUp} trend={trend('salesTotal')} onOpen={() => onOpenReport('ventas')} />
        <Kpi label="Transacciones" value={fmtInt(c.transactions)} icon={Receipt} trend={deltaPct(c.transactions, p.transactions)} onOpen={() => onOpenReport('transacciones')} />
        <Kpi label="Ticket promedio" value={c.avgTicket == null ? '-' : fmtMoney(c.avgTicket)} icon={ShoppingBag} trend={deltaPct(c.avgTicket, p.avgTicket)} />
        <Kpi label="Descuentos" value={fmtMoney(c.discounts)} icon={Tag} trend={trend('discounts')} />
        <Kpi label="Devoluciones" value={fmtMoney(c.returns.total)} icon={RotateCcw} onOpen={() => onOpenReport('devoluciones')} />
        <Kpi label="Cancelaciones" value={fmtMoney(c.cancellations.total)} icon={Ban} onOpen={() => onOpenReport('cancelaciones')} />
        <Kpi label="Impuestos (netos)" value={fmtMoney(c.netTax)} icon={Percent} />
      </div>
      {data.cost ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Kpi label="Costo histórico" value={data.cost.cost == null ? 'No disponible' : fmtMoney(data.cost.cost)} icon={Coins} onOpen={() => onOpenReport('rentabilidad')} />
          <Kpi label="Utilidad bruta" value={data.cost.grossProfit == null ? 'No disponible' : fmtMoney(data.cost.grossProfit)} icon={TrendingUp} onOpen={() => onOpenReport('rentabilidad')} />
          <Kpi label="Margen" value={data.cost.margin == null ? '-' : `${data.cost.margin}%`} icon={Percent} onOpen={() => onOpenReport('rentabilidad')} />
          <Kpi label="Cobertura de costo" value={data.cost.coverage == null ? '-' : `${data.cost.coverage}%`} icon={Tag} onOpen={() => onOpenReport('costos')} />
          {data.cost.status !== 'COMPLETE' ? (
            <p className="text-xs text-[hsl(var(--muted-foreground))] sm:col-span-2 xl:col-span-4" role="status">
              {data.cost.status === 'UNAVAILABLE' ? 'Ninguna venta del periodo tiene costo histórico; la utilidad no se calcula.' : 'Utilidad y margen consideran solo las ventas con costo histórico; las demás se excluyen, no se cuentan como costo cero.'}
            </p>
          ) : null}
        </div>
      ) : null}
      {!hasSales ? <EmptyState icon={Receipt} title="Sin ventas en el periodo" description="Cuando haya ventas confirmadas veras aqui su evolucion, formas de pago y productos." /> : (
        <>
          <Panel title="Evolución de ventas" subtitle={`Comparado con ${data.previousPeriod.from} a ${data.previousPeriod.to}: ${fmtMoney(p.netTotal)} netas`} icon={TrendingUp} tone="#0ea5e9">
            <div className="h-64 min-w-0" role="img" aria-label="Ventas brutas y netas por día">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 1, height: 1 }}>
                <AreaChart data={series} margin={{ top: 8, right: 4, bottom: 0, left: -8 }}>
                  <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axis} interval="preserveStartEnd" />
                  <YAxis tickLine={false} axisLine={false} width={52} tick={axis} tickFormatter={fmtCompact} />
                  <Tooltip content={<ChartTooltip formatter={(v) => fmtMoney(v)} />} />
                  <Area dataKey="bruta" name="Brutas" stroke="var(--viz-2)" fill="var(--viz-2)" fillOpacity={0.12} strokeWidth={2} />
                  <Area dataKey="neto" name="Netas" stroke="var(--viz-1)" fill="var(--viz-1)" fillOpacity={0.25} strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Panel>
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Formas de pago" subtitle="Cobros menos devoluciones" icon={CreditCard} tone="#10b981">
              {data.payments.length ? (
                <div className="grid items-center gap-4 sm:grid-cols-[10rem_1fr]">
                  <div className="h-40" role="img" aria-label="Distribucion por forma de pago">
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 1, height: 1 }}>
                      <PieChart><Pie data={data.payments.map((x) => ({ name: x.name, value: Math.max(0, Number(x.net)) }))} dataKey="value" innerRadius={38} outerRadius={64} paddingAngle={2}>
                        {data.payments.map((x, i) => <Cell key={x.id} fill={vizColor(i)} />)}</Pie><Tooltip content={<ChartTooltip formatter={(v) => fmtMoney(v)} />} /></PieChart>
                    </ResponsiveContainer>
                  </div>
                  <ul className="space-y-1.5 text-sm">{data.payments.map((x, i) => (
                    <li key={x.id}><button type="button" onClick={() => onFilter({ paymentMethodId: x.id })} className="flex w-full items-center justify-between gap-2 text-left hover:underline">
                      <span className="flex min-w-0 items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: vizColor(i) }} /><span className="truncate">{x.name}</span></span>
                      <span className="tabular-nums">{fmtMoney(x.net)}</span></button></li>))}</ul>
                </div>
              ) : <EmptyState title="Sin cobros" description="No hay cobros en el periodo." />}
            </Panel>
            <Panel title="Productos más vendidos" subtitle="Por venta neta con impuestos" icon={ShoppingBag} tone="#f59e0b">
              {data.topProducts.length ? (
                <div className="h-64" role="img" aria-label="Productos más vendidos">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 1, height: 1 }}>
                    <BarChart data={data.topProducts.slice(0, 8).map((x) => ({ name: x.label, total: Number(x.netTotal) }))} layout="vertical" margin={{ left: 8, right: 8 }}>
                      <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="3 3" horizontal={false} />
                      <XAxis type="number" tickLine={false} axisLine={false} tick={axis} tickFormatter={fmtCompact} />
                      <YAxis type="category" dataKey="name" width={96} tickLine={false} axisLine={false} tick={axis} />
                      <Tooltip content={<ChartTooltip formatter={(v) => fmtMoney(v)} />} />
                      <Bar dataKey="total" name="Neto" fill="var(--viz-1)" radius={[0, 6, 6, 0]} maxBarSize={22} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : <EmptyState title="Sin productos" description="No hay productos vendidos en el periodo." />}
            </Panel>
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <Breakdown title="Categorías" icon={Boxes} rows={data.categories} labelOf={(r) => r.label} onPick={(r) => r.key !== 'none' && onFilter({ categoryId: r.key })} />
            <Breakdown title="Sucursales" icon={Store} rows={data.outlets} labelOf={(r) => r.label} onPick={(r) => onFilter({ outletId: r.key })} />
            <Breakdown title="Terminales" icon={Monitor} rows={data.terminals} labelOf={(r) => r.label} onPick={(r) => r.key !== 'none' && onFilter({ terminalId: r.key })} />
          </div>
          <Panel title="Cantidades por unidad" subtitle="Nunca se suman unidades distintas" icon={Boxes}>
            <ul className="grid gap-2 text-sm sm:grid-cols-3">{data.quantities.map((u) => (
              <li key={u.unit} className="rounded-lg border border-[hsl(var(--border))] p-3"><p className="text-xs text-[hsl(var(--muted-foreground))]">{UNIT_LABELS[u.unit] ?? u.unit}</p>
                <p className="font-semibold tabular-nums">{fmtQuantities({ [u.unit]: u.net })}</p><p className="text-xs text-[hsl(var(--muted-foreground))]">vendidas {Number(u.sold)} · devueltas {Number(u.returned)}</p></li>))}</ul>
          </Panel>
        </>
      )}
    </div>
  )
}
