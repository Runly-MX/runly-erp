// apps/desktop/src/modules/runly.pos/retail/components/OrderDetailDialog.jsx
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Button, CheckboxField, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, ErrorState, Skeleton, StatusPill, TextareaField } from '@runly/ui'
import { Ban, KeyRound, Receipt, ReceiptText, ShoppingBag, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import { runly } from '../../../../lib/runly.js'
import CommandFailureAlert from '../../../runly.catalog/components/CommandFailureAlert.jsx'
import FormDialog from '../../../runly.catalog/components/FormDialog.jsx'
import { usePosCommand } from '../hooks/usePosCommand.js'
import { classifyPosReadError } from '../lib/retailErrors.js'
import { ORDER_STATUS_META, formatMoney, formatQuantity, orderKey } from '../lib/retailRules.js'
import { writeSelection } from '../lib/posSelection.js'
import ReceiptDialog from './ReceiptDialog.jsx'
import RefundDialog from './RefundDialog.jsx'
import CancelSaleDialog from './CancelSaleDialog.jsx'

function when(value) {
  try { return new Date(value).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) } catch { return '' }
}

export default function OrderDetailDialog({ orderId, token, companyId, userProfile, capabilities, methods, outlets = [], onClose, onChanged }) {
  const [sub, setSub] = useState(null)
  const navigate = useNavigate()
  const query = useQuery({
    queryKey: ['pos-retail-order-detail', orderId, token],
    queryFn: () => runly.commerce.getOrder(orderId, token),
    enabled: Boolean(token && orderId),
  })
  const order = query.data?.data
  const money = (v) => formatMoney(v, order?.currency)
  const can = (key) => Boolean(userProfile?.isAdmin || userProfile?.permissions?.includes(key))
  const meta = order ? ORDER_STATUS_META[order.status] ?? { label: order.status, tone: 'neutral' } : null
  const netPaid = Number(order?.netPaidAmount ?? 0)
  const restaurant = order?.experience === 'RESTAURANT'
  const canCancel = ['DRAFT', 'OPEN', 'SENT', 'PARTIALLY_SERVED', 'SERVED'].includes(order?.status) && can('pos.orders.cancel')
  // F02-E2: an offline sale is refunded only by the terminal that made it until that terminal releases it.
  const deviceAuthority = order?.refundAuthority === 'DEVICE'
  const canRefund = capabilities.refund && netPaid > 0 && !['CANCELLED', 'REFUNDED'].includes(order.status) && !order.historicalCurrencyUnknown && !deviceAuthority
  // R06: a confirmed sale is cancelled whole while it has no refunds and its refund authority is the instance.
  const canCancelSale = capabilities.cancelSale && order?.status === 'PAID' && !order.cancellation && Number(order.refundedAmount ?? 0) === 0 && !order.refundAuthority && !order.historicalCurrencyUnknown
  // An unfinished counter sale goes on in the register and shift that opened it.
  const unfinished = order?.experience === 'RETAIL' && ['DRAFT', 'OPEN'].includes(order.status) && Boolean(order.terminalId)
  const register = useQuery({
    queryKey: ['pos-retail-context', companyId, order?.outletId, order?.terminalId, 'resume', token],
    queryFn: () => runly.commerce.context({ outletId: order.outletId, terminalId: order.terminalId }, token),
    enabled: Boolean(token && unfinished),
  })
  const shift = register.data?.data
  const canResume = unfinished && shift?.capabilities?.charge && shift.currentSession?.id === order.sessionId
  const resume = () => {
    writeSelection(userProfile?.id, companyId, { outletId: order.outletId, terminalId: order.terminalId })
    localStorage.setItem(orderKey(companyId, order.terminalId), order.id)
    navigate('/app/m/runly.pos/pos/caja')
  }
  const methodName = (id) => methods.find((m) => m.id === id)?.name ?? 'Pago'
  const changed = () => { query.refetch(); onChanged() }

  return (
    <>
      <Dialog open={!sub} onOpenChange={(v) => !v && onClose()}>
        <DialogContent size="xl" scrollable className="p-0 md:p-0">
          <div className="shrink-0 border-b border-[hsl(var(--border))] px-6 pb-1 pt-5 pr-12">
            <DialogHeader icon={ReceiptText}>
              <DialogTitle>{order ? (restaurant ? `${order.table?.name ?? 'Cuenta'} · cuenta #${order.orderNumber}` : `Venta #${order.orderNumber}`) : 'Orden'}</DialogTitle>
              <DialogDescription>{order ? [when(order.openedAt), order.source === 'OFFLINE_DEVICE' ? `Venta sin conexión, importada ${when(order.importedAt)}` : null, outlets.find((o) => o.id === order.outletId)?.name, restaurant && order.waiterName ? `Mesero: ${order.waiterName}` : null].filter(Boolean).join(' · ') : 'Cargando...'}</DialogDescription>
            </DialogHeader>
          </div>
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
            {query.isPending ? <Skeleton className="h-64" /> : query.isError ? (
              <ErrorState title="No se pudo abrir la venta" description={classifyPosReadError(query.error).message} onRetry={query.refetch} />
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  {order.cancellation ? <StatusPill tone="danger">Cancelada</StatusPill> : <StatusPill tone={meta.tone}>{meta.label}</StatusPill>}
                  {!order.cancellation && order.refundStatus !== 'NONE' && <StatusPill tone="warning">{order.refundStatus === 'FULL' ? 'Devuelta completa' : 'Devolución parcial'}</StatusPill>}
                  {order.historicalCurrencyUnknown && <StatusPill tone="warning">Moneda histórica desconocida: sólo consulta</StatusPill>}
                  {deviceAuthority && <StatusPill tone="neutral">Devoluciones sólo en su caja</StatusPill>}
                </div>
                {unfinished && register.isSuccess && !canResume && <p className="rounded-md border border-[hsl(var(--border))] px-3 py-2 text-sm text-[hsl(var(--muted-foreground))]">Esta venta quedó sin cobrar y su turno de caja ya no está abierto. {canCancel ? 'Cancélala y captúrala de nuevo si hace falta.' : 'Pide a un encargado que la cancele.'}</p>}
                {deviceAuthority && netPaid > 0 && (
                  <p className="rounded-md border border-[hsl(var(--border))] px-3 py-2 text-sm text-[hsl(var(--muted-foreground))]">
                    Esta venta se hizo sin conexión. Sólo la caja que la cobró puede devolverla hasta que la libere; así nunca se devuelve dos veces. Si la caja se perdió o fue retirada, un administrador puede transferir la autoridad.
                  </p>
                )}
                <section aria-label="Artículos">
                  <h3 className="mb-2 text-sm font-semibold text-[hsl(var(--foreground))]">Artículos</h3>
                  <ul className="divide-y divide-[hsl(var(--border))] rounded-xl border border-[hsl(var(--border))]">
                    {(order.lines ?? []).filter((l) => !l.voided).map((l) => (
                      <li key={l.id} className="flex items-start justify-between gap-3 px-3 py-2.5 text-sm">
                        <span className="min-w-0">
                          <span className="block font-semibold text-[hsl(var(--foreground))]">{l.productName}{l.variantLabel ? ` · ${l.variantLabel}` : ''}</span>
                          <span className="block text-xs text-[hsl(var(--muted-foreground))]">{formatQuantity(l.quantity)} × {money(l.unitPrice)}{Number(l.returnedQuantity) > 0 ? ` · devuelto ${formatQuantity(l.returnedQuantity)}` : ''}</span>
                          {l.note && <span className="block text-xs text-[hsl(var(--muted-foreground))]">Nota: {l.note}</span>}
                        </span>
                        <span className="font-semibold tabular-nums text-[hsl(var(--foreground))]">{money(l.totalAmount)}</span>
                      </li>
                    ))}
                  </ul>
                  <dl className="mt-2 space-y-1 text-sm">
                    <div className="flex justify-between text-[hsl(var(--muted-foreground))]"><dt>Impuestos</dt><dd className="tabular-nums">{money(order.taxAmount)}</dd></div>
                    <div className="flex justify-between font-bold text-[hsl(var(--foreground))]"><dt>Total</dt><dd className="tabular-nums">{money(order.totalAmount)} {order.currency}</dd></div>
                    <div className="flex justify-between text-[hsl(var(--muted-foreground))]"><dt>Cobrado</dt><dd className="tabular-nums">{money(order.paidAmount)}</dd></div>
                    {Number(order.refundedAmount) > 0 && <div className="flex justify-between text-[hsl(var(--muted-foreground))]"><dt>Devuelto</dt><dd className="tabular-nums">{money(order.refundedAmount)}</dd></div>}
                  </dl>
                </section>
                {(order.payments ?? []).length > 0 && (
                  <section aria-label="Pagos">
                    <h3 className="mb-2 text-sm font-semibold text-[hsl(var(--foreground))]">Pagos</h3>
                    <ul className="space-y-1 rounded-xl border border-[hsl(var(--border))] p-3 text-sm">
                      {order.payments.map((p) => (
                        <li key={p.id} className="flex flex-wrap justify-between gap-2">
                          <span className="text-[hsl(var(--foreground))]">{methodName(p.paymentMethodId)}{p.reference ? ` · ref. ${p.reference}` : ''}</span>
                          <span className="tabular-nums text-[hsl(var(--foreground))]">{money(p.amount)}{p.tenderedAmount ? ` · recibido ${money(p.tenderedAmount)} · cambio ${money(p.changeAmount)}` : ''}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                {(order.refunds ?? []).length > 0 && (
                  <section aria-label="Devoluciones">
                    <h3 className="mb-2 text-sm font-semibold text-[hsl(var(--foreground))]">Devoluciones</h3>
                    <ul className="space-y-1 rounded-xl border border-[hsl(var(--border))] p-3 text-sm">
                      {order.refunds.map((r) => (
                        <li key={r.id} className="flex flex-wrap justify-between gap-2">
                          <span className="text-[hsl(var(--foreground))]">{r.folioText ?? 'Devolución'} · {when(r.createdAt)} · {r.source === 'OFFLINE_DEVICE' ? 'en caja sin conexión' : 'en línea'}{r.reason ? ` · ${r.reason}` : ''}</span>
                          <span className="tabular-nums text-[hsl(var(--foreground))]">{money(r.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                {(order.receipts ?? []).length > 0 && (
                  <section aria-label="Comprobantes">
                    <h3 className="mb-2 text-sm font-semibold text-[hsl(var(--foreground))]">Comprobantes</h3>
                    <ul className="flex flex-wrap gap-2">
                      {order.receipts.map((r) => (
                        <li key={r.id}>
                          <Button variant="outline" onClick={() => setSub({ kind: 'receipt', id: r.id })}>
                            <Receipt className="h-4 w-4" aria-hidden="true" />{r.kind === 'CANCELLATION' ? 'Cancelación' : r.kind === 'REFUND' ? 'Devolución' : r.kind === 'REPRINT' ? 'Copia' : 'Venta'} {r.folioText ?? `#${r.receiptNumber}`}{r.folioText && <span className="text-xs font-normal text-[hsl(var(--muted-foreground))]">Ref. anterior #{r.receiptNumber}</span>}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </>
            )}
          </div>
          <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-[hsl(var(--border))] px-6 py-4 sm:flex-row sm:justify-end">
            <Button variant="outline" size="lg" onClick={onClose}>Cerrar</Button>
            {canResume && <Button size="lg" className="sm:order-last" onClick={resume}><ShoppingBag className="h-4 w-4" aria-hidden="true" />Continuar venta</Button>}
            {canCancel && <Button variant="outline" size="lg" className="text-red-800 dark:text-red-300" onClick={() => setSub({ kind: 'cancel' })}><Ban className="h-4 w-4" aria-hidden="true" />Cancelar venta</Button>}
            {deviceAuthority && can('identity.devices.revoke') && <Button variant="outline" size="lg" onClick={() => setSub({ kind: 'authority' })}><KeyRound className="h-4 w-4" aria-hidden="true" />Transferir autoridad</Button>}
            {canCancelSale && <Button variant="outline" size="lg" className="text-red-800 dark:text-red-300" onClick={() => setSub({ kind: 'cancelSale' })}><Ban className="h-4 w-4" aria-hidden="true" />Cancelar venta</Button>}
            {canRefund && !order.cancellation && <Button size="lg" onClick={() => setSub({ kind: 'refund' })}><Undo2 className="h-4 w-4" aria-hidden="true" />Devolver</Button>}
          </div>
        </DialogContent>
      </Dialog>

      {sub?.kind === 'receipt' && <ReceiptDialog receiptId={sub.id} token={token} onClose={() => setSub(null)} />}
      {sub?.kind === 'cancel' && order && (
        <CancelDialog order={order} token={token} onClose={() => setSub(null)} onDone={() => { setSub(null); toast.success('Venta cancelada'); changed() }} onRefundInstead={() => setSub({ kind: 'refund' })} />
      )}
      {sub?.kind === 'cancelSale' && order && (
        <CancelSaleDialog order={order} token={token} companyId={companyId} userId={userProfile?.id} methods={methods} onClose={() => { setSub(null); changed() }} onDone={changed} onReceipt={(id) => setSub({ kind: 'receipt', id })} />
      )}
      {sub?.kind === 'authority' && order && (
        <AuthorityDialog order={order} token={token} onClose={() => setSub(null)} onDone={() => { setSub(null); toast.success('Autoridad transferida a la instancia'); changed() }} />
      )}
      {sub?.kind === 'refund' && order && (
        <RefundDialog order={order} token={token} companyId={companyId} userId={userProfile?.id} methods={methods} onClose={() => { setSub(null); changed() }} onReceipt={(id) => setSub({ kind: 'receipt', id })} />
      )}
    </>
  )
}

function CancelDialog({ order, token, onClose, onDone, onRefundInstead }) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const command = usePosCommand({
    prefix: 'pos-cancel', scope:order.id,
    run: (body, options) => runly.commerce.cancel(order.id, body, token, options),
    onSuccess: onDone,
  })
  const refundRequired = command.failure?.code === 'REFUND_REQUIRED'
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && !command.isPending && onClose()}
      icon={Ban}
      tone="destructive"
      title={`Cancelar ${order.experience === 'RESTAURANT' ? 'cuenta' : 'venta'} #${order.orderNumber}`}
      description="La venta queda cancelada y no se puede cobrar. No hay pagos que devolver."
      size="md"
      onSubmit={() => {
        if (!reason.trim()) { setError('Escribe el motivo de la cancelación.'); return }
        setError('')
        command.mutate({ expectedVersion: order.version, reason: reason.trim() })
      }}
      footer={(
        <>
          <Button type="button" variant="outline" size="lg" onClick={onClose} disabled={command.isPending}>Volver</Button>
          {refundRequired
            ? <Button type="button" size="lg" onClick={onRefundInstead}>Devolver lo cobrado</Button>
            : <Button type="submit" variant="destructive" size="lg" loading={command.isPending} disabled={command.failure?.kind === 'lost'}>Cancelar venta</Button>}
        </>
      )}
    >
      <CommandFailureAlert failure={command.failure} onRetry={command.retry} retrying={command.isPending} />
      <TextareaField label="Motivo" required value={reason} onChange={(e) => setReason(e.target.value)} error={error} rows={3} maxLength={500} />
    </FormDialog>
  )
}

/** F02-E2: audited transfer of refund authority from a revoked terminal (the API enforces every condition). */
function AuthorityDialog({ order, token, onClose, onDone }) {
  const [note, setNote] = useState('')
  const [accept, setAccept] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    setBusy(true); setError('')
    try { await runly.posCommercial.transferRefundAuthority(order.id, { note, acceptUnrecovered: accept }, token); onDone() }
    catch (e) { setError(e?.message ?? 'No se pudo transferir la autoridad') }
    finally { setBusy(false) }
  }
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent size="md">
        <DialogHeader icon={KeyRound}>
          <DialogTitle>Transferir autoridad de devolución</DialogTitle>
          <DialogDescription>Venta #{order.orderNumber}. Sólo procede si la caja fue revocada y no tiene operaciones pendientes. Normalmente se requiere importar antes su recuperación.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <TextareaField label="Motivo" required rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          <CheckboxField label="La caja se perdió o su clave está comprometida: acepto que devoluciones hechas en ella lleguen después como conflicto" checked={accept} onChange={(e) => setAccept(Boolean(e?.target ? e.target.checked : e))} />
          {error && <p className="text-sm text-red-800 dark:text-red-300" role="alert">{error}</p>}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
          <Button type="button" disabled={note.trim().length < 10 || busy} onClick={submit}>Transferir</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
