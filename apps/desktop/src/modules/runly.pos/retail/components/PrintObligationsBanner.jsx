// apps/desktop/src/modules/runly.pos/retail/components/PrintObligationsBanner.jsx
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, AlertDescription, AlertTitle, Button, TextareaField } from '@runly/ui'
import { Printer } from 'lucide-react'
import { toast } from 'sonner'
import { runly } from '../../../../lib/runly.js'
import FormDialog from '../../../runly.catalog/components/FormDialog.jsx'

const KIND = { SALE: 'Venta', CANCELLATION: 'Cancelación', REFUND: 'Devolución' }
const STATE = { PENDING: 'Falta imprimir', QUEUED: 'Enviado sin resultado: confirma si salió', FAILED: 'La impresión falló' }

// R08: documents whose printing is mandatory for this register and have not reached the printer. The cashier can reopen the
// document to print it again; only a supervisor can record an exception. Nothing here touches the sale or the payment.
export default function PrintObligationsBanner({ token, outletId, terminalId, canException, onOpenReceipt }) {
  const qc = useQueryClient()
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
      toast.success('Excepción registrada'); setException(null); setReason(''); qc.invalidateQueries({ queryKey: ['pos-print-obligations'] })
    } catch (e) { toast.error(e?.message ?? 'No se pudo registrar la excepción') } finally { setBusy(false) }
  }
  return (
    <>
      <Alert className="m-3">
        <Printer className="h-4 w-4" aria-hidden="true" />
        <AlertTitle>Impresión obligatoria pendiente ({pending.length})</AlertTitle>
        <AlertDescription>
          <ul className="mt-2 space-y-2">
            {pending.map((p) => (
              <li key={p.receiptId} className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{KIND[p.kind] ?? p.kind} {p.folioText ?? `#${p.receiptNumber}`}</span>
                <span>{STATE[p.state]}{p.required > 1 ? ` · ${p.submitted} de ${p.required} ejemplares` : ''}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => onOpenReceipt(p.receiptId)}>Imprimir</Button>
                {canException && <Button type="button" variant="ghost" size="sm" onClick={() => setException(p)}>Registrar excepción</Button>}
              </li>
            ))}
          </ul>
        </AlertDescription>
      </Alert>
      {exception && (
        <FormDialog open onOpenChange={(v) => !v && !busy && setException(null)} icon={Printer} title="Excepción de impresión"
          description={`${KIND[exception.kind] ?? ''} ${exception.folioText ?? ''}: queda registrado quién autorizó que no se imprima y por qué.`} size="md" onSubmit={submit}
          footer={<><Button type="button" variant="outline" size="lg" onClick={() => setException(null)} disabled={busy}>Volver</Button><Button type="submit" size="lg" loading={busy} disabled={reason.trim().length < 5}>Registrar excepción</Button></>}>
          <TextareaField label="Motivo" required rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </FormDialog>
      )}
    </>
  )
}
