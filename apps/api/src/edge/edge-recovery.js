// F03-D checkpoint 3 / F03-E checkpoint 0: an Edge restored from a backup starts in RECOVERY_REQUIRED (quarantine).
//
// The restored database is the backup's: sales the registers made after the backup exist only on the registers.
// F03-E removes every clock from that decision. Classification uses durable commercial evidence only:
//   - each register reports, once per restore, its BOUNDARY: the highest journal sequence it had when it learned of
//     the restore. Its own sequence is monotonic and survives restarts and clock changes;
//   - the register walks its acknowledged operations (opId, seq, content hash) and the Edge answers which ones the
//     restored database does not hold (re-delivered with the same ids, folios and payloads) or holds with another
//     content (divergent history: re-delivered so it lands in IDENTITY_CONFLICT, nothing is overwritten);
//   - while quarantined, an operation of a register that has not reported is held, and one with seq above its
//     boundary is held (new work waits), so nothing new consumes stock that a not-yet-re-delivered sale had taken.
// Timestamps (backup time, restore time) stay in the record as information only.
//
// Folio ranges: a register re-declares the leases it holds with the grant evidence the issuing Edge signed. A range
// is recorded again only when the evidence verifies against THIS Edge's root (identity chain), names this register,
// its terminal, company and outlet, matches the declared range exactly, and the issuing generation is not older than
// the backup's. The signed grant itself is the authority, so the same register may finish that exact range; a
// declaration can never widen, move, transfer or invent a range, and new ranges only come from a fresh grant.
import { createHash } from 'node:crypto'
import { Hono } from 'hono'
import { verifyEdgeIdentity } from '@runly/local-identity'
import { signerFor, privateKeyFromPkcs8, rawPublicKey, verifyB64, verifyEd25519 } from '@runly/local-identity/node'
import { createPosFolioService, canonicalJson } from '../routes/pos/pos-folio-service.js'

export const RECOVERY_CONFIG = 'edge_recovery'
export const FOLIO_GRANT_VERSION = 'runly.folio-grant/v1'
const kidOf = (publicKey) => createHash('sha256').update(publicKey).digest('base64url').slice(0, 16)
const grantMessage = (doc) => `${FOLIO_GRANT_VERSION}|${canonicalJson(doc)}`
const UUID = /^[0-9a-f-]{36}$/i

/** Signs the grant of a folio range (Edge operational key); the register keeps it as evidence for a later restore. */
export function createGrantSigner(edge) {
  const sign = signerFor(privateKeyFromPkcs8(edge.signingPkcs8)), publicKey = rawPublicKey(privateKeyFromPkcs8(edge.signingPkcs8))
  return async (lease, device) => {
    const doc = { v: FOLIO_GRANT_VERSION, edgeId: edge.identity.edgeId, generation: edge.identity.generation, companyId: device.companyId, outletId: lease.outletId, terminalId: lease.terminalId,
      deviceId: device.id, leaseId: lease.leaseId, seriesId: lease.seriesId, series: lease.series, from: lease.from, to: lease.to, epoch: lease.epoch, purpose: lease.purpose }
    return { doc, kid: kidOf(publicKey), publicKey, identity: edge.identityToken, sig: Buffer.from(await sign(new TextEncoder().encode(grantMessage(doc)))).toString('base64url') }
  }
}

/** Pure check of grant evidence against this Edge (root, identity chain, scope, exact range). Returns a code or null. */
export async function verifyGrantEvidence(ev, { edge, device, lease, minGeneration = 1 }) {
  if (!ev || typeof ev !== 'object' || !ev.doc || !ev.identity || !ev.publicKey || !ev.sig) return 'EVIDENCE_REQUIRED'
  const v = await verifyEdgeIdentity(ev.identity, { rootKey: edge.rootKey, verify: verifyEd25519 })
  if (!v.ok || v.identity.edgeId !== edge.identity.edgeId) return 'EVIDENCE_FOREIGN_ISSUER'
  if (kidOf(ev.publicKey) !== v.identity.signingKid || ev.kid !== v.identity.signingKid) return 'EVIDENCE_KEY_MISMATCH'
  if (v.identity.generation < minGeneration || v.identity.generation > edge.identity.generation) return 'EVIDENCE_STALE_GENERATION'
  if (!(await verifyB64(ev.publicKey, grantMessage(ev.doc), ev.sig))) return 'EVIDENCE_SIGNATURE'
  const d = ev.doc
  if (d.v !== FOLIO_GRANT_VERSION || d.edgeId !== edge.identity.edgeId || d.generation !== v.identity.generation) return 'EVIDENCE_MALFORMED'
  if (d.companyId !== device.companyId || d.companyId !== edge.identity.companyId || d.outletId !== edge.identity.outletId) return 'EVIDENCE_SCOPE'
  if (d.deviceId !== device.id || d.terminalId !== device.terminalId) return 'EVIDENCE_OTHER_TERMINAL'
  if (d.leaseId !== lease.leaseId || d.seriesId !== lease.seriesId || d.from !== lease.from || d.to !== lease.to || d.epoch !== lease.epoch || (d.purpose ?? 'NORMAL') !== (lease.purpose ?? 'NORMAL')) return 'EVIDENCE_RANGE_MISMATCH'
  return null
}

