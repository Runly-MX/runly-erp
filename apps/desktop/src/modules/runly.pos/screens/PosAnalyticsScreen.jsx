import { useMemo, useState } from 'react'
import { BarChart3, ChevronDown, Download, Printer, RotateCcw, SlidersHorizontal, X, CloudOff, Info } from 'lucide-react'
import { toast } from 'sonner'
import {
  Badge, Button, DateRangeFilter, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, ErrorState, PageHeader, SegmentedControl, SelectField,
} from '@runly/ui'
import { useAuth } from '../../../auth/AuthProvider'
import { usePosOutlets, usePosTerminals, usePosPaymentMethods } from '../hooks/usePosSettings'
import OverviewTab from '../analytics/OverviewTab'
import ReportsTab from '../analytics/ReportsTab'
import { useAnalytics, downloadReport } from '../analytics/useAnalytics'
import { PRESETS, daysAgoIso, fmtDate, todayIso } from '../analytics/analytics-format'
import { useTuckFloatingChat } from '../../../stores/shellLayout.js'

const ALL = '__all__'
const initial = () => ({ from: daysAgoIso(29), to: todayIso(), outletId: '', terminalId: '', operatorId: '', categoryId: '', paymentMethodId: '', productId: '' })
const FILTER_LABELS = { outletId: 'Sucursal', terminalId: 'Terminal', operatorId: 'Operador', categoryId: 'Categoría', paymentMethodId: 'Forma de pago', productId: 'Producto' }
const EXPORTABLE = { ventas: 'sales', transacciones: 'transactions', devoluciones: 'returns', cancelaciones: 'cancellations', caja: 'cash', inventario: 'inventory', mermas: 'waste' }

function ScopeNotice({ scope }) {
  if (!scope) return null
  const bits = []
  if (scope.pendingSync > 0) bits.push(`${scope.pendingSync} operaciones de cajas sin conexion aun no se consolidan; las cifras pueden cambiar`)
  if (scope.rejectedSync > 0) bits.push(`${scope.rejectedSync} operaciones rechazadas esperan revision en Conciliacion`)
  if (scope.restrictedToOwn) bits.push('muestras solo tus propias operaciones')
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]" role="status">
      <Badge variant="outline">Consolidado central</Badge>
      <span>Actualizado {fmtDate(scope.generatedAt)}{scope.lastSyncAt ? ` · última sincronización ${fmtDate(scope.lastSyncAt)}` : ''}</span>
      {bits.length ? <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400"><CloudOff className="h-3.5 w-3.5" />Información parcial: {bits.join('; ')}.</span> : null}
    </div>
  )
}

