// apps/desktop/src/modules/runly.pos/screens/PosCustomersScreen.jsx
// F05-C: POS customers on top of Contacts: price group, credit limit and days, balance (credit book), statement, abonos,
// points and loyalty settings. Balances are the server's append-only books; nothing here edits a balance.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Badge, Button, CurrencyField, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, EmptyState, ErrorState, PageHeader, SearchInput, SegmentedControl, SelectField, Skeleton, TextField } from '@runly/ui'
import { Settings2, UserRound, Wallet } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../../auth/AuthProvider.jsx'
import { runly } from '../../../lib/runly.js'
import { fmtDate, fmtMoney } from '../analytics/analytics-format'
import { useTuckFloatingChat } from '../../../stores/shellLayout.js'

const attempt = () => `abono-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

export default function PosCustomersScreen() {
  useTuckFloatingChat()
  const { session, userProfile } = useAuth()
  const token = session?.access_token
  const has = (k) => Boolean(userProfile?.isAdmin || (userProfile?.permissions ?? []).includes(k))
  const canManage = has('pos.customers.manage'), canCollect = has('pos.credit.collect')
  const qc = useQueryClient()
  const [text, setText] = useState('')
  const [only, setOnly] = useState('all')
  const [edit, setEdit] = useState(null)
  const [form, setForm] = useState({ priceGroup: '', creditLimit: '0', creditDays: '0', loyaltyEnabled: true })
  const [stmt, setStmt] = useState(null)
  const [pay, setPay] = useState({ amount: '', methodId: '', reference: '', reviewId: null })
  const [loy, setLoy] = useState(null)
  const list = useQuery({ queryKey: ['pos-customers', token, text, only], queryFn: () => runly.posCustomers.list({ pageSize: 100, search: text.trim() || undefined, onlyProfiles: only === 'profiles' ? 'true' : undefined }, token), enabled: Boolean(token) })
  const statement = useQuery({ queryKey: ['pos-customer-statement', token, stmt?.id], queryFn: () => runly.posCustomers.statement(stmt.id, {}, token), enabled: Boolean(stmt) })
  const methods = useQuery({ queryKey: ['pos-customer-methods', token], queryFn: () => runly.commerce.paymentMethods(token), enabled: Boolean(stmt && canCollect) })
  const refresh = () => { qc.invalidateQueries({ queryKey: ['pos-customers'] }); qc.invalidateQueries({ queryKey: ['pos-customer-statement'] }) }
  const save = useMutation({
    mutationFn: () => runly.posCustomers.saveProfile(edit.id, { priceGroup: form.priceGroup.trim() || null, creditLimit: form.creditLimit || '0', creditDays: Number(form.creditDays) || 0, loyaltyEnabled: form.loyaltyEnabled }, token),
    onSuccess: () => { toast.success('Cliente actualizado.'); setEdit(null); refresh() }, onError: (e) => toast.error(e?.message ?? 'No se pudo guardar.'),
  })
  const resetPay = () => setPay({ amount: '', methodId: '', reference: '', reviewId: null })
  const collect = useMutation({
    mutationFn: () => runly.posCustomers.pay(stmt.id, { amount: pay.amount, paymentMethodId: pay.methodId, ...(pay.reviewId ? { transferReviewId: pay.reviewId } : {}) }, token, attempt()),
    onSuccess: () => { toast.success('Abono registrado.'); resetPay(); refresh() }, onError: (e) => toast.error(e?.message ?? 'No se pudo registrar el abono.'),
  })
  // A transfer abono is registered first, verified by another person in Conciliación, then applied (never on the reference alone).
  const register = useMutation({
    mutationFn: () => runly.posCustomers.requestAbonoTransfer(stmt.id, { amount: pay.amount, reference: pay.reference }, token),
    onSuccess: (r) => setPay((p) => ({ ...p, reviewId: (r?.data ?? r).id })), onError: (e) => toast.error(e?.message ?? 'No se pudo registrar la transferencia.'),
  })
  const review = useQuery({ queryKey: ['pos-abono-transfer', token, pay.reviewId], queryFn: () => runly.posCustomers.transferRequest(pay.reviewId, token), enabled: Boolean(pay.reviewId),
    refetchInterval: (q) => ((q.state.data?.data ?? q.state.data)?.state === 'PENDING' ? 5000 : false) })
  const saveLoy = useMutation({
    mutationFn: () => runly.posCustomers.saveLoyaltySettings({ enabled: loy.enabled === 'on', earnPer100: loy.earnPer100, redeemValue: loy.redeemValue }, token),
    onSuccess: () => { toast.success('Puntos configurados.'); setLoy(null) }, onError: (e) => toast.error(e?.message ?? 'No se pudo guardar.'),
  })
  const openEdit = (r) => { setEdit(r); setForm({ priceGroup: r.priceGroup ?? '', creditLimit: r.creditLimit, creditDays: String(r.creditDays), loyaltyEnabled: r.loyaltyEnabled || !r.hasProfile }) }
  const openLoyalty = async () => { const s = (await runly.posCustomers.loyaltySettings(token))?.data; setLoy({ enabled: s?.enabled ? 'on' : 'off', earnPer100: String(s?.earnPer100 ?? '5.00'), redeemValue: String(s?.redeemValue ?? '0.1000') }) }
  const rows = list.data?.data?.rows ?? []
  const s = statement.data?.data
  const reviewState = (review.data?.data ?? review.data)?.state
  const nonCredit = (methods.data?.data ?? methods.data ?? []).filter?.((m) => ['CASH', 'CARD', 'TRANSFER'].includes(m.kind)) ?? []
  const kind = nonCredit.find((m) => m.id === pay.methodId)?.kind

  return (
    <div className="flex flex-col gap-4 p-4">
      <PageHeader title="Clientes" description="Clientes del punto de venta sobre Contactos: lista de precios, crédito, abonos y puntos."
        actions={canManage ? <Button type="button" variant="outline" onClick={openLoyalty}><Settings2 size={14} /> Puntos</Button> : null} />
      <div className="flex flex-wrap items-center gap-3">
        <SearchInput value={text} onChange={(e) => setText(e.target.value)} onClear={() => setText('')} placeholder="Buscar por nombre, teléfono o correo..." className="max-w-sm" />
        <SegmentedControl ariaLabel="Filtro de clientes" size="sm" value={only} onChange={setOnly} options={[{ value: 'all', label: 'Todos los contactos' }, { value: 'profiles', label: 'Con perfil POS' }]} />
      </div>
      {list.isLoading ? <Skeleton className="h-40 w-full" /> : list.error ? <ErrorState title="No se pudieron cargar los clientes" onRetry={list.refetch} /> : rows.length === 0 ? (
        <EmptyState icon={UserRound} title="Sin clientes" description="Crea contactos en Contactos y asigna aquí su lista de precios y crédito." />
      ) : (
        <div className="flex flex-col gap-2">
          {rows.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-4 py-3">
              <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{r.name}</p><p className="truncate text-xs text-[hsl(var(--muted-foreground))]">{[r.phone, r.email].filter(Boolean).join(' · ') || 'Sin datos de contacto'}</p></div>
              {r.priceGroup && <Badge variant="outline">Lista {r.priceGroup}</Badge>}
              <span className="text-xs text-[hsl(var(--muted-foreground))]">Límite {fmtMoney(r.creditLimit)}</span>
              <span className="text-sm font-semibold tabular-nums">Saldo {fmtMoney(r.balance)}</span>
              <span className="text-xs text-[hsl(var(--muted-foreground))]">{r.points} pts</span>
              <Button type="button" size="sm" variant="outline" onClick={() => setStmt(r)}>Estado de cuenta</Button>
              {canManage && <Button type="button" size="sm" variant="outline" onClick={() => openEdit(r)}>Condiciones</Button>}
            </div>
          ))}
        </div>
      )}

      <Dialog open={Boolean(edit)} onOpenChange={(o) => { if (!o) setEdit(null) }}>
        <DialogContent size="md">
          <DialogHeader icon={UserRound}><DialogTitle>{edit?.name}</DialogTitle><DialogDescription>Lista de precios y crédito. El saldo solo cambia con ventas, abonos y devoluciones.</DialogDescription></DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField label="Grupo de precios (ej. MAYOREO)" value={form.priceGroup} onChange={(e) => setForm((f) => ({ ...f, priceGroup: e.target.value }))} />
            <CurrencyField label="Límite de crédito (0 = sin crédito)" value={form.creditLimit} onChange={(v) => setForm((f) => ({ ...f, creditLimit: String(v ?? '0') }))} />
            <TextField label="Días de crédito" inputMode="numeric" value={form.creditDays} onChange={(e) => setForm((f) => ({ ...f, creditDays: e.target.value }))} />
            <SelectField label="Puntos" value={form.loyaltyEnabled ? 'on' : 'off'} onChange={(e) => setForm((f) => ({ ...f, loyaltyEnabled: (e?.target ? e.target.value : e) === 'on' }))} options={[{ value: 'on', label: 'Participa' }, { value: 'off', label: 'No participa' }]} />
          </div>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setEdit(null)}>Cancelar</Button><Button type="button" disabled={save.isPending} onClick={() => save.mutate()}>Guardar</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(stmt)} onOpenChange={(o) => { if (!o) setStmt(null) }}>
        <DialogContent size="lg" scrollable>
          <DialogHeader icon={Wallet}><DialogTitle>Estado de cuenta · {stmt?.name}</DialogTitle><DialogDescription>{s ? `Saldo ${fmtMoney(s.balance)} · vencido ${fmtMoney(s.overdue)} · ${s.points} puntos` : 'Cargando...'}</DialogDescription></DialogHeader>
          {statement.isLoading ? <Skeleton className="h-32 w-full" /> : s && (
            <div className="flex flex-col gap-3">
              {canCollect && Number(s.balance) > 0 && (
                <div className="flex flex-wrap items-end gap-2 rounded-xl border border-[hsl(var(--border))] p-3">
                  <TextField label="Abono" inputMode="decimal" value={pay.amount} disabled={Boolean(pay.reviewId)} onChange={(e) => setPay((p) => ({ ...p, amount: e.target.value }))} />
                  <SelectField label="Método" value={pay.methodId} disabled={Boolean(pay.reviewId)} onChange={(e) => setPay((p) => ({ ...p, methodId: e?.target ? e.target.value : e }))} options={nonCredit.map((m) => ({ value: m.id, label: m.name }))} placeholder="Elige" />
                  {kind === 'CASH' && <p className="pb-2 text-xs text-[hsl(var(--muted-foreground))]">El efectivo entra a tu caja abierta.</p>}
                  {kind === 'TRANSFER' && <TextField label="Referencia de la transferencia" value={pay.reference} disabled={Boolean(pay.reviewId)} onChange={(e) => setPay((p) => ({ ...p, reference: e.target.value }))} />}
                  {kind === 'TRANSFER' && !pay.reviewId && <Button type="button" disabled={!pay.amount || pay.reference.trim().length < 4 || register.isPending} onClick={() => register.mutate()}>Registrar transferencia</Button>}
                  {(kind !== 'TRANSFER' || reviewState === 'CONFIRMED') && <Button type="button" disabled={!pay.amount || !pay.methodId || collect.isPending} onClick={() => collect.mutate()}>{kind === 'TRANSFER' ? 'Aplicar abono' : 'Registrar abono'}</Button>}
                  {pay.reviewId && (
                    <Alert className="basis-full" role="status" aria-live="polite" variant={reviewState === 'REJECTED' ? 'destructive' : reviewState === 'CONFIRMED' ? 'success' : 'default'}>
                      {reviewState === 'CONFIRMED' ? 'Transferencia confirmada contra el banco. Ya puedes aplicar el abono.' : reviewState === 'REJECTED' ? 'La transferencia fue rechazada. No se aplicó ningún abono.' : 'Transferencia registrada. Espera a que otra persona la confirme en Conciliación; el saldo no cambia hasta entonces.'}
                      <div className="mt-2 flex gap-2">
                        {reviewState === 'PENDING' && <Button type="button" size="sm" variant="outline" onClick={() => review.refetch()}>Verificar ahora</Button>}
                        <Button type="button" size="sm" variant="outline" onClick={resetPay}>{reviewState === 'REJECTED' ? 'Registrar otra' : 'Cancelar'}</Button>
                      </div>
                    </Alert>
                  )}
                </div>
              )}
              <div className="overflow-x-auto rounded-xl border border-[hsl(var(--border))]">
                <table className="w-full text-sm"><thead><tr className="text-left text-xs text-[hsl(var(--muted-foreground))]"><th className="p-2">Fecha</th><th className="p-2">Movimiento</th><th className="p-2">Vence</th><th className="p-2 text-right">Importe</th><th className="p-2 text-right">Saldo</th></tr></thead>
                  <tbody>{s.entries.map((e) => (<tr key={e.id} className="border-t border-[hsl(var(--border))]"><td className="p-2">{fmtDate(e.createdAt)}</td><td className="p-2">{{ CHARGE: 'Venta a crédito', PAYMENT: 'Abono', REVERSAL: 'Devolución', ADJUST: 'Ajuste' }[e.kind]}</td><td className="p-2">{e.dueDate ? fmtDate(e.dueDate) : '-'}</td><td className="p-2 text-right tabular-nums">{fmtMoney(e.amount)}</td><td className="p-2 text-right tabular-nums">{fmtMoney(e.balance)}</td></tr>))}</tbody></table>
                {s.entries.length === 0 && <p className="p-4 text-sm text-[hsl(var(--muted-foreground))]">Sin movimientos de crédito.</p>}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(loy)} onOpenChange={(o) => { if (!o) setLoy(null) }}>
        <DialogContent size="md">
          <DialogHeader icon={Settings2}><DialogTitle>Puntos de fidelidad</DialogTitle><DialogDescription>Los puntos se ganan al cerrar la venta y se revierten con devoluciones y cancelaciones.</DialogDescription></DialogHeader>
          {loy && <div className="grid gap-3 sm:grid-cols-2">
            <SelectField label="Estado" value={loy.enabled} onChange={(e) => setLoy((l) => ({ ...l, enabled: e?.target ? e.target.value : e }))} options={[{ value: 'on', label: 'Activos' }, { value: 'off', label: 'Desactivados' }]} />
            <TextField label="Puntos por cada 100 de venta" inputMode="decimal" value={loy.earnPer100} onChange={(e) => setLoy((l) => ({ ...l, earnPer100: e.target.value }))} />
            <TextField label="Valor de un punto al canjear" inputMode="decimal" value={loy.redeemValue} onChange={(e) => setLoy((l) => ({ ...l, redeemValue: e.target.value }))} />
          </div>}
          <DialogFooter><Button type="button" variant="outline" onClick={() => setLoy(null)}>Cancelar</Button><Button type="button" disabled={saveLoy.isPending} onClick={() => saveLoy.mutate()}>Guardar</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
