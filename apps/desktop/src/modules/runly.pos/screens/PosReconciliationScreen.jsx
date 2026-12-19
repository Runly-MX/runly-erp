// apps/desktop/src/modules/runly.pos/screens/PosReconciliationScreen.jsx
// AirFlow closure: what a person verifies after the registers. Transfers wait here until someone (never the one who
// registered them) confirms the bank movement; card charges are marked reconciled against the bank batch (a reconciliation,
// never a refund); credit and points holds a register took and never used are released. The server decides every change.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge, Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, EmptyState, ErrorState, PageHeader, SegmentedControl, Skeleton, TextField } from '@runly/ui'
import { CreditCard, Landmark, ListChecks, Wallet } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../../auth/AuthProvider.jsx'
import { runly } from '../../../lib/runly.js'
import { fmtDate, fmtMoney } from '../analytics/analytics-format'

const TABS = [
  { value: 'transfers', label: 'Transferencias por verificar', query: { kind: 'TRANSFER', state: 'PENDING' } },
  { value: 'cards', label: 'Tarjetas por conciliar', query: { kind: 'CARD', state: 'PENDING' } },
  { value: 'holds', label: 'Autorizaciones sin venta', query: { kind: 'CREDIT,POINTS,TRANSFER', state: 'CONFIRMED', stale: 'true' } },
  { value: 'history', label: 'Historial', query: {} },
]
const KIND = { CARD: 'Tarjeta', TRANSFER: 'Transferencia', CREDIT: 'Crédito', POINTS: 'Puntos' }
const STATE = { PENDING: ['Pendiente', 'warning'], CONFIRMED: ['Confirmada', 'success'], REJECTED: ['Rechazada', 'destructive'], CONSUMED: ['Aplicada', 'outline'], RECONCILED: ['Conciliada', 'success'] }
const ICON = { CARD: CreditCard, TRANSFER: Landmark, CREDIT: Wallet, POINTS: Wallet }