export default function PosAnalyticsScreen() {
  useTuckFloatingChat()
  const { session, userProfile } = useAuth()
  const token = session?.access_token
  const can = (k) => Boolean(userProfile?.isAdmin) || userProfile?.permissions?.includes(k)
  const [filters, setFilters] = useState(initial)
  const [tab, setTab] = useState('resumen')
  // Advanced filters start folded on phones and tablets so the KPIs lead; open on wide screens.
  const [advanced, setAdvanced] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(min-width: 1024px)').matches)
  const patch = (p) => setFilters((f) => ({ ...f, ...p }))
  const outlets = usePosOutlets().data ?? [], terminals = usePosTerminals().data ?? [], methods = usePosPaymentMethods().data ?? []
  const overview = useAnalytics('overview', filters)
  const operators = useAnalytics('sales', { from: filters.from, to: filters.to, group: 'operator', pageSize: 200 }, can('pos.analytics.all'))
  const products = useAnalytics('sales', { from: filters.from, to: filters.to, group: 'product', pageSize: 200 }, tab !== 'resumen' || true)

  const tabs = useMemo(() => [
    ['resumen', 'Resumen'], ['ventas', 'Ventas'], ['transacciones', 'Transacciones'], ['devoluciones', 'Devoluciones'], ['cancelaciones', 'Cancelaciones'], ['caja', 'Caja'],
    ...(can('pos.analytics.all') ? [['inventario', 'Inventario'], ['mermas', 'Mermas']] : []), ...(can('pos.analytics.costs') ? [['rentabilidad', 'Rentabilidad']] : []), ...(can('pos.costs.manage') ? [['costos', 'Costos']] : []),
  ], [userProfile]) // eslint-disable-line react-hooks/exhaustive-deps

  const options = (list, label = (x) => x.name) => [{ value: ALL, label: 'Todas' }, ...list.map((x) => ({ value: x.id ?? x.key, label: label(x) }))]
  const categories = overview.data?.categories?.filter((c) => c.key !== 'none') ?? []
  const labelFor = (key, v) => ({
    outletId: outlets.find((o) => o.id === v)?.name, terminalId: terminals.find((t) => t.id === v)?.name, paymentMethodId: methods.find((m) => m.id === v)?.name,
    operatorId: operators.data?.rows?.find((r) => r.key === v)?.label, categoryId: categories.find((c) => c.key === v)?.label, productId: products.data?.rows?.find((r) => r.key === v)?.label,
  }[key] ?? v)
  const active = Object.keys(FILTER_LABELS).filter((k) => filters[k])
  const pick = (key) => (v) => patch({ [key]: v === ALL ? '' : v })

  const doExport = async (format) => {
    try { await downloadReport({ ...filters, report: EXPORTABLE[tab], format }, token) } catch (e) { toast.error(e?.message ?? 'No se pudo exportar.', { description: 'Acota el periodo o filtra por sucursal, terminal u operador y vuelve a exportar; nada se recorta en silencio.' }) }
  }

  return (
    <div className="min-h-full bg-[hsl(var(--background))] p-4 sm:p-6 lg:p-8 print:p-0">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
        <PageHeader eyebrow="Punto de venta" title="Analítica comercial" description="Ventas, devoluciones, cancelaciones, caja e inventario del periodo, con las fórmulas del contrato analytics-v1."
          actions={<div className="flex gap-2 print:hidden">
            {EXPORTABLE[tab] && can('pos.analytics.export') ? (
              <DropdownMenu><DropdownMenuTrigger asChild><Button type="button" variant="outline"><Download className="mr-1.5 h-4 w-4" />Exportar</Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => doExport('xlsx')}>Excel (.xlsx)</DropdownMenuItem><DropdownMenuItem onSelect={() => doExport('csv')}>CSV</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
            ) : null}
            <Button type="button" variant="outline" onClick={() => window.print()}><Printer className="mr-1.5 h-4 w-4" />Imprimir / PDF</Button>
          </div>} />

        <section aria-label="Filtros" className="flex flex-col gap-3 rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))]/60 p-3 backdrop-blur-sm print:hidden">
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl ariaLabel="Periodo" size="sm" value={PRESETS.find((p) => { const [a, b] = p.range(); return a === filters.from && b === filters.to })?.key ?? 'custom'}
              onChange={(k) => { const p = PRESETS.find((x) => x.key === k); if (p) { const [from, to] = p.range(); patch({ from, to }) } }}
              options={[...PRESETS.map((p) => ({ value: p.key, label: p.label })), { value: 'custom', label: 'Personalizado' }]} />
            <DateRangeFilter filter={{ key: 'range', label: 'Fechas', fromKey: 'from', toKey: 'to' }} value={{ from: filters.from, to: filters.to }} onChange={(v) => patch({ from: v.from || filters.from, to: v.to || v.from || filters.to })} />
            <Button type="button" variant="ghost" size="sm" className="ml-auto" aria-expanded={advanced} aria-controls="pos-analytics-advanced" onClick={() => setAdvanced((o) => !o)}>
              <SlidersHorizontal className="mr-1.5 h-4 w-4" aria-hidden="true" />Filtros avanzados{active.length ? ` (${active.length})` : ''}
              <ChevronDown className={`ml-1 h-4 w-4 transition-transform ${advanced ? 'rotate-180' : ''}`} aria-hidden="true" />
            </Button>
          </div>
          <div id="pos-analytics-advanced" hidden={!advanced} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <SelectField label="Sucursal" options={options(outlets)} value={filters.outletId || ALL} onValueChange={pick('outletId')} />
            <SelectField label="Terminal" options={options(terminals.filter((t) => !filters.outletId || t.outletId === filters.outletId))} value={filters.terminalId || ALL} onValueChange={pick('terminalId')} />
            {can('pos.analytics.all') ? <SelectField label="Operador" options={options(operators.data?.rows ?? [], (x) => x.label)} value={filters.operatorId || ALL} onValueChange={pick('operatorId')} /> : null}
            <SelectField label="Categoría" options={options(categories, (x) => x.label)} value={filters.categoryId || ALL} onValueChange={pick('categoryId')} />
            <SelectField label="Producto" options={options((products.data?.rows ?? []).filter((r) => !String(r.key).startsWith('custom:')), (x) => x.label)} value={filters.productId || ALL} onValueChange={pick('productId')} />
            <SelectField label="Forma de pago" options={options(methods)} value={filters.paymentMethodId || ALL} onValueChange={pick('paymentMethodId')} />
          </div>
          {active.length ? (
            <div className="flex flex-wrap items-center gap-2" aria-label="Filtros activos">
              {active.map((k) => (
                <span key={k} className="inline-flex items-center gap-1 rounded-full border border-[hsl(var(--border))] bg-[hsl(var(--muted))] py-0.5 pl-2.5 pr-1 text-xs">
                  {FILTER_LABELS[k]}: <strong>{labelFor(k, filters[k])}</strong>
                  <button type="button" aria-label={`Quitar filtro ${FILTER_LABELS[k]}`} onClick={() => patch({ [k]: '' })} className="rounded-full p-0.5 hover:bg-[hsl(var(--background))]"><X className="h-3 w-3" /></button>
                </span>
              ))}
              <Button type="button" size="sm" variant="ghost" onClick={() => setFilters((f) => ({ ...initial(), from: f.from, to: f.to }))}><RotateCcw className="mr-1 h-3.5 w-3.5" />Restablecer</Button>
            </div>
          ) : null}
        </section>

        <div className="hidden print:block" aria-hidden="true">
          <p className="text-lg font-semibold">Analítica comercial · {tabs.find((t) => t[0] === tab)?.[1]}</p>
          <p className="text-xs">Periodo {filters.from} a {filters.to}{active.length ? ` · ${active.map((k) => `${FILTER_LABELS[k]}: ${labelFor(k, filters[k])}`).join(' · ')}` : ''}</p>
        </div>
        <ScopeNotice scope={overview.data?.scope} />
        {tab !== 'resumen' && ['ventas', 'devoluciones', 'cancelaciones'].includes(tab) ? (
          <p className="flex items-start gap-1.5 text-xs text-[hsl(var(--muted-foreground))]"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />Las devoluciones y cancelaciones se restan en el periodo en que ocurren, no en el de la venta original.</p>
        ) : null}

        <div className="overflow-x-auto print:hidden">
          <SegmentedControl ariaLabel="Reporte" size="sm" value={tab} onChange={setTab} options={tabs.map(([value, label]) => ({ value, label }))} />
        </div>

        {overview.error && tab === 'resumen' ? <ErrorState icon={BarChart3} title="No se pudo cargar la analítica" description={overview.error.message} onRetry={overview.refetch} /> : tab === 'resumen' ? (
          <OverviewTab data={overview.data} loading={overview.isLoading} canCosts={can('pos.analytics.costs')} onOpenReport={setTab}
            onFilter={(p) => patch(p)} />
        ) : <ReportsTab report={tab} filters={filters} />}
      </div>
    </div>
  )
}
