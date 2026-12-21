import { Button, EmptyState, ErrorState, SegmentedControl, Skeleton } from '@runly/ui'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ArrowUpRight, BarChart3, Lock, Settings2 } from 'lucide-react'
import { SitePanel } from '../SitePanel.jsx'
import { formatAnalyticsNumber, formatAnalyticsPercent } from '../../../runly.growth/lib/growth-analytics.js'

// Growth buckets by UTC day: format the key as written, without shifting it through the local zone.
const day = (value) => String(value ?? '').slice(0, 10)
const shortDate = (key) => { const [, m, d] = String(key).split('-'); return `${Number(d)} ${['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][Number(m) - 1] ?? ''}` }

export const RANGES = [{ value: '7', label: '7 días' }, { value: '30', label: '30 días' }, { value: '90', label: '90 días' }]

function Delta({ value, invert = false }) {
  if (value == null) return <span className="text-[11px] text-[hsl(var(--muted-foreground))] md:text-xs">Sin periodo previo</span>
  const good = invert ? value <= 0 : value >= 0
  return <span className={`text-[11px] font-medium md:text-xs ${good ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>{value >= 0 ? '+' : ''}{value}%<span className="hidden md:inline"> vs. periodo anterior</span><span className="sr-only"> frente al periodo anterior</span></span>
}

// `hint` says what the number means; it is the tooltip and the screen-reader description.
export function Kpi({ label, value, delta, invert, hint }) {
  return (
    <div className="min-w-0 rounded-lg border border-[hsl(var(--border))] p-2.5 md:p-3" title={hint}>
      <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">{label}</p>
      <p className="mt-0.5 text-xl font-semibold tabular-nums md:mt-1 md:text-2xl">{value}</p>
      {delta !== undefined && <Delta value={delta} invert={invert} />}
      {hint && <span className="sr-only">{hint}</span>}
    </div>
  )
}

function Ranked({ title, rows, empty }) {
  const max = Math.max(1, ...rows.map((row) => row.value))
  return (
    <div className="min-w-0">
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      {rows.length === 0 ? <p className="text-sm text-[hsl(var(--muted-foreground))]">{empty}</p> : (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li key={row.key} className="min-w-0">
              <div className="flex items-baseline justify-between gap-3 text-sm"><span className="min-w-0 break-words" title={row.label}>{row.label}</span><span className="shrink-0 tabular-nums text-[hsl(var(--muted-foreground))]">{formatAnalyticsNumber(row.value)}</span></div>
              <div className="mt-1 h-1 rounded-full bg-[hsl(var(--muted))]"><div className="h-1 rounded-full bg-sky-600 dark:bg-sky-400" style={{ width: `${Math.max(4, (row.value / max) * 100)}%` }} /></div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// Visitors, traffic, top pages, sources and form conversions of THIS site, read from Growth. Every state is explicit:
// no permission, Growth unavailable, no property, measurement off, no data yet. Nothing is invented.
export function SiteTraffic({ growth, days, onDays, analyticsMode, onOpenSettings, onOpenGrowth }) {
  const range = <SegmentedControl ariaLabel="Periodo" size="sm" options={RANGES} value={String(days)} onChange={(value) => onDays(Number(value))} />
  const panel = (children, action) => <SitePanel id="traffic-title" title="Visitas y conversiones" description={`Datos de Growth para este sitio, últimos ${days} días.`} action={action}>{children}</SitePanel>
  const { status } = growth
  if (status === 'no_permission') return panel(<EmptyState icon={Lock} title="Sin acceso a las estadísticas" description="Tu rol no incluye la lectura de analítica de Growth. Pide a un administrador el permiso growth.analytics.read." />)
  if (status === 'loading') return panel(<div className="space-y-3" role="status" aria-label="Cargando estadísticas"><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24" />)}</div><Skeleton className="h-56" /></div>)
  if (status === 'unavailable') return panel(<ErrorState title="No pudimos leer las estadísticas" description="Growth no respondió. Tu sitio no se ve afectado." onRetry={growth.refetch} />)
  if (status === 'no_property') return panel(<EmptyState icon={BarChart3} title="Este sitio todavía no se mide" description="Growth aún no tiene este sitio. Aparecerá cuando el sitio se publique con la medición activa." />)

  const totals = growth.overview?.totals ?? {}
  const series = growth.overview?.series ?? []
  const noData = !totals.sessions && !totals.visitors && series.length === 0
  if (noData) {
    const off = analyticsMode === 'off'
    return panel(<EmptyState icon={off ? Settings2 : BarChart3} title={off ? 'La medición está desactivada' : 'Todavía no hay visitas en este periodo'} description={off ? 'Activa la analítica en Correo y analítica para empezar a medir las visitas de este sitio.' : 'Cuando lleguen visitantes verás aquí su evolución, sus páginas y de dónde vienen.'} action={off ? { label: 'Abrir Correo y analítica', onClick: onOpenSettings } : undefined} />, range)
  }
  const deltas = growth.overview?.deltas ?? {}
  const submits = (growth.conversions?.rows ?? []).reduce((sum, row) => sum + Number(row.submits ?? 0), 0)
  const pages = (growth.content?.rows ?? []).slice(0, 5).map((row) => ({ key: row.path, label: row.path, value: row.pageviews }))
  const sources = (growth.acquisition?.rows ?? []).slice(0, 5).map((row, index) => ({ key: `${row.source}-${row.medium}-${index}`, label: [row.source, row.medium].filter((part) => part && part !== '(none)').join(' / ') || 'Directo', value: row.sessions }))
  return panel(
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-2 md:gap-3 lg:grid-cols-4">
        <Kpi label="Visitantes" hint="Personas distintas que entraron al sitio en el periodo." value={formatAnalyticsNumber(totals.visitors)} delta={deltas.visitors?.percent} />
        <Kpi label="Sesiones" hint="Visitas al sitio; una misma persona puede abrir varias." value={formatAnalyticsNumber(totals.sessions)} delta={deltas.sessions?.percent} />
        <Kpi label="Rebote" hint="Porcentaje de sesiones que vieron una sola página. Menos es mejor." value={formatAnalyticsPercent(totals.bounceRate)} delta={deltas.bounceRate?.percent} invert />
        <Kpi label="Envíos de formularios" hint="Formularios enviados desde el sitio en el periodo (sin comparación)." value={formatAnalyticsNumber(submits)} delta={null} />
      </div>
      <div>
        <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[hsl(var(--muted-foreground))]">
          <span className="font-medium text-[hsl(var(--foreground))]">Por día</span>
          <ul className="flex flex-wrap items-center gap-x-4 gap-y-1" aria-label="Series del gráfico">
            <li className="inline-flex items-center gap-1.5 text-sky-600 dark:text-sky-400"><span className="h-0.5 w-5 rounded bg-current" aria-hidden /><span className="text-[hsl(var(--foreground))]">Sesiones (visitas)</span></li>
            <li className="inline-flex items-center gap-1.5 text-sky-600/60 dark:text-sky-400/60"><span className="h-px w-5 bg-current" aria-hidden /><span className="text-[hsl(var(--foreground))]">Vistas de página</span></li>
          </ul>
          {growth.range?.from && <span className="tabular-nums">{day(growth.range.from)} a {day(growth.range.to)} · eje vertical: cantidad</span>}
        </div>
      <div className="h-44 text-sky-600 dark:text-sky-400 md:h-56" role="img" aria-label={`Sesiones y vistas de página por día, ${days} días`}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={series} margin={{ top: 4, right: 8, left: -16, bottom: 0 }}>
            <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
            <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} tickLine={false} axisLine={false} minTickGap={24} />
            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} tickLine={false} axisLine={false} />
            <Tooltip labelFormatter={shortDate} contentStyle={{ background: 'hsl(var(--popover))', border: '1px solid hsl(var(--border))', borderRadius: 8, fontSize: 12 }} />
            <Area type="monotone" dataKey="pageviews" name="Vistas" stroke="currentColor" strokeOpacity={0.45} fill="currentColor" fillOpacity={0.06} />
            <Area type="monotone" dataKey="sessions" name="Sesiones" stroke="currentColor" strokeWidth={2} fill="currentColor" fillOpacity={0.14} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        <Ranked title="Páginas principales" rows={pages} empty="Sin vistas de página en el periodo." />
        <Ranked title="Fuentes de adquisición" rows={sources} empty="Sin fuentes registradas en el periodo." />
      </div>
      <div className="flex justify-end"><Button variant="ghost" size="sm" onClick={onOpenGrowth}>Informes avanzados en Growth<ArrowUpRight className="ml-1.5 h-4 w-4" aria-hidden /></Button></div>
    </div>,
    range,
  )
}
