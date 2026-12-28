// apps/desktop/src/modules/runly.pos/retail/components/PrintObligationsBanner.jsx
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, TextareaField } from '@runly/ui'
import { Printer } from 'lucide-react'
import { toast } from 'sonner'
import { runly } from '../../../../lib/runly.js'
import FormDialog from '../../../runly.catalog/components/FormDialog.jsx'

const KIND = { SALE: 'Venta', CANCELLATION: 'Cancelación', REFUND: 'Devolución' }
const STATE = { PENDING: 'Falta imprimir', QUEUED: 'Se envió; revisa si salió el papel', FAILED: 'No se pudo imprimir' }

// R08: documents whose printing is mandatory for this register and have not reached the printer. The cashier can reopen the
// document to print it again; only a supervisor can record an exception. Nothing here touches the sale or the payment.
export default function PrintObligationsBanner({ token, outletId, terminalId, canException, onOpenReceipt }) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [exception, setException] = useState(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const query = useQuery({
    queryKey: ['pos-print-obligations', outletId, terminalId, token],
    queryFn: () => runly.commerce.printObligations({ outletId, terminalId }, token),
    enabled: Boolean(token && outletId && terminalId), refetchInterval: 15000,
  })
  const pending = query.data?.data?.pending ?? []
  if (!pending.length) return null
  async function submit() {
    if (reason.trim().length < 5) return
    setBusy(true)
    try {
      await runly.commerce.createPrintException(exception.receiptId, { reason: reason.trim() }, token, { idempotencyKey: `print-exception-${exception.receiptId}` })
      toast.success('Listo, quedó registrado'); setException(null); setReason(''); qc.invalidateQueries({ queryKey: ['pos-print-obligations'] })
    } catch (e) { toast.error(e?.message ?? 'No se pudo registrar') } finally { setBusy(false) }
  }
  return (
    <>
      {/* One line: the register stays usable however many are waiting. */}
      <div role="status" className="mx-3 mt-3 flex shrink-0 items-center gap-3 rounded-md bg-amber-100 px-3 py-1.5 text-sm font-semibold text-amber-950 dark:bg-amber-950/60 dark:text-amber-100">
        <Printer className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1">{pending.length === 1 ? '1 ticket por imprimir' : `${pending.length} tickets por imprimir`}</span>
        <Button type="button" variant="outline" size="sm" className="pointer-coarse:h-11" onClick={() => setOpen(true)}>Ver</Button>
      </div>
      <Dialog open={open && !exception} onOpenChange={setOpen}>
        <DialogContent size="md" scrollable>
          <DialogHeader icon={Printer}><DialogTitle>Tickets por imprimir</DialogTitle><DialogDescription>Las ventas ya están cobradas; solo falta el papel.</DialogDescription></DialogHeader>
          <ul className="min-h-0 flex-1 divide-y divide-[hsl(var(--border))] overflow-y-auto">
            {pending.map((p) => (
              <li key={p.receiptId} className="flex flex-wrap items-center gap-2 py-3">
                <span className="min-w-40 flex-1"><span className="block font-semibold">{KIND[p.kind] ?? p.kind} {p.folioText ?? `#${p.receiptNumber}`}</span>
                  <span className="block text-sm text-[hsl(var(--muted-foreground))]">{STATE[p.state]}{p.required > 1 ? ` · ${p.submitted} de ${p.required} copias` : ''}</span></span>
                {canException && <Button type="button" variant="ghost" onClick={() => setException(p)}>No se imprimirá</Button>}
                <Button type="button" onClick={() => { setOpen(false); onOpenReceipt(p.receiptId) }}>Imprimir</Button>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
      {exception && (
        <FormDialog open onOpenChange={(v) => !v && !busy && setException(null)} icon={Printer} title="Dejar sin imprimir"
          description={`${KIND[exception.kind] ?? ''} ${exception.folioText ?? ''}: queda registrado quién autorizó que no se imprima y por qué.`} size="md" onSubmit={submit}
          footer={<><Button type="button" variant="outline" size="lg" onClick={() => setException(null)} disabled={busy}>Volver</Button><Button type="submit" size="lg" loading={busy} disabled={reason.trim().length < 5}>Guardar</Button></>}>
          <TextareaField label="Motivo" required rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </FormDialog>
      )}
    </>
  )
}
