// Shared helpers for the runly.purchases services: errors, input coercion,
// numbering, audit, money/serialization and the document-kind registry.
// Helpers that touch the database always receive the client (`tx`) explicitly.

export const MODULE_KEY = 'runly.purchases'

export class PurchasesServiceError extends Error {
  constructor(message, status = 400, code = 'VALIDATION', extra = undefined) {
    super(message)
    this.name = 'PurchasesServiceError'
    this.status = status
    this.code = code
    if (extra) Object.assign(this, extra)
  }
}

export const notFound = (message = 'El documento no existe o pertenece a otra empresa.') =>
  new PurchasesServiceError(message, 404, 'NOT_FOUND')
export const invalidTransition = (message = 'La acción no está permitida en el estado actual.') =>
  new PurchasesServiceError(message, 409, 'INVALID_TRANSITION')
export const staleDocument = () =>
  new PurchasesServiceError('El documento cambió mientras trabajabas en él. Recarga e inténtalo de nuevo.', 409, 'STALE_DOCUMENT')

// Optimistic concurrency: a client may send the `updatedAt` it last saw; a
// different value means someone else changed the document in between.
export function assertFresh(doc, expectedUpdatedAt) {
  if (expectedUpdatedAt == null || expectedUpdatedAt === '') return
  const expected = new Date(expectedUpdatedAt).getTime()
  if (Number.isNaN(expected)) throw new PurchasesServiceError('La versión del documento no es válida.', 400, 'VALIDATION')
  if (new Date(doc.updatedAt).getTime() !== expected) throw staleDocument()
}

// ── Document versions ───────────────────────────────────────────────────────
// Orders and invoices carry an integer version in purchase_document_version
// (a separate table, so databases without migration 20261215120000 keep
// working: there the version is null and only expectedUpdatedAt applies).
// Every write bumps it in the write's transaction; a missing row is version 1.
export const VERSIONED_MODELS = { purchaseOrder: 'purchase_order', purchaseInvoice: 'purchase_invoice' }

let versionsProbe = null
export async function versionsAvailable(client) {
  if (versionsProbe && versionsProbe.expires > Date.now()) return versionsProbe.value
  let row = null
  try { [row] = await client.$queryRaw`SELECT to_regclass('public.purchase_document_version')::text AS name` } catch { row = null }
  versionsProbe = { value: Boolean(row?.name), expires: Date.now() + 60_000 }
  return versionsProbe.value
}

// Tests that apply the migration mid-run forget the cached answer.
export function resetVersionsProbe() { versionsProbe = null }

export async function currentVersion(client, documentType, documentId) {
  if (!(await versionsAvailable(client))) return null
  const [row] = await client.$queryRaw`SELECT version FROM purchase_document_version WHERE document_type = ${documentType} AND document_id = ${documentId}::uuid`
  return row ? Number(row.version) : 1
}

// Inside the transaction that changed the document. Returns the new version.
export async function bumpVersion(tx, { companyId, documentType, documentId }) {
  if (!(await versionsAvailable(tx))) return null
  const [row] = await tx.$queryRaw`INSERT INTO purchase_document_version (document_type, document_id, company_id, version, updated_at)
    VALUES (${documentType}, ${documentId}::uuid, ${companyId}::uuid, 2, now())
    ON CONFLICT (document_type, document_id) DO UPDATE SET version = purchase_document_version.version + 1, updated_at = now()
    RETURNING version`
  return Number(row.version)
}

// expectedVersion (preferred) and/or expectedUpdatedAt (older clients).
export function assertExpected(doc, input = {}, version = null) {
  assertFresh(doc, input.expectedUpdatedAt)
  if (input.expectedVersion == null || input.expectedVersion === '' || version == null) return
  const expected = Number(input.expectedVersion)
  if (!Number.isInteger(expected) || expected < 1) throw new PurchasesServiceError('La versión del documento no es válida.', 400, 'VALIDATION')
  if (expected !== version) throw staleDocument()
}

