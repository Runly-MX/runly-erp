// apps/desktop/src/modules/runly.pos/screens/PosQuotesScreen.jsx
// F05-C quotes and layaways. A quote keeps its prices during its validity (convert never re-prices; "Actualizar" is the explicit way
// to re-quote). A layaway holds real stock; its advances are ordinary payments in Caja, never separate sales.
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, ChipTabs, ComboboxField, ConfirmDialog, DateField, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger, EmptyState, ErrorState, SelectField, Skeleton, StatusPill, TextField } from '@runly/ui'
import { CalendarClock, FileText, MoreHorizontal, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../../auth/AuthProvider.jsx'
import { runly } from '../../../lib/runly.js'
import { fmtDate, fmtMoney } from '../analytics/analytics-format'
import PosListPage, { POS_CARD } from '../components/PosListPage.jsx'
import { useTuckFloatingChat } from '../../../stores/shellLayout.js'

const QUOTE_TONE = { DRAFT: 'neutral', SENT: 'brand', CONVERTED: 'success', CANCELLED: 'neutral', EXPIRED: 'danger' }
const QUOTE_LABEL = { DRAFT: 'Borrador', SENT: 'Enviada', CONVERTED: 'Convertida', CANCELLED: 'Cancelada', EXPIRED: 'Vencida' }
const LAY_LABEL = { ACTIVE: 'Activo', SETTLED: 'Liquidado', CANCELLED: 'Cancelado' }
// Local end of day as an ISO instant; built from parts, never from toISOString of a date-only value.
const dueIso = (d) => `${d}T23:59:00${offset(new Date(`${d}T23:59:00`))}`
function offset(t) { const m = -t.getTimezoneOffset(), p = (n) => String(Math.abs(n)).padStart(2, '0'); return `${m >= 0 ? '+' : '-'}${p(Math.trunc(m / 60))}:${p(m % 60)}` }

export default function PosQuotesScreen() {
  useTuckFloatingChat()
  const { session, userProfile } = useAuth()
  const token = session?.access_token
  const has = (k) => Boolean(userProfile?.isAdmin || (userProfile?.permissions ?? []).includes(k))
  const canSell = has('pos.orders.create') || has('pos.caja.operate') || has('pos.comandas.create')
  const qc = useQueryClient()
  const [tab, setTab] = useState('quotes')
  const [form, setForm] = useState(null)
  const [convert, setConvert] = useState(null)
  const [confirm, setConfirm] = useState(null)
  const [search, setSearch] = useState('')
  const quotes = useQuery({ queryKey: ['pos-quotes', token], queryFn: () => runly.posCustomers.quotes({}, token), enabled: tab === 'quotes' })
  const layaways = useQuery({ queryKey: ['pos-layaways', token], queryFn: () => runly.posCustomers.layaways({}, token), enabled: tab === 'layaways' })
  const outlets = useQuery({ queryKey: ['catalog-outlets', token], queryFn: () => runly.catalogCommerce.outlets(token), staleTime: 60_000 })
  const customers = useQuery({ queryKey: ['pos-quote-customers', token], queryFn: () => runly.posCustomers.list({ pageSize: 100 }, token), enabled: Boolean(form) })
  const sellables = useQuery({ queryKey: ['pos-quote-sellables', form?.outletId, search, token], queryFn: () => runly.commerce.sellables({ outletId: form.outletId, page: 1, pageSize: 30, ...(search ? { search } : {}) }, token), enabled: Boolean(form?.outletId) })
  const refresh = () => { qc.invalidateQueries({ queryKey: ['pos-quotes'] }); qc.invalidateQueries({ queryKey: ['pos-layaways'] }) }
  const fail = (e) => toast.error(e?.message ?? 'No se pudo completar la operación.')
  const outletOptions = (outlets.data?.data ?? []).map((o) => ({ value: o.id, label: o.name }))
  const known = useMemo(() => (sellables.data?.data ?? []).filter((s) => !s.requiresVariant).map((s) => ({ value: s.productId, label: `${s.name} · ${fmtMoney(s.price)}` })), [sellables.data])

  const create = useMutation({
    mutationFn: () => runly.posCustomers.createQuote({ outletId: form.outletId, contactId: form.contactId || undefined, validDays: Number(form.validDays) || 15, lines: form.lines.map((l) => ({ productId: l.productId, quantity: l.quantity })) }, token),
    onSuccess: () => { toast.success('Cotización creada.'); setForm(null); refresh() }, onError: fail,
  })
  const act = useMutation({
    mutationFn: ({ id, action, data }) => runly.posCustomers.quoteAction(id, action, data, token),
    onSuccess: (r, v) => { toast.success(v.action === 'convert' ? 'Cotización convertida: la venta está en Caja con los precios cotizados.' : 'Listo.'); setConvert(null); refresh() }, onError: fail,
  })
  const lay = useMutation({
    mutationFn: ({ orderId, action, data }) => runly.posCustomers.layawayAction(orderId, action, data, token),
    onSuccess: () => { toast.success('Apartado actualizado.'); setConfirm(null); setConvert(null); refresh() }, onError: fail,
  })
  const addLine = (productId) => {
    if (!productId || form.lines.some((l) => l.productId === productId)) return
    const label = known.find((k) => k.value === productId)?.label ?? productId
    setForm((f) => ({ ...f, lines: [...f.lines, { productId, label, quantity: '1' }] }))
  }
  // One main action per state; everything else lives in the "..." menu.
  const card = ({ key, name, total, detail, pill, main, menu }) => (
    <li key={key} className={`p-4 ${POS_CARD}`}>
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:gap-6">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3"><span className="text-sm font-semibold tabular-nums">{name}</span><span className="text-base font-bold tabular-nums">{total}</span></div>
          <div className="mt-1 flex items-end justify-between gap-3"><span className="min-w-0 text-xs text-[hsl(var(--muted-foreground))]">{detail}</span>{pill}</div>
        </div>
        {(main || menu.length > 0) && (
          <div className="flex items-center justify-end gap-2 md:w-60">
            {main && <Button type="button" variant={main.primary ? 'default' : 'outline'} className="flex-1 pointer-coarse:h-11" disabled={main.disabled} onClick={main.run}>{main.label}</Button>}
            {menu.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button type="button" variant="outline" size="icon" className="shrink-0 pointer-coarse:h-11 pointer-coarse:w-11" aria-label={`Más acciones de ${name}`}><MoreHorizontal size={18} aria-hidden /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>{name}</DropdownMenuLabel>
                  {menu.map((m) => <DropdownMenuItem key={m.label} onSelect={m.run}>{m.label}</DropdownMenuItem>)}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        )}
      </div>
    </li>
  )
  const quoteCard = (q) => {
    const open = canSell && ['DRAFT', 'SENT'].includes(q.status)
    const live = canSell && ['DRAFT', 'SENT', 'EXPIRED'].includes(q.status)
    const reprice = { label: 'Actualizar precios', run: () => act.mutate({ id: q.id, action: 'refresh' }) }
    return card({
      key: q.id, name: `Cotización #${q.number}`, total: fmtMoney(q.totalAmount), detail: `Vigente hasta ${fmtDate(q.validUntil)}`,
      pill: <StatusPill size="sm" tone={QUOTE_TONE[q.status]}>{QUOTE_LABEL[q.status] ?? q.status}</StatusPill>,
      main: open ? { label: 'Convertir', primary: true, run: () => setConvert({ quote: q, due: '' }) } : live ? reprice : null,
      menu: [
        ...(canSell && q.status === 'DRAFT' ? [{ label: 'Marcar enviada', run: () => act.mutate({ id: q.id, action: 'send' }) }] : []),
        ...(open ? [reprice] : []),
        ...(live ? [{ label: 'Cancelar', run: () => setConfirm({ kind: 'quote', id: q.id }) }] : []),
      ],
    })
  }
  const layawayCard = (l) => {
    const live = canSell && l.status === 'ACTIVE'
    return card({
      key: l.orderId, name: `Apartado #${l.orderNumber}`, total: fmtMoney(l.total),
      detail: <>Límite {fmtDate(l.dueDate)}<span className="mt-0.5 block">Anticipos {fmtMoney(l.advanced)} · <strong className="font-semibold text-[hsl(var(--foreground))]">Pendiente {fmtMoney(l.pending)}</strong></span></>,
      pill: <StatusPill size="sm" tone={l.overdue ? 'danger' : l.status === 'ACTIVE' ? 'brand' : 'neutral'}>{l.overdue ? 'Vencido' : LAY_LABEL[l.status] ?? l.status}</StatusPill>,
      main: live ? { label: 'Extender y reservar', run: () => setConvert({ layaway: l, due: '' }) } : null,
      menu: live ? [{ label: 'Cancelar', run: () => setConfirm({ kind: 'layaway', id: l.orderId }) }] : [],
    })
  }
  const loading = <div className="space-y-2">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-20 rounded-lg" />)}</div>
  const valid = form && form.outletId && form.lines.length > 0 && form.lines.every((l) => Number(l.quantity) > 0)

  return (
    <PosListPage title="Cotizaciones y apartados"
      actions={canSell && tab === 'quotes' ? <Button type="button" className="pointer-coarse:h-11" onClick={() => setForm({ outletId: outletOptions[0]?.value ?? '', contactId: '', validDays: '15', lines: [] })}><Plus size={14} aria-hidden /> <span>Nueva<span className="max-sm:sr-only"> cotización</span></span></Button> : null}>
      <ChipTabs ariaLabel="Sección" value={tab} onChange={setTab} tabs={[{ value: 'quotes', label: 'Cotizaciones', icon: FileText }, { value: 'layaways', label: 'Apartados', icon: CalendarClock }]} />

      {tab === 'quotes' && (quotes.isLoading ? loading : quotes.error ? <ErrorState title="No se pudieron cargar las cotizaciones" description={quotes.error.message} onRetry={quotes.refetch} />
        : (quotes.data?.data?.rows ?? []).length === 0 ? <EmptyState icon={FileText} title="Sin cotizaciones" description="Crea una cotización para respetar un precio unos días." />
        : <ul className="flex flex-col gap-2">{quotes.data.data.rows.map(quoteCard)}</ul>)}

      {tab === 'layaways' && (layaways.isLoading ? loading : layaways.error ? <ErrorState title="No se pudieron cargar los apartados" description={layaways.error.message} onRetry={layaways.refetch} />
        : (layaways.data?.data?.rows ?? []).length === 0 ? <EmptyState icon={CalendarClock} title="Sin apartados" description="Convierte una cotización en apartado para guardar la mercancía. Los anticipos se cobran en Caja." />
        : <ul className="flex flex-col gap-2">{layaways.data.data.rows.map(layawayCard)}</ul>)}

      <Dialog open={Boolean(form)} onOpenChange={(o) => { if (!o) setForm(null) }}>
        <DialogContent size="md">
          <DialogHeader icon={FileText}><DialogTitle>Nueva cotización</DialogTitle><DialogDescription>Elige los productos. El precio de hoy se respeta durante los días que indiques.</DialogDescription></DialogHeader>
          {form && (<div className="space-y-3">
            {outletOptions.length > 1 && <SelectField label="Sucursal" value={form.outletId} onChange={(v) => setForm((f) => ({ ...f, outletId: v?.target ? v.target.value : v, lines: [] }))} options={outletOptions} />}
            <SelectField label="Cliente (opcional)" value={form.contactId} onChange={(v) => setForm((f) => ({ ...f, contactId: v?.target ? v.target.value : v }))} options={[{ value: '', label: 'Sin cliente' }, ...((customers.data?.data?.rows ?? []).map((c) => ({ value: c.id, label: c.name })))]} />
            <ComboboxField label="Agregar producto" options={known} value="" onChange={addLine} onSearchChange={setSearch} placeholder="Buscar producto..." searchPlaceholder="Buscar producto..." loading={sellables.isFetching} />
            {form.lines.map((l, i) => (<div key={l.productId} className="flex items-end gap-2"><div className="min-w-0 flex-1 truncate text-sm">{l.label}</div>
              <TextField label="Cantidad" value={l.quantity} inputMode="decimal" onChange={(e) => setForm((f) => ({ ...f, lines: f.lines.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)) }))} className="w-28" />
              <Button type="button" variant="outline" size="icon" aria-label="Quitar" onClick={() => setForm((f) => ({ ...f, lines: f.lines.filter((_, j) => j !== i) }))}><Trash2 size={14} /></Button></div>))}
            {form.lines.length === 0 && <p className="text-sm text-[hsl(var(--muted-foreground))]">Agrega al menos un producto.</p>}
            <TextField label="Vigencia en días" value={form.validDays} inputMode="numeric" onChange={(e) => setForm((f) => ({ ...f, validDays: e.target.value }))} />
          </div>)}
          <DialogFooter><Button type="button" variant="outline" onClick={() => setForm(null)}>Cancelar</Button><Button type="button" disabled={!valid || create.isPending} onClick={() => create.mutate()}>Crear cotización</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(convert)} onOpenChange={(o) => { if (!o) setConvert(null) }}>
        <DialogContent size="md">
          <DialogHeader icon={CalendarClock}><DialogTitle>{convert?.quote ? 'Convertir cotización' : 'Extender apartado'}</DialogTitle>
            <DialogDescription>{convert?.quote ? 'Se crea la orden en tu caja abierta con los precios cotizados. Con fecha límite, queda como apartado y reserva la mercancía.' : 'Define la nueva fecha límite; la mercancía se vuelve a reservar si hay existencias libres.'}</DialogDescription></DialogHeader>
          {convert && <DateField label={convert.quote ? 'Fecha límite del apartado (opcional)' : 'Nueva fecha límite'} value={convert.due} onChange={(v) => setConvert((c) => ({ ...c, due: v?.target ? v.target.value : v }))} />}
          <DialogFooter><Button type="button" variant="outline" onClick={() => setConvert(null)}>Cancelar</Button>
            <Button type="button" disabled={act.isPending || lay.isPending || (!convert?.quote && !convert?.due)} onClick={() => convert.quote
              ? act.mutate({ id: convert.quote.id, action: 'convert', data: convert.due ? { layawayDueDate: dueIso(convert.due) } : {} })
              : lay.mutate({ orderId: convert.layaway.orderId, action: 'extend', data: { dueDate: dueIso(convert.due) } })}>{convert?.quote ? 'Convertir' : 'Extender'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog open={Boolean(confirm)} onOpenChange={(o) => { if (!o) setConfirm(null) }} title={confirm?.kind === 'quote' ? 'Cancelar cotización' : 'Cancelar apartado'}
        description={confirm?.kind === 'quote' ? 'La cotización dejará de poder convertirse.' : 'Se libera la mercancía reservada. Si hay anticipos, devuélvelos antes desde Caja.'} cancelLabel="Volver" confirmLabel={confirm?.kind === 'quote' ? 'Cancelar cotización' : 'Cancelar apartado'} destructive
        onConfirm={() => (confirm.kind === 'quote' ? act.mutate({ id: confirm.id, action: 'cancel' }, { onSuccess: () => setConfirm(null) }) : lay.mutate({ orderId: confirm.id, action: 'cancel' }))} />
    </PosListPage>
  )
}
