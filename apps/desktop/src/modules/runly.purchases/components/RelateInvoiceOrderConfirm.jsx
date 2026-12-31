import { ConfirmDialog } from '@runly/ui'
import { toast } from 'sonner'
import { useRelationMutations } from '../hooks/usePurchases.js'
import { cascadeText } from '../lib/relation-text.js'

const folio = (doc) => doc?.reference ?? doc?.number ?? ''

// Asks before relating an existing invoice with an existing order.
// pair: { invoice, order, kind? } | null. kind 'COMPLETE': already related, only
// the items still without an order take it.
export function RelateInvoiceOrderConfirm({ pair, onClose, onRelated }) {
  const { create } = useRelationMutations()
  const complete = pair?.kind === 'COMPLETE'

  function confirm() {
    const { invoice, order } = pair
    create.mutate({ sourceType: 'purchase_invoice', sourceId: invoice.id, targetType: 'purchase_order', targetId: order.id }, {
      onSuccess: (result) => {
        onRelated?.(pair)
        toast.success(complete ? `Relación de la factura ${folio(invoice)} con la orden ${folio(order)} completada.` : `Factura ${folio(invoice)} relacionada con la orden ${folio(order)}.`, { description: cascadeText(result?.cascade) })
        onClose()
      },
    })
  }

  return (
    <ConfirmDialog
      open={Boolean(pair)}
      onOpenChange={(open) => { if (!open) onClose() }}
      tone="primary"
      title={complete ? '¿Completar la relación?' : '¿Relacionar factura y orden?'}
      description={complete ? `La factura ${folio(pair.invoice)} ya está relacionada con la orden ${folio(pair.order)}. Los inventarios de la factura que aún no tienen orden tomarán la orden; los que tienen otra la conservan.` : pair ? `La factura ${folio(pair.invoice)} aún no está relacionada con la orden ${folio(pair.order)}. Una orden puede tener varias facturas; una factura, solo una orden. Todo el inventario de la factura también tomará la orden.` : ''}
      confirmLabel={complete ? 'Completar' : 'Relacionar'}
      cancelLabel={complete ? 'Cancelar' : 'No relacionar'}
      loading={create.isPending}
      onConfirm={confirm}
    />
  )
}
