// apps/desktop/src/modules/runly.pos/components/PrintPolicyTab.jsx
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { MonitorSmartphone, Printer, ReceiptText, Store, Warehouse } from 'lucide-react'
import { toast } from 'sonner'
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState, ErrorState, SelectField, Skeleton, SwitchField, TextField } from '@runly/ui'
import { runly } from '../../../lib/runly.js'
import { useAuth } from '../../../auth/AuthProvider'
import { useCan } from '../../../auth/useCan.js'
import FormDialog from '../../runly.catalog/components/FormDialog.jsx'
import AdminRow from '../admin/AdminRow.jsx'
import { usePosOutlets, usePosTerminals } from '../hooks/usePosSettings'

const SCOPE_LABEL = { COMPANY: 'Todo el negocio', OUTLET: 'Una sucursal', TERMINAL: 'Una caja' }
const SCOPE_ICON = { COMPANY: Store, OUTLET: Warehouse, TERMINAL: MonitorSmartphone }
const EMPTY = { scope: 'COMPANY', outletId: '', terminalId: '', mandatorySale: true, mandatoryCancellation: false, mandatoryRefund: false, copies: '1', primaryPrinter: '', fallbackPrinter: '' }

// R08: mandatory printing. The most specific rule wins: caja, then sucursal, then empresa. Nothing is mandatory until a rule says so.
export default function PrintPolicyTab() {
  const { session } = useAuth()
  const token = session?.access_token
  const navigate = useNavigate()
  const canReceipt = useCan('pos.admin.read')
  const { data: outlets = [] } = usePosOutlets()
  const { data: terminals = [] } = usePosTerminals()
  const [editing, setEditing] = useState(null)
  const policies = useQuery({ queryKey: ['pos-print-policy', token], queryFn: () => runly.commerce.printPolicy(token), enabled: Boolean(token) })
  const rows = policies.data?.data?.data ?? []
  const nameOf = (r) => r.scope === 'COMPANY' ? SCOPE_LABEL.COMPANY : r.scope === 'OUTLET' ? outlets.find((o) => o.id === r.outletId)?.name ?? 'Sucursal' : terminals.find((t) => t.id === r.terminalId)?.name ?? 'Caja'
  const what = (r) => {
    const docs = [r.mandatorySale && 'ventas', r.mandatoryCancellation && 'cancelaciones', r.mandatoryRefund && 'devoluciones'].filter(Boolean)
    return docs.length ? `Siempre se imprime en ${docs.join(', ')} · ${r.copies === 1 ? '1 copia' : `${r.copies} copias`}` : 'No obliga a imprimir'
  }
  const edit = (r) => setEditing({ ...EMPTY, ...r, outletId: r.outletId ?? '', terminalId: r.terminalId ?? '', copies: String(r.copies), primaryPrinter: r.primaryPrinter ?? '', fallbackPrinter: r.fallbackPrinter ?? '' })
  return (
    <div className="space-y-4">
      {canReceipt && (
        <Card className="p-2"><ul>
          <AdminRow icon={ReceiptText} title="Diseño del ticket" detail="Nombre, logotipo y mensajes que ve tu cliente" onOpen={() => navigate('/app/m/runly.pos/pos/admin/comprobante')} />
        </ul></Card>
      )}
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div>
            <CardTitle>Impresión obligatoria</CardTitle>
            <CardDescription>Para las cajas donde el ticket siempre debe salir en papel. Si la impresora falla, la venta no se pierde ni se cobra otra vez.</CardDescription>
          </div>
          {rows.length > 0 && <Button size="sm" className="shrink-0 whitespace-nowrap" onClick={() => setEditing(EMPTY)}>Agregar regla</Button>}
        </CardHeader>
        <CardContent>
          {policies.isPending ? <Skeleton className="h-16" /> : policies.isError ? <ErrorState title="No se pudieron leer las reglas" onRetry={policies.refetch} /> : rows.length === 0
            ? <EmptyState icon={Printer} title="Imprimir es opcional" description="Cada caja decide si imprime el ticket. Agrega una regla si quieres que siempre se imprima." action={{ label: 'Agregar regla', onClick: () => setEditing(EMPTY) }} />
            : <ul className="divide-y divide-[hsl(var(--border))]">{rows.map((r) => <AdminRow key={r.id} icon={SCOPE_ICON[r.scope] ?? Printer} title={nameOf(r)} detail={what(r)} onOpen={() => edit(r)} />)}</ul>}
          {rows.length > 1 && <p className="pt-3 text-sm text-[hsl(var(--muted-foreground))]">La regla de una caja va primero, después la de su sucursal y al final la de todo el negocio.</p>}
        </CardContent>
      </Card>
      {editing && <PolicyDialog initial={editing} outlets={outlets} terminals={terminals} token={token} onClose={() => setEditing(null)} />}
    </div>
  )
}

