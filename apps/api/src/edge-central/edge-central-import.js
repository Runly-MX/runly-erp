// F03-C: central reception of the commercial events an Edge consolidated. Every event is verified (Edge signature, content
// hash, delegation actually issued to this Edge, generation, scope, commercial-date window) and goes through THE
// commerce importer (pos-commerce-import-service.js) with an Edge origin: same identity registry, same inbox, same
// transaction for effects and idempotency. The receipt (edge_sync_receipt) keeps the envelope so operations waiting for a
// dependency resume when it arrives, and the signed ack distinguishes reception from final application.
import { EDGE_EVENT_VERSION } from '../edge/edge-commercial-events.js'
import { verifyB64 } from '@runly/local-identity/node'
import { createPosCommerceImportService, OP_TYPES, FINAL_STATES, REVIEWABLE, localAtOf } from '../routes/pos/pos-commerce-import-service.js'
import { CommerceError } from '../routes/pos/pos-contracts.js'
import { sha256, syncAckMessage, EDGE_SYNC_ACK_VERSION, MAX_EVENTS_PER_BATCH, CONSOLIDATED } from '../edge/edge-sync-protocol.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CURSOR = /^[1-9]\d{0,18}$/
const REVERSE = Object.fromEntries(Object.entries(OP_TYPES).map(([k, v]) => [v, k]))
// What each operation type needs from the delegation that stamped it.
const NEEDS = { SALE: [['sales', 'consolidate'], ['inventory', 'consume']], REFUND: [['refunds', 'consolidate'], ['refunds', 'return']], REFUND_RELEASE: [['refunds', 'consolidate']],
  CASH_SESSION_OPEN: [['cashSessions', 'consolidate']], CASH_MOVEMENT: [['cashSessions', 'consolidate']], CASH_SESSION_CLOSE: [['cashSessions', 'consolidate']] }

