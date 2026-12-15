// F03-C: a hybrid Edge's link to its central instance. Outbound only (the central never calls the Edge): enrollment,
// then a cycle that renews the delegation, applies the signed bundle and the delegated stock, returns stock the central
// asked back, and pushes the Edge's commercial events until each one has a signed central ack. The Edge keeps selling
// with no central at all until its delegation expires (bounded autonomy); revocation is learned on the next contact.
// TLS is verified against the pinned central CA (or the system store); nothing here relaxes it.
import { request, Agent } from 'node:https'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sign as nodeSign } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { verifyDelegation } from '@runly/local-identity'
import { verifyEd25519, verifyB64, rawPublicKey, privateKeyFromPkcs8 } from '@runly/local-identity/node'
import { createCatalogCommerceStock } from '../routes/catalog/catalog-commerce-stock.js'
import { createPosCommandService } from '../routes/pos/pos-command-service.js'
import { saveUpstream, EDGE_VERSION } from './edge-runtime.js'
import { verifyBundle, applyBundle } from './edge-bundle-apply.js'
import { pinTrust, advanceEdgeTrust, verificationTrust } from './edge-trust.js'
import { createEdgeCommercialEvents } from './edge-commercial-events.js'
import { sha256, requestMessage, enrollMessage, syncAckMessage, releaseMessage, EDGE_SYNC_PROTOCOL, MAX_EVENTS_PER_BATCH, CONSOLIDATED, FINAL_NOT_APPLIED } from './edge-sync-protocol.js'

const TIMEOUT_MS = 20_000
const BASE_MS = Number(process.env.EDGE_SYNC_INTERVAL_MS ?? 15_000)
const MAX_BACKOFF_MS = 5 * 60_000

function httpsJson({ url, agent, method = 'GET', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    if (u.protocol !== 'https:') return reject(Object.assign(new Error('La instancia central debe usar HTTPS.'), { code: 'UPSTREAM_NOT_HTTPS' }))
    const req = request(u, { method, agent, timeout: TIMEOUT_MS, headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json', 'content-length': body.length } : {}), ...headers } }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        let json = null
        try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { /* non-JSON error page */ }
        resolve({ status: res.statusCode, json })
      })
    })
    req.on('timeout', () => req.destroy(Object.assign(new Error('Tiempo de espera agotado con la instancia central.'), { code: 'UPSTREAM_TIMEOUT' })))
    req.on('error', (e) => reject(Object.assign(e, { code: e.code ?? 'UPSTREAM_UNREACHABLE' })))
    if (body) req.write(body)
    req.end()
  })
}
const agentFor = (caPem) => new Agent({ keepAlive: true, maxSockets: 4, ...(caPem ? { ca: caPem } : {}) })
const proofOf = (pkcs8, message) => nodeSign(null, Buffer.from(message), privateKeyFromPkcs8(pkcs8)).toString('base64url')

/** Link code shown once by the central administrator: `<installationId>.<centralInstanceId>.<secret>`. */
export function parseLinkCode(text) {
  const [installationId, centralInstanceId, code] = String(text ?? '').trim().split('.')
  if (!installationId || !centralInstanceId || !code) throw Object.assign(new Error('Código de vinculación inválido.'), { code: 'LINK_CODE_INVALID' })
  return { installationId, centralInstanceId, code }
}

/** Presents this hybrid Edge to the central instance (identity, operational key, proof). Leaves it AWAITING_APPROVAL. */
export async function enrollEdge({ edge, url, caPem = null, linkCode }) {
  if (edge.identity.mode !== 'HYBRID') throw Object.assign(new Error('Solo un Edge híbrido se vincula.'), { code: 'MODE_MISMATCH' })
  const { installationId, centralInstanceId, code } = parseLinkCode(linkCode)
  const identity = JSON.parse(readFileSync(join(edge.dataDir, 'edge.json'), 'utf8')).identity
  const signingKey = rawPublicKey(privateKeyFromPkcs8(edge.signingPkcs8))
  const proof = proofOf(edge.signingPkcs8, enrollMessage({ centralInstanceId, installationId, edgeId: edge.identity.edgeId, signingKey, identityHash: sha256(identity) }))
  const body = Buffer.from(JSON.stringify({ installationId, code, identity, rootKey: edge.rootKey.publicKey, signingKey, proof, edgeVersion: EDGE_VERSION, protocolVersion: EDGE_SYNC_PROTOCOL }))
  const r = await httpsJson({ url: new URL('/edge-central/enroll', url).href, agent: agentFor(caPem), method: 'POST', body })
  if (r.status !== 200) throw Object.assign(new Error(r.json?.error ?? `La instancia central respondió ${r.status}.`), { code: r.json?.code ?? 'ENROLL_FAILED' })
  if (r.json.data.trust?.instanceId !== centralInstanceId) throw Object.assign(new Error('La instancia central no es la del código.'), { code: 'WRONG_INSTANCE' })
  // F03-D: the recovery authority and trust version are pinned here; later trust only advances through advanceEdgeTrust.
  const pinnedTrust = pinTrust(r.json.data.trust)
  const upstream = { url, caPem, centralInstanceId, installationId, pinnedTrust, trust: verificationTrust(pinnedTrust), linkState: 'AWAITING_APPROVAL', delegation: null, minGeneration: 0, delegationIat: 0, folios: [], clockFloor: Date.now() }
  saveUpstream(edge.dataDir, upstream)
  edge.upstream = upstream
  return { installationId, linkState: upstream.linkState, caFingerprint: edge.identity.caFingerprint }
}