// Writes `data` only if the row still has the status and version that were
// read, so two concurrent writers can never both win (lost update). Throws
// STALE_DOCUMENT otherwise and returns the fresh row (with `version` for
// orders and invoices). updated_at is a microsecond TIMESTAMPTZ read back
// truncated to milliseconds, so the guard matches the millisecond it falls in.
export async function guardedUpdate(tx, model, doc, data) {
  const from = new Date(doc.updatedAt)
  const { count } = await tx[model].updateMany({
    where: { id: doc.id, companyId: doc.companyId, status: doc.status, updatedAt: { gte: from, lt: new Date(from.getTime() + 1) } },
    data,
  })
  if (count !== 1) throw staleDocument()
  const fresh = await tx[model].findFirst({ where: { id: doc.id, companyId: doc.companyId } })
  if (!VERSIONED_MODELS[model]) return fresh
  const version = await bumpVersion(tx, { companyId: doc.companyId, documentType: VERSIONED_MODELS[model], documentId: doc.id })
  return version == null ? fresh : { ...fresh, version }
}

export const policyBlocked = blockers =>
  new PurchasesServiceError(
    'Faltan etapas requeridas por la política de compras.',
    409,
    'POLICY_BLOCKED',
    { reasons: blockers.map(blocker => blocker.reason), blockers },
  )

// Document kinds: route segment -> model, entity type, owner type, prefix.
export const KINDS = {
  cases: { model: 'purchaseCase', entityType: 'purchase_case', prefix: 'EXP', path: '/purchases/cases' },
  requests: { model: 'purchaseRequest', entityType: 'purchase_request', ownerType: 'PURCHASE_REQUEST', prefix: 'SOL', path: '/purchases/requests', capability: 'requests' },
  quotes: { model: 'purchaseQuote', entityType: 'purchase_quote', prefix: null, path: '/purchases/quotes', capability: 'quotes' },
  orders: { model: 'purchaseOrder', entityType: 'purchase_order', ownerType: 'PURCHASE_ORDER', prefix: 'OC', path: '/purchases/orders', capability: 'purchaseOrders' },
  receipts: { model: 'purchaseReceipt', entityType: 'purchase_receipt', prefix: 'REC', path: '/purchases/receipts', capability: 'receipts' },
  invoices: { model: 'purchaseInvoice', entityType: 'purchase_invoice', ownerType: 'PURCHASE_INVOICE', prefix: 'FAC', path: '/purchases/invoices', capability: 'invoices' },
}

export const ENTITY_TYPE_TO_KIND = Object.fromEntries(Object.entries(KINDS).map(([kind, def]) => [def.entityType, kind]))
export const OWNER_TYPE_TO_KIND = { PURCHASE_REQUEST: 'requests', PURCHASE_ORDER: 'orders', PURCHASE_INVOICE: 'invoices' }

export function cleanText(value, max = 2000) {
  const text = typeof value === 'string' ? value.trim() : ''
  return text ? text.slice(0, max) : null
}

// "A1, A2; A3\nA4" -> ['A1', 'A2', 'A3', 'A4']: one search box, many serials/folios.
export function searchTerms(value, max = 50) {
  const text = typeof value === 'string' ? value : ''
  return [...new Set(text.split(/[,;\n\r\t]+/).map(term => term.trim().slice(0, 120)).filter(Boolean))].slice(0, max)
}

export function asMoney(value, fallback = 0) {
  const number = Number(value ?? fallback)
  if (!Number.isFinite(number) || number < 0) throw new PurchasesServiceError('Los importes deben ser números positivos.')
  return Math.round(number * 100) / 100
}

export function asQuantity(value, fallback = 1) {
  const number = Number(value ?? fallback)
  if (!Number.isFinite(number) || number <= 0) throw new PurchasesServiceError('Las cantidades deben ser mayores a cero.')
  return Math.round(number * 10000) / 10000
}

export function num(value) {
  if (value == null) return 0
  const number = typeof value === 'object' && typeof value.toNumber === 'function' ? value.toNumber() : Number(value)
  return Number.isFinite(number) ? number : 0
}

// Parses YYYY-MM-DD into a UTC-midnight Date (matches Postgres DATE columns).
export function asDate(value, { required = false, fallbackToday = false } = {}) {
  if (!value) {
    if (fallbackToday) return new Date(new Date().setUTCHours(0, 0, 0, 0))
    if (required) throw new PurchasesServiceError('La fecha es obligatoria.')
    return null
  }
  const date = new Date(String(value).slice(0, 10) + 'T00:00:00.000Z')
  if (Number.isNaN(date.getTime())) throw new PurchasesServiceError('La fecha no es válida.')
  return date
}