export function createEdgeCentralImport({ prisma, devices, now = () => Date.now() }) {
  const importer = createPosCommerceImportService({ prisma, sign: devices.sign, instanceId: devices.instanceId, now })

  async function ack(row, r) {
    const a = { centralInstanceId: await devices.instanceId(), edgeId: row.edgeId, eventId: r.eventId, opId: r.opId, integrityHash: r.integrityHash, generation: r.generation, state: r.state, centralRef: r.centralRef ?? null }
    const s = await devices.sign(syncAckMessage(a))
    return { v: EDGE_SYNC_ACK_VERSION, ...a, reasonCode: r.reasonCode ?? null, kid: s.kid, sig: s.sig }
  }

  /** Authenticity, scope and authority of one event. Returns { refusal } (final, nothing applied) or { violation } (reviewable). */
  async function verify(row, ev) {
    const refuse = (state, code) => ({ refusal: { state, code } })
    const { integrity, ...body } = ev ?? {}
    if (body.v !== EDGE_EVENT_VERSION || !UUID.test(body.eventId ?? '') || !CURSOR.test(String(body.cursor ?? '')) || !UUID.test(body.operationId ?? '') || !REVERSE[body.type]
      || !UUID.test(body.deviceId ?? '') || !UUID.test(body.terminalId ?? '') || !Number.isInteger(body.deviceSequence) || typeof body.snapshot?.payload !== 'object') return refuse('REJECTED_INTEGRITY', 'MALFORMED')
    if (sha256(body) !== integrity?.hash) return refuse('REJECTED_INTEGRITY', 'EVENT_HASH')
    if (!await verifyB64(row.signingKey, `${EDGE_EVENT_VERSION}|${integrity.hash}`, String(integrity.signature?.sig ?? ''))) return refuse('REJECTED_INTEGRITY', 'EVENT_SIGNATURE')
    if (sha256(body.snapshot.payload) !== body.payloadHash) return refuse('REJECTED_INTEGRITY', 'PAYLOAD_HASH')
    if (body.state !== 'APPLIED' || body.origin?.kind !== 'DELEGATED_EDGE' || body.origin?.edgeId !== row.edgeId || body.companyId !== row.companyId || body.outletId !== row.outletId) return refuse('REJECTED_AUTH', 'EVENT_SCOPE')
    if (!await prisma.posTerminal.findFirst({ where: { id: body.terminalId, companyId: row.companyId, outletId: row.outletId }, select: { id: true } })) return refuse('REJECTED_AUTH', 'TERMINAL_SCOPE')
    // The delegation must be one this instance issued to this Edge: the Edge cannot invent or alter it (ref = SHA-256 of the token).
    const d = await prisma.edgeDelegation.findUnique({ where: { tokenHash: String(body.origin.delegationRef ?? '') } })
    if (!d || d.edgeId !== row.edgeId || d.companyId !== row.companyId) return refuse('REJECTED_AUTH', 'DELEGATION_UNKNOWN')
    if (d.generation !== body.origin.generation) return refuse('REJECTED_AUTH', 'GENERATION_MISMATCH')
    if (!NEEDS[body.type].every(([res, op]) => d.resources?.[res]?.includes(op))) return refuse('REJECTED_AUTH', 'DELEGATION_SCOPE')
    const localAt = localAtOf(body.type, body.snapshot.payload)
    // F03-D: an older generation is history, not authority. What it stamped before its retirement consolidates; what it
    // stamped afterwards (or under a delegation that was never retired by a rotation) is reviewed by a person.
    if (d.generation < row.generation && !(d.status === 'RETIRED' && d.revokedAt && Number.isFinite(localAt) && localAt < d.revokedAt.getTime())) return { violation: { code: 'GENERATION_FENCED', reason: 'La operación pertenece a una generación de autoridad anterior del Edge.' } }
    if (!Number.isFinite(localAt) || localAt < d.notBefore.getTime() || localAt >= d.notAfter.getTime()) return { violation: { code: 'DELEGATION_WINDOW', reason: 'La fecha comercial está fuera de la vigencia de la delegación que la ampara.' } }
    if (d.status === 'REVOKED' && d.revokedAt && localAt > d.revokedAt.getTime()) return { violation: { code: 'DELEGATION_REVOKED', reason: 'La operación es posterior a la revocación de la delegación.' } }
    return { delegation: d }
  }

  /** The importer's device for an Edge event: identity from the signed event, status from the central registry. */
  const deviceOf = (row, ev, violation) => ({ id: ev.deviceId, companyId: row.companyId, terminalId: ev.terminalId, branchId: row.outletId, grantSerial: Number.MAX_SAFE_INTEGER,
    status: row.status === 'REVOKED' ? 'REVOKED' : 'ACTIVE', revocationKind: row.revocationKind, revokedAt: row.revokedAt, users: [], capabilities: [],
    edgeOrigin: { edgeId: row.edgeId, generation: ev.origin.generation, violation: violation ?? null } })

  async function save(row, ev, r, extra = {}) {
    const data = { state: r.state, reasonCode: r.reasonCode ?? null, centralRef: r.centralRef ?? null, inboxId: r.inboxId ?? null, updatedAt: new Date(now()),
      ...(CONSOLIDATED.includes(r.state) ? { appliedAt: new Date(now()) } : {}) }
    const key = { edgeId: row.edgeId, eventId: ev.eventId }
    const base = { companyId: row.companyId, ...key, cursor: BigInt(ev.cursor), opId: ev.operationId, opType: ev.type, terminalId: ev.terminalId, integrityHash: ev.integrity.hash,
      generation: ev.origin.generation, delegationRef: String(ev.origin.delegationRef ?? ''), localAt: Number.isFinite(localAtOf(ev.type, ev.snapshot.payload)) ? new Date(localAtOf(ev.type, ev.snapshot.payload)) : null, envelope: ev }
    const signed = await ack(row, { eventId: ev.eventId, opId: ev.operationId, integrityHash: ev.integrity.hash, generation: ev.origin.generation, ...r })
    return prisma.edgeSyncReceipt.upsert({ where: { edgeId_eventId: key }, update: { ...data, ack: signed, ...extra }, create: { ...base, ...data, ack: signed, ...extra } })
  }

  /** One event. Final receipts are returned as they are (a retry months later recovers the original result). */
  async function applyOne(row, ev, { reviewed = false, resolution = null } = {}) {
    if (!UUID.test(ev?.eventId ?? '') || typeof ev?.integrity?.hash !== 'string') return { eventId: String(ev?.eventId ?? ''), state: 'REJECTED_INTEGRITY', reasonCode: 'MALFORMED' }
    const prior = await prisma.edgeSyncReceipt.findUnique({ where: { edgeId_eventId: { edgeId: row.edgeId, eventId: ev.eventId } } })
    // Same event id, other content: a grave incident. The first content stays; this answer is bound to the new hash.
    if (prior && prior.integrityHash !== ev.integrity.hash) return ack(row, { eventId: ev.eventId, opId: ev.operationId, integrityHash: ev.integrity.hash, generation: ev.origin?.generation ?? 0, state: 'REJECTED_INTEGRITY', reasonCode: 'EVENT_CONFLICT' })
    if (prior && FINAL_STATES.includes(prior.state) && !resolution) return prior.ack
    const check = await verify(row, ev)
    if (check.refusal) return (await save(row, ev, { state: check.refusal.state, reasonCode: check.refusal.code })).ack
    const op = { opId: ev.operationId, opType: REVERSE[ev.type], seq: ev.deviceSequence, payload: ev.snapshot.payload, attachments: ev.snapshot.attachments ?? null }
    const channel = row.status === 'REVOKED' ? 'RECOVERY' : 'SYNC'
    const inbox = await importer.ingestOne(deviceOf(row, ev, check.violation), op, { channel, reviewed, resolution })
    return (await save(row, ev, { state: inbox.state, reasonCode: inbox.reasonCode ?? null, centralRef: inbox.centralRef ?? null, inboxId: inbox.id ?? null })).ack
  }

  /** Re-evaluates this Edge's events waiting for a dependency (a refund before its sale, a close before its sales). */
  async function resume(row) {
    for (let round = 0; round < 20; round++) {
      const waiting = await prisma.edgeSyncReceipt.findMany({ where: { edgeId: row.edgeId, state: 'WAITING_DEPENDENCY' }, orderBy: { cursor: 'asc' }, take: 500 })
      let moved = false
      for (const w of waiting) if ((await applyOne(row, w.envelope)).state !== 'WAITING_DEPENDENCY') moved = true
      if (!moved) return
    }
  }

  /** A batch from one Edge, applied in cursor order. One signed ack per event, in request order. */
  async function ingest(row, events) {
    if (!Array.isArray(events) || events.length > MAX_EVENTS_PER_BATCH) throw new CommerceError('VALIDATION_ERROR', `Lote inválido (máximo ${MAX_EVENTS_PER_BATCH} eventos).`, 400)
    const order = [...events].sort((a, b) => (BigInt(CURSOR.test(String(a?.cursor)) ? a.cursor : 0) < BigInt(CURSOR.test(String(b?.cursor)) ? b.cursor : 0) ? -1 : 1))
    let applied = false
    for (const ev of order) if (CONSOLIDATED.includes((await applyOne(row, ev)).state)) applied = true
    if (applied) await resume(row)
    const acks = []
    for (const ev of events) {
      const r = UUID.test(ev?.eventId ?? '') ? await prisma.edgeSyncReceipt.findUnique({ where: { edgeId_eventId: { edgeId: row.edgeId, eventId: ev.eventId } } }) : null
      acks.push(r && r.integrityHash === ev.integrity?.hash ? r.ack : await applyOne(row, ev))
    }
    const top = order.filter((e) => CURSOR.test(String(e?.cursor))).map((e) => BigInt(e.cursor)).reduce((m, c) => (c > m ? c : m), 0n)
    await prisma.edgeInstallation.update({ where: { id: row.id }, data: { lastSeenAt: new Date(now()), ...(top > row.lastCursor ? { lastCursor: top } : {}) } })
    return acks
  }

  /** Current acks of events the Edge still sees pending (reception without application). */
  async function status(row, eventIds) {
    const ids = (Array.isArray(eventIds) ? eventIds : []).filter((x) => UUID.test(x)).slice(0, 500)
    const rows = await prisma.edgeSyncReceipt.findMany({ where: { edgeId: row.edgeId, eventId: { in: ids } } })
    return rows.map((r) => r.ack)
  }

  /** Central reconciliation of an Edge event: RETRY, ACCEPT (reviewable reasons only, a person looked) or REJECT. */
  async function resolve({ companyId, actorId, receiptId, action, note }) {
    const r = await prisma.edgeSyncReceipt.findFirst({ where: { id: receiptId, companyId } })
    if (!r) throw new CommerceError('NOT_FOUND', 'Operación no encontrada.', 404)
    if (!['RECONCILE', 'WAITING_DEPENDENCY'].includes(r.state)) throw new CommerceError('INVALID_TRANSITION', 'Solo se resuelven operaciones en conciliación o en espera.', 409)
    const row = await prisma.edgeInstallation.findFirst({ where: { companyId, edgeId: r.edgeId } })
    const text = String(note ?? '').trim().slice(0, 500)
    if (action === 'REJECT') {
      if (text.length < 3) throw new CommerceError('VALIDATION_ERROR', 'Indica el motivo del rechazo.', 400)
      if (r.inboxId) {
        await prisma.$transaction(async (tx) => {
          const inbox = await tx.posCommerceInbox.update({ where: { id: r.inboxId }, data: { state: 'RESOLVED', updatedAt: new Date(now()) } })
          await tx.posCommerceResolution.create({ data: { companyId, inboxId: r.inboxId, action: 'REJECT', fromState: r.state, toState: 'RESOLVED', note: text, actorId } })
          await tx.posCommerceInbox.update({ where: { id: r.inboxId }, data: { ack: await importer.makeAck(deviceOf(row, r.envelope), inbox) } })
        })
      }
      return (await save(row, r.envelope, { state: 'RESOLVED', reasonCode: r.reasonCode, centralRef: r.centralRef, inboxId: r.inboxId })).ack
    }
    if (action === 'ACCEPT' && !REVIEWABLE.includes(r.reasonCode)) throw new CommerceError('NOT_REVIEWABLE', 'Este motivo no se puede aceptar: corrige la causa y reintenta.', 409)
    if (!['RETRY', 'ACCEPT'].includes(action)) throw new CommerceError('INVALID_ACTION', 'Acción inválida.', 400)
    // The commerce resolution log names a reviewed acceptance ACCEPT_REVIEWED (its CHECK); F03-C sent ACCEPT and failed on real schemas.
    return applyOne(row, r.envelope, { reviewed: action === 'ACCEPT', resolution: { action: action === 'ACCEPT' ? 'ACCEPT_REVIEWED' : action, fromState: r.state, note: text || null, actorId } })
  }

  return { ingest, status, resume, resolve, applyOne }
}
