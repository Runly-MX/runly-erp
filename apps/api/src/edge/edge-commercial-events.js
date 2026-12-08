// Metadata-only outbox projection: snapshots remain in the transactional commerce inbox.
import { createHash } from 'node:crypto'
import { canonicalJson } from '@runly/local-identity'
import { createPosCommandService } from '../routes/pos/pos-command-service.js'

export const EDGE_EVENT_VERSION = 'runly.edge-commercial-event/v1'
const hash = (v) => createHash('sha256').update(canonicalJson(v)).digest('hex')

export function eventEnvelope(event, inbox) {
  return {
    v: EDGE_EVENT_VERSION, eventId: event.id, cursor: String(event.cursor),
    operationId: inbox.opId, commercialId: inbox.entityId, type: inbox.opType,
    origin: { kind: event.originKind, edgeId: event.originEdgeId, generation: event.authorityGeneration, delegationRef: event.delegationRef },
    companyId: inbox.companyId, outletId: event.outletId, terminalId: inbox.terminalId, deviceId: inbox.deviceId,
    deviceSequence: inbox.seq, dependsOn: inbox.dependsOn, folio: inbox.payload?.folio?.text ?? null,
    state: 'APPLIED', snapshot: { payload: inbox.payload, attachments: inbox.attachments }, payloadHash: inbox.payloadHash,
  }
}

export function createEdgeCommercialEvents({ prisma, authority, sign }) {
  const commands = createPosCommandService({ prisma })
  async function record(tx, inbox, device) {
    if (inbox.state !== 'APPLIED') return
    const context = await authority()
    if (context.companyId !== inbox.companyId || context.outletId !== device.branchId || (inbox.payload.outletId && inbox.payload.outletId !== context.outletId) || !context.edgeId || !Number.isInteger(context.generation) || context.generation < 1) throw new Error('EDGE_EVENT_AUTHORITY_INVALID')
    if (!['PERMANENT_EDGE', 'DELEGATED_EDGE'].includes(context.kind) || (context.kind === 'DELEGATED_EDGE' && !context.delegationRef)) throw new Error('EDGE_EVENT_AUTHORITY_INVALID')
    // A sequence allocated without this lock could commit out of order and be skipped by a polling consumer.
    await commands.lock(tx, 'edge-commercial-export-cursor')
    if (await tx.posCommerceEvent.findUnique({ where: { inboxId: inbox.id } })) return
    const [identity] = await tx.$queryRaw`SELECT uuidv7()::text AS id, COALESCE(MAX(export_cursor),0)+1 AS cursor FROM pos_commerce_event`
    const event = { id: identity.id, cursor: identity.cursor, inboxId: inbox.id, companyId: inbox.companyId, outletId: context.outletId,
      originEdgeId: context.edgeId, authorityGeneration: context.generation, originKind: context.kind, delegationRef: context.delegationRef ?? null }
    const integrityHash = hash(eventEnvelope(event, inbox))
    const signature = await sign(`${EDGE_EVENT_VERSION}|${integrityHash}`)
    await tx.posCommerceEvent.create({ data: { ...event, integrityHash, kid: signature.kid, sig: signature.sig } })
  }
  async function page({ companyId, outletId, edgeId, after = '0', limit = 50 }) {
    if (!/^(0|[1-9]\d{0,18})$/.test(after) || BigInt(after) > 9223372036854775807n || !Number.isInteger(limit) || limit < 1 || limit > 200) throw Object.assign(new Error('Cursor o tamaño inválido.'), { status: 400, code: 'BAD_CURSOR' })
    const rows = await prisma.posCommerceEvent.findMany({ where: { companyId, outletId, originEdgeId: edgeId, cursor: { gt: BigInt(after) }, originKind: { in: ['PERMANENT_EDGE','DELEGATED_EDGE'] } }, orderBy: { cursor: 'asc' }, take: limit, include: { inbox: true } })
    const items = rows.map((r) => {
      if (r.inbox.state !== 'APPLIED') throw new Error('EDGE_EVENT_STATE_CORRUPT')
      const e = eventEnvelope(r, r.inbox)
      if (hash(e) !== r.integrityHash) throw new Error('EDGE_EVENT_INTEGRITY')
      return { ...e, integrity: { alg: 'sha256-canonical-json/v1', hash: r.integrityHash, signature: { alg: 'Ed25519', kid: r.kid, sig: r.sig } } }
    })
    const historicalUnverified = await prisma.posCommerceInbox.count({ where: { companyId, state: 'APPLIED', event: null, payload: { path: ['outletId'], equals: outletId } } })
    return { v: EDGE_EVENT_VERSION, items, nextCursor: items.at(-1)?.cursor ?? after, historicalUnverified,
      acknowledgement: 'F03-C: append-only receipt must bind eventId and integrity.hash; no upstream transport enabled' }
  }
  return { record, page }
}
