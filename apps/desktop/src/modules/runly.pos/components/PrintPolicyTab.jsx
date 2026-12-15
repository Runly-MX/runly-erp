// apps/desktop/src/modules/runly.pos/components/PrintPolicyTab.jsx
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Printer } from 'lucide-react'
import { toast } from 'sonner'
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, ErrorState, SelectField, Skeleton, SwitchField, TextField } from '@runly/ui'
import { runly } from '../../../lib/runly.js'
import { useAuth } from '../../../auth/AuthProvider'
import { usePosOutlets, usePosTerminals } from '../hooks/usePosSettings'

const SCOPE_LABEL = { COMPANY: 'Toda la empresa', OUTLET: 'Una sucursal', TERMINAL: 'Una caja' }

// R08: mandatory printing. The most specific rule wins: caja, then sucursal, then empresa. Nothing is mandatory until a rule says so.
export default function PrintPolicyTab() {
  const { session } = useAuth()
  const token = session?.access_token
  const qc = useQueryClient()
  const { data: outlets = [] } = usePosOutlets()
  const { data: terminals = [] } = usePosTerminals()
  const [scope, setScope] = useState('COMPANY')
  const [outletId, setOutletId] = useState('')
  const [terminalId, setTerminalId] = useState('')
  const [form, setForm] = useState({ mandatorySale: false, mandatoryCancellation: false, mandatoryRefund: false, copies: '1', primaryPrinter: '', fallbackPrinter: '' })
  const policies = useQuery({ queryKey: ['pos-print-policy', token], queryFn: () => runly.commerce.printPolicy(token), enabled: Boolean(token) })
  const rows = policies.data?.data?.data ?? []
  const save = useMutation({
    mutationFn: () => runly.commerce.savePrintPolicy({ scope, ...(scope === 'OUTLET' ? { outletId } : {}), ...(scope === 'TERMINAL' ? { terminalId } : {}),
      mandatorySale: form.mandatorySale, mandatoryCancellation: form.mandatoryCancellation, mandatoryRefund: form.mandatoryRefund, copies: Number(form.copies),
      primaryPrinter: form.primaryPrinter.trim() || null, fallbackPrinter: form.fallbackPrinter.trim() || null }, token, { idempotencyKey: `print-policy-${crypto.randomUUID()}` }),
    onSuccess: () => { toast.success('Política de impresión guardada'); qc.invalidateQueries({ queryKey: ['pos-print-policy'] }) },
    onError: (e) => toast.error(e?.message ?? 'No se pudo guardar la política'),
  })
  const target = scope === 'OUTLET' ? outletId : scope === 'TERMINAL' ? terminalId : 'ok'
  const nameOf = (r) => r.scope === 'COMPANY' ? SCOPE_LABEL.COMPANY : r.scope === 'OUTLET' ? `Sucursal ${outlets.find((o) => o.id === r.outletId)?.name ?? ''}` : `Caja ${terminals.find((t) => t.id === r.terminalId)?.name ?? ''}`
  const what = (r) => [r.mandatorySale && 'ventas', r.mandatoryCancellation && 'cancelaciones', r.mandatoryRefund && 'devoluciones'].filter(Boolean).join(', ') || 'nada obligatorio'
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }))
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Printer className="h-5 w-5" aria-hidden="true" />Impresión obligatoria</CardTitle>
          <CardDescription>Si un comprobante es obligatorio, la caja lo mantiene pendiente hasta enviarlo a la impresora o hasta que un supervisor registre una excepción con motivo. Una falla de impresión nunca cancela ni cobra de nuevo la venta.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <SelectField label="Aplica a" value={scope} onChange={setScope} options={Object.entries(SCOPE_LABEL).map(([value, label]) => ({ value, label }))} />
          {scope === 'OUTLET' && <SelectField label="Sucursal" value={outletId} onChange={setOutletId} options={[{ value: '', label: 'Elige una sucursal' }, ...outlets.map((o) => ({ value: o.id, label: o.name }))]} />}
          {scope === 'TERMINAL' && <SelectField label="Caja" value={terminalId} onChange={setTerminalId} options={[{ value: '', label: 'Elige una caja' }, ...terminals.map((t) => ({ value: t.id, label: t.name }))]} />}
          <SwitchField label="Ventas" checked={form.mandatorySale} onChange={set('mandatorySale')} />
          <SwitchField label="Cancelaciones" checked={form.mandatoryCancellation} onChange={set('mandatoryCancellation')} />
          <SwitchField label="Devoluciones" checked={form.mandatoryRefund} onChange={set('mandatoryRefund')} />
          <SelectField label="Ejemplares" value={form.copies} onChange={set('copies')} options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) }))} />
          <TextField label="Impresora principal" value={form.primaryPrinter} onChange={(e) => set('primaryPrinter')(e.target.value)} maxLength={120} />
          <TextField label="Impresora alternativa" value={form.fallbackPrinter} onChange={(e) => set('fallbackPrinter')(e.target.value)} maxLength={120} />
          <div className="flex justify-end"><Button type="button" loading={save.isPending} disabled={!target} onClick={() => save.mutate()}>Guardar política</Button></div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Reglas vigentes</CardTitle></CardHeader>
        <CardContent>
          {policies.isPending ? <Skeleton className="h-16" /> : policies.isError ? <ErrorState title="No se pudieron leer las reglas" onRetry={policies.refetch} /> : rows.length === 0
            ? <p className="text-sm text-[hsl(var(--muted-foreground))]">Sin reglas: ningún comprobante es de impresión obligatoria.</p>
            : <ul className="divide-y divide-[hsl(var(--border))] text-sm">{rows.map((r) => <li key={r.id} className="flex flex-wrap justify-between gap-2 py-2"><span className="font-semibold text-[hsl(var(--foreground))]">{nameOf(r)}</span><span className="text-[hsl(var(--muted-foreground))]">{what(r)} · {r.copies} ejemplar(es){r.primaryPrinter ? ` · ${r.primaryPrinter}` : ''}</span></li>)}</ul>}
        </CardContent>
      </Card>
    </div>
  )
}
