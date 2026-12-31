// Which actions a document offers, given its status, the company's
// capabilities and the user's permissions. Hidden, not disabled: the backend
// enforces the same rules (spec section 6).
//   type: transition | edit | dialog | navigate
//   confirm: { title, description, comment } asks before a destructive step

const cancel = (noun) => ({
  key: 'cancel', type: 'transition', action: 'cancel', label: 'Cancelar', tone: 'danger',
  confirm: { title: `Cancelar ${noun}`, description: 'El documento queda cancelado y deja de contar en el proceso. Esta acción no se puede deshacer.', comment: true, confirmLabel: 'Cancelar documento' },
})
const reject = (noun) => ({
  key: 'reject', type: 'transition', action: 'reject', label: 'Rechazar', tone: 'danger',
  confirm: { title: `Rechazar ${noun}`, description: 'Explica el motivo para que quien la preparó pueda corregirla.', comment: true, confirmLabel: 'Rechazar' },
})
// Cancelling an order never deletes its inventory links: they stay as history
// and the items become free for another order.
const cancelOrder = {
  ...cancel('la orden'),
  confirm: { ...cancel('la orden').confirm, description: 'La orden queda cancelada y deja de contar en el proceso. Los activos ligados conservan la referencia como historial y quedan libres para otra orden. Esta acción no se puede deshacer.' },
}
const approve = { key: 'approve', type: 'transition', action: 'approve', label: 'Aprobar', tone: 'primary' }
const edit = { key: 'edit', type: 'edit', label: 'Editar borrador', tone: 'secondary' }
// Approve / reject. The document transition also requires the edit permission
// (API); an approver without it decides through the approval itself
// (POST /purchases/approvals/:id/decide, approval.decide only).
const decisions = (noun, update) => (update
  ? [approve, reject(noun)]
  : [{ ...approve, via: 'approval' }, { ...reject(noun), via: 'approval' }])

// A relation to a cancelled order stays as history and does not block another.
const hasLiveOrder = (doc) => (doc.orders ?? []).some((o) => o.status !== 'CANCELLED')