export function createEdgeRecovery({ prisma, edge = null, now = () => Date.now(), audit = async () => {} }) {
  let cached
  const load = async () => (cached ??= JSON.parse((await prisma.instanceConfig.findUnique({ where: { key: RECOVERY_CONFIG } }))?.value ?? 'null'))
  const save = async (next) => { await prisma.instanceConfig.update({ where: { key: RECOVERY_CONFIG }, data: { value: JSON.stringify(next) } }); cached = next }
  const quarantined = async () => (await load())?.state === 'RECOVERY_REQUIRED'
  /** Active registers of this Edge: the ones a recovery must hear from before it can close without an explicit decision. */
  const activeDevices = async (companyId) => prisma.offlineDevice.findMany({ where: { companyId, status: 'ACTIVE', terminalId: { not: null } }, select: { id: true, terminalId: true, label: true } }).catch(() => [])
  let writing = Promise.resolve()
  const serial = (fn) => (writing = writing.then(fn, fn))
  return {
    load,
    quarantined,
    /** Public part for registers: they compare restoreId with the last one they handled. */
    publicView: async () => { const r = await load(); return r ? { restoreId: r.restoreId, since: r.since, state: r.state } : null },
    /** Hold an operation (no answer, stays pending on the register): quarantined and not provably prior work. */
    hold: async (op, device) => {
      const r = await load()
      if (r?.state !== 'RECOVERY_REQUIRED') return false
      const b = r.devices?.[device?.id]?.boundarySeq
      return !Number.isSafeInteger(b) || !Number.isSafeInteger(op?.seq) || op.seq > b
    },
    /**
     * A register reports its boundary (first report wins for this restore) and a page of acknowledged operations.
     * Answers which the restored database lacks (unknown) or holds with other content (divergent).
     */
    reconcile: (device, body) => serial(async () => {
      const r = await load()
      if (!r || r.restoreId !== body?.restoreId) return { code: 'NO_RECOVERY' }
      if (!Number.isSafeInteger(body.boundarySeq) || body.boundarySeq < 0) return { code: 'VALIDATION_ERROR' }
      const devices = { ...(r.devices ?? {}) }
      const d = devices[device.id] ?? { boundarySeq: body.boundarySeq, terminalId: device.terminalId, checked: 0, unknown: 0, divergent: 0 }
      const ops = (Array.isArray(body.ops) ? body.ops : []).slice(0, 500).filter((o) => UUID.test(o?.opId ?? '') && Number.isSafeInteger(o.seq) && typeof o.hash === 'string')
      const rows = ops.length ? await prisma.posCommerceInbox.findMany({ where: { companyId: device.companyId, deviceId: device.id, opId: { in: ops.map((o) => o.opId) } }, select: { opId: true, payloadHash: true, seq: true } }) : []
      const held = new Map(rows.map((x) => [x.opId, x]))
      const unknown = [], divergent = []
      for (const o of ops) {
        const k = held.get(o.opId)
        if (!k) unknown.push(o.opId)
        else if (k.payloadHash !== o.hash || k.seq !== o.seq) divergent.push(o.opId)
      }
      Object.assign(d, { checked: d.checked + ops.length, unknown: d.unknown + unknown.length, divergent: d.divergent + divergent.length, lastReportAt: now(), done: Boolean(body.last) || d.done === true })
      devices[device.id] = d
      await save({ ...r, devices })
      if (divergent.length) await audit('edge.recovery.divergent_history', null, { deviceId: device.id, restoreId: r.restoreId, opIds: divergent.slice(0, 50) })
      return { boundarySeq: d.boundarySeq, unknown, divergent }
    }),
    /** A register re-declares its leases with the issuer's signed evidence. null = there is no restore record. */
    async reattest(device, leases) {
      const r = await load()
      if (!r || !device.terminalId || !edge) return null
      const folios = createPosFolioService({ prisma })
      const results = []
      for (const lease of (Array.isArray(leases) ? leases : []).slice(0, 20)) {
        // Already in the restored database, for THIS register, with the same bounds: nothing to prove (also covers ranges
        // granted before F03-E). Anything else must carry evidence.
        const known = UUID.test(lease?.leaseId ?? '') ? await prisma.posFolioLease.findUnique({ where: { id: lease.leaseId } }) : null
        if (known && known.deviceId === device.id && known.seriesId === lease.seriesId && Number(known.rangeFrom) === lease.from && Number(known.rangeTo) === lease.to) { results.push({ leaseId: lease.leaseId, state: 'KNOWN' }); continue }
        const code = await verifyGrantEvidence(lease?.evidence, { edge, device, lease: lease ?? {}, minGeneration: r.backupGeneration ?? 1 })
        const res = code ? { leaseId: String(lease?.leaseId ?? ''), state: 'REFUSED', code } : await folios.reattestLease({ companyId: device.companyId, deviceId: device.id, terminalId: device.terminalId, lease })
        if (res.state !== 'REATTESTED' && res.state !== 'KNOWN') await audit('edge.recovery.lease_conflict', null, { deviceId: device.id, terminalId: device.terminalId, code: res.code ?? res.state, declared: { leaseId: lease?.leaseId, seriesId: lease?.seriesId, from: lease?.from, to: lease?.to, epoch: lease?.epoch, purpose: lease?.purpose } })
        results.push(res)
      }
      if (results.some((x) => x.state === 'REATTESTED')) await audit('edge.recovery.lease_reattested', null, { deviceId: device.id, leases: results.filter((x) => x.state === 'REATTESTED').map((x) => ({ leaseId: x.leaseId, from: x.from, to: x.to })) })
      return results
    },
    /** Status per active register: reported (boundary + walk finished) or still missing. */
    async progress(companyId) {
      const r = await load(), list = await activeDevices(companyId)
      return list.map((d) => ({ deviceId: d.id, terminalId: d.terminalId, label: d.label ?? null, ...(r?.devices?.[d.id] ?? {}), reported: Boolean(r?.devices?.[d.id]?.done) }))
    },
    /** Closes the quarantine. Registers that never reported need an explicit, audited acceptance (potential loss). */
    complete: (actorId, { companyId, acceptMissing = [] } = {}) => serial(async () => {
      const r = await load()
      if (r?.state !== 'RECOVERY_REQUIRED') return { code: 'NO_RECOVERY' }
      const missing = (await activeDevices(companyId)).filter((d) => !r.devices?.[d.id]?.done).map((d) => d.id)
      const unaccepted = missing.filter((id) => !acceptMissing.includes(id))
      if (unaccepted.length) return { code: 'DEVICES_PENDING', missing: unaccepted }
      const next = { ...r, state: 'RECOVERED', completedAt: now(), completedBy: actorId ?? null, acceptedMissing: missing }
      await save(next)
      return { data: next }
    }),
  }
}

