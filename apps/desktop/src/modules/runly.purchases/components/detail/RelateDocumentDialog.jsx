import { useEffect, useMemo, useRef, useState } from 'react'
import { Link2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button, ComboboxField, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@runly/ui'
import { useRelationMutations, useSearchDocuments } from '../../hooks/usePurchases.js'
import { documentLabel } from '../../lib/documentary.js'
import { cascadeText } from '../../lib/relation-text.js'
import { RelateInvoicesDialog } from './RelateInvoicesDialog.jsx'

// Relates an order and an invoice after both exist. One order per invoice; an
// order can have several invoices. The API enforces both.
export function RelateDocumentDialog({ kind, ...props }) {
  return kind === 'orders' ? <RelateInvoicesDialog {...props} /> : <RelateOrderDialog {...props} />
}

// From the invoice: one order (POST /purchases/relations, BILLED_FROM inferred).
function RelateOrderDialog({ doc, open, onOpenChange }) {
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  const [selected, setSelected] = useState('')
  const known = useRef(new Map())
  const { create } = useRelationMutations()
  useEffect(() => { if (open) { setSearch(''); setSelected('') } }, [open])
  useEffect(() => { const t = setTimeout(() => setDebounced(search.trim()), 300); return () => clearTimeout(t) }, [search])
  const query = useSearchDocuments({ type: 'order', search: debounced || undefined, pageSize: 20 }, open)
  const rows = useMemo(() => (query.data?.data ?? []).filter((row) => row.status !== 'CANCELLED'), [query.data?.data])
  rows.forEach((row) => known.current.set(row.id, row))
  const options = rows.map((row) => ({ value: row.id, label: documentLabel(row), description: [row.supplierName, row.economicMode === 'DOCUMENTARY' ? 'Referencia' : row.statusLabel, row.order && `Ya pertenece a la orden ${row.order.number}`].filter(Boolean).join(' · ') || undefined }))

  const save = () => {
    const pick = known.current.get(selected)
    const body = { sourceType: 'purchase_invoice', sourceId: doc.id, targetType: 'purchase_order', targetId: selected }
    create.mutate(body, {
      // The mutation itself reports errors (409 when the invoice already has an order).
      onSuccess: (result) => {
        toast.success(`Orden ${documentLabel(pick)} relacionada`, { description: cascadeText(result?.cascade) })
        onOpenChange(false)
      },
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader className="shrink-0" icon={Link2}>
          <DialogTitle>Relacionar la orden de compra</DialogTitle>
          <DialogDescription>
            Una factura se relaciona con una sola orden. El inventario de la factura también tomará la orden. No es obligatorio: un documento puede quedarse sin su contraparte.
          </DialogDescription>
        </DialogHeader>
        <div className="pt-4">
          <ComboboxField id="relate-document" label="Orden de compra" options={options} value={selected} onChange={(v) => setSelected(v || '')}
            onSearchChange={setSearch} filter={false} loading={query.isFetching && !rows.length} placeholder="Buscar por referencia, folio o proveedor"
            searchPlaceholder="OC-2485, F-008721..." emptyText="Sin resultados" />
        </div>
        <DialogFooter className="shrink-0 pt-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button disabled={!selected || create.isPending} onClick={save}>{create.isPending ? 'Relacionando...' : 'Relacionar'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