// YYYY-MM-DD of a DATE column value (stored as UTC midnight).
export function dateKey(value) {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return null
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${date.getUTCFullYear()}-${month}-${day}`
}

export function currency(value, fallback = 'MXN') {
  const code = String(value || fallback).trim().toUpperCase().slice(0, 3)
  return /^[A-Z]{3}$/.test(code) ? code : fallback
}

export function pagination(query = {}, { defaultSize = 25, max = 100 } = {}) {
  const page = Math.max(1, Number(query.page) || 1)
  const pageSize = Math.min(max, Math.max(1, Number(query.pageSize ?? query.limit) || defaultSize))
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize }
}

export function statusFilter(value) {
  if (!value) return undefined
  const list = String(value).split(',').map(item => item.trim().toUpperCase()).filter(Boolean)
  if (!list.length) return undefined
  return list.length === 1 ? list[0] : { in: list }
}

const MONEY_FIELDS = ['subtotal', 'tax', 'total', 'estimatedTotal', 'paidAmount', 'quantity', 'unitAmount',
  'taxAmount', 'taxRate', 'receivedQuantity', 'allocatedAmount', 'allocationPercentage']

// Converts Prisma Decimal fields into plain numbers for JSON responses.
// @db.Date columns: calendar days, not instants. Sent as YYYY-MM-DD so a browser west of UTC does not show the day before.
const DAY_FIELDS = ['issueDate', 'expectedDate', 'dueDate', 'validUntil', 'neededBy', 'receivedAt', 'paidAt', 'reversedAt']

export function plain(row) {
  if (!row) return row
  const out = { ...row }
  for (const field of DAY_FIELDS) if (out[field] instanceof Date) out[field] = dateKey(out[field])
  for (const field of MONEY_FIELDS) if (field in out && out[field] != null) out[field] = num(out[field])
  return out
}

export async function writeAudit(tx, { companyId, actorId, entityType, entityId, action, before, after, metadata }) {
  await tx.auditLog.create({
    data: { companyId, actorId: actorId || null, moduleKey: MODULE_KEY, entityType, entityId, action, before, after, metadata },
  })
}

// ── Numbering ───────────────────────────────────────────────────────────────
// Two separate things per document: `sequence`, the automatic per-company
// consecutive (never edited, never collides), and `number`, the folio, which
// is user data — a company format, a historical folio, the supplier's invoice
// number. When the user leaves the folio empty it is built from the company
// template. Tokens: {N} or {N:6} (sequence, zero padded), {AAAA}, {AA}, {MM}.
export const NUMBERED_KINDS = ['cases', 'requests', 'orders', 'receipts', 'invoices']
export const NUMBERING_DEFAULTS = {
  cases: 'EXP-{N:6}', requests: 'SOL-{N:6}', orders: 'OC-{N:6}', receipts: 'REC-{N:6}', invoices: 'FAC-{N:6}',
}
const FOLIO_MAX = { invoices: 100 }

export function formatFolio(template, sequence, date = new Date()) {
  const year = String(date.getFullYear())
  return String(template || '{N:6}')
    .replace(/\{N(?::(\d{1,2}))?\}/g, (_, pad) => String(sequence).padStart(Math.min(12, Number(pad) || 0), '0'))
    .replace(/\{AAAA\}/g, year)
    .replace(/\{AA\}/g, year.slice(2))
    .replace(/\{MM\}/g, String(date.getMonth() + 1).padStart(2, '0'))
    .slice(0, FOLIO_MAX.invoices)
}

// Accepts only known kinds and non-empty templates that contain {N}, so a
// generated folio always changes with the sequence.
export function normalizeNumbering(input = {}, current = {}) {
  const out = {}
  for (const kind of NUMBERED_KINDS) {
    const raw = cleanText(input?.[kind] ?? current?.[kind], 60)
    if (raw && !/\{N(?::\d{1,2})?\}/.test(raw)) throw new PurchasesServiceError('Cada formato de folio debe incluir {N} (el consecutivo).', 400, 'VALIDATION')
    if (raw) out[kind] = raw
  }
  return out
}

async function numberingTemplate(client, companyId, kind) {
  const workflow = await client.purchaseWorkflow.findFirst({
    where: { companyId, enabled: true, isDefault: true }, select: { numbering: true },
  })
  return workflow?.numbering?.[kind] || NUMBERING_DEFAULTS[kind]
}

async function nextSequence(client, companyId, kind) {
  const { _max } = await client[KINDS[kind].model].aggregate({ where: { companyId }, _max: { sequence: true } })
  return (_max.sequence ?? 0) + 1
}

// Allocates { sequence, number } inside a transaction, guarded by an advisory
// lock per company and kind. A generated folio that a user already typed by
// hand is skipped forward so it never collides.
export async function allocateNumber(tx, { companyId, kind, number, date, supplierId }) {
  const lockKey = `${companyId}:${kind}`
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))::text AS locked`
  const sequence = await nextSequence(tx, companyId, kind)
  const typed = cleanText(number, FOLIO_MAX[kind] ?? 40)
  if (typed) {
    // Invoices are unique per supplier; every other kind per company.
    const taken = await tx[KINDS[kind].model].findFirst({ where: { companyId, number: typed, ...(kind === 'invoices' ? { supplierId: supplierId ?? null } : {}) }, select: { id: true } })
    if (taken) throw new PurchasesServiceError(kind === 'invoices' ? 'Ese proveedor ya tiene otra factura con ese folio.' : 'Ya existe otro documento con ese folio.', 409, 'DUPLICATE_NUMBER', { field: 'number' })
    return { sequence, number: typed }
  }
  const template = await numberingTemplate(tx, companyId, kind)
  const when = date ? new Date(date) : new Date()
  for (let offset = 0; offset < 50; offset += 1) {
    const folio = formatFolio(template, sequence + offset, when)
    const taken = await tx[KINDS[kind].model].findFirst({ where: { companyId, number: folio }, select: { id: true } })
    if (!taken) return { sequence, number: folio }
  }
  return { sequence, number: formatFolio(template, sequence, when) + '-' + sequence }
}

