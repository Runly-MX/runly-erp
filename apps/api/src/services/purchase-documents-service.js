import { createHash } from 'node:crypto'
import { createPurchaseEconomicMode, isDocumentary, assertDocumentaryInput, documentaryProjection } from './purchase-economic-mode.js'
// runly.purchases — purchase orders and supplier invoices: detail, create,
// draft edit (lines replaced as a set) and status transitions.
import { publishDomainEvent } from './domain-events/events.js'
import { buildStageMap, orderReceiptState, policyBlockers, resolveTransition } from './purchase-policies.js'
import { autoCloseCase } from './purchase-case-closure.js'
import { correctionPlan } from './purchase-corrections-rules.js'
import { policyCheckFor } from './purchase-case-bundle.js'
import { inheritFromOrders } from './purchase-relations-service.js'
import { assertItemsFreeInTx, liveDocumentIds } from './inventory-purchase-uniqueness.js'
import {
  DECISION_STATUS, KINDS, MODULE_KEY, PurchasesServiceError, SUPPLIER_SELECT, asDate, asMoney, assertExpected, assertLineCategories, assertSupplier,
  broadcast, cleanText, createApproval, createCase, currency, currentVersion, dateKey, guardedUpdate, invalidTransition, markCaseInProgress, allocateNumber,
  normalizeLine, notFound, num, plain, policyBlocked, relate, replaceLines, resolveApprovals, totalsFromLines, writeAudit,
} from './purchases-shared.js'
import { hasCapability } from './purchases-service.js'
import { invoiceItemIds, linkItemsToInvoiceOrder } from './purchase-relation-cascade.js'

const EVENT = { orders: 'purchase.order', invoices: 'purchase.invoice' }

// Payload of every purchases.* event. Keep in sync with PURCHASE_FIELDS in
// packages/module-engine/src/event-catalog.js (requests use their estimated total and have no supplier yet).
export function purchaseEventPayload(doc) {
  const total = doc.total ?? doc.estimatedTotal
  return {
    economicMode: isDocumentary(doc) ? 'DOCUMENTARY' : 'FINANCIAL',
    id: doc.id,
    caseId: doc.caseId ?? null,
    status: doc.status ?? null,
    number: doc.number ?? null,
    total: total == null ? null : Number(total),
    currency: isDocumentary(doc) ? null : doc.currency ?? null,
    supplierId: doc.supplierId ?? null,
  }
}

