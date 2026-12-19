// apps/desktop/src/modules/runly.pos/screens/PosQuotesScreen.jsx
// F05-C quotes and layaways. A quote keeps its prices during its validity (convert never re-prices; "Actualizar" is the explicit way
// to re-quote). A layaway holds real stock; its advances are ordinary payments in Caja, never separate sales.
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge, Button, ComboboxField, ConfirmDialog, DateField, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, EmptyState, ErrorState, PageHeader, SegmentedControl, SelectField, Skeleton, TextField } from '@runly/ui'
import { CalendarClock, FileText, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../../auth/AuthProvider.jsx'
import { runly } from '../../../lib/runly.js'
import { fmtDate, fmtMoney } from '../analytics/analytics-format'
import { useTuckFloatingChat } from '../../../stores/shellLayout.js'

const QUOTE_TONE = { DRAFT: 'secondary', SENT: 'info', CONVERTED: 'success', CANCELLED: 'secondary', EXPIRED: 'destructive' }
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
    onSuccess: (r, v) => { toast.success(v.action === 'convert' ? 'Cotización convertida: la orden está en Caja con los precios cotizados.' : 'Listo.'); setConvert(null); refresh() }, onError: fail,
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
  const quoteActions = (q) => (<>
    {canSell && ['DRAFT', 'SENT'].includes(q.status) && <Button type="button" size="sm" onClick={() => setConvert({ quote: q, due: '' })}>Convertir</Button>}
    {canSell && ['DRAFT', 'SENT', 'EXPIRED'].includes(q.status) && <Button type="button" size="sm" variant="outline" onClick={() => act.mutate({ id: q.id, action: 'refresh' })}>Actualizar precios</Button>}
    {canSell && q.status === 'DRAFT' && <Button type="button" size="sm" variant="outline" onClick={() => act.mutate({ id: q.id, action: 'send' })}>Marcar enviada</Button>}
    {canSell && ['DRAFT', 'SENT', 'EXPIRED'].includes(q.status) && <Button type="button" size="sm" variant="outline" onClick={() => setConfirm({ kind: 'quote', id: q.id })}>Cancelar</Button>}
  </>)
  const layawayActions = (l) => (<>
    {canSell && l.status === 'ACTIVE' && <Button type="button" size="sm" variant="outline" onClick={() => setConvert({ layaway: l, due: '' })}>Extender y reservar</Button>}
    {canSell && l.status === 'ACTIVE' && <Button type="button" size="sm" variant="outline" onClick={() => setConfirm({ kind: 'layaway', id: l.orderId })}>Cancelar</Button>}
  </>)
  const quoteBadge = (q) => <Badge variant={QUOTE_TONE[q.status]}>{QUOTE_LABEL[q.status] ?? q.status}</Badge>
  const layawayBadge = (l) => <Badge variant={l.overdue ? 'destructive' : l.status === 'ACTIVE' ? 'info' : 'secondary'}>{l.overdue ? 'Vencido' : LAY_LABEL[l.status] ?? l.status}</Badge>
  const valid = form && form.outletId && form.lines.length > 0 && form.lines.every((l) => Number(l.quantity) > 0)

  return (
    <div className="flex flex-col gap-4 p-4">
      <PageHeader title="Cotizaciones y apartados" description="Las cotizaciones conservan su precio durante la vigencia. Un apartado reserva la mercancía; los anticipos se cobran en Caja y no son ventas nuevas."
        actions={canSell && tab === 'quotes' ? <Button type="button" onClick={() => setForm({ outletId: outletOptions[0]?.value ?? '', contactId: '', validDays: '15', lines: [] })}><Plus size={14} /> Nueva cotización</Button> : null} />
      <SegmentedControl ariaLabel="Sección" size="sm" value={tab} onChange={setTab} options={[{ value: 'quotes', label: 'Cotizaciones' }, { value: 'layaways', label: 'Apartados' }]} />

      {tab === 'quotes' && (quotes.isLoading ? <Skeleton className="h-40 w-full" /> : quotes.error ? <ErrorState title="No se pudieron cargar las cotizaciones" description={quotes.error.message} onRetry={quotes.refetch} />
        : (quotes.data?.data?.rows ?? []).length === 0 ? <EmptyState icon={FileText} title="Sin cotizaciones" description="Crea una cotización para fijar precios por unos días." /> : (
        <>
        {/* Phones: one card per quote, actions wrap inside the card instead of overflowing a table row. */}
        <ul className="flex flex-col gap-2 md:hidden">{quotes.data.data.rows.map((q) => (
          <li key={q.id} className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-3">
            <div className="flex items-center justify-between gap-2"><span className="text-sm font-semibold tabular-nums">Cotización #{q.number}</span>{quoteBadge(q)}</div>
            <div className="mt-1 flex items-end justify-between gap-2"><span className="text-xs text-[hsl(var(--muted-foreground))]">Vigente hasta {fmtDate(q.validUntil)}</span><span className="text-base font-bold tabular-nums">{fmtMoney(q.totalAmount)}</span></div>
            {canSell && <div className="mt-3 flex flex-wrap gap-2 [&>button]:flex-1">{quoteActions(q)}</div>}
          </li>))}</ul>
        <div className="hidden overflow-x-auto rounded-md border md:block"><table className="w-full text-sm"><thead className="bg-muted text-left text-xs"><tr><th className="p-2">Folio</th><th className="p-2">Estado</th><th className="p-2">Vigencia</th><th className="p-2 text-right">Total</th><th className="p-2" /></tr></thead>
          <tbody>{quotes.data.data.rows.map((q) => (
            <tr key={q.id} className="border-t"><td className="p-2 tabular-nums">#{q.number}</td><td className="p-2">{quoteBadge(q)}</td>
              <td className="p-2">{fmtDate(q.validUntil)}</td><td className="p-2 text-right tabular-nums">{fmtMoney(q.totalAmount)}</td>
              <td className="p-2"><div className="flex flex-wrap justify-end gap-1">{quoteActions(q)}</div></td></tr>))}</tbody></table></div>
        </>))}

      {tab === 'layaways' && (layaways.isLoading ? <Skeleton className="h-40 w-full" /> : layaways.error ? <ErrorState title="No se pudieron cargar los apartados" description={layaways.error.message} onRetry={layaways.refetch} />
        : (layaways.data?.data?.rows ?? []).length === 0 ? <EmptyState icon={CalendarClock} title="Sin apartados" description="Convierte una cotización en apartado para reservar la mercancía." /> : (
        <>
        <ul className="flex flex-col gap-2 md:hidden">{layaways.data.data.rows.map((l) => (
          <li key={l.orderId} className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-3">
            <div className="flex items-center justify-between gap-2"><span className="text-sm font-semibold tabular-nums">Apartado #{l.orderNumber}</span>{layawayBadge(l)}</div>
            <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">Límite {fmtDate(l.dueDate)}</p>
            <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
              <div><dt className="text-[hsl(var(--muted-foreground))]">Total</dt><dd className="font-semibold tabular-nums">{fmtMoney(l.total)}</dd></div>
              <div><dt className="text-[hsl(var(--muted-foreground))]">Anticipos</dt><dd className="font-semibold tabular-nums">{fmtMoney(l.advanced)}</dd></div>
              <div><dt className="text-[hsl(var(--muted-foreground))]">Pendiente</dt><dd className="font-semibold tabular-nums">{fmtMoney(l.pending)}</dd></div>
            </dl>
            {canSell && l.status === 'ACTIVE' && <div className="mt-3 flex flex-wrap gap-2 [&>button]:flex-1">{layawayActions(l)}</div>}
          </li>))}</ul>
        <div className="hidden overflow-x-auto rounded-md border md:block"><table className="w-full text-sm"><thead className="bg-muted text-left text-xs"><tr><th className="p-2">Orden</th><th className="p-2">Estado</th><th className="p-2">Límite</th><th className="p-2 text-right">Total</th><th className="p-2 text-right">Anticipos</th><th className="p-2 text-right">Pendiente</th><th className="p-2" /></tr></thead>
          <tbody>{layaways.data.data.rows.map((l) => (
            <tr key={l.orderId} className="border-t"><td className="p-2 tabular-nums">#{l.orderNumber}</td>
              <td className="p-2">{layawayBadge(l)}</td>
              <td className="p-2">{fmtDate(l.dueDate)}</td><td className="p-2 text-right tabular-nums">{fmtMoney(l.total)}</td><td className="p-2 text-right tabular-nums">{fmtMoney(l.advanced)}</td><td className="p-2 text-right tabular-nums">{fmtMoney(l.pending)}</td>
              <td className="p-2"><div className="flex flex-wrap justify-end gap-1">{layawayActions(l)}</div></td></tr>))}</tbody></table></div>
        </>))}

      <Dialog open={Boolean(form)} onOpenChange={(o) => { if (!o) setForm(null) }}>
        <DialogContent size="md">
          <DialogHeader icon={FileText}><DialogTitle>Nueva cotización</DialogTitle><DialogDescription>Los precios se calculan hoy con las promociones vigentes y se conservan durante la vigencia.</DialogDescription></DialogHeader>
          {form && (<div className="space-y-3">
            {outletOptions.length > 1 && <SelectField label="Sucursal" value={form.outletId} onChange={(v) => setForm((f) => ({ ...f, outletId: v?.target ? v.target.value : v, lines: [] }))} options={outletOptions} />}
            <SelectField label="Cliente (opcional)" value={form.contactId} onChange={(v) => setForm((f) => ({ ...f, contactId: v?.target ? v.target.value : v }))} options={[{ value: '', label: 'Sin cliente' }, ...((customers.data?.data?.rows ?? []).map((c) => ({ value: c.id, label: c.name })))]} />
            <ComboboxField label="Agregar producto" options={known} value="" onChange={addLine} onSearchChange={setSearch} placeholder="Buscar producto..." searchPlaceholder="Buscar producto..." loading={sellables.isFetching} />
            {form.lines.map((l, i) => (<div key={l.productId} className="flex items-end gap-2"><div className="min-w-0 flex-1 truncate text-sm">{l.label}</div>
              <TextField label="Cantidad" value={l.quantity} inputMode="decimal" onChange={(e) => setForm((f) => ({ ...f, lines: f.lines.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)) }))} className="w-28" />
              <Button type="button" variant="outline" size="icon" aria-label="Quitar" onClick={() => setForm((f) => ({ ...f, lines: f.lines.filter((_, j) => j !== i) }))}><Trash2 size={14} /></Button></div>))}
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
        description={confirm?.kind === 'quote' ? 'La cotización dejará de poder convertirse.' : 'Se libera la mercancía reservada. Si hay anticipos, devuélvelos antes desde Caja.'} confirmLabel="Cancelar" destructive
        onConfirm={() => (confirm.kind === 'quote' ? act.mutate({ id: confirm.id, action: 'cancel' }, { onSuccess: () => setConfirm(null) }) : lay.mutate({ orderId: confirm.id, action: 'cancel' }))} />
    </div>
  )
}