// Read-only suggestion for the editor ("folio sugerido"); not reserved.
export async function previewNumber(client, { companyId, kind, date }) {
  const sequence = await nextSequence(client, companyId, kind)
  const template = await numberingTemplate(client, companyId, kind)
  return { sequence, number: formatFolio(template, sequence, date ? new Date(date) : new Date()), template }
}

export async function assertSupplier(client, companyId, supplierId) {
  if (!supplierId) return null
  const contact = await client.contact.findFirst({ where: { id: supplierId, companyId, enabled: true }, select: { id: true, name: true } })
  if (!contact) throw notFound('El proveedor no existe o no pertenece a esta empresa.')
  return contact
}

export async function supplierNames(client, companyId, ids) {
  const unique = [...new Set((ids ?? []).filter(Boolean))]
  if (!unique.length) return new Map()
  const rows = await client.contact.findMany({ where: { companyId, id: { in: unique } }, select: { id: true, name: true } })
  return new Map(rows.map(row => [row.id, row.name]))
}

// Normalizes an editor line into purchase_line data (amounts computed server side).
export function normalizeLine(line, index) {
  // The concept text is optional: a line counts when it has text or an amount.
  const description = cleanText(line?.description, 500) ?? ''
  const unitAmount = asMoney(line?.unitAmount)
  if (!description && !(unitAmount > 0)) return null
  const quantity = asQuantity(line.quantity, 1)
  const taxRate = Math.min(1, Math.max(0, Number(line.taxRate ?? 0) || 0))
  const base = Math.round(quantity * unitAmount * 100) / 100
  const taxAmount = line.taxAmount != null && line.taxRate == null ? asMoney(line.taxAmount) : Math.round(base * taxRate * 100) / 100
  return {
    description,
    quantity,
    unitAmount,
    taxRate,
    taxAmount,
    total: Math.round((base + taxAmount) * 100) / 100,
    itemKind: String(line.itemKind || 'GOODS').toUpperCase() === 'SERVICE' ? 'SERVICE' : 'GOODS',
    unit: cleanText(line.unit, 20),
    inventoryCategoryId: line.inventoryCategoryId || null,
    sortOrder: index,
  }
}