export function getDocumentActions(kind, doc, { has, can }) {
  if (!doc) return []
  // Capability off in the workflow: history is read-only (the API refuses writes too).
  if (doc.capabilityEnabled === false) return []
  const s = doc.status
  const out = []
  const decide = has('approvals') && can('purchases.approval.decide')
  // Relate an existing invoice and order, financial or documentary.
  const relate = { key: 'relate', type: 'dialog', dialog: 'relate', label: kind === 'orders' ? 'Relacionar factura' : 'Relacionar orden', tone: 'secondary' }
  const mayRelate = s !== 'CANCELLED' && can('purchases.relation.manage')

  // Control documental: the API lists what the document allows
  // (allowedActions); permissions decide who may do it. No financial,
  // receipt or approval transition exists for a reference.
  if (['orders', 'invoices'].includes(kind) && doc.economicMode === 'DOCUMENTARY') {
    const allowed = new Set(doc.allowedActions ?? [])
    const noun = kind === 'orders' ? 'la orden' : 'la factura'
    if (allowed.has('correct') && doc.correction?.fields?.length && can(kind === 'orders' ? 'purchases.order.correct' : 'purchases.invoice.correct')) {
      out.push({ key: 'correct', type: 'dialog', dialog: 'correct', label: s === 'CANCELLED' ? 'Corregir observaciones' : 'Completar o corregir', tone: 'primary' })
    }
    // One order per invoice: an invoice that has one is not offered another.
    const canRelate = kind === 'orders' || !hasLiveOrder(doc)
    if (allowed.has('relate') && canRelate && can('purchases.relation.manage')) {
      out.push(relate)
    }
    if (allowed.has('cancel') && can(kind === 'orders' ? 'purchases.order.update' : 'purchases.invoice.update')) {
      out.push({ ...cancel(noun), confirm: { ...cancel(noun).confirm, description: 'La referencia queda cancelada como historial, con sus relaciones y archivos.', commentRequired: true } })
    }
    return out
  }

  if (kind === 'orders') {
    const update = can('purchases.order.update')
    if (s === 'DRAFT' && update) out.push({ key: 'submit', type: 'transition', action: 'submit', label: 'Enviar', tone: 'primary' }, edit)
    if (s === 'PENDING_APPROVAL' && decide) out.push(...decisions('la orden', update))
    if (s === 'APPROVED' && update) out.push({ key: 'issue', type: 'transition', action: 'issue', label: 'Emitir al proveedor', tone: 'primary' })
    if (['ISSUED', 'PARTIALLY_RECEIVED'].includes(s) && has('receipts') && can('purchases.receipt.create')) {
      out.push({ key: 'receive', type: 'dialog', dialog: 'receive', label: 'Registrar recepción', tone: 'primary' })
    }
    if (['ISSUED', 'PARTIALLY_RECEIVED', 'RECEIVED'].includes(s) && has('invoices') && can('purchases.invoice.create')) {
      out.push({ key: 'invoice', type: 'navigate', to: `invoices/new?orderId=${doc.id}`, label: 'Registrar factura', tone: 'secondary' })
    }
    if (mayRelate && has('invoices')) out.push(relate)
    if (['ISSUED', 'PARTIALLY_RECEIVED', 'RECEIVED'].includes(s) && update) {
      // Goods still waiting and receipts in use: closing is an explicit, reasoned "close short".
      const pending = has('receipts') ? doc.receipt?.pendingLines?.length ?? 0 : 0
      out.push(pending
        ? { key: 'close', type: 'transition', action: 'close', label: 'Cerrar con faltantes', tone: 'secondary',
          confirm: { title: 'Cerrar la orden con faltantes', description: `Hay ${pending} concepto(s) de bienes sin recibir. La orden dejará de esperar entregas y el faltante queda registrado.`, comment: true, commentRequired: true, payload: { closeShort: true }, confirmLabel: 'Cerrar con faltantes' } }
        : { key: 'close', type: 'transition', action: 'close', label: 'Cerrar orden', tone: 'secondary',
          confirm: { title: 'Cerrar la orden', description: 'Una orden cerrada ya no espera más entregas ni facturas.', confirmLabel: 'Cerrar orden' } })
    }
    if (['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'ISSUED'].includes(s) && update) out.push(cancelOrder)
  }

  if (kind === 'invoices') {
    const update = can('purchases.invoice.update')
    if (s === 'DRAFT' && update) out.push({ key: 'submit', type: 'transition', action: 'submit', label: 'Registrar', tone: 'primary' }, edit)
    if (s === 'PENDING_APPROVAL' && decide) out.push(...decisions('la factura', update))
    if (['PENDING', 'PARTIALLY_PAID'].includes(s) && has('payments') && can('purchases.payment.manage')) {
      // Permission yes, policy no: offered but disabled, with the API's own
      // evaluation of `pay` (policyCheck.action === 'pay'), never a guess.
      const check = doc.policyCheck
      const blocked = check?.action === 'pay' && check.blocked
      out.push({
        key: 'pay', type: 'dialog', dialog: 'pay', label: 'Registrar pago', tone: 'primary',
        ...(blocked ? { disabled: true, disabledReason: `Pendiente por política: ${(check.reasons ?? []).join('; ')}` } : {}),
      })
    }
    // One order per invoice: an invoice that has one is not offered another.
    if (mayRelate && has('purchaseOrders') && !hasLiveOrder(doc)) out.push(relate)
    if (['DRAFT', 'PENDING_APPROVAL', 'PENDING'].includes(s) && update) out.push(cancel('la factura'))
  }

  // Audited correction of administrative fields of a registered order/invoice
  // (the API decides which fields; none when the document is a draft).
  if (['orders', 'invoices'].includes(kind) && doc.correction?.fields?.length && can(kind === 'orders' ? 'purchases.order.correct' : 'purchases.invoice.correct')) {
    out.push({ key: 'correct', type: 'dialog', dialog: 'correct', label: 'Corregir datos', tone: 'secondary' })
  }

  if (kind === 'receipts' && has('receipts') && can('purchases.receipt.reverse') && doc.reversal?.available && !doc.reversal.fullyReversed) {
    out.push({ key: 'reverseReceipt', type: 'dialog', dialog: 'reverseReceipt', label: 'Reversar recepción', tone: 'secondary' })
  }

  if (kind === 'requests') {
    const update = can('purchases.request.update')
    if (s === 'DRAFT' && update) out.push({ key: 'submit', type: 'transition', action: 'submit', label: 'Enviar solicitud', tone: 'primary' }, edit)
    if (s === 'SUBMITTED' && (decide || (!has('approvals') && update))) out.push(...decisions('la solicitud', update))
    if (s === 'APPROVED' && has('purchaseOrders') && can('purchases.order.create')) {
      out.push({ key: 'convert', type: 'transition', action: 'convert', label: 'Crear orden de compra', tone: 'primary', opensResult: 'orders' })
    }
    if (['DRAFT', 'SUBMITTED', 'APPROVED'].includes(s) && update) out.push(cancel('la solicitud'))
  }

  if (kind === 'cases' && can('purchases.case.manage')) {
    if (['OPEN', 'IN_PROGRESS'].includes(s)) {
      // The API's closure check (doc.closure) decides: offered, disabled with
      // the reasons while documents are open or the policy is unmet.
      const closure = doc.closure
      const notReady = closure && !closure.ready
      const why = [...(closure?.openDocuments ?? []).map((d) => d.reason), ...(closure?.blockers ?? [])]
      out.push({ key: 'close', type: 'transition', action: 'close', label: 'Cerrar expediente', tone: 'primary',
        ...(notReady ? { disabled: true, disabledReason: why.length ? `Aún no se puede cerrar: ${why.join('; ')}` : 'El expediente todavía no tiene documentos.' } : {}),
        confirm: { title: 'Cerrar el expediente', description: 'Se valida que las etapas obligatorias estén completas.', confirmLabel: 'Cerrar expediente' } })
      out.push(cancel('el expediente'))
    }
    if (['CLOSED', 'CANCELLED'].includes(s)) out.push({ key: 'reopen', type: 'transition', action: 'reopen', label: 'Reabrir', tone: 'secondary' })
  }

  return out
}
