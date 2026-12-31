import { ConfirmDialog } from '@runly/ui'
import { toast } from 'sonner'
import { useRelationMutations } from '../hooks/usePurchases.js'
import { cascadeText } from '../lib/relation-text.js'

const folio = (doc) => doc?.reference ?? doc?.number ?? ''

// Asks before relating an existing invoice with an existing order.
// pair: { invoice, order } | null.
export function RelateInvoiceOrderConfirm({ pair, onClose, onRelated }) {
  const { create } = useRelationMutations()

  function confirm() {
    const { invoice, order } = pair
    create.mutate({ sourceType: 'purchase_invoice', sourceId: invoice.id, targetType: 'purchase_order', targetId: order.id }, {
      onSuccess: (result) => {
        onRelated?.(pair)
        toast.success(`Factura ${folio(invoice)} relacionada con la orden ${folio(order)}.`, { description: cascadeText(result?.cascade) })
        onClose()
      },
    })
  }

  return (
    <ConfirmDialog
      open={Boolean(pair)}
      onOpenChange={(open) => { if (!open) onClose() }}
      tone="primary"
      title="¿Relacionar factura y orden?"
      description={pair ? `La factura ${folio(pair.invoice)} aún no está relacionada con la orden ${folio(pair.order)}. Una orden puede tener varias facturas; una factura, solo una orden. Todo el inventario de la factura también tomará la orden.` : ''}
      confirmLabel="Relacionar"
      cancelLabel="No relacionar"
      loading={create.isPending}
      onConfirm={confirm}
    />
  )
}