export default function PosReconciliationScreen() {
  const { session } = useAuth()
  const token = session?.access_token
  const qc = useQueryClient()
  const [tab, setTab] = useState('transfers')
  const [picked, setPicked] = useState([])
  const [batch, setBatch] = useState('')
  const [decide, setDecide] = useState(null) // { row, decision }
  const [text, setText] = useState('')
  const current = TABS.find((t) => t.value === tab)
  const list = useQuery({ queryKey: ['pos-payment-reviews', token, tab], queryFn: () => runly.posCustomers.reviews({ pageSize: 200, ...current.query }, token), enabled: Boolean(token) })
  // The route wraps the page ({ data: { data, total } }). Holds tab: credit/points holds and confirmed transfers no sale used.
  const rows = list.data?.data?.data ?? []
  const done = (msg) => { toast.success(msg); setPicked([]); setDecide(null); setText(''); qc.invalidateQueries({ queryKey: ['pos-payment-reviews'] }) }
  const fail = (e) => toast.error(e?.message ?? 'No se pudo completar.')
  const decideM = useMutation({
    mutationFn: () => runly.posCustomers.decideReview(decide.row.id, decide.decision === 'CONFIRM' ? { decision: 'CONFIRM', bankReference: text.trim() } : { decision: 'REJECT', note: text.trim() }, token),
    onSuccess: () => done(decide.decision === 'CONFIRM' ? 'Transferencia confirmada: la caja ya puede cerrar la venta.' : 'Transferencia rechazada: la caja no la cobrará.'), onError: fail,
  })
  const reconcileM = useMutation({ mutationFn: () => runly.posCustomers.reconcileCards({ ids: picked, batchReference: batch.trim() }, token), onSuccess: () => { setBatch(''); done(`${picked.length} cargos conciliados con el corte ${batch.trim()}.`) }, onError: fail })
  const releaseM = useMutation({ mutationFn: (id) => runly.posCustomers.releaseHold(id, { note: 'Autorización sin venta liberada desde Conciliación' }, token), onSuccess: () => done('Autorización liberada: el saldo vuelve a estar disponible.'), onError: fail })
  const toggle = (id, on) => setPicked((p) => (on ? [...p, id] : p.filter((x) => x !== id)))
  const total = rows.filter((r) => picked.includes(r.id)).reduce((a, r) => a + Number(r.amount), 0)

  return (
    <div className="flex flex-col gap-4 p-4">
      <PageHeader title="Conciliación" description="Transferencias que esperan confirmación bancaria, cargos con tarjeta por conciliar y autorizaciones de crédito o puntos que una caja no usó." />
      <SegmentedControl ariaLabel="Vista de conciliación" size="sm" value={tab} onChange={(v) => { setTab(v); setPicked([]) }} options={TABS.map(({ value, label }) => ({ value, label }))} />
      {tab === 'transfers' && <p className="text-sm text-[hsl(var(--muted-foreground))]">Confirma solo cuando el movimiento aparezca en el banco. Quien registró la transferencia no puede confirmarla. Mientras esté pendiente, la venta sigue abierta en la caja.</p>}
      {tab === 'cards' && (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-[hsl(var(--muted-foreground))]">Conciliar marca los cargos como verificados contra el corte de la terminal bancaria. No es una devolución: una devolución a tarjeta la ejecuta el banco.</p>
          <div className="flex flex-wrap items-end gap-2">
            <TextField label="Referencia del corte bancario" value={batch} onChange={(e) => setBatch(e.target.value)} className="max-w-xs" />
            <Button type="button" disabled={!picked.length || !batch.trim() || reconcileM.isPending} onClick={() => reconcileM.mutate()}>Conciliar {picked.length ? `${picked.length} (${fmtMoney(total)})` : ''}</Button>
          </div>
        </div>
      )}
      {tab === 'holds' && <p className="text-sm text-[hsl(var(--muted-foreground))]">Autorizaciones de más de 24 horas que ninguna venta usó. Liberarlas devuelve el crédito o los puntos al cliente; una venta que ya las usó no se puede liberar. Una transferencia confirmada sin venta es dinero recibido: devuélvela al cliente por el banco.</p>}

      {list.isLoading ? <Skeleton className="h-40 w-full" /> : list.error ? <ErrorState title="No se pudo cargar la conciliación" description={list.error?.message} onRetry={list.refetch} /> : rows.length === 0 ? (
        <EmptyState icon={ListChecks} title="Nada pendiente" description={tab === 'history' ? 'Aún no hay movimientos por verificar.' : 'No hay registros en esta vista.'} />
      ) : (
        <div className="flex flex-col gap-2" role="list">
          {rows.map((r) => {
            const Icon = ICON[r.kind] ?? ListChecks
            const [stateLabel, tone] = STATE[r.state] ?? [r.state, 'outline']
            return (
              <div key={r.id} role="listitem" className="flex flex-wrap items-center gap-3 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-4 py-3">
                {tab === 'cards' && <Checkbox checked={picked.includes(r.id)} onCheckedChange={(v) => toggle(r.id, Boolean(v))} aria-label={`Seleccionar cargo de ${fmtMoney(r.amount)}`} />}
                <Icon size={18} className="text-[hsl(var(--muted-foreground))]" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{KIND[r.kind]} · {r.kind === 'POINTS' ? `${r.points} pts` : fmtMoney(r.amount)}</p>
                  <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">{[fmtDate(r.createdAt), r.kind === 'TRANSFER' && (r.deviceId ? 'Caja' : r.contactId ? 'Abono de cliente' : 'Venta en ERP'), r.reference && `Ref. ${r.reference}`, r.bankReference && `Banco ${r.bankReference}`, r.note].filter(Boolean).join(' · ')}</p>
                </div>
                <Badge variant={tone}>{stateLabel}</Badge>
                {tab === 'transfers' && <>
                  <Button type="button" size="sm" variant="outline" onClick={() => { setDecide({ row: r, decision: 'REJECT' }); setText('') }}>Rechazar</Button>
                  <Button type="button" size="sm" onClick={() => { setDecide({ row: r, decision: 'CONFIRM' }); setText('') }}>Confirmar</Button>
                </>}
                {tab === 'holds' && r.kind !== 'TRANSFER' && <Button type="button" size="sm" variant="outline" disabled={releaseM.isPending} onClick={() => releaseM.mutate(r.id)}>Liberar</Button>}
              </div>
            )
          })}
        </div>
      )}

      <Dialog open={Boolean(decide)} onOpenChange={(o) => { if (!o) setDecide(null) }}>
        <DialogContent size="md">
          <DialogHeader icon={Landmark}>
            <DialogTitle>{decide?.decision === 'CONFIRM' ? 'Confirmar transferencia' : 'Rechazar transferencia'}</DialogTitle>
            <DialogDescription>{decide && `${fmtMoney(decide.row.amount)} · referencia ${decide.row.reference ?? '-'}. `}{decide?.decision === 'CONFIRM' ? 'Escribe el movimiento que viste en el banco. Queda registrado con tu nombre.' : 'Escribe el motivo. La caja verá el rechazo y no cobrará.'}</DialogDescription>
          </DialogHeader>
          <TextField label={decide?.decision === 'CONFIRM' ? 'Movimiento bancario comprobado' : 'Motivo del rechazo'} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDecide(null)}>Cancelar</Button>
            <Button type="button" variant={decide?.decision === 'CONFIRM' ? 'default' : 'destructive'} disabled={!text.trim() || decideM.isPending} onClick={() => decideM.mutate()}>{decide?.decision === 'CONFIRM' ? 'Confirmar' : 'Rechazar'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
