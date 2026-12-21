import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, CheckboxField, DataTable, ErrorState, SelectField, Sheet, SheetContent, SheetHeader, SheetTitle, StatusPill, TextareaField } from '@runly/ui'
import { LifeBuoy } from 'lucide-react'
import { toast } from 'sonner'
import { runly } from '../../../lib/runly.js'
import { useAuth } from '../../../auth/AuthProvider.jsx'
import { SiteSectionHeader } from '../components/SiteSectionHeader.jsx'
import { useWebsiteCapabilities } from '../hooks/useWebsite.js'
import { describeError } from '../lib/websiteErrors.js'
import { formatMoney, orderStatus, REQUEST_KIND, REQUEST_STATUS_OPTIONS, requestStatus } from '../lib/orders.js'

const formatDate = (value) => (value ? new Date(value).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : '—')
const AUTHOR = { customer: 'Cliente', staff: 'Equipo' }

function RequestSheet({ siteId, id, token, canManage, onClose }) {
  const queryClient = useQueryClient()
  const [reply, setReply] = useState('')
  const [internal, setInternal] = useState(false)
  const detail = useQuery({ queryKey: ['website-request', siteId, id], queryFn: () => runly.website.getCustomerRequest(siteId, id, token), enabled: Boolean(token && id) })
  const refresh = () => { queryClient.invalidateQueries({ queryKey: ['website-requests', siteId] }); queryClient.invalidateQueries({ queryKey: ['website-request', siteId, id] }) }
  const send = useMutation({
    mutationFn: () => runly.website.replyCustomerRequest(siteId, id, { body: reply, internal }, token),
    onSuccess: () => { toast.success(internal ? 'Nota interna guardada' : 'Respuesta enviada'); setReply(''); refresh() },
    onError: (error) => toast.error(describeError(error).message),
  })
  const status = useMutation({
    mutationFn: (to) => runly.website.setCustomerRequestStatus(siteId, id, to, token),
    onSuccess: () => { toast.success('Estado actualizado'); refresh() },
    onError: (error) => toast.error(describeError(error).message),
  })
  const r = detail.data?.data
  return <Sheet open={Boolean(id)} onOpenChange={(open) => { if (!open) onClose() }}>
    <SheetContent>
      <SheetHeader><SheetTitle>{r ? `Solicitud n.º ${r.number}` : 'Solicitud'}</SheetTitle></SheetHeader>
      {detail.isError && <ErrorState title="No se pudo abrir la solicitud" description={describeError(detail.error).message} onRetry={() => detail.refetch()} />}
      {r && <div className="space-y-5 overflow-y-auto p-4 text-sm">
        <div className="flex flex-wrap items-center gap-2"><StatusPill tone={requestStatus(r.status).tone} size="sm">{requestStatus(r.status).label}</StatusPill><span>{REQUEST_KIND[r.kind]}</span><span className="text-[hsl(var(--muted-foreground))]">{formatDate(r.createdAt)}</span></div>
        <section className="space-y-1">
          <h3 className="font-semibold">{r.subject}</h3>
          <p>{r.customer.name ?? '—'}{r.customer.email ? ` · ${r.customer.email}` : ''}</p>
          {r.order && <p>Pedido #{r.order.number} · {orderStatus(r.order.status).label} · {formatMoney(r.order.total, r.order.currency)}</p>}
          {r.lines?.length > 0 && <ul className="list-disc pl-5">{r.lines.map((l, i) => <li key={i}>{l.quantity} × {l.name ?? l.lineId}</li>)}</ul>}
          {r.kind === 'return' && <p className="text-xs text-[hsl(var(--muted-foreground))]">Para devolver el dinero abre el pedido en Pedidos y emite el reembolso; ahí eliges qué piezas vuelven al inventario.</p>}
        </section>
        {canManage && <SelectField label="Estado" value={r.status} onChange={(v) => { if (v && v !== r.status) status.mutate(v) }} options={REQUEST_STATUS_OPTIONS} disabled={status.isPending} />}
        <ol className="space-y-3">{r.messages.map((m, i) => <li key={i} className={`rounded-lg border p-3 ${m.internal ? 'border-dashed bg-[hsl(var(--muted))]' : ''}`}>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">{AUTHOR[m.author] ?? m.author}{m.internal ? ' · nota interna' : ''} · {formatDate(m.at)}</p>
          <p className="whitespace-pre-wrap">{m.body}</p>
        </li>)}</ol>
        {canManage && <div className="space-y-2">
          <TextareaField label={internal ? 'Nota interna' : 'Respuesta al cliente'} value={reply} onChange={(e) => setReply(e.target.value)} maxLength={4000} hint={internal ? 'Solo la ve tu equipo.' : 'El cliente la ve en Mi cuenta.'} />
          <CheckboxField label="Nota interna (no se muestra al cliente)" checked={internal} onChange={(e) => setInternal(e.target.checked)} />
          <Button type="button" disabled={!reply.trim() || send.isPending} onClick={() => send.mutate()}>{internal ? 'Guardar nota' : 'Enviar respuesta'}</Button>
        </div>}
      </div>}
    </SheetContent>
  </Sheet>
}

// "Solicitudes": returns, cancellations and support requests customers open from their site account.
export default function WebsiteRequestsScreen({ siteId }) {
  const { session } = useAuth()
  const token = session?.access_token
  const caps = useWebsiteCapabilities(siteId)
  const [status, setStatus] = useState('all')
  const [kind, setKind] = useState('all')
  const [openId, setOpenId] = useState(null)
  const query = { ...(status !== 'all' ? { status } : {}), ...(kind !== 'all' ? { kind } : {}) }
  const list = useQuery({ queryKey: ['website-requests', siteId, query], queryFn: () => runly.website.listCustomerRequests(siteId, query, token), enabled: Boolean(token && siteId) })
  const columns = useMemo(() => [
    { id: 'number', header: 'Solicitud', accessorFn: (r) => r.number, cell: ({ row }) => <button type="button" className="font-medium underline-offset-2 hover:underline" onClick={() => setOpenId(row.original.id)}>n.º {row.original.number}</button> },
    { id: 'kind', header: 'Tipo', accessorFn: (r) => REQUEST_KIND[r.kind] },
    { id: 'subject', header: 'Asunto', accessorFn: (r) => r.subject },
    { id: 'customer', header: 'Cliente', accessorFn: (r) => r.customer.name ?? r.customer.email ?? '—' },
    { id: 'status', header: 'Estado', accessorFn: (r) => r.status, cell: ({ row }) => { const s = requestStatus(row.original.status); return <StatusPill tone={s.tone} size="sm">{s.label}</StatusPill> } },
    { id: 'date', header: 'Fecha', accessorFn: (r) => r.createdAt, cell: ({ row }) => formatDate(row.original.createdAt) },
  ], [])
  return (
    <div className="space-y-4 p-4 md:p-6">
      <SiteSectionHeader icon={LifeBuoy} tone="emerald" title="Solicitudes" description="Devoluciones, cancelaciones y soporte que tus clientes piden desde su cuenta del sitio." />
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label="Estado" value={status} onChange={(v) => setStatus(v ?? 'all')} options={[{ value: 'all', label: 'Todos' }, ...REQUEST_STATUS_OPTIONS]} />
        <SelectField label="Tipo" value={kind} onChange={(v) => setKind(v ?? 'all')} options={[{ value: 'all', label: 'Todos' }, ...Object.entries(REQUEST_KIND).map(([value, label]) => ({ value, label }))]} />
      </div>
      {list.isError ? <ErrorState title={describeError(list.error).title} description={describeError(list.error).message} onRetry={() => list.refetch()} /> : (
        <DataTable mobileCards columns={columns} data={list.data?.data ?? []} getRowId={(r) => r.id} isLoading={list.isPending} showToolbar={false} pageSize={10} stateKey={`website-requests-${siteId}`} emptyIcon={LifeBuoy}
          emptyTitle={status !== 'all' || kind !== 'all' ? 'Sin solicitudes con esos filtros' : 'Aún no hay solicitudes'} emptyDescription="Aparecen aquí cuando un cliente pide una devolución, una cancelación o ayuda." />
      )}
      <RequestSheet siteId={siteId} id={openId} token={token} canManage={caps.effectivePermissions?.includes('website.orders.manage')} onClose={() => setOpenId(null)} />
    </div>
  )
}
