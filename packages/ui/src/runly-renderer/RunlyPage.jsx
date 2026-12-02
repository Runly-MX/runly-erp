// Renderer of composed pages (view kind COMPOSED). The ERP runtime, the Builder preview and the page
// designer all render this same component, so what is designed is what is published.
// Data: one authorized request per page (queryPage). Actions and embedded forms come from the host
// through `runtime`; without it the page is read-only. In `designing` mode nothing is mutated.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query'
import { PAGE_COMPONENTS, pageNodeAsWidget } from '@runly/module-engine/browser'
import { ChevronDown, FileText, MousePointerClick } from 'lucide-react'
import { Button } from '../components/Button.jsx'
import { Card, CardContent, CardHeader, CardTitle } from '../components/Card.jsx'
import { EmptyState } from '../components/EmptyState.jsx'
import { ErrorState } from '../components/ErrorState.jsx'
import { PageHeader } from '../components/PageHeader.jsx'
import { Skeleton } from '../components/Skeleton.jsx'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/Table.jsx'
import { ActionMenu } from '../components/ActionMenu.jsx'
import { dashboardWidgetRegistry } from './RunlyDashboard.jsx'
import { DEVICE_WIDTHS, GAP, MAX_WIDTH, buildPagePath, deviceForWidth, formatCell, humanize, isNodeVisible, pickResponsive } from './page-render-utils.js'

const PageContext = createContext(null)
const usePage = () => useContext(PageContext)

function useDevice(forced) {
  const [width, setWidth] = useState(() => (typeof window === 'undefined' ? DEVICE_WIDTHS.desktop : window.innerWidth))
  useEffect(() => {
    if (forced) return undefined
    const onResize = () => setWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [forced])
  return forced ?? deviceForWidth(width)
}

function linkPath(page, link, row) {
  const target = page.pagePaths?.get(link.page)
  if (!target) return null
  const values = Object.fromEntries(Object.entries(link.params ?? {}).map(([param, field]) => [param, row?.[field]]))
  return buildPagePath(target, { ...page.params, ...values })
}

function NodeFrame({ node, children }) {
  const page = usePage()
  const selected = page.designing && page.selectedId === node.id
  if (!page.designing) return children
  return <div data-node-id={node.id} onClickCapture={(event) => { event.preventDefault(); event.stopPropagation(); page.onSelect?.(node.id) }} className={`relative rounded-md ${selected ? 'outline outline-2 outline-[hsl(var(--primary))]' : 'hover:outline hover:outline-1 hover:outline-[hsl(var(--border))]'}`}>{children}</div>
}

function Children({ nodes }) { return (nodes ?? []).map((child) => <Node key={child.id} node={child} />) }

function Rows({ node }) {
  const page = usePage()
  const columns = (node.children ?? []).filter((child) => isNodeVisible(child, page.device, page.params))
  const stackAt = node.props?.stack ?? 'md'
  const stacked = (stackAt === 'md' && page.device === 'mobile') || (stackAt === 'lg' && page.device !== 'desktop')
  const fallback = Math.max(1, Math.floor(12 / Math.max(columns.length, 1)))
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', gap: GAP[node.props?.gap ?? 'md'], alignItems: node.props?.align ?? 'start' }}>
      {columns.map((column) => (
        <div key={column.id} style={{ gridColumn: `span ${stacked ? 12 : pickResponsive(column.props?.span, page.device, fallback)} / span ${stacked ? 12 : pickResponsive(column.props?.span, page.device, fallback)}`, order: pickResponsive(column.props?.order, page.device, 0), minWidth: 0 }}>
          <NodeFrame node={column}><div className="space-y-4"><Children nodes={column.children} /></div></NodeFrame>
        </div>
      ))}
    </div>
  )
}

