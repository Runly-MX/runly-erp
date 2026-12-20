import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, AlertDescription, AlertTitle, Button, ConfirmDialog, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, ErrorState, Sheet, SheetContent, SheetHeader, SheetTitle, StatusPill, TextareaField, TextField } from '@runly/ui'
import { AlertTriangle, ReceiptText, Truck } from 'lucide-react'
import { toast } from 'sonner'
import { runly } from '../../../lib/runly.js'
import { describeError } from '../lib/websiteErrors.js'
import { eventLabel, formatMoney, fulfillmentLabel, nextFulfillment, orderStatus, REQUEST_KIND, requestStatus } from '../lib/orders.js'

const formatDate = (value) => (value ? new Date(value).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : '—')
const newKey = () => `adm-${crypto.randomUUID().replaceAll('-', '')}`
const addressText = (a) => (a ? [a.recipient, a.line1, a.line2, `${a.city}${a.region ? `, ${a.region}` : ''}`, `CP ${a.postalCode}`, a.phone].filter(Boolean).join(' · ') : null)

function RefundDialog({ order, open, onOpenChange, onDone, siteId, token }) {
  const remaining = Math.max(0, (order.payment?.paidAmount ?? order.total) - order.refunded)
  const [amount, setAmount] = useState(String(remaining.toFixed(2)))
  const [reason, setReason] = useState('')
  const [restock, setRestock] = useState({})
  const [key] = useState(newKey) // one key per dialog: a double click or a lost response never refunds twice
  const refund = useMutation({
    mutationFn: () => runly.website.refundOrder(siteId, order.id, { amount: Number(amount), reason: reason || null, restock: Object.entries(restock).filter(([, q]) => q > 0).map(([lineId, quantity]) => ({ lineId, quantity })) }, key, token),
    onSuccess: () => { toast.success('Reembolso emitido'); onDone(); onOpenChange(false) },
    onError: (error) => toast.error(describeError(error).message),
  })
  const value = Number(amount)
  const valid = Number.isFinite(value) && value > 0 && value <= remaining + 1e-9
  return <Dialog open={open} onOpenChange={(o) => { if (!refund.isPending) onOpenChange(o) }}>
    <DialogContent size="md">
      <DialogHeader icon={ReceiptText}>
        <DialogTitle>Reembolsar pedido #{order.number}</DialogTitle>
        <DialogDescription>Se devuelve el dinero por Stripe. Disponible para reembolsar: {formatMoney(remaining, order.currency)}.</DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        <TextField label="Importe" type="number" inputMode="decimal" min="0.01" step="0.01" max={remaining} value={amount} onChange={(e) => setAmount(e.target.value)} error={valid ? undefined : 'Escribe un importe entre 0.01 y el disponible.'} />
        <TextareaField label="Motivo (opcional)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Reponer inventario</legend>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">Marca las piezas que regresan al almacén. Las demás no vuelven al inventario.</p>
          {order.lines.filter((l) => l.quantity - l.refundedQuantity > 0).map((l) => (
            <div key={l.id} className="flex items-center justify-between gap-3">
              <span className="text-sm">{l.name}{l.variantLabel ? ` (${l.variantLabel})` : ''}</span>
              <TextField aria-label={`Piezas a reponer de ${l.name}`} type="number" min="0" max={l.quantity - l.refundedQuantity} value={String(restock[l.id] ?? 0)} onChange={(e) => setRestock({ ...restock, [l.id]: Math.min(l.quantity - l.refundedQuantity, Math.max(0, Math.floor(Number(e.target.value) || 0))) })} className="w-24" />
            </div>
          ))}
        </fieldset>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={refund.isPending}>Cancelar</Button>
        <Button type="submit" onClick={() => refund.mutate()} disabled={!valid || refund.isPending}>{refund.isPending ? 'Reembolsando…' : `Reembolsar ${valid ? formatMoney(value, order.currency) : ''}`}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
}