export function createPurchaseDocumentsService({ prisma, broadcaster, workflowService, caseBundle, hydrator, payments }) {
  const economics = createPurchaseEconomicMode({ prisma })
  const def = kind => {
    if (!EVENT[kind]) throw new PurchasesServiceError('Tipo de documento no válido.')
    return KINDS[kind]
  }

  async function findDoc(kind, companyId, id, client = prisma) {
    const doc = await client[def(kind).model].findFirst({ where: { id, companyId } })
    if (!doc) throw notFound()
    return doc
  }

  async function linesFor(companyId, ownerType, ownerId) {
    const lines = await prisma.purchaseLine.findMany({ where: { companyId, ownerType, ownerId }, orderBy: { sortOrder: 'asc' } })
    if (!lines.length) return []
    const allocations = await prisma.purchaseAllocation.groupBy({
      by: ['purchaseLineId'],
      where: { companyId, purchaseLineId: { in: lines.map(line => line.id) }, targetType: 'inventory_item' },
      _count: { _all: true },
    })
    const counts = new Map(allocations.map(row => [row.purchaseLineId, row._count._all]))
    return lines.map(line => ({
      ...plain(line),
      pendingQuantity: Math.max(0, Math.round((num(line.quantity) - num(line.receivedQuantity)) * 10000) / 10000),
      inventoryCount: counts.get(line.id) ?? 0,
    }))
  }

  // Receipt reversals arrived with a later migration: probe once a minute.
  let reversalProbe = null
  async function reversalsAvailable() {
    if (reversalProbe && reversalProbe.expires > Date.now()) return reversalProbe.value
    let row = null
    try { [row] = await prisma.$queryRaw`SELECT to_regclass('public.purchase_receipt_reversal')::text AS name` } catch { row = null }
    reversalProbe = { value: Boolean(row?.name), expires: Date.now() + 60_000 }
    return reversalProbe.value
  }

  // Invoices billed from this order can belong to another purchase case: the order's stages count them too.
  function withBilledInvoices(bundle, relations) {
    const known = new Set(bundle.invoices.map(invoice => invoice.id))
    const others = relations
      .filter(entry => entry.relationType === 'BILLED_FROM' && entry.other.type === 'purchase_invoice' && !known.has(entry.other.id))
      .map(({ other }) => ({ id: other.id, number: other.label, status: other.status, total: other.total }))
    return { ...bundle, invoices: [...bundle.invoices, ...others] }
  }

  async function get(kind, companyId, id, canRead) {
    const meta = def(kind)
    const doc = await findDoc(kind, companyId, id)
    const workflow = await workflowService.ensureWorkflow(companyId)
    const [supplier, lines, relations, bundle, approvals] = await Promise.all([
      doc.supplierId ? prisma.contact.findFirst({ where: { id: doc.supplierId, companyId }, select: SUPPLIER_SELECT }) : null,
      linesFor(companyId, meta.ownerType, doc.id),
      hydrator.relationsFor(companyId, MODULE_KEY, meta.entityType, doc.id, canRead),
      caseBundle.loadBundle(companyId, doc.caseId),
      prisma.purchaseApproval.findMany({ where: { companyId, ownerType: meta.ownerType, ownerId: doc.id }, orderBy: { createdAt: 'desc' } }),
    ])
    const related = type => relations.filter(entry => entry.other.type === type).map(entry => ({ ...entry.other, relationId: entry.id, origin: entry.origin }))
    const data = {
      ...plain(doc),
      issueDate: dateKey(doc.issueDate),
      supplier,
      supplierName: supplier?.name ?? null,
      lines,
      relations,
      case: bundle.case ? { id: bundle.case.id, number: bundle.case.number, title: bundle.case.title, status: bundle.case.status } : null,
      stageMap: buildStageMap(workflow, kind === 'orders' ? withBilledInvoices(bundle, relations) : bundle),
      approvals: approvals.map(plain),
      quotes: bundle.quotes.map(plain),
      policyCheck: stripContext(policyCheckFor(workflow, bundle, kind, doc)),
      // Reading never depends on the capability (historical evidence stays
      // visible); false means the document is read-only in this workflow.
      capabilityEnabled: hasCapability(workflow.capabilities, meta.capability),
      // Optimistic lock for edits, transitions, payments and corrections (null before the migration).
      version: await currentVersion(prisma, meta.entityType, doc.id),
    }
    // Fields an administrative correction may change in this status (rules stay in the API).
    data.correction = correctionPlan(kind, doc, kind === 'orders' ? { hasPayments: await orderHasPayments(companyId, doc.id) } : {})
    if (kind === 'orders') {
      data.expectedDate = dateKey(doc.expectedDate)
      data.receipt = orderReceiptState(doc, lines)
      const receipts = await prisma.purchaseReceipt.findMany({ where: { companyId, orderId: doc.id }, include: { lines: true }, orderBy: { createdAt: 'desc' } })
      data.receipts = receipts.map(receipt => ({ ...plain(receipt), receivedAt: dateKey(receipt.receivedAt), lines: receipt.lines.map(plain) }))
      // Read-only: reversals of this order's receipts, for its history.
      const reversals = await reversalsAvailable()
        ? await prisma.purchaseReceiptReversal.findMany({ where: { companyId, orderId: doc.id }, include: { lines: true }, orderBy: { createdAt: 'asc' } })
        : []
      data.receiptReversals = reversals.map(reversal => ({ ...plain(reversal), reversedAt: dateKey(reversal.reversedAt), lines: reversal.lines.map(plain) }))
      const billed = related('purchase_invoice')
      const inCase = bundle.invoices.filter(invoice => !billed.some(entry => entry.id === invoice.id)).map(invoice => ({ ...plain(invoice), path: `/purchases/invoices/${invoice.id}` }))
      data.invoices = [...billed, ...inCase]
    } else {
      data.dueDate = dateKey(doc.dueDate)
      data.paidAt = dateKey(doc.paidAt)
      data.balance = Math.max(0, Math.round((num(doc.total) - num(doc.paidAmount)) * 100) / 100)
      data.orders = related('purchase_order')
    }
    const [projected] = await economics.projectMany(companyId, [data])
    projected.companyEconomicMode = workflow.economicMode ?? 'FINANCIAL'
    if (isDocumentary(doc)) {
      projected.stageMap = []
      projected.policyCheck = { action: null, blocked: false, reasons: [], requirements: [], blocking: [] }
      projected.correction = { fields: projected.editableFields.map(field => ({ field, value: projected[field] ?? null })), locked: [] }
      projected.receipt = null
      projected.editableFields = projected.editableFields.filter(field => kind === 'orders' ? field !== 'fiscalUuid' : field !== 'expectedDate')
      projected.correction.fields = projected.correction.fields.filter(field => projected.editableFields.includes(field.field))
      projected.lines = projected.lines.map(line => ({ ...line, pendingQuantity: null }))
    }
    return projected
  }

  async function orderHasPayments(companyId, orderId) {
    const billed = await prisma.entityRelation.findMany({
      where: { companyId, sourceType: 'purchase_invoice', targetType: 'purchase_order', targetId: orderId, relationType: 'BILLED_FROM' }, select: { sourceId: true },
    })
    if (!billed.length) return false
    return (await prisma.purchaseInvoice.count({ where: { companyId, id: { in: billed.map(row => row.sourceId) }, paidAmount: { gt: 0 } } })) > 0
  }

  // The client gets the evaluation, not its internals. `blocking` (read-only,
  // additive) names the stage of each requirement that blocks the gated
  // action, so the UI can point at the step that resolves it.
  function stripContext(check) {
    const { context: _context, blockers, ...rest } = check
    return { ...rest, blocking: (blockers ?? []).map(blocker => ({ stage: blocker.stage, reason: blocker.reason, ...(blocker.min ? { min: blocker.min } : {}) })) }
  }

  function headerData(kind, input, existing = null) {
    const data = {}
    if (!existing || 'supplierId' in input) data.supplierId = input.supplierId || null
    if (!existing || 'issueDate' in input) data.issueDate = asDate(input.issueDate, { fallbackToday: true })
    if (!existing || 'currency' in input) data.currency = currency(input.currency, existing?.currency)
    if (!existing || 'notes' in input) data.notes = cleanText(input.notes)
    if (kind === 'orders') {
      if (!existing || 'expectedDate' in input) data.expectedDate = asDate(input.expectedDate)
      if (!existing || 'supplierReference' in input) data.supplierReference = cleanText(input.supplierReference, 100)
      if (!existing || 'paymentTerms' in input) data.paymentTerms = cleanText(input.paymentTerms, 120)
    } else {
      if (!existing || 'dueDate' in input) data.dueDate = asDate(input.dueDate)
      if (!existing || 'fiscalUuid' in input) data.fiscalUuid = cleanText(input.fiscalUuid, 36)
    }
    return data
  }

  async function validateOrderIds(client, companyId, orderIds) {
    const ids = [...new Set((orderIds ?? []).filter(Boolean))]
    if (!ids.length) return []
    if (ids.length > 1) throw new PurchasesServiceError('Una factura solo puede relacionarse con una orden de compra.', 422, 'VALIDATION')
    const rows = await client.purchaseOrder.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, caseId: true, status: true } })
    if (rows.length !== ids.length) throw notFound('Una o más órdenes no existen o pertenecen a otra empresa.')
    if (rows.some(row => row.status === 'CANCELLED')) throw new PurchasesServiceError('La orden está cancelada: no se puede facturar contra ella.', 409, 'DOCUMENT_CANCELLED')
    return rows
  }

  async function validateInventoryIds(companyId, ids, kind) {
    const unique = [...new Set((ids ?? []).filter(Boolean))]
    if (!unique.length) return []
    await workflowService.assertCapability(companyId, 'inventoryRelations')
    const rows = await prisma.invItem.findMany({ where: { companyId, id: { in: unique }, enabled: true }, select: { id: true } })
    if (rows.length !== unique.length) throw notFound('Uno o más inventarios no existen o pertenecen a otra empresa.')
    // Occupancy is checked after the idempotency lookup, under item locks in
    // the creation transaction. A retry may already own these item links.
    return unique
  }

  // An invoice bills a single order: linking another one replaces the previous link.
  async function linkOrders(tx, { companyId, actorId, invoiceId, orders, inheritItems }) {
    const replaced = await tx.entityRelation.findMany({
      where: { companyId, sourceModule: MODULE_KEY, sourceType: 'purchase_invoice', sourceId: invoiceId, targetType: 'purchase_order', relationType: 'BILLED_FROM', targetId: { notIn: orders.map(order => order.id) } },
      select: { id: true, targetId: true },
    })
    // Links to cancelled orders stay as history.
    const live = await liveDocumentIds(tx, companyId, 'PURCHASED_IN', replaced.map(row => row.targetId))
    const stale = replaced.filter(row => live.has(row.targetId)).map(row => row.id)
    if (stale.length) await tx.entityRelation.deleteMany({ where: { companyId, id: { in: stale } } })
    for (const order of orders) {
      await relate(tx, { companyId, actorId, sourceType: 'purchase_invoice', sourceId: invoiceId, targetType: 'purchase_order', targetId: order.id, relationType: 'BILLED_FROM' })
    }
    if (inheritItems) await inheritFromOrders(tx, { companyId, actorId, invoiceId, orderIds: orders.map(order => order.id) })
    if (orders.length) await linkItemsToInvoiceOrder(tx, { companyId, actorId, invoiceId, orderId: orders[0].id, itemIds: await invoiceItemIds(tx, companyId, invoiceId) })
  }

  function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical)
    if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).filter(key => key !== 'idempotencyKey').sort().map(key => [key, canonical(value[key])]))
    return value
  }

  function documentaryLine(line, index) {
    const quantity = line.quantity == null || line.quantity === '' ? null : Number(line.quantity)
    if (quantity != null && (!Number.isFinite(quantity) || quantity <= 0)) throw new PurchasesServiceError('La cantidad debe ser positiva.')
    return { description: cleanText(line.description, 500) ?? '', quantity, unit: cleanText(line.unit, 20), itemKind: line.itemKind === 'SERVICE' ? 'SERVICE' : 'GOODS', inventoryCategoryId: line.categoryId || null, sortOrder: index, unitAmount: null, taxRate: null, taxAmount: null, total: null }
  }

  async function create(kind, companyId, actorId, input = {}, access = {}) {
    const meta = def(kind)
    const workflow = await workflowService.assertCapability(companyId, meta.capability, actorId)
    const documentary = (workflow.economicMode ?? 'FINANCIAL') === 'DOCUMENTARY'
    if (!documentary && ('economicMode' in input || 'reference' in input)) throw new PurchasesServiceError('Selecciona Control documental en la configuración de la empresa.', 409, 'DOCUMENTARY_MODE_REQUIRED')
    if (documentary) { await economics.requireAvailable(); assertDocumentaryInput(input) }
    // The typed folio is the document's real number; without a name it also names it.
    const reference = documentary ? cleanText(input.reference, 255) ?? cleanText(input.number, 100) : null
    if (documentary && !reference) throw new PurchasesServiceError('Captura el folio o la referencia del documento.', 422, 'VALIDATION', { field: 'reference' })
    await assertSupplier(prisma, companyId, input.supplierId)
    const lines = (Array.isArray(input.lines) ? input.lines : []).map((line, index) => documentary ? documentaryLine(line, index) : normalizeLine(line, index)).filter(Boolean)
    await assertLineCategories(prisma, companyId, lines)
    const orders = kind === 'invoices' ? await validateOrderIds(prisma, companyId, input.orderIds) : []
    const inventoryIds = await validateInventoryIds(companyId, input.inventoryIds, kind)
    if (inventoryIds.length && access.assertInventory) await access.assertInventory(inventoryIds)
    let caseRow = null
    if (input.caseId) {
      caseRow = await prisma.purchaseCase.findFirst({ where: { id: input.caseId, companyId } })
      if (!caseRow) throw notFound('El expediente no existe.')
    }
    if (input.requestId) {
      const request = await prisma.purchaseRequest.findFirst({ where: { id: input.requestId, companyId } })
      if (!request) throw notFound('La solicitud no existe.')
      if (!caseRow) caseRow = await prisma.purchaseCase.findFirst({ where: { id: request.caseId, companyId } })
    }
    if (!caseRow && orders.length) caseRow = await prisma.purchaseCase.findFirst({ where: { id: orders[0].caseId, companyId } })
    const totals = documentary ? { subtotal: null, tax: null, total: null } : totalsFromLines(lines, input)
    const fingerprint = documentary ? createHash('sha256').update(JSON.stringify({ kind, ...canonical(input) })).digest('hex') : null
    const key = cleanText(input.idempotencyKey, 120)
    const created = await prisma.$transaction(async tx => {
      // Settings changes take an exclusive lock on this same workflow row.
      await tx.$queryRaw`SELECT id FROM purchase_workflow WHERE id = ${workflow.id}::uuid AND company_id = ${companyId}::uuid FOR SHARE`
      if (await economics.companyMode(companyId, tx) !== (documentary ? 'DOCUMENTARY' : 'FINANCIAL')) throw new PurchasesServiceError('El flujo cambió mientras registrabas el documento. Recarga la configuración.', 409, 'WORKFLOW_CHANGED')
      if (inventoryIds.length && access.assertInventory) {
        await tx.$queryRaw`SELECT id FROM inv_item WHERE company_id = ${companyId}::uuid AND id = ANY(${inventoryIds}::uuid[]) ORDER BY id FOR SHARE`
        await access.assertInventory(inventoryIds, tx)
      }
      if (documentary && key) {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${companyId + ':documentary:' + key}))::text`
        const [previous] = await tx.$queryRaw`SELECT document_id, document_type, request_fingerprint FROM purchase_documentary_reference WHERE company_id = ${companyId}::uuid AND idempotency_key = ${key}`
        if (previous) {
          if (previous.document_type !== meta.entityType || previous.request_fingerprint !== fingerprint) throw new PurchasesServiceError('La clave de operación ya se usó con otros datos.', 409, 'IDEMPOTENCY_KEY_REUSED')
          return { ...await findDoc(kind, companyId, previous.document_id, tx), replayed: true }
        }
      }
      const { sequence, number } = await allocateNumber(tx, { companyId, kind, number: input.number, date: input.issueDate, supplierId: input.supplierId })
      const purchaseCase = caseRow ?? await createCase(tx, {
        companyId, actorId, workflowId: workflow.id, title: (kind === 'orders' ? 'Orden ' : 'Factura ') + (reference ?? number),
        currency: input.currency, estimatedTotal: totals.total, supplierId: input.supplierId,
      })
      const doc = await tx[meta.model].create({
        data: { companyId, caseId: purchaseCase.id, number, sequence, status: documentary ? 'REGISTERED' : 'DRAFT', ...headerData(kind, input), ...(documentary ? { issueDate: asDate(input.issueDate), ...(kind === 'invoices' ? { paidAmount: null } : {}) } : {}), ...totals, createdById: actorId || null },
      })
      if (documentary) await tx.$executeRaw`INSERT INTO purchase_documentary_reference (company_id, document_type, document_id, reference, description, idempotency_key, request_fingerprint)
        VALUES (${companyId}::uuid, ${meta.entityType}, ${doc.id}::uuid, ${reference}, ${cleanText(input.description)}, ${key}, ${fingerprint})`
      await replaceLines(tx, companyId, meta.ownerType, doc.id, lines)
      await relate(tx, { companyId, actorId, sourceType: 'purchase_case', sourceId: purchaseCase.id, targetType: meta.entityType, targetId: doc.id, relationType: 'CONTAINS', origin: 'AUTOMATIC' })
      if (inventoryIds.length) await assertItemsFreeInTx(tx, companyId, kind === 'orders' ? 'PURCHASED_IN' : 'INVOICED_ITEM', inventoryIds, doc.id, (message, status, code) => new PurchasesServiceError(message, status, code))
      for (const targetId of inventoryIds) {
        await relate(tx, { companyId, actorId, sourceType: meta.entityType, sourceId: doc.id, targetModule: 'runly.inventory', targetType: 'inventory_item', targetId, relationType: kind === 'orders' ? 'PURCHASED_IN' : 'INVOICED_ITEM' })
      }
      if (orders.length) await linkOrders(tx, { companyId, actorId, invoiceId: doc.id, orders, inheritItems: input.inheritItems === true })
      await markCaseInProgress(tx, companyId, caseRow?.id)
      await writeAudit(tx, { companyId, actorId, entityType: meta.entityType, entityId: doc.id, action: `${EVENT[kind]}.created`, after: doc })
      return doc
    })
    if (!created.replayed) await broadcast(broadcaster, companyId, `${EVENT[kind]}.created`, { id: created.id, caseId: created.caseId, economicMode: documentary ? 'DOCUMENTARY' : 'FINANCIAL' })
    return (await economics.projectMany(companyId, [created]))[0]
  }

  async function update(kind, companyId, actorId, id, input = {}) {
    const meta = def(kind)
    await workflowService.assertCapability(companyId, meta.capability, actorId)
    const before = await findDoc(kind, companyId, id)
    if (isDocumentary(before)) throw new PurchasesServiceError('Utiliza la revisión documental con motivo y versión.', 409, 'DOCUMENTARY_CORRECTION_REQUIRED')
    if (before.status !== 'DRAFT') throw invalidTransition('Solo se pueden editar documentos en borrador.')
    assertExpected(before, input, await currentVersion(prisma, meta.entityType, id))
    if ('supplierId' in input) await assertSupplier(prisma, companyId, input.supplierId)
    const lines = Array.isArray(input.lines) ? input.lines.map(normalizeLine).filter(Boolean) : null
    if (lines) await assertLineCategories(prisma, companyId, lines)
    const orders = kind === 'invoices' ? await validateOrderIds(prisma, companyId, input.orderIds) : []
    const data = headerData(kind, input, before)
    if (input.number !== undefined) data.number = cleanText(input.number, kind === 'orders' ? 40 : 100) || before.number
    if (lines) Object.assign(data, totalsFromLines(lines, input))
    else if (['subtotal', 'tax', 'total'].some(key => key in input)) {
      const subtotal = asMoney(input.subtotal ?? before.subtotal)
      const tax = asMoney(input.tax ?? before.tax)
      Object.assign(data, { subtotal, tax, total: asMoney(input.total ?? subtotal + tax) })
    }
    const updated = await prisma.$transaction(async tx => {
      const doc = await guardedUpdate(tx, meta.model, before, data)
      if (lines) await replaceLines(tx, companyId, meta.ownerType, id, lines)
      if (kind === 'invoices' && Array.isArray(input.orderIds)) await linkOrders(tx, { companyId, actorId, invoiceId: id, orders, inheritItems: input.inheritItems === true })
      await writeAudit(tx, { companyId, actorId, entityType: meta.entityType, entityId: id, action: `${EVENT[kind]}.updated`, before, after: doc })
      return doc
    })
    await broadcast(broadcaster, companyId, `${EVENT[kind]}.updated`, { id, caseId: updated.caseId })
    if (kind === 'orders') await publishDomainEvent(prisma, { companyId, event: 'purchases.order.updated', payload: purchaseEventPayload(updated) })
    return plain(updated)
  }

  // Closing an order that still waits for goods is an explicit "close short"
  // with a reason, and only matters when receipts can be registered at all.
  // Returns the pending lines that were closed short, or null.
  async function receiptGate(workflow, doc, payload) {
    if (workflow.capabilities?.receipts !== true) return null
    const lines = await prisma.purchaseLine.findMany({ where: { companyId: doc.companyId, ownerType: 'PURCHASE_ORDER', ownerId: doc.id } })
    const { pendingLines } = orderReceiptState(doc, lines)
    if (!pendingLines.length) return null
    if (payload.closeShort !== true) {
      throw new PurchasesServiceError(
        `La orden tiene ${pendingLines.length} concepto(s) de bienes pendientes de recibir. Registra la recepción o ciérrala con faltantes indicando el motivo.`,
        409, 'RECEIPT_PENDING',
      )
    }
    if (!cleanText(payload.comment)) throw new PurchasesServiceError('Indica el motivo para cerrar la orden con faltantes.', 400, 'VALIDATION')
    return pendingLines
  }

  async function transition(kind, companyId, actorId, id, action, payload = {}) {
    // `pay` keeps its contract (returns the invoice) but records an individual
    // payment movement through the payments ledger.
    if (kind === 'invoices' && action === 'pay' && payments) {
      await workflowService.assertCapability(companyId, def(kind).capability, actorId)
      return (await payments.record(companyId, actorId, id, payload)).invoice
    }
    const meta = def(kind)
    const workflow = await workflowService.assertCapability(companyId, meta.capability, actorId)
    const doc = await findDoc(kind, companyId, id)
    if (isDocumentary(doc)) {
      if (action !== 'cancel' || doc.status === 'CANCELLED') throw new PurchasesServiceError('Acción no disponible para una referencia documental.', 409, 'DOCUMENTARY_OPERATION_BLOCKED')
      const comment = cleanText(payload.comment)
      if (!comment) throw new PurchasesServiceError('Indica el motivo de cancelación.')
      const updated = await prisma.$transaction(async tx => {
        await tx.$queryRawUnsafe(`SELECT id FROM ${meta.entityType} WHERE id = $1::uuid AND company_id = $2::uuid FOR UPDATE`, id, companyId)
        const fresh = await findDoc(kind, companyId, id, tx)
        assertExpected(fresh, payload, await currentVersion(tx, meta.entityType, id))
        if (fresh.status === 'CANCELLED') throw invalidTransition()
        const result = await guardedUpdate(tx, meta.model, fresh, { status: 'CANCELLED' })
        await writeAudit(tx, { companyId, actorId, entityType: meta.entityType, entityId: id, action: `${EVENT[kind]}.cancel`, before: { status: fresh.status }, after: { status: result.status }, metadata: { comment, economicMode: 'DOCUMENTARY' } })
        return result
      })
      await broadcast(broadcaster, companyId, `${EVENT[kind]}.cancel`, { id, economicMode: 'DOCUMENTARY' })
      return (await economics.projectMany(companyId, [updated]))[0]
    }
    const rule = resolveTransition(kind, action, doc.status)
    if (!rule) throw invalidTransition()
    assertExpected(doc, payload, await currentVersion(prisma, meta.entityType, id))
    const bundle = await caseBundle.loadBundle(companyId, doc.caseId)
    const check = policyCheckFor(workflow, bundle, kind, doc)
    const data = {}
    let approvalReason = null
    let closedShort = null
    const decision = action === 'approve' ? 'APPROVED' : action === 'reject' ? 'REJECTED' : null

    if (action === 'submit') {
      const approval = check.requirements.find(requirement => requirement.stage === 'APPROVAL' && !requirement.satisfied)
      if (approval) { data.status = 'PENDING_APPROVAL'; approvalReason = approval.reason }
      else data.status = kind === 'orders' ? 'APPROVED' : 'PENDING'
    } else if (decision) {
      data.status = DECISION_STATUS[meta.ownerType][decision]
    } else if (action === 'issue') {
      const blockers = policyBlockers(workflow, { ...check.context, approved: check.context.approved || doc.status === 'APPROVED' }, 'PURCHASE_ORDER')
      if (blockers.length) throw policyBlocked(blockers)
      Object.assign(data, { status: 'ISSUED', issuedAt: new Date() })
    } else if (action === 'close') {
      if (kind === 'orders') closedShort = await receiptGate(workflow, doc, payload)
      Object.assign(data, { status: 'CLOSED', closedAt: new Date() })
    } else if (action === 'cancel') {
      data.status = 'CANCELLED'
      if (kind === 'orders') data.cancelledAt = new Date()
    } else if (action === 'pay') {
      await workflowService.assertCapability(companyId, 'payments', actorId)
      if (check.blocked) throw policyBlocked(check.blockers)
      const balance = Math.round((num(doc.total) - num(doc.paidAmount)) * 100) / 100
      const amount = payload.amount == null || payload.amount === '' ? balance : asMoney(payload.amount)
      if (amount <= 0) throw new PurchasesServiceError('El monto del pago debe ser mayor a cero.')
      if (amount > balance + 0.001) throw new PurchasesServiceError('El pago excede el saldo pendiente de la factura.')
      const paidAmount = Math.round((num(doc.paidAmount) + amount) * 100) / 100
      Object.assign(data, {
        paidAmount,
        status: paidAmount + 0.001 >= num(doc.total) ? 'PAID' : 'PARTIALLY_PAID',
        paidAt: asDate(payload.paidAt, { fallbackToday: true }),
        paymentReference: cleanText(payload.reference, 120) ?? doc.paymentReference,
        paymentMethod: cleanText(payload.method, 40) ?? doc.paymentMethod,
      })
    }

    let caseStatus = null
    const updated = await prisma.$transaction(async tx => {
      // The payment amount and the target status were computed from `doc`;
      // the guard makes them valid only if nobody changed it in between.
      const result = await guardedUpdate(tx, meta.model, doc, data)
      if (approvalReason) await createApproval(tx, { companyId, caseId: doc.caseId, ownerType: meta.ownerType, ownerId: id, reason: approvalReason, actorId })
      if (decision) await resolveApprovals(tx, { companyId, ownerType: meta.ownerType, ownerId: id, decision, actorId, comment: payload.comment })
      if (action === 'cancel') await resolveApprovals(tx, { companyId, ownerType: meta.ownerType, ownerId: id, decision: 'REJECTED', actorId, comment: 'Documento cancelado' })
      await markCaseInProgress(tx, companyId, doc.caseId)
      // The reason typed in the confirm dialog (cancel, reject) is part of the evidence.
      const comment = cleanText(payload.comment, 1000)
      const metadata = {
        ...(action === 'pay' ? { amount: num(result.paidAmount) - num(doc.paidAmount) } : {}),
        ...(comment ? { comment } : {}),
        ...(closedShort ? { closedShort: closedShort.map(line => ({ lineId: line.id, pending: line.pending })) } : {}),
      }
      await writeAudit(tx, {
        companyId, actorId, entityType: meta.entityType, entityId: id, action: `${EVENT[kind]}.${action}`,
        before: { status: doc.status }, after: { status: result.status }, metadata: Object.keys(metadata).length ? metadata : undefined,
      })
      caseStatus = await autoCloseCase(tx, { workflow, caseBundle, companyId, caseId: doc.caseId, actorId, trigger: { entityType: meta.entityType, entityId: id, action } })
      return result
    })
    await broadcast(broadcaster, companyId, `${EVENT[kind]}.${action}`, { id, caseId: doc.caseId, status: updated.status })
    if (caseStatus) await broadcast(broadcaster, companyId, 'purchase.case.auto_closed', { id: doc.caseId, status: caseStatus })
    if (updated.status !== doc.status) {
      const event = kind === 'orders' && ['APPROVED', 'ISSUED', 'CANCELLED'].includes(updated.status) ? `purchases.order.${updated.status.toLowerCase()}`
        : kind === 'invoices' && updated.status === 'PAID' ? 'purchases.invoice.paid' : null
      if (event) await publishDomainEvent(prisma, { companyId, event, payload: purchaseEventPayload(updated) })
    }
    return plain(updated)
  }

  return { get, create, update, transition, linesFor }
}
