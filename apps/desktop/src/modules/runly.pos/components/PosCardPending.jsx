// Conciliación > Terminal: money a terminal took without a sale, and charges the provider never confirmed. A person solves them.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, ConfirmDialog, EmptyState, ErrorState, Skeleton, StatusPill, TextField } from '@runly/ui'
import { CreditCard, ListChecks } from 'lucide-react'
import { toast } from 'sonner'
import { runly } from '../../../lib/runly.js'
import { fmtDate, fmtMoney } from '../analytics/analytics-format'
import FormDialog from '../../runly.catalog/components/FormDialog.jsx'
import { POS_CARD } from './PosListPage.jsx'

const about = (r) => (r.kind === 'REFUND' && r.state === 'APPROVED' ? ['Devolución sin registrar', 'El dinero ya regresó a la tarjeta. Termina la devolución desde la venta, por el mismo importe.']
  : r.state === 'APPROVED' ? ['Cobrado sin venta', !r.refundable ? `La tarjeta se cobró y no tiene venta. Si la caja ya envió todo, devuelve el dinero en ${r.provider} y ciérralo aquí.` : r.deviceId ? 'Lo cobró una caja instalada. Antes de reembolsar, revisa que esa caja no tenga ventas por enviar.' : 'La tarjeta se cobró y la venta no se cerró. Abre la venta y vuelve a Cobrar, o reembolsa.']
    : ['Sin confirmar', `${r.provider} no nos confirmó el resultado. Búscalo en tu cuenta y escribe qué pasó.`])

export default function PosCardPending({ token }) {
  const qc = useQueryClient()
  const [refund, setRefund] = useState(null)
  const [closing, setClosing] = useState(null)
  const [note, setNote] = useState('')
  const list = useQuery({ queryKey: ['pos-card-pending', token], queryFn: () => runly.posCards.pending(token).then((r) => r.data), enabled: Boolean(token) })
  const done = (msg) => { toast.success(msg); setRefund(null); setClosing(null); setNote(''); qc.invalidateQueries({ queryKey: ['pos-card-pending'] }) }
  const onError = (e) => toast.error(e?.message ?? 'No se pudo completar.')
  const refundM = useMutation({ mutationFn: () => runly.posCards.refundUnused(refund.id, token), onSuccess: () => done('El dinero va de regreso a la tarjeta.'), onError })
  const closeM = useMutation({ mutationFn: () => runly.posCards.close(closing.id, note.trim(), token), onSuccess: () => done('Quedó cerrado con tu nota.'), onError })
  if (list.isPending) return <div className="space-y-2">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-20 rounded-lg" />)}</div>
  if (list.isError) return <ErrorState title="No se pudo cargar" description={list.error?.message} onRetry={list.refetch} />
  if (!list.data.length) return <EmptyState icon={ListChecks} title="Nada pendiente" description="Todos los cobros con terminal tienen su venta." />
  return (
    <>
      <ul className="flex flex-col gap-2">
        {list.data.map((r) => {
          const [title, text] = about(r)
          return (
            <li key={r.id} className={`flex flex-col gap-3 p-4 md:flex-row md:items-center md:gap-6 ${POS_CARD}`}>
              <CreditCard size={18} className="mt-0.5 shrink-0 text-[hsl(var(--muted-foreground))] max-md:hidden" aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3"><StatusPill size="sm" tone="warning">{title}</StatusPill><span className="text-base font-bold tabular-nums">{fmtMoney(r.amount)}</span></div>
                <p className="mt-1 text-sm">{text}</p>
                <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">{[fmtDate(r.createdAt), r.reference].filter(Boolean).join(' · ')}</p>
              </div>
              {!(r.kind === 'REFUND' && r.state === 'APPROVED') && (
                <div className="flex md:w-40 [&>button]:flex-1 pointer-coarse:[&>button]:h-11">
                  {r.state === 'APPROVED' && r.refundable ? <Button type="button" variant="outline" onClick={() => setRefund(r)}>Reembolsar</Button> : <Button type="button" variant="outline" onClick={() => setClosing(r)}>Ya lo revisé</Button>}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <ConfirmDialog open={Boolean(refund)} onOpenChange={(v) => !v && setRefund(null)} title="Reembolsar a la tarjeta" description={refund ? `Se devuelven ${fmtMoney(refund.amount)} a la tarjeta${refund.last4 ? ` terminada en ${refund.last4}` : ''}. No se puede deshacer.` : ''} confirmLabel="Reembolsar" loading={refundM.isPending} onConfirm={() => refundM.mutate()} />
      {closing && (
        <FormDialog open onOpenChange={(v) => !v && setClosing(null)} icon={CreditCard} title={closing.state === 'APPROVED' ? 'Cerrar un cobro sin venta' : 'Cerrar un cobro sin confirmar'} description={`${fmtMoney(closing.amount)} del ${fmtDate(closing.createdAt)}`} size="md" onSubmit={() => note.trim().length >= 4 && closeM.mutate()}
          footer={<>
            <Button type="button" variant="outline" onClick={() => setClosing(null)}>Cancelar</Button>
            <Button type="submit" loading={closeM.isPending} disabled={note.trim().length < 4}>Cerrar cobro</Button>
          </>}>
          <TextField label={`Qué viste en ${closing.provider}`} required value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="No se cobró, o ya lo devolví" />
        </FormDialog>
      )}
    </>
  )
}