export function OrderDetailSheet({ siteId, orderId, token, canManage, canRefund, onClose }) {
  const queryClient = useQueryClient()
  const [tracking, setTracking] = useState({ carrier: '', number: '', url: '' })
  const [note, setNote] = useState('')
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [refundOpen, setRefundOpen] = useState(false)
  const detail = useQuery({ queryKey: ['website-order', siteId, orderId], queryFn: () => runly.website.getOrder(siteId, orderId, token), enabled: Boolean(token && siteId && orderId) })
  const refresh = () => { queryClient.invalidateQueries({ queryKey: ['website-orders', siteId] }); queryClient.invalidateQueries({ queryKey: ['website-order', siteId, orderId] }) }
  const run = (fn, ok) => ({ mutationFn: fn, onSuccess: () => { toast.success(ok); refresh() }, onError: (error) => toast.error(describeError(error).message) })
  const verify = useMutation(run(() => runly.website.verifyOrder(siteId, orderId, token), 'Pedido actualizado con Stripe'))
  const fulfill = useMutation(run((to) => runly.website.fulfillOrder(siteId, orderId, { status: to, ...(to === 'shipped' ? { tracking } : {}) }, token), 'Entrega actualizada'))
  const addNote = useMutation({ ...run(() => runly.website.addOrderNote(siteId, orderId, note, token), 'Nota guardada'), onSettled: () => setNote('') })
  const cancel = useMutation({ ...run(() => runly.website.cancelOrder(siteId, orderId, 'Cancelado por la tienda', token), 'Pedido cancelado e inventario liberado'), onSettled: () => setConfirmCancel(false) })
  const order = detail.data?.data
  const next = order ? nextFulfillment(order) : []
  return <Sheet open={Boolean(orderId)} onOpenChange={(open) => { if (!open) onClose() }}>
    <SheetContent>
      <SheetHeader><SheetTitle>{order ? `Pedido #${order.number}` : 'Pedido'}</SheetTitle></SheetHeader>
      {detail.isError && <ErrorState title="No se pudo abrir el pedido" description={describeError(detail.error).message} onRetry={() => detail.refetch()} />}
      {order && <div className="space-y-5 overflow-y-auto p-4 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill tone={orderStatus(order.status).tone} size="sm">{orderStatus(order.status).label}</StatusPill>
          {['paid', 'partially_refunded', 'review'].includes(order.status) && <StatusPill tone="neutral" size="sm">{fulfillmentLabel(order.fulfillmentStatus)}</StatusPill>}
          <span className="text-[hsl(var(--muted-foreground))]">{formatDate(order.paidAt ?? order.createdAt)}</span>
        </div>
        {order.status === 'review' && <Alert variant="warning" role="status"><AlertTriangle className="h-4 w-4" aria-hidden="true" /><div><AlertTitle>Revisa este pedido</AlertTitle><AlertDescription>El pago llegó con un importe distinto o sin inventario suficiente. Confírmalo con el cliente; puedes reembolsarlo.</AlertDescription></div></Alert>}
        <section className="space-y-1">
          <h3 className="font-semibold">Cliente</h3>
          <p>{order.customer.name ?? '—'}{order.customer.email ? ` · ${order.customer.email}` : ''}{order.customer.phone ? ` · ${order.customer.phone}` : ''}</p>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">{order.customer.accountId ? 'Compró con su cuenta del sitio' : 'Compra como visitante'}{order.customer.contactId ? ' · vinculado a Contactos' : ''}</p>
          {order.shippingMethod && <p>{order.shippingMethod.kind === 'pickup' ? 'Recoge en tienda' : 'Envío a domicilio'}: {order.shippingMethod.name}</p>}
          {addressText(order.shippingAddress) && <p>{addressText(order.shippingAddress)}</p>}
        </section>
        <ul className="divide-y rounded-lg border">
          {order.lines.map((line) => <li key={line.id} className="flex justify-between gap-3 p-3">
            <span>{line.quantity} × {line.name}{line.variantLabel ? ` (${line.variantLabel})` : ''}{line.refundedQuantity ? <span className="block text-xs text-[hsl(var(--muted-foreground))]">{line.refundedQuantity} repuestas al inventario</span> : null}</span>
            <span>{formatMoney(line.unitPrice != null ? Math.round(line.unitPrice * line.quantity * 100) / 100 : line.lineTotal, order.currency)}</span>
          </li>)}
        </ul>
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
          <dt>Subtotal</dt><dd className="text-right">{formatMoney(order.subtotal, order.currency)}</dd>
          {order.discount > 0 && <><dt>Descuentos{order.couponCode ? ` (${order.couponCode})` : ''}</dt><dd className="text-right">−{formatMoney(order.discount, order.currency)}</dd></>}
          {order.shipping > 0 && <><dt>Envío</dt><dd className="text-right">{formatMoney(order.shipping, order.currency)}</dd></>}
          <dt className="font-semibold">Total</dt><dd className="text-right font-semibold">{formatMoney(order.total, order.currency)}</dd>
          {order.refunded > 0 && <><dt>Reembolsado</dt><dd className="text-right">{formatMoney(order.refunded, order.currency)}</dd></>}
        </dl>
        <p className="text-xs text-[hsl(var(--muted-foreground))]">Inventario: {{ held: `apartado hasta ${formatDate(order.reservation?.until)}`, consumed: 'descontado por la venta', released: 'liberado', none: 'sin apartar' }[order.reservation?.state] ?? '—'}</p>

        {canManage && <div className="flex flex-wrap gap-2">
          {order.status === 'pending' && <Button type="button" variant="outline" disabled={verify.isPending} onClick={() => verify.mutate()}>Consultar pago en Stripe</Button>}
          {order.status === 'pending' && <Button type="button" variant="outline" onClick={() => setConfirmCancel(true)}>Cancelar pedido</Button>}
          {canRefund && ['paid', 'partially_refunded', 'review'].includes(order.status) && <Button type="button" variant="outline" onClick={() => setRefundOpen(true)}>Reembolsar</Button>}
        </div>}

        {canManage && next.length > 0 && <section className="space-y-2 rounded-lg border p-3">
          <h3 className="flex items-center gap-2 font-semibold"><Truck className="h-4 w-4" aria-hidden="true" />Entrega</h3>
          {next.includes('shipped') && <div className="grid gap-2 sm:grid-cols-2">
            <TextField label="Paquetería" value={tracking.carrier} onChange={(e) => setTracking({ ...tracking, carrier: e.target.value })} maxLength={80} />
            <TextField label="Número de guía" value={tracking.number} onChange={(e) => setTracking({ ...tracking, number: e.target.value })} maxLength={120} />
            <div className="sm:col-span-2"><TextField label="Enlace de rastreo (https)" value={tracking.url} onChange={(e) => setTracking({ ...tracking, url: e.target.value })} maxLength={500} /></div>
          </div>}
          <div className="flex flex-wrap gap-2">{next.map((to) => <Button key={to} type="button" variant={to === 'cancelled' ? 'outline' : 'default'} disabled={fulfill.isPending} onClick={() => fulfill.mutate(to)}>{to === 'cancelled' ? 'Cancelar entrega' : `Marcar: ${fulfillmentLabel(to)}`}</Button>)}</div>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">El cliente ve cada cambio y la guía en Mis pedidos.</p>
        </section>}

        {order.requests?.length > 0 && <section className="space-y-1">
          <h3 className="font-semibold">Solicitudes del cliente</h3>
          <ul className="space-y-1">{order.requests.map((r) => <li key={r.id}>n.º {r.requestNumber ?? r.number} · {REQUEST_KIND[r.kind]} · {requestStatus(r.status).label} · {r.subject}</li>)}</ul>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">Respóndelas en la sección Solicitudes.</p>
        </section>}

        <section className="space-y-2">
          <h3 className="font-semibold">Historial</h3>
          <ol className="space-y-1 border-l pl-3">{order.events.map((e, i) => <li key={i}><span className="text-xs text-[hsl(var(--muted-foreground))]">{formatDate(e.at)}{e.public ? '' : ' · interno'}</span><br />{eventLabel(e)}</li>)}</ol>
          {canManage && <div className="space-y-2"><TextareaField label="Nota interna" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} hint="Solo la ve tu equipo." /><Button type="button" variant="outline" disabled={!note.trim() || addNote.isPending} onClick={() => addNote.mutate()}>Guardar nota</Button></div>}
        </section>
      </div>}
      <ConfirmDialog open={confirmCancel} onOpenChange={setConfirmCancel} title={`¿Cancelar el pedido #${order?.number ?? ''}?`} description="El pago aún no se confirmó. Se cierra la sesión de pago y las piezas apartadas vuelven al inventario." confirmLabel="Cancelar pedido" cancelLabel="Volver" loading={cancel.isPending} onConfirm={() => cancel.mutate()} />
      {order && refundOpen && <RefundDialog order={order} open={refundOpen} onOpenChange={setRefundOpen} onDone={refresh} siteId={siteId} token={token} />}
    </SheetContent>
  </Sheet>
}