export function totalsFromLines(lines, input = {}) {
  if (lines.length) {
    const subtotal = lines.reduce((sum, line) => sum + line.total - line.taxAmount, 0)
    const tax = lines.reduce((sum, line) => sum + line.taxAmount, 0)
    return { subtotal: Math.round(subtotal * 100) / 100, tax: Math.round(tax * 100) / 100, total: Math.round((subtotal + tax) * 100) / 100 }
  }
  const subtotal = asMoney(input.subtotal ?? input.total)
  const tax = asMoney(input.tax)
  return { subtotal, tax, total: asMoney(input.total ?? subtotal + tax) }
}

// Validates that inventory categories referenced by lines belong to the company.
export async function assertLineCategories(client, companyId, lines) {
  const ids = [...new Set(lines.map(line => line.inventoryCategoryId).filter(Boolean))]
  if (!ids.length) return
  const rows = await client.invCategory.findMany({ where: { companyId, id: { in: ids } }, select: { id: true } })
  if (rows.length !== ids.length) throw notFound('Una o más categorías de inventario no pertenecen a esta empresa.')
}

export async function replaceLines(tx, companyId, ownerType, ownerId, lines) {
  await tx.purchaseLine.deleteMany({ where: { companyId, ownerType, ownerId } })
  if (lines.length) {
    await tx.purchaseLine.createMany({ data: lines.map(line => ({ ...line, companyId, ownerType, ownerId })) })
  }
}

export async function createApproval(tx, { companyId, caseId, ownerType, ownerId, reason, actorId }) {
  const existing = await tx.purchaseApproval.findFirst({ where: { companyId, ownerType, ownerId, status: 'PENDING' } })
  if (existing) return existing
  return tx.purchaseApproval.create({
    data: { companyId, caseId, ownerType, ownerId, reason: cleanText(reason, 500), status: 'PENDING', requestedById: actorId || null },
  })
}

// Closes every pending approval of an owner with the given decision.
export async function resolveApprovals(tx, { companyId, ownerType, ownerId, decision, actorId, comment }) {
  await tx.purchaseApproval.updateMany({
    where: { companyId, ownerType, ownerId, status: 'PENDING' },
    data: { status: decision, decidedById: actorId || null, decidedAt: new Date(), comment: cleanText(comment, 1000) },
  })
}

export const SUPPLIER_SELECT = { id: true, name: true, legalName: true, email: true, phone: true, taxId: true, avatarFileId: true }

export async function createCase(tx, { companyId, actorId, workflowId, title, currency: code, estimatedTotal, supplierId, requestId, number: typed }) {
  const { sequence, number } = await allocateNumber(tx, { companyId, kind: 'cases', number: typed })
  return tx.purchaseCase.create({
    data: {
      companyId, workflowId: workflowId || null, number, sequence, title: (cleanText(title, 255) || number),
      currency: currency(code), estimatedTotal: estimatedTotal ?? null, supplierId: supplierId || null,
      requestId: requestId || null, createdById: actorId || null,
    },
  })
}

// Owner status after an approval decision (only applied while it waits).
export const DECISION_STATUS = {
  PURCHASE_REQUEST: { waiting: 'SUBMITTED', APPROVED: 'APPROVED', REJECTED: 'REJECTED' },
  PURCHASE_ORDER: { waiting: 'PENDING_APPROVAL', APPROVED: 'APPROVED', REJECTED: 'DRAFT' },
  PURCHASE_INVOICE: { waiting: 'PENDING_APPROVAL', APPROVED: 'PENDING', REJECTED: 'DRAFT' },
}

export async function markCaseInProgress(tx, companyId, caseId) {
  if (!caseId) return
  await tx.purchaseCase.updateMany({ where: { id: caseId, companyId, status: 'OPEN' }, data: { status: 'IN_PROGRESS' } })
}

export async function relate(tx, { companyId, actorId, sourceType, sourceId, targetModule = MODULE_KEY, targetType, targetId, relationType, origin = 'MANUAL', sourceRelationId = null, metadata }) {
  await tx.entityRelation.createMany({
    data: [{
      companyId, sourceModule: MODULE_KEY, sourceType, sourceId, targetModule, targetType, targetId,
      relationType, origin, sourceRelationId, metadata, createdById: actorId || null,
    }],
    skipDuplicates: true,
  })
}

export function broadcast(broadcaster, companyId, event, payload = {}) {
  return Promise.resolve(broadcaster?.broadcastToCompany?.(companyId, event, { moduleKey: MODULE_KEY, ...payload })).catch(() => {})
}
