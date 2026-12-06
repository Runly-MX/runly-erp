// F02-A: commercial envelope v2, canonical hashing and the server's arrival classification. Pure; the same
// vectors are run by the Rust runtime (hashing) and the instance (verdicts). A sale is IMMUTABLE once built:
// totals come from money.js at build time and the server never recomputes them from today's catalog.
import { lineTotals, MoneyError, parseScaled, formatMinor } from './money.js'
import { validateLineSnapshot, validateSnapshotRef } from './commerce-contracts.js'

export const COMMERCIAL_CONTRACT_V2 = 2
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SERIES = /^[A-Z0-9]{1,8}(-[A-Z0-9]{1,8}){0,2}$/
export const DOCUMENT_KINDS = Object.freeze(['SALE', 'REFUND', 'CASH_MOVEMENT', 'CASH_SESSION'])

/** Canonical JSON: sorted keys, no spaces. serde_json (BTreeMap) emits the same bytes, so hashes agree across JS and Rust. */
export function canonicalJson(v) {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(',')}}`
  if (typeof v === 'number' && !Number.isSafeInteger(v)) throw new Error('NON_INTEGER_NUMBER') // amounts travel as strings; floats never enter a hash
  return JSON.stringify(v)
}
/** sha256Hex is injected (node crypto on the server, ring in Rust, SubtleCrypto in browsers). */
export const payloadHash = (v, sha256Hex) => sha256Hex(canonicalJson(v))

/** Totals of a confirmed document, computed once with the shared exact arithmetic. */
export function computeTotals(lines) {
  let net = 0n, tax = 0n
  const out = lines.map((l) => {
    const t = lineTotals({ quantity: l.quantity, unitPrice: l.snapshot.unitPrice, discountAmount: l.discountAmount ?? '0', taxRate: l.snapshot.tax.rate, taxIncluded: l.snapshot.tax.included })
    net += parseScaled(t.netBase, 2); tax += parseScaled(t.taxAmount, 2)
    return { ...l, ...t }
  })
  return { lines: out, netBase: formatMinor(net), taxAmount: formatMinor(tax), totalAmount: formatMinor(net + tax) }
}

export function validateEnvelopeV2(env, { sha256Hex } = {}) {
  const e = []
  if (env?.contractVersion !== COMMERCIAL_CONTRACT_V2) e.push('contractVersion')
  if (!DOCUMENT_KINDS.includes(env?.kind)) e.push('kind')
  for (const k of ['opId', 'saleId', 'deviceId', 'companyId', 'outletId', 'terminalId', 'operatorId', 'seriesId', 'leaseId']) if (!UUID.test(env?.[k] ?? '')) e.push(k)
  if (!Number.isInteger(env?.seq) || env.seq < 1) e.push('seq')
  if (!Number.isInteger(env?.grantSerial) || !Number.isInteger(env?.policyVersion) || !Number.isInteger(env?.restoreEpoch)) e.push('authorization')
  if (!SERIES.test(env?.folio?.series ?? '') || !Number.isInteger(env?.folio?.number) || env.folio.number < 1 || env.folio.text !== `${env?.folio?.series}-${String(env?.folio?.number).padStart(8, '0')}`) e.push('folio')
  if (!Number.isInteger(env?.seriesGeneration) || env.seriesGeneration < 1) e.push('seriesGeneration')
  if (!Number.isFinite(env?.localAt) || !Number.isFinite(env?.clockHighWater)) e.push('time')
  if (!Array.isArray(env?.dependsOn) || env.dependsOn.some((d) => !UUID.test(d))) e.push('dependsOn') // e.g. the cash session a sale belongs to, the sale a refund refers to
  if (env?.kind === 'REFUND' && !(env?.dependsOn ?? []).length) e.push('refund needs the original sale')
  e.push(...validateSnapshotRef(env?.snapshotRef).map((x) => `snapshotRef.${x}`))
  if (!Array.isArray(env?.lines) || !env.lines.length || env.lines.length > 200) e.push('lines')
  else {
    env.lines.forEach((l, i) => { e.push(...validateLineSnapshot(l?.snapshot).map((x) => `lines[${i}].${x}`)); if (!/^\d+(\.\d{1,3})?$/.test(l?.quantity ?? '')) e.push(`lines[${i}].quantity`) })
    try {
      const t = computeTotals(env.lines)
      if (env.totals?.totalAmount !== t.totalAmount || env.totals?.taxAmount !== t.taxAmount || env.totals?.netBase !== t.netBase) e.push('totals do not match the lines')
      t.lines.forEach((l, i) => { if (env.lines[i].totalAmount !== l.totalAmount) e.push(`lines[${i}].totalAmount`) })
    } catch (err) { e.push(err instanceof MoneyError ? `money:${err.code}` : 'totals') }
  }
  if (sha256Hex) {
    const { integrity, ...body } = env ?? {}
    if (!integrity || integrity.payloadHash !== payloadHash(body, sha256Hex)) e.push('integrity')
  }
  return e
}
/** Seals an envelope body with its content hash (done once, when the sale is confirmed). */
export const sealEnvelope = (body, sha256Hex) => ({ ...body, integrity: { alg: 'sha256-canonical-json/v1', payloadHash: payloadHash(body, sha256Hex) } })

/**
 * Server-side classification of an arriving document against what the instance already knows.
 * known = { byIdentity: {payloadHash,opId}|null, byOp: {saleId,payloadHash}|null, byFolio: {saleId}|null,
 *           lastSeq: number, series: {status, deviceId}|null, leaseCovers: boolean, dependenciesKnown: boolean, deviceRevoked: boolean }
 */
export function classifyArrival(env, known) {
  const hash = env?.integrity?.payloadHash
  if (known.byIdentity) return known.byIdentity.payloadHash === hash ? { verdict: 'DUPLICATE' } : { verdict: 'IDENTITY_CONFLICT', severity: 'GRAVE', detail: 'same identity, different content' }
  if (known.byOp && known.byOp.saleId !== env.saleId) return { verdict: 'IDENTITY_CONFLICT', severity: 'GRAVE', detail: 'operation id already used by another document' }
  if (known.byFolio && known.byFolio.saleId !== env.saleId) return { verdict: 'FOLIO_CONFLICT', severity: 'GRAVE', detail: 'folio already belongs to another document' }
  if (known.deviceRevoked) return { verdict: 'DEVICE_REVOKED' }
  if (!known.series) return { verdict: 'LEASE_INVALID', detail: 'unknown series' }
  if (known.series.status !== 'ACTIVE' && !known.series.acceptsLate) return { verdict: 'LEASE_INVALID', detail: 'series revoked' }
  if (!known.leaseCovers) return { verdict: 'LEASE_INVALID', detail: 'folio outside any granted range' }
  if (!known.dependenciesKnown) return { verdict: 'RECONCILE', detail: 'depends on a document not received yet (out of order)' }
  return { verdict: 'ACKED', outOfOrder: env.seq <= (known.lastSeq ?? 0) }
}