export function createUpstream({ prisma, edge, events = createEdgeCommercialEvents({ prisma }), now = () => Date.now(), intervalMs = BASE_MS }) {
  const { identity } = edge
  const myKey = rawPublicKey(privateKeyFromPkcs8(edge.signingPkcs8))
  const D = Prisma.Decimal
  const stock = createCatalogCommerceStock({ prisma })
  const commands = createPosCommandService({ prisma })
  let up = edge.upstream
  // F03-C links stored the central trust as answered; F03-D pins it the first time it loads.
  if (!up.pinnedTrust) { const p = pinTrust(up.trust); up = { ...up, pinnedTrust: p, trust: verificationTrust(p) }; edge.upstream = up; saveUpstream(edge.dataDir, up) }
  // Monotonic clock floor (local time seen and central serverTime): setting the system clock back never revives an
  // expired delegation. shortcut: a restored disk restores the floor too; checkpoint 3 (RECOVERY_REQUIRED) covers that.
  const clock = () => Math.max(now(), up.clockFloor ?? 0)
  let agent = agentFor(up.caPem)
  let verified = null // { token, claims } of the last accepted delegation
  const st = { running: false, lastAttemptAt: null, lastSuccessAt: null, lastError: null, failures: 0, nextAttemptAt: null, pushed: 0, lastBundleAt: null }
  let timer = null, inflight = null, stopped = true

  const persist = (patch) => { up = { ...up, ...patch }; edge.upstream = up; saveUpstream(edge.dataDir, up) }
  const config = async (key) => (await prisma.instanceConfig.findUnique({ where: { key } }))?.value ?? null
  const setConfig = (key, value) => prisma.instanceConfig.upsert({ where: { key }, update: { value }, create: { key, value } })

  async function signed(method, path, payload = null) {
    const body = payload ? Buffer.from(JSON.stringify(payload)) : Buffer.alloc(0)
    const ts = now()
    const proof = proofOf(edge.signingPkcs8, requestMessage({ centralInstanceId: up.centralInstanceId, edgeId: identity.edgeId, timestamp: ts, path, bodyHash: sha256(body) }))
    return httpsJson({ url: new URL(path, up.url).href, agent, method, body: payload ? body : null, headers: { 'x-runly-quantity': 'exact-v1', 'x-runly-edge': identity.edgeId, 'x-runly-timestamp': String(ts), 'x-runly-proof': proof } })
  }

  /** A delegation is accepted only for this Edge, its key and scope, from the pinned central trust, never older than the last one. */
  async function accept(token) {
    const v = await verifyDelegation(token, { trust: up.trust, edgeId: identity.edgeId, now: clock(), minGeneration: up.minGeneration ?? 0, verify: verifyEd25519 })
    if (!v.ok) return v.code
    const d = v.delegation
    if (d.edgeKey !== myKey || d.companyId !== identity.companyId || d.outletId !== identity.outletId) return 'WRONG_SCOPE'
    if ((d.iat ?? 0) < (up.delegationIat ?? 0)) return 'ROLLBACK'
    verified = { token, claims: d }
    if (up.delegation !== token) persist({ delegation: token, delegationIat: d.iat ?? 0, minGeneration: Math.max(up.minGeneration ?? 0, d.generation) })
    return null
  }

  /** The delegation the Edge may act on NOW (null when revoked, unlinked or expired: the registers keep their data). */
  function delegation() {
    if (!verified || up.linkState !== 'ACTIVE') return null
    const t = clock(), d = verified.claims
    return t >= d.notBefore && t < d.notAfter ? d : null
  }
  const current = () => (delegation() ? { token: verified.token, trust: up.trust, minGeneration: up.minGeneration ?? 0, now: clock() } : null)

  async function init() {
    if (up.delegation) await accept(up.delegation) // expired or tampered: simply not accepted until the next renewal
  }

  // ---------- downstream ----------
  async function syncBundle() {
    const have = await config('edge_bundle_version')
    const r = await signed('GET', `/edge-central/edge/bundle?have=${encodeURIComponent(have ?? '')}`)
    if (r.status !== 200) throw Object.assign(new Error(r.json?.error ?? `bundle ${r.status}`), { code: r.json?.code ?? 'BUNDLE_FAILED' })
    if (r.json.data.unchanged) return false
    const refusal = await verifyBundle(r.json.data, { trust: up.trust, edgeId: identity.edgeId, companyId: identity.companyId, outletId: identity.outletId })
    if (refusal) throw Object.assign(new Error('Paquete de configuración rechazado.'), { code: refusal })
    await applyBundle({ prisma, bundle: r.json.data, folioRanges: up.folios ?? [] })
    st.lastBundleAt = now()
    return true
  }

  /** Assigned units enter the local ledger once; units the central asked back leave it once and are reported (signed ack). */
  async function syncStock(rows) {
    for (const s of rows) {
      if (!await prisma.catalogProduct.findFirst({ where: { id: s.productId, companyId: identity.companyId }, select: { id: true } })) continue
      await prisma.$transaction(async (tx) => {
        await commands.lock(tx, `catalog:item:${identity.companyId}:${s.productId}:${s.variantId ?? 'base'}`)
        const applied = await tx.edgeAppliedStock.findUnique({ where: { delegationId: s.delegationId } })
        const delta = new D(s.assigned).minus(applied?.appliedAssigned ?? 0)
        if (delta.lte(0)) return
        await stock.move(tx, { companyId: identity.companyId, actorId: null, productId: s.productId, variantId: s.variantId, outletId: identity.outletId, delta,
          operationKey: `edge-assign:${s.delegationId}:${new D(s.assigned).toString()}`, sourceType: 'EDGE_DELEGATION', sourceId: s.delegationId, reason: 'Existencias delegadas por la instancia central' })
        await tx.edgeAppliedStock.upsert({ where: { delegationId: s.delegationId }, update: { appliedAssigned: new D(s.assigned), updatedAt: new Date(now()) },
          create: { delegationId: s.delegationId, productId: s.productId, variantId: s.variantId, appliedAssigned: new D(s.assigned) } })
      })
      if (new D(s.releaseRequested).gt(0) && !await prisma.edgeStockRelease.findFirst({ where: { delegationId: s.delegationId, state: 'PENDING' } })) {
        await prisma.$transaction(async (tx) => {
          await commands.lock(tx, `catalog:item:${identity.companyId}:${s.productId}:${s.variantId ?? 'base'}`)
          const bal = await tx.catalogStockBalance.findFirst({ where: { companyId: identity.companyId, productId: s.productId, variantId: s.variantId ?? null, outletId: identity.outletId } })
          const quantity = D.min(new D(s.releaseRequested), D.max(new D(bal?.quantity ?? 0), 0))
          if (quantity.lte(0)) return
          const [{ id: requestId }] = await tx.$queryRaw`SELECT uuidv7()::text AS id`
          await stock.move(tx, { companyId: identity.companyId, actorId: null, productId: s.productId, variantId: s.variantId, outletId: identity.outletId, delta: quantity.neg(),
            operationKey: `edge-release:${requestId}`, sourceType: 'EDGE_RELEASE', sourceId: s.delegationId, reason: 'Devolución de existencias a la instancia central' })
          await tx.edgeStockRelease.create({ data: { requestId, delegationId: s.delegationId, quantity } })
        })
      }
    }
    for (const r of await prisma.edgeStockRelease.findMany({ where: { state: 'PENDING' }, orderBy: { createdAt: 'asc' } })) {
      const res = await signed('POST', '/edge-central/edge/stock/release', { requestId: r.requestId, delegationId: r.delegationId, quantity: r.quantity.toString() })
      if (res.status !== 200) { st.lastError = res.json?.code ?? `release ${res.status}`; continue }
      const a = res.json.data, key = up.trust.keys.find((k) => k.kid === a.kid)
      const ok = key && a.requestId === r.requestId && new D(String(a.quantity)).eq(r.quantity) && a.edgeId === identity.edgeId && a.state === 'RELEASED'
        && await verifyB64(key.publicKey, releaseMessage({ ...a, centralInstanceId: up.centralInstanceId }), String(a.sig ?? ''))
      if (ok) await prisma.edgeStockRelease.update({ where: { id: r.id }, data: { state: 'ACKED', ackedAt: new Date(now()) } })
    }
  }

  // ---------- upstream ----------
  async function verifyAck(a, ev) {
    const key = up.trust.keys.find((k) => k.kid === a?.kid)
    if (!key || a.edgeId !== identity.edgeId || a.centralInstanceId !== up.centralInstanceId) return false
    if (ev && (a.eventId !== ev.eventId || a.opId !== ev.operationId || a.integrityHash !== ev.integrity.hash)) return false
    return verifyB64(key.publicKey, syncAckMessage(a), String(a.sig ?? ''))
  }
  const keep = (a, cursor) => prisma.edgeUpstreamAck.upsert({ where: { eventId: a.eventId },
    update: { state: a.state, centralRef: a.centralRef, reasonCode: a.reasonCode, ack: a, updatedAt: new Date(now()) },
    create: { eventId: a.eventId, cursor: BigInt(cursor), opId: a.opId, state: a.state, centralRef: a.centralRef, reasonCode: a.reasonCode, ack: a } })

  /**
   * Cursor-ordered batches. The cursor advances only over events with a VERIFIED signed ack: the central then holds the
   * event (applied, waiting for a dependency or in reconciliation) and a lost reply is just a resend it answers with the
   * same ack. Reception is not application: non-final acks are polled until they settle.
   */
  async function pushEvents() {
    for (;;) {
      const after = (await config('edge_upstream_cursor')) ?? '0'
      const page = await events.page({ companyId: identity.companyId, outletId: identity.outletId, edgeId: identity.edgeId, after, limit: MAX_EVENTS_PER_BATCH })
      if (!page.items.length) return
      const r = await signed('POST', '/edge-central/edge/events', { events: page.items })
      if (r.status !== 200) throw Object.assign(new Error(r.json?.error ?? `events ${r.status}`), { code: r.json?.code ?? 'PUSH_FAILED' })
      let advanced = after
      for (const [i, ev] of page.items.entries()) {
        const a = r.json.data.acks?.[i]
        if (!await verifyAck(a, ev)) break
        await keep(a, ev.cursor)
        advanced = ev.cursor
        st.pushed += 1
      }
      if (advanced !== after) await setConfig('edge_upstream_cursor', advanced)
      if (advanced !== page.items.at(-1).cursor) return
    }
  }
  async function pollPending() {
    const open = await prisma.edgeUpstreamAck.findMany({ where: { state: { notIn: [...CONSOLIDATED, ...FINAL_NOT_APPLIED] } }, take: 500, orderBy: { cursor: 'asc' } })
    if (!open.length) return
    const r = await signed('POST', '/edge-central/edge/events/status', { eventIds: open.map((x) => x.eventId) })
    if (r.status !== 200) return
    for (const a of r.json.data.acks ?? []) {
      const mine = open.find((x) => x.eventId === a?.eventId)
      if (mine && a.opId === mine.opId && await verifyAck(a, null)) await keep(a, mine.cursor)
    }
  }

  async function cycleOnce() {
    const s = await signed('GET', '/edge-central/edge/state')
    if (s.status === 403 && s.json?.code === 'EDGE_REVOKED') {
      if (up.linkState !== 'REVOKED') persist({ linkState: 'REVOKED', revokedAt: s.json.revokedAt ?? null, revocationKind: s.json.kind ?? null })
      verified = null
      // A revoked Edge may still deliver what it did inside a recovery window the central administrator opens.
      try { await pushEvents() } catch (e) { if (e.code !== 'EDGE_REVOKED') throw e }
      return
    }
    if (s.status === 403 && s.json?.code === 'EDGE_NOT_APPROVED') { if (up.linkState !== 'AWAITING_APPROVAL') persist({ linkState: 'AWAITING_APPROVAL' }); return }
    if (s.status !== 200) throw Object.assign(new Error(s.json?.error ?? `state ${s.status}`), { code: s.json?.code ?? 'STATE_FAILED' })
    const d = s.json.data
    if (d.trust?.instanceId !== up.centralInstanceId) throw Object.assign(new Error('Confianza central inesperada.'), { code: 'WRONG_INSTANCE' })
    // Nothing from a central whose trust does not advance validly is applied (rollback, swapped recovery key, unendorsed key).
    const adv = await advanceEdgeTrust(up.pinnedTrust, d.trust)
    if (!adv.ok) { st.lastTrustRefusal = adv.code; throw Object.assign(new Error('Confianza central rechazada.'), { code: `TRUST_${adv.code}` }) }
    st.lastTrustRefusal = null
    const floor = Math.max(up.clockFloor ?? 0, now(), Number.isFinite(d.serverTime) ? d.serverTime : 0)
    const patch = { pinnedTrust: adv.pinned, trust: verificationTrust(adv.pinned), folios: d.folios, linkState: d.status === 'ACTIVE' ? 'ACTIVE' : d.status }
    if (JSON.stringify(patch) !== JSON.stringify({ pinnedTrust: up.pinnedTrust, trust: up.trust, folios: up.folios, linkState: up.linkState }) || floor - (up.clockFloor ?? 0) > 60_000) persist({ ...patch, clockFloor: floor })
    else up = { ...up, clockFloor: floor }
    if (d.delegation) { const refusal = await accept(d.delegation); if (refusal) st.lastDelegationRefusal = refusal }
    await syncBundle()
    if (d.quantityContract === 'exact-v1' && !up.centralExact) persist({ centralExact: true }) // the central speaks exact-v1: a hybrid Edge may now sell measured items
    await syncStock(d.stock ?? [])
    await pushEvents()
    await pollPending()
  }

  async function cycle() {
    if (inflight) return inflight
    st.lastAttemptAt = now()
    inflight = cycleOnce().then(() => { st.lastSuccessAt = now(); st.lastError = null; st.failures = 0 },
      (e) => { st.lastError = e.code ?? 'ERROR'; st.lastErrorMessage = String(e.message ?? '').slice(0, 200); st.failures += 1 })
      .finally(() => { inflight = null })
    return inflight
  }
  /** Exponential backoff with jitter after failures, so a fleet of Edges never retries in lockstep. */
  const delay = () => (st.failures ? Math.min(intervalMs * 2 ** Math.min(st.failures, 10), MAX_BACKOFF_MS) : intervalMs) * (0.5 + Math.random() / 2)
  function schedule() {
    if (stopped) return
    const ms = delay()
    st.nextAttemptAt = now() + ms
    timer = setTimeout(() => cycle().finally(schedule), ms)
    timer.unref?.()
  }
  function start() { if (!stopped) return; stopped = false; st.running = true; cycle().finally(schedule) }
  function stop() { stopped = true; st.running = false; clearTimeout(timer); agent.destroy() }

  async function status() {
    const [cursor, bundleVersion, acks, releases, pendingEvents] = await Promise.all([
      config('edge_upstream_cursor'), config('edge_bundle_version'),
      prisma.edgeUpstreamAck.groupBy({ by: ['state'], _count: true }),
      prisma.edgeStockRelease.count({ where: { state: 'PENDING' } }),
      prisma.posCommerceEvent.count({ where: { originEdgeId: identity.edgeId, cursor: { gt: BigInt((await config('edge_upstream_cursor')) ?? '0') } } }),
    ])
    const d = delegation()
    // What the Edge holds now: delegated units still in its ledger and folio numbers its series can still lease.
    const applied = await prisma.edgeAppliedStock.findMany()
    const balances = applied.length ? await prisma.catalogStockBalance.findMany({ where: { companyId: identity.companyId, outletId: identity.outletId, productId: { in: applied.map((a) => a.productId) } } }) : []
    const series = await prisma.posReceiptSeries.findMany({ where: { companyId: identity.companyId, outletId: identity.outletId }, select: { code: true, status: true, nextNumber: true, maxNumber: true } })
    return { linkState: up.linkState,
      stock: applied.map((a) => ({ productId: a.productId, variantId: a.variantId, assigned: a.appliedAssigned, onHand: balances.find((b) => b.productId === a.productId && (b.variantId ?? null) === (a.variantId ?? null))?.quantity?.toNumber() ?? 0 })),
      folios: series.map((s) => ({ code: s.code, status: s.status, available: s.status === 'ACTIVE' ? Math.max(0, Number(s.maxNumber) - Number(s.nextNumber) + 1) : 0 })), url: up.url, centralInstanceId: up.centralInstanceId, installationId: up.installationId,
      delegation: d ? { generation: d.generation, notBefore: d.notBefore, notAfter: d.notAfter } : null, delegationRefusal: st.lastDelegationRefusal ?? null,
      trust: { version: up.pinnedTrust.trustVersion, keys: up.pinnedTrust.keys.map((k) => k.kid), retired: up.pinnedTrust.retired, recoveryPinned: !!up.pinnedTrust.recoveryKey }, minGeneration: up.minGeneration ?? 0,
      cursor: cursor ?? '0', pendingEvents, acks: Object.fromEntries(acks.map((x) => [x.state, x._count])), pendingReleases: releases, bundleVersion,
      ...st }
  }

  return { init, delegation, current, cycle, start, stop, status, clock, get linkState() { return up.linkState } }
}
