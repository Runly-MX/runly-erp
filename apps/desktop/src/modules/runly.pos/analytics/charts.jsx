import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, LabelList, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ChartTooltip } from '../../runly.inventory/components/dashboard/dashboard-theme.jsx'
import { fmtCompact, fmtInt, fmtMoney } from './analytics-format'

const axis = { fontSize: 12, fill: 'hsl(var(--muted-foreground))' }
// One line per name: the axis would otherwise wrap at the spaces and leave a lone ellipsis below.
const short = (text) => (String(text).length > 22 ? `${String(text).slice(0, 21).trimEnd()}…` : String(text)).replaceAll(' ', '\u00a0')
const compactMoney = (v) => `${Number(v) < 0 ? '-' : ''}$${fmtCompact(Math.abs(Number(v)))}`

const Frame = ({ label, height, children }) => (
  <div className="min-w-0" style={{ height }} role="img" aria-label={label}>
    <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 1, height: 1 }}>{children}</ResponsiveContainer>
  </div>
)

/** Change over time. series: [{ key, name, color }], drawn in that order. */
export function TrendChart({ label, data, series }) {
  return (
    <Frame label={label} height={260}>
      <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axis} interval="preserveStartEnd" minTickGap={24} />
        <YAxis tickLine={false} axisLine={false} width={56} tick={axis} tickFormatter={compactMoney} />
        <Tooltip content={<ChartTooltip formatter={fmtMoney} />} />
        {series.map((s) => <Area key={s.key} dataKey={s.key} name={s.name} stroke={s.color} fill={s.color} fillOpacity={0.12} strokeWidth={2} isAnimationActive={false} dot={data.length === 1 ? { r: 4, fill: s.color, fillOpacity: 1 } : false} activeDot={{ r: 5, stroke: 'hsl(var(--card))', strokeWidth: 2 }} />)}
      </AreaChart>
    </Frame>
  )
}

/** Amount per hour, day or shift. signed: what is above and below zero reads apart, with its own colour. */
export function ColumnChart({ label, data, name, money = true, signed = false }) {
  return (
    <Frame label={label} height={240}>
      <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axis} interval="preserveStartEnd" minTickGap={12} />
        <YAxis tickLine={false} axisLine={false} width={56} tick={axis} tickFormatter={money ? compactMoney : fmtCompact} allowDecimals={money} />
        <Tooltip cursor={{ fill: 'hsl(var(--muted))' }} content={<ChartTooltip formatter={money ? fmtMoney : fmtInt} />} />
        {signed ? <ReferenceLine y={0} stroke="hsl(var(--muted-foreground))" /> : null}
        <Bar dataKey="value" name={name} fill="var(--viz-1)" radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false}>
          {signed ? data.map((d) => <Cell key={d.key} fill={d.value < 0 ? 'var(--viz-2)' : 'var(--viz-1)'} />) : null}
        </Bar>
      </BarChart>
    </Frame>
  )
}

/** Comparison between names, each with its figure. */
export function RankChart({ label, data, name, money = true }) {
  return (
    <Frame label={label} height={Math.max(96, data.length * 36 + 8)}>
      <BarChart data={data} layout="vertical" margin={{ top: 0, right: 64, bottom: 0, left: 0 }}>
        <XAxis type="number" hide domain={[(min) => Math.min(0, min), 'dataMax']} />
        <YAxis type="category" dataKey="label" width={150} tickLine={false} axisLine={false} tick={axis} tickFormatter={short} interval={0} />
        <Tooltip cursor={{ fill: 'hsl(var(--muted))' }} content={<ChartTooltip formatter={money ? fmtMoney : fmtInt} />} />
        <Bar dataKey="value" name={name} fill="var(--viz-1)" radius={[0, 4, 4, 0]} maxBarSize={20} isAnimationActive={false}>
          <LabelList dataKey="value" position="right" formatter={money ? compactMoney : fmtInt} style={{ fontSize: 12, fill: 'hsl(var(--foreground))' }} />
        </Bar>
      </BarChart>
    </Frame>
  )
}