function PolicyDialog({ initial, outlets, terminals, token, onClose }) {
  const qc = useQueryClient()
  const [form, setForm] = useState(initial)
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }))
  const existing = Boolean(initial.id)
  const save = useMutation({
    mutationFn: () => runly.commerce.savePrintPolicy({ scope: form.scope, ...(form.scope === 'OUTLET' ? { outletId: form.outletId } : {}), ...(form.scope === 'TERMINAL' ? { terminalId: form.terminalId } : {}),
      mandatorySale: form.mandatorySale, mandatoryCancellation: form.mandatoryCancellation, mandatoryRefund: form.mandatoryRefund, copies: Number(form.copies),
      primaryPrinter: form.primaryPrinter.trim() || null, fallbackPrinter: form.fallbackPrinter.trim() || null }, token, { idempotencyKey: `print-policy-${crypto.randomUUID()}` }),
    onSuccess: () => { toast.success('Regla guardada'); qc.invalidateQueries({ queryKey: ['pos-print-policy'] }); onClose() },
    onError: (e) => toast.error(e?.message ?? 'No se pudo guardar la regla'),
  })
  const target = form.scope === 'OUTLET' ? form.outletId : form.scope === 'TERMINAL' ? form.terminalId : 'ok'
  return (
    <FormDialog open onOpenChange={(v) => !v && onClose()} icon={Printer} size="md" title={existing ? 'Editar regla' : 'Nueva regla de impresión'} description="Elige dónde aplica y qué tickets siempre se imprimen. Cuenta desde que la guardas: lo que ya vendiste no se pide."
      onSubmit={() => save.mutate()}
      footer={(
        <>
          <Button type="button" variant="outline" size="lg" onClick={onClose}>Cancelar</Button>
          <Button type="submit" size="lg" loading={save.isPending} disabled={!target}>Guardar</Button>
        </>
      )}>
      <SelectField label="Aplica en" value={form.scope} onChange={set('scope')} disabled={existing} options={Object.entries(SCOPE_LABEL).map(([value, label]) => ({ value, label }))} />
      {form.scope === 'OUTLET' && <SelectField label="Sucursal" value={form.outletId} onChange={set('outletId')} disabled={existing} options={[{ value: '', label: 'Elige una sucursal' }, ...outlets.map((o) => ({ value: o.id, label: o.name }))]} />}
      {form.scope === 'TERMINAL' && <SelectField label="Caja" value={form.terminalId} onChange={set('terminalId')} disabled={existing} options={[{ value: '', label: 'Elige una caja' }, ...terminals.map((t) => ({ value: t.id, label: t.name }))]} />}
      <SwitchField label="Ventas" checked={form.mandatorySale} onChange={set('mandatorySale')} />
      <SwitchField label="Cancelaciones" checked={form.mandatoryCancellation} onChange={set('mandatoryCancellation')} />
      <SwitchField label="Devoluciones" checked={form.mandatoryRefund} onChange={set('mandatoryRefund')} />
      <SelectField label="Copias" value={form.copies} onChange={set('copies')} options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) }))} />
      <details className="rounded-md border border-[hsl(var(--border))] px-3" open={Boolean(initial.primaryPrinter || initial.fallbackPrinter)}>
        <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Elegir una impresora (opcional)</summary>
        <div className="space-y-3 pb-3">
          <TextField label="Impresora" value={form.primaryPrinter} onChange={(e) => set('primaryPrinter')(e.target.value)} maxLength={120} hint="Como aparece en Windows. Vacía usa la que ya tiene la caja." />
          <TextField label="Si esa falla, usar" value={form.fallbackPrinter} onChange={(e) => set('fallbackPrinter')(e.target.value)} maxLength={120} />
        </div>
      </details>
    </FormDialog>
  )
}
