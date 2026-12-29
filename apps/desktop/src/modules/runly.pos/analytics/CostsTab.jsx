import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Coins } from 'lucide-react'
import { toast } from 'sonner'
import { Badge, Button, DateField, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, SegmentedControl, TextField } from '@runly/ui'
import ReportTable from './ReportTable'
import { useAnalytics } from './useAnalytics'
import { useAuth } from '../../../auth/AuthProvider'
import { runly } from '../../../lib/runly'
import { fmtDate, fmtMoney } from './analytics-format'

// Cost history management. A new cost is appended (never edited); it only affects sales paid after its effective date,
// or older sales that still have no cost when "Aplicar a ventas anteriores" is run for a period.
export default function CostsTab() {
  const { session } = useAuth()
  const token = session?.access_token
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [text, setText] = useState('')
  const [missing, setMissing] = useState('all')
  const [edit, setEdit] = useState(null)
  const [form, setForm] = useState({ unitCost: '', effectiveFrom: '', brand: '', minStock: '' })
  const [range, setRange] = useState({ from: '', to: '' })
  const q = useAnalytics('costs', { page, pageSize, search: text.trim(), ...(missing === 'missing' ? { missing: 'true' } : {}) })
  const refresh = () => qc.invalidateQueries({ queryKey: ['pos', 'analytics'] })
  const save = useMutation({
    mutationFn: async () => {
      if (form.unitCost !== '' && form.unitCost !== (edit.unitCost ?? '')) await runly.posAnalytics.setCost(edit.id, { unitCost: form.unitCost, ...(form.effectiveFrom ? { effectiveFrom: new Date(`${form.effectiveFrom}T00:00:00`).toISOString() } : {}) }, token)
      await runly.posAnalytics.setProductMeta(edit.id, { brand: form.brand.trim() || null, minStock: form.minStock === '' ? null : form.minStock }, token)
    },
    onSuccess: () => { toast.success('Producto actualizado.'); setEdit(null); refresh() },
    onError: (e) => toast.error(e?.message ?? 'No se pudo guardar.'),
  })
  const backfill = useMutation({
    mutationFn: () => runly.posAnalytics.backfillCosts(range, token),
    onSuccess: (res) => { const d = res?.data ?? res; toast.success(`${d.stamped} líneas de venta recibieron su costo histórico.`); refresh() },
    onError: (e) => toast.error(e?.message ?? 'No se pudo aplicar.'),
  })
  const open = (r) => { setEdit(r); setForm({ unitCost: r.unitCost ?? '', effectiveFrom: '', brand: r.brand ?? '', minStock: r.minStock ?? '' }) }
  const columns = [
    { key: 'name', label: 'Producto' }, { key: 'sku', label: 'SKU', render: (r) => r.sku ?? '-' }, { key: 'brand', label: 'Marca', render: (r) => r.brand ?? '-' },
    { key: 'unitCost', label: 'Costo vigente', align: 'right', render: (r) => (r.unitCost == null ? <Badge variant="outline">Sin costo</Badge> : fmtMoney(r.unitCost)) },
    { key: 'effectiveFrom', label: 'Vigente desde', render: (r) => fmtDate(r.effectiveFrom) }, { key: 'minStock', label: 'Stock mínimo', align: 'right', render: (r) => r.minStock ?? '-' },
    { key: 'act', label: '', render: (r) => <Button type="button" size="sm" variant="outline" onClick={() => open(r)}>Editar</Button> },
  ]
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <SegmentedControl ariaLabel="Filtro de costos" size="sm" value={missing} onChange={(v) => { setMissing(v); setPage(1) }} options={[{ value: 'all', label: 'Todos' }, { value: 'missing', label: 'Sin costo' }]} />
        <p className="text-xs text-[hsl(var(--muted-foreground))]">Los costos son un historial: uno nuevo solo afecta ventas posteriores a su vigencia. Las ventas ya costeadas no se modifican.</p>
      </div>
      <div className="flex flex-wrap items-end gap-2 rounded-xl border border-[hsl(var(--border))] p-3">
        <DateField label="Aplicar costos vigentes a ventas sin costo desde" value={range.from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} />
        <DateField label="hasta" value={range.to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} />
        <Button type="button" variant="outline" disabled={!range.from || !range.to || backfill.isPending} onClick={() => backfill.mutate()}>Aplicar a ventas anteriores</Button>
      </div>
      <ReportTable columns={columns} rows={q.data?.rows} total={q.data?.total ?? 0} page={page} pageSize={pageSize} onPage={setPage} onPageSize={(n) => { setPageSize(n); setPage(1) }}
        loading={q.isLoading} error={q.error} onRetry={q.refetch} searchPlaceholder="Buscar producto..." search={text} onSearch={(v) => { setText(v); setPage(1) }} footerNote={q.data?.withoutCost ? `${q.data.withoutCost} productos sin costo en esta página de resultados.` : undefined} />
      <Dialog open={Boolean(edit)} onOpenChange={(o) => { if (!o) setEdit(null) }}>
        <DialogContent size="md">
          <DialogHeader icon={Coins}><DialogTitle>{edit?.name}</DialogTitle><DialogDescription>Costo, marca y stock mínimo para analítica.</DialogDescription></DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField label="Costo unitario (sin impuestos)" inputMode="decimal" value={form.unitCost} onChange={(e) => setForm((f) => ({ ...f, unitCost: e.target.value }))} />
            <DateField label="Vigente desde (vacío = hoy)" value={form.effectiveFrom} onChange={(e) => setForm((f) => ({ ...f, effectiveFrom: e.target.value }))} />
            <TextField label="Marca" value={form.brand} onChange={(e) => setForm((f) => ({ ...f, brand: e.target.value }))} />
            <TextField label="Stock mínimo" inputMode="decimal" value={form.minStock} onChange={(e) => setForm((f) => ({ ...f, minStock: e.target.value }))} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEdit(null)}>Cancelar</Button>
            <Button type="button" disabled={save.isPending} onClick={() => save.mutate()}>Guardar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