/** Middleware: administrative writes are refused while quarantined (the recovery routes themselves stay open). */
export function recoveryGuard(recovery) {
  return async (c, next) => {
    const p = c.req.path
    if (c.req.method !== 'GET' && (p.startsWith('/edge/admin/') || p.startsWith('/edge/terminals/') || p.startsWith('/edge/catalog/')) && !p.startsWith('/edge/admin/recovery') && await recovery.quarantined())
      return c.json({ error: 'El Edge fue restaurado y espera que las cajas entreguen sus operaciones. Cierra la recuperación primero.', code: 'EDGE_RECOVERY_REQUIRED' }, 409)
    await next()
  }
}

/** Administrator view: restore facts plus per-register reconciliation progress. */
export function createEdgeRecoveryRouter({ prisma, admin, recovery, scope, audit }) {
  const app = new Hono()
  app.get('/edge/admin/recovery', admin, async (c) => {
    const r = await recovery.load()
    if (!r) return c.json({ data: { state: 'NONE' } })
    return c.json({ data: { ...r, registers: await recovery.progress(scope.companyId) } })
  })
  app.post('/edge/admin/recovery/complete', admin, async (c) => {
    const b = await c.req.json().catch(() => ({}))
    const acceptMissing = Array.isArray(b?.acceptMissing) ? b.acceptMissing.filter((x) => UUID.test(String(x))) : []
    const done = await recovery.complete(c.get('actorId'), { companyId: scope.companyId, acceptMissing })
    if (done.code === 'NO_RECOVERY') return c.json({ error: 'No hay una recuperación pendiente.', code: 'NO_RECOVERY' }, 409)
    if (done.code === 'DEVICES_PENDING') return c.json({ error: 'Hay cajas que aún no entregan sus operaciones. Espera a que se conecten o acepta explícitamente su posible pérdida.', code: 'DEVICES_PENDING', missing: done.missing }, 409)
    await audit('edge.recovery.completed', c.get('actorId'), { restoreId: done.data.restoreId, backupId: done.data.backupId, acceptedMissing: done.data.acceptedMissing })
    return c.json({ data: done.data })
  })
  return app
}
