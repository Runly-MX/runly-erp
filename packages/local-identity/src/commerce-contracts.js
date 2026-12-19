// F01-E contracts for F02 (no commercial engine here): sale identity, folio ranges (ADR-05 preparation),
// commercial snapshots and the envelope a terminal sends. Pure functions so server, runtime and Edge can share
// vectors. Nothing here writes a sale; nothing renumbers history.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SERIES = /^[A-Z0-9]{1,8}(-[A-Z0-9]{1,8}){0,2}$/
export const COMMERCIAL_CONTRACT_VERSION = 1

// ---- Folios (ADR-05): the server leases non-overlapping ranges per (company, outlet, terminal, series, epoch). ----
// A device consumes its lease monotonically. Restoring an old backup raises restoreEpoch; the lease of an older
// epoch is dead and the terminal must obtain a new one online before issuing another folio: no folio is reused.
export function validateLease(l) {
  const e = []
  if (!UUID.test(l?.companyId ?? '') || !UUID.test(l?.outletId ?? '') || !UUID.test(l?.terminalId ?? '')) e.push('company, outlet and terminal must be uuids')
  if (!SERIES.test(l?.series ?? '')) e.push('series must be 1-3 upper-case alphanumeric groups')
  if (!Number.isInteger(l?.from) || !Number.isInteger(l?.to) || l.from < 1 || l.to < l.from) e.push('range must be integers with 1 <= from <= to')
  if (!Number.isInteger(l?.epoch) || l.epoch < 0) e.push('epoch must be a non-negative integer')
  return e
}
export function overlaps(a, b) {
  const same = a.companyId === b.companyId && a.outletId === b.outletId && a.series === b.series
  return same && a.from <= b.to && b.from <= a.to // terminal is deliberately ignored: a series is unique per outlet
}
/** Next folio from a lease, or why not. `lastUsed` is the highest folio this terminal already issued (journal). */
export function nextFolio(lease, lastUsed, { restoreEpoch = 0 } = {}) {
  const errs = validateLease(lease)
  if (errs.length) return { ok: false, reason: 'INVALID_LEASE', detail: errs }
  if (restoreEpoch > lease.epoch) return { ok: false, reason: 'LEASE_FROM_BEFORE_RESTORE' }
  const n = Math.max(lastUsed ?? 0, lease.from - 1) + 1
  if (n > lease.to) return { ok: false, reason: 'LEASE_EXHAUSTED' }
  return { ok: true, folio: { series: lease.series, number: n, text: `${lease.series}-${String(n).padStart(8, '0')}` } }
}
/** Server side: a new lease must not overlap any existing one of the same company/outlet/series. */
export function canGrantLease(existing, candidate) {
  const errs = validateLease(candidate)
  if (errs.length) return { ok: false, reason: 'INVALID_LEASE', detail: errs }
  const clash = existing.find((l) => overlaps(l, candidate))
  return clash ? { ok: false, reason: 'OVERLAP', with: clash } : { ok: true }
}

// ---- Commercial snapshot: what the till knew when it sold. Never recomputed with today's catalog. ----
export function validateSnapshotRef(s) {
  const e = []
  if (!Number.isInteger(s?.projectionVersion) || s.projectionVersion < 1) e.push('projectionVersion')
  if (!UUID.test(s?.outletId ?? '')) e.push('outletId')
  if (!/^[0-9a-f]{64}$/.test(s?.manifestDigest ?? '')) e.push('manifestDigest')
  if (!Number.isFinite(s?.completedAt)) e.push('completedAt')
  return e
}
export function validateLineSnapshot(l) {
  const e = []
  for (const k of ['itemId', 'productId', 'name', 'currency']) if (typeof l?.[k] !== 'string' || !l[k]) e.push(k)
  // SKU is optional in the catalog contract (a cafe menu has none): absent or null, or a non-empty string; never ''.
  if (l?.sku != null && (typeof l.sku !== 'string' || !l.sku.trim())) e.push('sku')
  if (!/^\d+(\.\d{1,4})?$/.test(l?.unitPrice ?? '')) e.push('unitPrice')
  if (!Number.isInteger(l?.priceVersion)) e.push('priceVersion')
  if (!/^\d+(\.\d{1,4})?$/.test(l?.tax?.rate ?? '') || typeof l?.tax?.included !== 'boolean') e.push('tax')
  return e
}

// ---- Envelope a terminal sends for one commercial operation (F02-E endpoint will validate the same shape). ----
export function validateEnvelope(env) {
  const e = []
  if (env?.contractVersion !== COMMERCIAL_CONTRACT_VERSION) e.push('contractVersion')
  for (const k of ['opId', 'saleId', 'deviceId', 'companyId', 'outletId', 'terminalId', 'operatorId']) if (!UUID.test(env?.[k] ?? '')) e.push(k)
  if (!Number.isInteger(env?.seq) || env.seq < 1) e.push('seq')
  if (!Number.isInteger(env?.grantSerial)) e.push('grantSerial')
  if (!Number.isInteger(env?.restoreEpoch)) e.push('restoreEpoch')
  if (!SERIES.test(env?.folio?.series ?? '') || !Number.isInteger(env?.folio?.number) || env.folio.number < 1) e.push('folio')
  if (!Number.isFinite(env?.localAt)) e.push('localAt')
  e.push(...validateSnapshotRef(env?.snapshotRef).map((x) => `snapshotRef.${x}`))
  if (!Array.isArray(env?.lines) || !env.lines.length) e.push('lines')
  else env.lines.forEach((l, i) => e.push(...validateLineSnapshot(l.snapshot).map((x) => `lines[${i}].${x}`)))
  return e
}

/** Server verdict classes the terminal must handle (idempotency is by opId AND by permanent saleId/folio uniqueness). */
export const SERVER_VERDICTS = Object.freeze(['ACKED', 'DUPLICATE', 'FOLIO_CONFLICT', 'SEQ_REUSED', 'LEASE_INVALID', 'SNAPSHOT_REJECTED', 'DEVICE_REVOKED', 'RECONCILE'])
export function terminalAction(verdict) {
  return ({ ACKED: 'MARK_ACKNOWLEDGED', DUPLICATE: 'MARK_ACKNOWLEDGED', FOLIO_CONFLICT: 'KEEP_AS_CONFLICT', SEQ_REUSED: 'KEEP_AS_CONFLICT',
    LEASE_INVALID: 'KEEP_AS_CONFLICT', SNAPSHOT_REJECTED: 'KEEP_AS_CONFLICT', DEVICE_REVOKED: 'KEEP_PENDING_FOR_RECOVERY', RECONCILE: 'RECONCILIATION_REQUIRED' })[verdict] ?? 'RETRY_LATER'
}
