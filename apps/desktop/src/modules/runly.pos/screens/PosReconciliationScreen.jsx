// apps/desktop/src/modules/runly.pos/screens/PosReconciliationScreen.jsx
// AirFlow closure: what a person verifies after the registers. Transfers wait here until someone (never the one who
// registered them) confirms the bank movement; card charges are marked reconciled against the bank batch (a reconciliation,
// never a refund); credit and points holds a register took and never used are released. The server decides every change.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, EmptyState, ErrorState, ChipTabs, Skeleton, StatusPill, TextField } from '@runly/ui'
import { CreditCard, History, Landmark, ListChecks, Nfc, Wallet } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../../auth/AuthProvider.jsx'
import { runly } from '../../../lib/runly.js'
import { fmtDate, fmtMoney } from '../analytics/analytics-format'
import PosListPage, { POS_CARD } from '../components/PosListPage.jsx'
import PosCardPending from '../components/PosCardPending.jsx'

const TABS = [
  { value: 'transfers', label: 'Transferencias por verificar', icon: Landmark, query: { kind: 'TRANSFER', state: 'PENDING' } },
  { value: 'cards', label: 'Tarjetas por conciliar', icon: CreditCard, query: { kind: 'CARD', state: 'PENDING' } },
  { value: 'terminal', label: 'Cobros sin venta', icon: Nfc },
  { value: 'holds', label: 'Autorizaciones sin venta', icon: Wallet, query: { kind: 'CREDIT,POINTS,TRANSFER', state: 'CONFIRMED', stale: 'true' } },
  { value: 'history', label: 'Historial', icon: History, query: {} },
]
const KIND = { CARD: 'Tarjeta', TRANSFER: 'Transferencia', CREDIT: 'Crédito', POINTS: 'Puntos' }
const STATE = { PENDING: ['Pendiente', 'warning'], CONFIRMED: ['Confirmada', 'success'], REJECTED: ['Rechazada', 'danger'], CONSUMED: ['Aplicada', 'neutral'], RECONCILED: ['Conciliada', 'success'] }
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
  const list = useQuery({ queryKey: ['pos-payment-reviews', token, tab], queryFn: () => runly.posCustomers.reviews({ pageSize: 200, ...current.query }, token), enabled: Boolean(token && current.query) })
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
    <PosListPage title="Conciliación">
      <ChipTabs ariaLabel="Vista de conciliación" value={tab} onChange={(v) => { setTab(v); setPicked([]) }} tabs={TABS} />
      {tab === 'transfers' && <p className="max-w-prose text-sm text-[hsl(var(--muted-foreground))]">Confirma solo cuando veas el dinero en el banco. No puedes confirmar una transferencia que tú registraste.</p>}
      {tab === 'cards' && (
        <div className="flex flex-col gap-3">
          <p className="max-w-prose text-sm text-[hsl(var(--muted-foreground))]">Marca los cargos que aparecen en el corte de la terminal bancaria. Esto no devuelve dinero.</p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <TextField label="Referencia del corte bancario" value={batch} onChange={(e) => setBatch(e.target.value)} className="sm:w-72" />
            <Button type="button" className="pointer-coarse:h-11" disabled={!picked.length || !batch.trim() || reconcileM.isPending} onClick={() => reconcileM.mutate()}>Conciliar {picked.length ? `${picked.length} (${fmtMoney(total)})` : ''}</Button>
          </div>
        </div>
      )}
      {tab === 'holds' && <p className="max-w-prose text-sm text-[hsl(var(--muted-foreground))]">Crédito o puntos apartados hace más de 24 horas sin venta: al liberarlos regresan al cliente. Si es una transferencia, el dinero ya llegó: devuélvelo por el banco.</p>}

      {tab === 'terminal' ? <PosCardPending token={token} /> : list.isLoading ? <div className="space-y-2">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-20 rounded-lg" />)}</div> : list.error ? <ErrorState title="No se pudo cargar la conciliación" description={list.error?.message} onRetry={list.refetch} /> : rows.length === 0 ? (
        <EmptyState icon={ListChecks} title="Nada pendiente" description={tab === 'history' ? 'Aún no hay movimientos por verificar.' : 'No hay nada por revisar aquí.'} />
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((r) => {
            const Icon = ICON[r.kind] ?? ListChecks
            const [stateLabel, tone] = STATE[r.state] ?? [r.state, 'neutral']
            const reference = [r.reference && `Ref. ${r.reference}`, r.bankReference && `Banco ${r.bankReference}`].filter(Boolean).join(' · ')
            const actions = tab === 'transfers' || (tab === 'holds' && r.kind !== 'TRANSFER')
            const Body = tab === 'cards' ? 'label' : 'div'
            return (
              <li key={r.id} className={`flex flex-col gap-3 p-4 md:flex-row md:items-center md:gap-6 ${POS_CARD}`}>
                <Body className={`flex min-w-0 flex-1 items-start gap-3 ${tab === 'cards' ? 'cursor-pointer' : ''}`}>
                  {tab === 'cards' && <Checkbox className="mt-0.5" checked={picked.includes(r.id)} onCheckedChange={(v) => toggle(r.id, Boolean(v))} aria-label={`Seleccionar cargo de ${fmtMoney(r.amount)}`} />}
                  <Icon size={18} className="mt-0.5 shrink-0 text-[hsl(var(--muted-foreground))]" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-3"><span className="text-sm font-semibold">{KIND[r.kind]}</span><span className="text-base font-bold tabular-nums">{r.kind === 'POINTS' ? `${r.points} pts` : fmtMoney(r.amount)}</span></span>
                    {reference && <span className="mt-0.5 block break-all text-sm">{reference}</span>}
                    <span className="mt-1 flex items-end justify-between gap-3">
                      <span className="min-w-0 text-xs text-[hsl(var(--muted-foreground))]">{[fmtDate(r.createdAt), r.kind === 'TRANSFER' && (r.deviceId ? 'Caja' : r.contactId ? 'Abono de cliente' : 'Venta en ERP'), r.note].filter(Boolean).join(' · ')}</span>
                      <StatusPill size="sm" tone={tone}>{stateLabel}</StatusPill>
                    </span>
                  </span>
                </Body>
                {actions && (
                  <div className="flex gap-2 md:w-60 [&>button]:flex-1 pointer-coarse:[&>button]:h-11">
                    {tab === 'transfers' ? <>
                      <Button type="button" variant="outline" onClick={() => { setDecide({ row: r, decision: 'REJECT' }); setText('') }}>Rechazar</Button>
                      <Button type="button" onClick={() => { setDecide({ row: r, decision: 'CONFIRM' }); setText('') }}>Confirmar</Button>
                    </> : <Button type="button" variant="outline" disabled={releaseM.isPending} onClick={() => releaseM.mutate(r.id)}>Liberar</Button>}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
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
    </PosListPage>
  )
}
