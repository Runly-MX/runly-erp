// apps/desktop/src/modules/runly.pos/retail/components/CancelSaleDialog.jsx
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button, ErrorState, Skeleton, TextField, TextareaField } from '@runly/ui'
import { Ban, CircleCheck, Info } from 'lucide-react'
import { runly } from '../../../../lib/runly.js'
import CommandFailureAlert from '../../../runly.catalog/components/CommandFailureAlert.jsx'
import FormDialog from '../../../runly.catalog/components/FormDialog.jsx'
import { usePosCommand } from '../hooks/usePosCommand.js'
import { useCardRefund } from '../hooks/useCardRefund.js'
import { classifyPosError } from '../lib/retailErrors.js'
import { formatMoney, formatQuantity, selectionKey } from '../lib/retailRules.js'

function savedSelection(userId, companyId) {
  try { return JSON.parse(localStorage.getItem(selectionKey(userId, companyId)) ?? 'null') ?? {} } catch { return {} }
}

// R06: commercial cancellation of a CONFIRMED sale. The sale and its folio stay; the whole sale is compensated
// (cash out of the open register, stock back) and a CANCELADO document is issued. Not a CFDI cancellation.
export default function CancelSaleDialog({ order, token, companyId, userId, methods, onClose, onReceipt, onDone }) {
  const [reason, setReason] = useState('')
  const [references, setReferences] = useState({})
  const [errors, setErrors] = useState({})
  const [done, setDone] = useState(null)
  const money = (v) => formatMoney(v, order.currency)
  const selection = savedSelection(userId, companyId)
  const sameOutlet = selection.outletId === order.outletId && selection.terminalId
  const sessionQuery = useQuery({
    queryKey: ['pos-retail-cancel-session', selection.outletId, selection.terminalId, token],
    queryFn: () => runly.commerce.currentSession({ outletId: selection.outletId, terminalId: selection.terminalId }, token),
    enabled: Boolean(token && sameOutlet),
  })
  const session = sessionQuery.data?.data ?? null
  const captured = (order.payments ?? []).filter((p) => p.status === 'CAPTURED')
  const kindOf = (p) => methods.find((m) => m.id === p.paymentMethodId)?.kind ?? 'UNKNOWN'
  const cards = useCardRefund(captured.filter((p) => kindOf(p) === 'CARD').map((p) => p.id), token)
  const byHand = captured.filter((p) => kindOf(p) !== 'CASH' && !cards.automatic(p.id))
  const lines = (order.lines ?? []).filter((l) => !l.voided)
  const command = usePosCommand({
    prefix: 'pos-cancel-sale', scope: order.id, terminalId: selection.terminalId,
    run: (body, options) => runly.commerce.cancelSale(order.id, body, token, options),
    onSuccess: (res) => { setDone(res.data); onDone?.() },
  })
  const blocked = !sameOutlet ? 'Para cancelar, abre en Caja la caja de la sucursal donde se hizo la venta.' : sessionQuery.isSuccess && !session ? 'La caja seleccionada está cerrada. Ábrela antes de cancelar.' : null

  async function submit() {
    if (done) { onClose(); return }
    const next = {}
    if (!reason.trim()) next.reason = 'Escribe el motivo de la cancelación.'
    byHand.forEach((p) => { if (!references[p.id]?.trim()) next[p.id] = 'Escribe la referencia de la devolución hecha en la terminal o banco.' })
    setErrors(next)
    if (Object.keys(next).length || cards.pending) return
    const back = await cards.run(captured.filter((p) => cards.automatic(p.id)).map((p) => ({ id: p.id, amount: p.amount })))
    if (!back) return
    const refs = { ...references, ...back }
    command.mutate({ expectedVersion: order.version, reason: reason.trim(), sessionId: session.id,
      references: captured.filter((p) => refs[p.id]?.trim()).map((p) => ({ paymentId: p.id, reference: refs[p.id].trim() })) })
  }

  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && !command.isPending && onClose()}
      icon={done ? CircleCheck : Ban}
      tone={done ? undefined : 'destructive'}
      title={done ? 'Venta cancelada' : `Cancelar venta #${order.orderNumber}`}
      description={done ? 'La venta conserva su folio y quedó marcada como CANCELADO.' : 'Se cancela toda la venta: se devuelve el dinero de la caja abierta y los artículos regresan a existencias. Esta acción no se puede deshacer.'}
      size="lg"
      onSubmit={submit}
      footer={(
        <>
          {!done && <Button type="button" variant="outline" size="lg" onClick={onClose} disabled={command.isPending}>Volver</Button>}
          {done?.receiptId && <Button type="button" variant="outline" size="lg" onClick={() => onReceipt(done.receiptId)}>Ver comprobante de cancelación</Button>}
          <Button type="submit" variant={done ? 'default' : 'destructive'} size="lg" loading={command.isPending || cards.pending}
            disabled={!done && (cards.checking || Boolean(blocked) || !session || command.failure?.kind === 'lost')}>
            {done ? 'Terminar' : `Cancelar venta y devolver ${money(order.paidAmount)}`}
          </Button>
        </>
      )}
    >
      <CommandFailureAlert failure={command.failure} onRetry={command.retry} retrying={command.isPending} />
      {blocked && !done && <p role="status" className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-400/10 dark:text-amber-200"><Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{blocked}</p>}
      {!done && (
        <>
          <ul className="space-y-1 rounded-xl border border-[hsl(var(--border))] p-3 text-sm" aria-label="Resumen de la venta">
            {lines.map((l) => (
              <li key={l.id} className="flex justify-between gap-2">
                <span className="text-[hsl(var(--foreground))]">{formatQuantity(l.quantity)} × {l.productName}{l.variantLabel ? ` · ${l.variantLabel}` : ''}</span>
                <span className="tabular-nums text-[hsl(var(--foreground))]">{money(l.totalAmount)}</span>
              </li>
            ))}
            <li className="flex justify-between gap-2 border-t border-[hsl(var(--border))] pt-2 text-base font-bold text-[hsl(var(--foreground))]"><span>Total cobrado</span><span className="tabular-nums">{money(order.paidAmount)}</span></li>
          </ul>
          {captured.some((p) => cards.automatic(p.id)) && <p className="text-sm text-[hsl(var(--foreground))]">El pago con tarjeta regresa solo a la tarjeta con la que pagó. No necesitas la terminal.</p>}
          {cards.error && <p role="alert" className="text-sm font-semibold text-red-800 dark:text-red-300">{cards.error}</p>}
          {byHand.map((p) => (
            <TextField key={p.id} label={`Referencia de la devolución (${methods.find((m) => m.id === p.paymentMethodId)?.name ?? 'pago externo'})`} required value={references[p.id] ?? ''}
              onChange={(e) => setReferences((r) => ({ ...r, [p.id]: e.target.value }))} error={errors[p.id]}
              hint="Registra la referencia de la devolución que hiciste en la terminal o el banco." />
          ))}
          <TextareaField label="Motivo" required value={reason} onChange={(e) => setReason(e.target.value)} error={errors.reason} rows={2} maxLength={500} />
          {sameOutlet && sessionQuery.isPending && <Skeleton className="h-6" />}
          {sessionQuery.isError && <ErrorState title="No se pudo leer la caja" description={classifyPosError(sessionQuery.error).message} onRetry={sessionQuery.refetch} />}
        </>
      )}
      {done && <p className="text-lg font-bold text-[hsl(var(--foreground))]">Se devolvieron {money(done.refund.amount)} al cliente. Folio {done.cancellation?.folioText ?? `#${order.orderNumber}`} · CANCELADO.</p>}
    </FormDialog>
  )
}
