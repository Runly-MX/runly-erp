import { useEffect, useState } from 'react'
import { FileSearch, Link2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, EmptyState, ErrorState, SearchInput, Skeleton, cn } from '@runly/ui'
import { useInvoiceRelationPreview, useRelationMutations, useSearchDocuments } from '../../hooks/usePurchases.js'
import { documentLabel } from '../../lib/documentary.js'
import { cascadeText } from '../../lib/relation-text.js'
import { invoicesText, previewText } from '../../lib/relation-suggestions.js'
import { formatMoney } from '../../lib/format.js'

const MAX = 50

// From the order: tick several invoices, see what changes, confirm once
// (POST /purchases/relations/invoices).
export function RelateInvoicesDialog({ doc, open, onOpenChange }) {
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  const [selected, setSelected] = useState(() => new Map())
  const [errors, setErrors] = useState({})
  const { relateInvoices } = useRelationMutations()
  useEffect(() => { if (open) { setSearch(''); setDebounced(''); setSelected(new Map()); setErrors({}) } }, [open])
  useEffect(() => { const t = setTimeout(() => setDebounced(search.trim()), 300); return () => clearTimeout(t) }, [search])

  const query = useSearchDocuments({ type: 'invoice', search: debounced || undefined, pageSize: 20 }, open)
  const mine = new Set((doc.invoices ?? []).map((i) => i.id))
  const results = (query.data?.data ?? []).filter((row) => row.status !== 'CANCELLED' && row.order?.id !== doc.id && !mine.has(row.id))
  // Ticked invoices stay listed when the search no longer returns them.
  const found = new Set(results.map((row) => row.id))
  const rows = [...[...selected.values()].filter((row) => !found.has(row.id)), ...results]
  const ids = [...selected.keys()]
  const preview = useInvoiceRelationPreview({ orderId: doc.id, invoiceIds: ids }, open)

  const toggle = (row) => setSelected((current) => {
    const next = new Map(current)
    if (!next.delete(row.id) && next.size < MAX) next.set(row.id, row)
    return next
  })

  const save = () => relateInvoices.mutate({ orderId: doc.id, invoiceIds: ids }, {
    onSuccess: (result) => {
      const { related = [], failed = [], linked, skipped } = result ?? {}
      if (related.length) {
        toast.success(`${invoicesText(related.length)} ${related.length === 1 ? 'relacionada' : 'relacionadas'} con la orden ${documentLabel(doc)}.`, { description: cascadeText({ linked, skipped }) })
      }
      if (!failed.length) return onOpenChange(false)
      setSelected((current) => new Map(failed.map((f) => [f.id, current.get(f.id) ?? f])))
      setErrors(Object.fromEntries(failed.map((f) => [f.id, f.message])))
      toast.error(`No se pudieron relacionar ${invoicesText(failed.length)}. Revisa el motivo en la lista.`)
    },
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md" scrollable>
        <DialogHeader className="shrink-0" icon={Link2}>
          <DialogTitle>Relacionar facturas</DialogTitle>
          <DialogDescription>Una orden puede tener varias facturas. El inventario de cada factura también tomará la orden.</DialogDescription>
        </DialogHeader>
        <div className="shrink-0 pt-4">
          <SearchInput value={search} onChange={(e) => setSearch(e.target.value)} onClear={() => setSearch('')}
            placeholder="Buscar por referencia, folio o proveedor" aria-label="Buscar facturas" />
        </div>
        <div className="min-h-[220px] flex-1 overflow-y-auto overscroll-contain py-3">
          {query.isLoading ? (
            <div className="space-y-2">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-14 w-full rounded-xl" />)}</div>
          ) : query.isError ? (
            <ErrorState title="No se pudo buscar" description={query.error?.message} onRetry={() => query.refetch()} />
          ) : !rows.length ? (
            <EmptyState icon={FileSearch} title="Sin resultados" description={debounced ? 'Prueba con otro folio o proveedor.' : 'No hay facturas por relacionar.'} />
          ) : (
            <ul className={cn('space-y-2', query.isFetching && 'opacity-70')} aria-label="Facturas">
              {rows.map((row) => {
                const checked = selected.has(row.id)
                const taken = row.order && row.order.id !== doc.id && row.order.status !== 'CANCELLED' ? row.order.number : null
                const disabled = !checked && (Boolean(taken) || selected.size >= MAX)
                return (
                  <li key={row.id}>
                    <label className={cn('flex min-h-11 items-center gap-3 rounded-xl border border-[hsl(var(--border))] px-3 py-2.5 transition-colors',
                      checked && 'bg-(--brand-primary)/10', disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:border-(--brand-primary)/40')}>
                      <Checkbox checked={checked} disabled={disabled} onCheckedChange={() => toggle(row)} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold tabular-nums">{documentLabel(row)}</span>
                        <span className="block truncate text-xs text-[hsl(var(--muted-foreground))]">
                          {[row.supplierName ?? 'Sin proveedor', taken && `Ya pertenece a la orden ${taken}`].filter(Boolean).join(' · ')}
                        </span>
                        {errors[row.id] ? <span className="block text-xs font-medium text-[hsl(var(--destructive))]">{errors[row.id]}</span> : null}
                      </span>
                      {row.total != null ? <span className="shrink-0 text-sm font-medium tabular-nums">{formatMoney(row.total, row.currency)}</span> : null}
                    </label>
                  </li>
                )
              })}
            </ul>
          )}
          {Number(query.data?.total ?? 0) > 20 ? <p className="pt-2 text-xs text-[hsl(var(--muted-foreground))]">Hay más facturas; escribe el folio o el proveedor para encontrarlas.</p> : null}
        </div>
        <p className="shrink-0 text-xs text-[hsl(var(--muted-foreground))]" aria-live="polite">
          {!ids.length ? 'Marca las facturas de esta orden.'
            : preview.isError ? (preview.error?.details?.error ?? preview.error?.message ?? 'No se pudo calcular el cambio.')
            : !preview.data || preview.isPlaceholderData ? `${invoicesText(ids.length)} · calculando...`
            : previewText(ids.length, preview.data)}
          {ids.length >= MAX ? ` Máximo ${MAX} por vez.` : ''}
        </p>
        <DialogFooter className="shrink-0 border-t border-[hsl(var(--border))] pt-4">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button type="button" disabled={!ids.length || relateInvoices.isPending} onClick={save}>
            {relateInvoices.isPending ? 'Relacionando...' : ids.length ? `Relacionar ${invoicesText(ids.length)}` : 'Relacionar'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