function Tabs({ node }) {
  const page = usePage()
  const tabs = (node.children ?? []).filter((tab) => isNodeVisible(tab, page.device, page.params))
  const [active, setActive] = useState(tabs[0]?.id)
  const current = tabs.find((tab) => tab.id === active) ?? tabs[0]
  return (
    <div className="space-y-4">
      <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-[hsl(var(--border))]">
        {tabs.map((tab) => <button key={tab.id} type="button" role="tab" aria-selected={tab.id === current?.id} onClick={() => setActive(tab.id)} className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${tab.id === current?.id ? 'border-[hsl(var(--primary))] text-[hsl(var(--foreground))]' : 'border-transparent text-[hsl(var(--muted-foreground))]'}`}>{tab.props?.label ?? tab.id}</button>)}
      </div>
      {current ? <NodeFrame node={current}><div role="tabpanel" className="space-y-4"><Children nodes={current.children} /></div></NodeFrame> : null}
    </div>
  )
}

function AccordionItem({ item }) {
  const [open, setOpen] = useState(Boolean(item.props?.open))
  return (
    <div className="rounded-md border border-[hsl(var(--border))]">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium">{item.props?.label ?? item.id}<ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} /></button>
      {open ? <div className="space-y-4 border-t border-[hsl(var(--border))] p-4"><Children nodes={item.children} /></div> : null}
    </div>
  )
}

function DataSlot({ node, children }) {
  const page = usePage()
  if (page.loading) return <Card variant="solid" className="p-5"><Skeleton className="h-3 w-28" /><Skeleton className="mt-4 h-20 w-full" /></Card>
  if (page.queryError) return <ErrorState title="No se pudo cargar" description="No se pudo consultar la página." onRetry={page.refetch} />
  const result = page.data?.[node.id]
  if (!result) return <EmptyState variant="compact" title="Sin datos" />
  if (result.status === 'error') return <ErrorState className="py-8" title={node.props?.title ?? node.props?.label ?? 'Componente'} description={result.error?.code === 'PARAM_REQUIRED' ? 'Falta un dato necesario para mostrar este componente.' : result.error?.message} onRetry={page.refetch} />
  return children(result.data)
}

function WidgetNode({ node }) {
  const page = usePage()
  const widget = pageNodeAsWidget(node)
  const Widget = dashboardWidgetRegistry[widget.type]
  return <Widget widget={widget} result={page.data?.[node.id]} loading={page.loading} queryError={page.queryError} retry={page.refetch} />
}

function TableNode({ node }) {
  const page = usePage()
  const [selected, setSelected] = useState(() => new Set())
  const entity = node.source.entity
  const actions = page.runtime?.useEntityActions?.(entity, { onChanged: page.invalidate })
  const columns = node.props.columns
  const slots = node.actions ?? {}
  const allowed = (list, source) => (list ?? []).map((a) => a.action)
  const rowKeys = allowed(slots.row)
  const bulkKeys = allowed(slots.bulk)
  const toolbarKeys = allowed(slots.toolbar)
  return (
    <Card variant="solid" className="overflow-hidden">
      {(node.props.title || toolbarKeys.length) ? (
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
          <CardTitle className="text-sm">{node.props.title}</CardTitle>
          <div className="flex flex-wrap gap-2">{(actions?.toolbarActions ?? []).filter((a) => toolbarKeys.includes(a.key)).map((action) => <Button key={action.key} size="sm" variant="outline" onClick={page.designing ? undefined : action.run}>{action.label}</Button>)}</div>
        </CardHeader>
      ) : null}
      <CardContent className="p-0">
        <DataSlot node={node}>{(data) => {
          const rows = data.rows ?? []
          if (!rows.length) return <EmptyState variant="compact" icon={FileText} title={node.props.emptyText ?? 'No hay registros para mostrar'} />
          const chosen = rows.filter((r) => selected.has(r.id))
          const bulk = (actions?.bulkActions ?? []).map((make) => make(chosen)).filter((item) => item && !item.hidden && bulkKeys.includes(item.key))
          const pages = Math.max(1, Math.ceil((data.total ?? rows.length) / (data.pageSize ?? rows.length)))
          return (
            <div>
              {selected.size > 0 && bulk.length ? <div className="flex items-center gap-2 border-b border-[hsl(var(--border))] px-4 py-2 text-sm">{selected.size} seleccionados {bulk.map((item) => <Button key={item.label} size="sm" variant="outline" onClick={page.designing ? undefined : () => item.onClick(chosen)} disabled={item.disabled}>{item.label}</Button>)}</div> : null}
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader><TableRow>
                    {bulkKeys.length ? <TableHead className="w-8"><span className="sr-only">Seleccionar</span></TableHead> : null}
                    {columns.map((column) => <TableHead key={column}>{page.runtime?.fieldLabel?.(entity, column) ?? humanize(column)}</TableHead>)}
                    {rowKeys.length ? <TableHead className="w-10"><span className="sr-only">Acciones</span></TableHead> : null}
                  </TableRow></TableHeader>
                  <TableBody>{rows.map((row) => {
                    const href = node.props.open ? linkPath(page, node.props.open, row) : null
                    const items = (actions?.extraRowActions?.(row) ?? []).filter((item) => rowKeys.includes(item.key))
                    return (
                      <TableRow key={row.id} className={href ? 'cursor-pointer' : undefined} onClick={href && !page.designing ? () => page.runtime?.navigate?.(href) : undefined}>
                        {bulkKeys.length ? <TableCell onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label="Seleccionar fila" checked={selected.has(row.id)} onChange={(e) => setSelected((s) => { const n = new Set(s); e.target.checked ? n.add(row.id) : n.delete(row.id); return n })} /></TableCell> : null}
                        {columns.map((column) => <TableCell key={column} className="max-w-[16rem] truncate">{page.runtime?.valueLabel?.(entity, column, row[column]) ?? formatCell(row[column])}</TableCell>)}
                        {rowKeys.length ? <TableCell onClick={(e) => e.stopPropagation()}>{items.length ? <ActionMenu items={page.designing ? [] : items} /> : null}</TableCell> : null}
                      </TableRow>
                    )
                  })}</TableBody>
                </Table>
              </div>
              {pages > 1 ? (
                <div className="flex items-center justify-between gap-2 border-t border-[hsl(var(--border))] px-4 py-2 text-sm text-[hsl(var(--muted-foreground))]">
                  <span>Página {data.page} de {pages} · {data.total} registros</span>
                  <div className="flex gap-1">
                    <Button size="sm" variant="outline" disabled={data.page <= 1} onClick={() => page.setPageOf(node.id, data.page - 1)}>Anterior</Button>
                    <Button size="sm" variant="outline" disabled={data.page >= pages} onClick={() => page.setPageOf(node.id, data.page + 1)}>Siguiente</Button>
                  </div>
                </div>
              ) : null}
            </div>
          )
        }}</DataSlot>
      </CardContent>
      {actions?.dialogs}
    </Card>
  )
}

function DetailNode({ node }) {
  const page = usePage()
  const entity = node.source.entity
  const actions = page.runtime?.useEntityActions?.(entity, { onChanged: page.invalidate })
  return (
    <Card variant="solid">
      {node.props.title ? <CardHeader className="pb-2"><CardTitle className="text-sm">{node.props.title}</CardTitle></CardHeader> : null}
      <CardContent>
        <DataSlot node={node}>{(data) => {
          const row = data.rows?.[0]
          if (!row) return <EmptyState variant="compact" title="Registro no encontrado" />
          const items = (actions?.detailActions ?? []).filter((a) => (node.actions?.detail ?? []).some((d) => `action:${d.action}` === a.key) && a.isVisible?.(row))
          return (
            <div className="space-y-4">
              <dl className="grid gap-3 sm:grid-cols-2">{node.props.fields.map((field) => <div key={field} className="min-w-0"><dt className="text-xs text-[hsl(var(--muted-foreground))]">{page.runtime?.fieldLabel?.(entity, field) ?? humanize(field)}</dt><dd className="truncate text-sm">{page.runtime?.valueLabel?.(entity, field, row[field]) ?? formatCell(row[field])}</dd></div>)}</dl>
              {items.length ? <div className="flex flex-wrap gap-2">{items.map((item) => <Button key={item.key} size="sm" variant="outline" onClick={page.designing ? undefined : () => item.onClick?.(row)}>{item.label}</Button>)}</div> : null}
            </div>
          )
        }}</DataSlot>
      </CardContent>
      {actions?.dialogs}
    </Card>
  )
}

function FormNode({ node }) {
  const page = usePage()
  if (page.designing || !page.runtime?.renderEntityForm) return <Card variant="solid"><CardContent className="py-8"><EmptyState variant="compact" icon={FileText} title={`Formulario de ${humanize(node.source.entity)}`} description={node.props.mode === 'create' ? 'Alta de registro con el formulario estándar de la entidad.' : 'Edición del registro con el formulario estándar.'} /></CardContent></Card>
  const onDone = (record) => { page.invalidate(); const link = node.props.onSuccess; if (link) { const path = linkPath(page, link, record); if (path) page.runtime.navigate?.(path) } }
  return page.runtime.renderEntityForm({ entity: node.source.entity, mode: node.props.mode, recordId: page.params[node.source.recordParam], onDone })
}

function ButtonNode({ node }) {
  const page = usePage()
  const action = node.actions.primary ?? node.actions
  const entity = action.entity
  const actions = page.runtime?.useEntityActions?.(entity ?? '__none__', { onChanged: page.invalidate })
  const run = () => {
    if (page.designing) return
    if (action.type === 'navigate') { const target = page.pagePaths?.get(action.page); page.runtime?.navigate?.(target ? buildPagePath(target, { ...page.params, ...(action.params ?? {}) }) : action.page); return }
    if (action.type === 'openForm') { page.runtime?.openForm?.(entity); return }
    actions?.toolbarActions?.find((a) => a.key === action.action)?.run?.()
  }
  const available = action.type !== 'entityAction' || !page.runtime?.useEntityActions || actions?.toolbarActions?.some((a) => a.key === action.action)
  return <><Button variant={node.props.variant ?? 'primary'} onClick={run} disabled={!available && !page.designing}><MousePointerClick className="mr-2 h-4 w-4" />{node.props.label}</Button>{actions?.dialogs}</>
}

function Node({ node }) {
  const page = usePage()
  if (!PAGE_COMPONENTS[node.type]) return <ErrorState title="Componente no soportado" description={node.type} />
  if (!page.designing && !isNodeVisible(node, page.device, page.params)) return null
  if (page.designing && !isNodeVisible(node, page.device, page.params)) return <NodeFrame node={node}><div className="rounded-md border border-dashed p-2 text-xs text-[hsl(var(--muted-foreground))]">{node.id} · oculto en este dispositivo o condición</div></NodeFrame>
  const p = node.props ?? {}
  let body
  switch (node.type) {
    case 'container': body = <div className="mx-auto w-full space-y-4" style={{ maxWidth: MAX_WIDTH[p.maxWidth ?? 'full'], textAlign: p.align === 'center' ? 'center' : undefined }}><Children nodes={node.children} /></div>; break
    case 'section': body = <section className="space-y-3">{p.title ? <div><h2 className="text-base font-semibold">{p.title}</h2>{p.description ? <p className="text-sm text-[hsl(var(--muted-foreground))]">{p.description}</p> : null}</div> : null}<div className="space-y-4"><Children nodes={node.children} /></div></section>; break
    case 'row': body = <Rows node={node} />; break
    case 'column': body = <div className="space-y-4"><Children nodes={node.children} /></div>; break
    case 'grid': body = <div style={{ display: 'grid', gridTemplateColumns: `repeat(${pickResponsive(p.columns, page.device, 1)}, minmax(0, 1fr))`, gap: GAP[p.gap ?? 'md'] }}><Children nodes={node.children} /></div>; break
    case 'tabs': body = <Tabs node={node} />; break
    case 'accordion': body = <div className="space-y-2">{(node.children ?? []).map((item) => <AccordionItem key={item.id} item={item} />)}</div>; break
    case 'heading': body = p.level === 1 || p.level === undefined ? <PageHeader title={p.text} description={p.description} /> : <div><h3 className={p.level === 2 ? 'text-lg font-semibold' : 'text-base font-semibold'}>{p.text}</h3>{p.description ? <p className="text-sm text-[hsl(var(--muted-foreground))]">{p.description}</p> : null}</div>; break
    case 'text': body = <p className={`whitespace-pre-line text-sm ${p.tone === 'muted' ? 'text-[hsl(var(--muted-foreground))]' : ''}`}>{p.text}</p>; break
    case 'separator': body = <hr className="border-[hsl(var(--border))]" />; break
    case 'card': body = <Card variant="solid">{p.title ? <CardHeader className="pb-2"><CardTitle className="text-sm">{p.title}</CardTitle>{p.description ? <p className="text-xs text-[hsl(var(--muted-foreground))]">{p.description}</p> : null}</CardHeader> : null}<CardContent className="space-y-4"><Children nodes={node.children} /></CardContent></Card>; break
    case 'stat': case 'chart': case 'recordList': body = <WidgetNode node={node} />; break
    case 'recordTable': body = <TableNode node={node} />; break
    case 'recordDetail': body = <DetailNode node={node} />; break
    case 'form': body = <FormNode node={node} />; break
    case 'actionButton': body = <ButtonNode node={node} />; break
    default: body = null
  }
  return <NodeFrame node={node}>{body}</NodeFrame>
}

export function RunlyPage({ blueprint, moduleKey, companyId, params = {}, queryPage, runtime, pagePaths, device: forcedDevice, designing = false, selectedId, onSelect, previewData }) {
  const schema = blueprint?.schema ?? {}
  const device = useDevice(forcedDevice)
  const queryClient = useQueryClient()
  const [paging, setPaging] = useState({})
  const hasData = useMemo(() => JSON.stringify(schema.root ?? []).includes('"source"'), [schema.root])
  const queryKey = ['runly-page', companyId, moduleKey, blueprint?.key]
  const query = useQuery({
    queryKey: [...queryKey, JSON.stringify(params), JSON.stringify(paging)],
    queryFn: () => queryPage({ viewKey: blueprint.key, params, paging }),
    enabled: Boolean(!previewData && hasData && companyId && moduleKey && blueprint?.key && queryPage),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  })
  const invalidate = useCallback(() => queryClient.invalidateQueries({ queryKey }), [queryClient, companyId, moduleKey, blueprint?.key])
  const value = useMemo(() => ({
    device, params, runtime, pagePaths, designing, selectedId, onSelect, invalidate,
    data: previewData ?? query.data, loading: !previewData && query.isLoading, queryError: previewData ? null : query.error, refetch: query.refetch,
    setPageOf: (id, page) => setPaging((current) => ({ ...current, [id]: page })),
  }), [device, params, runtime, pagePaths, designing, selectedId, onSelect, invalidate, previewData, query.data, query.isLoading, query.error, query.refetch])
  const width = MAX_WIDTH[schema.layout?.maxWidth ?? 'full']
  return (
    <PageContext.Provider value={value}>
      <div className="mx-auto space-y-4 p-4 md:p-6" style={{ maxWidth: width, gap: GAP[schema.layout?.gap ?? 'md'] }}>
        {schema.root?.length ? <Children nodes={schema.root} /> : <EmptyState title="Página vacía" description="Agrega componentes desde el diseñador de páginas." />}
      </div>
    </PageContext.Provider>
  )
}
