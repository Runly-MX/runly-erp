#!/usr/bin/env node
// F03-C: a hybrid Edge linked to a REAL central instance. Two disposable PostgreSQL 18 databases (central, Edge), the
// central edge-central routers behind HTTPS with a lab CA the Edge pins, the real Edge process (edge.mjs link/start) and
// synthetic registers that build the envelopes the Rust runtime journals. Loopback only; synthetic keys and data.
//   node apps/api/scripts/verify-edge-central.mjs     -> RESULT: PASS|FAIL, metrics JSON
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:https'
import { execFile } from 'node:child_process'
import { Hono } from 'hono'
import { startRealBackend } from './offline-real-backend.mjs'
import { startEdgeProcess, runEdgeCli } from './verify-edge-service.mjs'
import { edgeCall, adminLogin, provisionDevice, devicePost, deviceGet } from './edge-device-client.mjs'
import { createTerminal } from '../src/routes/pos/__fixtures__/offline-terminal.js'
import { createEdgeCentral, createEdgeCentralSyncRouter, createEdgeCentralAdminRouter } from '../src/edge-central/edge-central-routes.js'
import { createEdgeCa, issueServerCert } from '../src/edge/edge-pki.js'
import { createOfflineDeviceService } from '../src/services/offline-device-service.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 400)}` : ''}`) }
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return Number(s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(1)) }
const metrics = {}
// `link` talks to the central served by THIS process: it must run without blocking the event loop.
const linkCli = (args) => new Promise((res, rej) => execFile(process.execPath, [join(root, 'apps/api/scripts/edge.mjs'), 'link', ...args], { cwd: join(root, 'apps/api'), encoding: 'utf8' },
  (err, stdout, stderr) => { const out = (stdout || stderr || '').trim().split('\n').pop(); try { res(JSON.parse(out)) } catch { rej(err ?? new Error(out)) } }))
const projection = () => readFileSync(join(root, 'prisma/migrations/20261101180000_commerce_catalog_stock/migration.sql'), 'utf8').match(/CREATE FUNCTION commerce_balance_projection\(\)[\s\S]*?END \$\$;\s*CREATE TRIGGER commerce_balance_projection[^\n]*/)[0]

/** The central instance's Edge surface over HTTPS (lab CA), with faults: offline, and "commit then lose the reply". */
// F03-D: `env` gives the central its own managed signing key and recovery authority (key rotation and retirement);
// reconfigure(env) restarts the central's services with another key, as an operator would after a rotation.
export async function startCentral(B, { env = null, delegationTtlMs } = {}) {
  let central, app, admin
  const build = (e) => {
    const devices = e ? createOfflineDeviceService({ prisma: B.db, env: e }) : B.service
    central = createEdgeCentral({ prisma: B.db, devices, ...(delegationTtlMs ? { delegationTtlMs } : {}) })
    app = new Hono()
    app.route('/', createEdgeCentralSyncRouter({ prisma: B.db, central }))
    admin = createEdgeCentralAdminRouter({ prisma: B.db, central, getUserContext: async () => ({ profile: { id: B.users.admin } }), resolveTenantContext: async () => ({ ok: true, tenant: { companyId: B.company.id } }) })
  }
  build(env)
  const ca = createEdgeCa({ edgeId: 'lab-central' })
  const tls = issueServerCert({ caCertPem: ca.caCertPem, caKeyPem: ca.caKeyPem, edgeId: 'lab-central', names: ['127.0.0.1', 'localhost'] })
  const faults = { offline: false, dropEventsReply: 0, requests: [], mutate: null } // mutate(path, json) -> json: a man-in-the-middle that rewrites a reply
  const server = createServer({ key: tls.keyPem, cert: tls.chainPem, minVersion: 'TLSv1.2' }, async (req, res) => {
    if (faults.offline) return req.socket.destroy()
    faults.requests.push(req.url.split('?')[0])
    const chunks = []; for await (const ch of req) chunks.push(ch)
    const r = await app.request(`https://central${req.url}`, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) })
    if (faults.dropEventsReply > 0 && req.url === '/edge-central/edge/events') { faults.dropEventsReply--; await r.arrayBuffer(); return req.socket.destroy() }
    let body = Buffer.from(await r.arrayBuffer())
    if (faults.mutate && r.status === 200) { const changed = faults.mutate(req.url.split('?')[0], JSON.parse(body.toString('utf8'))); if (changed) body = Buffer.from(JSON.stringify(changed)) }
    const headers = Object.fromEntries(r.headers); delete headers['content-length']
    res.writeHead(r.status, headers); res.end(body)
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const call = async (method, path, body) => { const r = await admin.request(path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json() } }
  return { url: `https://127.0.0.1:${server.address().port}`, caPem: ca.caCertPem, faults, call, get central() { return central }, reconfigure: build, close: () => { server.closeAllConnections?.(); server.close() } }
}

if (process.argv[1]?.endsWith('verify-edge-central.mjs')) {
  const work = mkdtempSync(join(tmpdir(), 'runly-f03c-central-'))
  const dataDir = join(work, 'edge-data'), custody = join(work, 'custody', 'root.json'), caFile = join(work, 'central-ca.pem')
  let B, E, C, edge
  try {
    B = await startRealBackend({ products: 4 })
    E = await startRealBackend({ empty: true })
    B.sql(projection()); E.sql(projection())
    const A = B.company.id, db = B.db
    await db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
    const product = async (name, qty) => {
      const p = await db.catalogProduct.create({ data: { id: await B.uuid(), companyId: A, name, slug: `${name}-${Date.now()}`, price: '100.00', currency: 'MXN', barcode: String(Math.random()).slice(2, 14), trackStock: true, stock: qty, productType: 'SIMPLE' } })
      await db.catalogStockBalance.create({ data: { companyId: A, productId: p.id, outletId: B.outletA, scope: 'OUTLET', quantity: qty } })
      return p
    }
    const P = await product('Delegado', 40), Q = await product('Precio', 20)
    const [T1, T2] = [await B.uuid(), await B.uuid()]
    for (const [id, n] of [[T1, 'Caja 1'], [T2, 'Caja 2']]) await db.posTerminal.create({ data: { id, companyId: A, outletId: B.outletA, name: n } })
    C = await startCentral(B)
    writeFileSync(caFile, C.caPem)
    const centralBalance = async (p) => Number((await db.catalogStockBalance.findFirst({ where: { productId: p.id, outletId: B.outletA } })).quantity)

    // ---- Checkpoint 1: hybrid identity, secure link, approval ----
    const init = runEdgeCli(['init', '--data', dataDir, '--custody', custody, '--database', E.databaseUrl, '--company', A, '--outlet', B.outletA, '--name', 'Sucursal Centro', '--mode', 'hybrid'])
    runEdgeCli(['add-admin', '--data', dataDir, '--identifier', 'admin@edge.test', '--profile', B.users.admin], 'contrasena-larga-de-lab\n')
    const reg = await C.call('POST', '/edge-central/admin/edges', { outletId: B.outletA, name: 'Edge Centro' })
    const dup = await C.call('POST', '/edge-central/admin/edges', { outletId: B.outletA, name: 'Otro' })
    const linkArgs = (code) => ['--data', dataDir, '--database', E.databaseUrl, '--url', C.url, '--ca', caFile, '--code', code]
    const badCode = JSON.stringify(await linkCli(linkArgs(`${reg.body.data.installationId}.${reg.body.data.centralInstanceId}.wrong`)))
    const link = await linkCli(linkArgs(reg.body.data.linkCode))
    const reuse = JSON.stringify(await linkCli(linkArgs(reg.body.data.linkCode)))
    const inst = reg.body.data.installationId
    step('P1. hybrid Edge: registered by the central administrator (one per outlet), linked with the one-time code over pinned HTTPS; a wrong or reused code is refused',
      init.ok && reg.status === 201 && dup.status === 409 && badCode.includes('ENROLLMENT_INVALID') && link.ok && link.linkState === 'AWAITING_APPROVAL' && reuse.includes('ENROLLMENT_INVALID'), `${reg.status} ${dup.status} ${badCode.slice(0, 80)} ${reuse.slice(0, 80)}`)

    edge = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, env: { EDGE_SYNC_INTERVAL_MS: '3600000' } })
    const edgeCa = JSON.parse(readFileSync(join(dataDir, 'edge.json'), 'utf8')).caCertPem
    const url = edge.url
    const token = await adminLogin(url, edgeCa, 'admin@edge.test', 'contrasena-larga-de-lab')
    const authz = { authorization: `Bearer ${token}`, 'x-runly-company-id': A }
    const sync = async () => (await edgeCall(`${url}/edge/sync/run`, { method: 'POST', ca: edgeCa, headers: authz })).body?.data
    const s0 = await sync()
    const wrongFp = await C.call('POST', `/edge-central/admin/edges/${inst}/approve`, { caFingerprint: 'AAAA-BBBB' })
    const ok = await C.call('POST', `/edge-central/admin/edges/${inst}/approve`, { caFingerprint: link.fingerprint })
    const s1 = await sync()
    const edgeProducts = await E.db.catalogProduct.count({ where: { companyId: A } })
    step('P2. before approval the Edge only waits (no delegation); the administrator approves only with the fingerprint the Edge shows; then the Edge holds a delegation and the signed catalog bundle',
      s0?.linkState === 'AWAITING_APPROVAL' && !s0.delegation && wrongFp.status === 409 && ok.status === 200 && s1?.linkState === 'ACTIVE' && s1.delegation?.generation === 1 && edgeProducts === await db.catalogProduct.count({ where: { companyId: A } }) && !!s1.bundleVersion,
      `${s0?.linkState} ${wrongFp.status} ${ok.status} ${s1?.linkState} ${JSON.stringify(s1?.delegation)} products=${edgeProducts} err=${s1?.lastError}/${s1?.lastErrorMessage}`)

    // ---- delegations of stock and folios ----
    const rq = async () => B.uuid()
    const stockReq = await rq()
    const as1 = await C.call('POST', `/edge-central/admin/edges/${inst}/stock`, { productId: P.id, quantity: 10, requestId: stockReq })
    const as1again = await C.call('POST', `/edge-central/admin/edges/${inst}/stock`, { productId: P.id, quantity: 10, requestId: stockReq })
    const tooMuch = await C.call('POST', `/edge-central/admin/edges/${inst}/stock`, { productId: P.id, quantity: 31, requestId: await rq() })
    const f1 = await C.call('POST', `/edge-central/admin/edges/${inst}/folios`, { terminalId: T1, code: 'EA', size: 50, requestId: await rq() })
    const f2 = await C.call('POST', `/edge-central/admin/edges/${inst}/folios`, { terminalId: T2, code: 'EB', size: 50, requestId: await rq() })
    const s2 = await sync()
    const edgeBal = async (p) => Number((await E.db.catalogStockBalance.findFirst({ where: { productId: p.id, outletId: B.outletA } }))?.quantity ?? 0)
    const series = await E.db.posReceiptSeries.findMany({ where: { companyId: A }, orderBy: { code: 'asc' } })
    step('P3. the central delegates 10 units (idempotent by request; never more than the free stock) and a folio range per register; the Edge ledger receives exactly 10 and a copy of each series bounded to its range',
      as1.status === 200 && as1again.body.data.replayed === true && tooMuch.status === 409 && f1.status === 200 && f2.status === 200 && (await edgeBal(P)) === 10 && series.length === 2 && series.every((s) => s.status === 'ACTIVE' && Number(s.maxNumber) - Number(s.nextNumber) === 49) && (await centralBalance(P)) === 40,
      `${as1.status} ${as1again.body?.data?.replayed} ${tooMuch.body?.code} edge=${await edgeBal(P)} series=${series.map((s) => `${s.code}:${s.nextNumber}-${s.maxNumber}:${s.status}`)} err=${s2?.lastError}`)
    const localSeries = await edgeCall(`${url}/edge/terminals/${T1}/series`, { method: 'POST', ca: edgeCa, body: {}, headers: authz })
    step('P4. a hybrid Edge cannot create or revoke folio series locally (CENTRAL_AUTHORITY)', localSeries.status === 409 && localSeries.body?.code === 'CENTRAL_AUTHORITY', `${localSeries.status} ${localSeries.body?.code}`)

    // ---- registers under the hybrid Edge ----
    const edgeId = (await edgeCall(`${url}/edge/identity`, { ca: edgeCa })).body.data.edgeId
    const users = [{ userId: B.users.cashier }, { userId: B.users.supervisor }]
    const register = async (terminalId, label) => {
      const d = await provisionDevice({ url, ca: edgeCa, token, companyId: A, outletId: B.outletA, terminalId, users, label })
      if (!d.deviceId) throw new Error(`provision ${d.status} ${JSON.stringify(d.body)}`)
      const l = await devicePost({ url, ca: edgeCa, path: '/offline-devices/sync/folio-lease', device: d, instanceId: edgeId, body: { requestId: await rq(), size: 20 } })
      const row = await E.db.offlineDevice.findUnique({ where: { id: d.deviceId } })
      return { d, status: [d.status, l.status], lease: l.body?.lease, term: createTerminal({ device: { id: d.deviceId, grantSerial: row?.grantSerial }, privateKey: d.key.privateKey, companyId: A, outletId: B.outletA, terminalId, operatorId: B.users.cashier, series: { seriesId: l.body?.series?.seriesId, code: l.body?.series?.code }, lease: l.body?.lease }) }
    }
    const R1 = await register(T1, 'Caja 1'), R2 = await register(T2, 'Caja 2')
    const inRange = (R, f) => Number(R.lease?.from) >= Number(f.body.data.rangeFrom) && Number(R.lease?.to) <= Number(f.body.data.rangeTo)
    step('P5. two registers provisioned by the hybrid Edge; each folio lease falls inside the range the central delegated', R1.status.join() === '201,200' && R2.status.join() === '201,200' && inRange(R1, f1) && inRange(R2, f2), `${R1.status} ${R2.status} ${R1.lease?.from}-${R1.lease?.to} in ${f1.body?.data?.rangeFrom}-${f1.body?.data?.rangeTo}`)

    // ---- first hybrid sale with the central disconnected ----
    const line = (p, quantity = '1') => ({ productId: p.id, quantity, unitPrice: '100.00', taxRate: '16', included: true, sku: p.name, name: p.name })
    const push = async (R, ops) => { const t = performance.now(); const r = await devicePost({ url, ca: edgeCa, path: '/offline-devices/sync/commerce', device: R.d, instanceId: edgeId, body: { ops } }); return { status: r.status, acks: r.body?.acks ?? [], code: r.body?.code, ms: performance.now() - t } }
    const ack = (r, op) => r.acks.find((a) => a.opId === op.opId)
    C.faults.offline = true
    const o1 = R1.term.open('500.00'), sale1 = R1.term.sale([line(P, '3')])
    const p1 = await push(R1, [o1, sale1])
    const over = R1.term.sale([line(P, '8')])
    const p2 = await push(R1, [over])
    R1.term.session.sales -= 80000; R1.term.session.count -= 1 // a refused sale never reaches the drawer
    const offlineSync = await sync()
    step('P6. central DISCONNECTED: the register sells 3 under the delegation (APPLIED, valid folio, Edge stock 10 -> 7); a sale of 8 exceeds what the Edge holds and is refused with no effects; the Edge keeps the events pending',
      ack(p1, sale1)?.state === 'APPLIED' && ack(p2, over)?.state === 'RECONCILE' && ack(p2, over)?.reasonCode === 'INSUFFICIENT_STOCK' && (await edgeBal(P)) === 7 && offlineSync?.lastError && offlineSync.pendingEvents >= 2 && (await centralBalance(P)) === 40,
      `${ack(p1, sale1)?.state} ${ack(p2, over)?.state}/${ack(p2, over)?.reasonCode} edge=${await edgeBal(P)} pending=${offlineSync?.pendingEvents} err=${offlineSync?.lastError}`)

    // ---- Checkpoint 2: upstream with the reply lost after the central commit ----
    C.faults.offline = false
    C.faults.dropEventsReply = 1
    const lost = await sync()
    const ordersAfterLost = await db.posOrder.count({ where: { companyId: A } })
    const s3 = await sync()
    const order = await db.posOrder.findUnique({ where: { id: sale1.payload.saleId } })
    const held = await db.edgeStockDelegation.findFirst({ where: { productId: P.id } })
    const receipts = await db.edgeSyncReceipt.findMany({ where: { edgeId } })
    step('P7. the central commits the batch but the reply is lost; the Edge resends and gets the SAME signed acks: one order, one stock movement, delegation consumed 3, central outlet stock 40 -> 37, refund authority EDGE',
      lost?.lastError && ordersAfterLost === 1 && s3?.lastError === null && s3.pendingEvents === 0 && order?.refundAuthority === 'EDGE' && Number(held.consumed) === 3 && (await centralBalance(P)) === 37 && receipts.length === 2 && receipts.every((r) => r.state === 'APPLIED'),
      `lost=${lost?.lastError} orders=${ordersAfterLost} ${s3?.lastError} pending=${s3?.pendingEvents} auth=${order?.refundAuthority} consumed=${held?.consumed} central=${await centralBalance(P)} receipts=${receipts.map((r) => r.state)}`)
    await E.db.instanceConfig.update({ where: { key: 'edge_upstream_cursor' }, data: { value: '0' } })
    const s4 = await sync()
    step('P8. a full resend from cursor 0 changes nothing (idempotent by event id and content hash)', s4?.lastError === null && (await db.posOrder.count({ where: { companyId: A } })) === 1 && (await db.edgeStockDelegation.findFirst({ where: { productId: P.id } })).consumed.toString() === '3', `${s4?.lastError}`)

    // dependency: a refund on register 2 of register 1's sale, plus the second register selling, both offline
    C.faults.offline = true
    const o2 = R2.term.open('300.00'), sale2 = R2.term.sale([line(P, '2')])
    await push(R2, [o2, sale2])
    const found = (await deviceGet({ url, ca: edgeCa, path: `/offline-devices/sync/sales/${sale1.payload.saleId}`, device: R2.d, instanceId: edgeId })).body?.sale
    const pseudo = (s) => ({ opId: s.saleId, payload: { saleId: s.saleId, folio: { text: s.folio }, lines: s.lines.map((l) => ({ lineId: l.lineId, quantity: l.quantity, totalAmount: Number(l.totalAmount).toFixed(2), taxAmount: Number(l.taxAmount).toFixed(2), snapshot: { itemId: l.productId, productId: l.productId, variantId: l.variantId } })) } })
    const rf = R2.term.refund(pseudo(found), [{ line: 0, qty: 1 }], { approver: B.users.supervisor, returnedBefore: { [found.lines[0].lineId]: 0 } })
    const pr = await push(R2, [rf])
    C.faults.offline = false
    const s5 = await sync()
    const refund = await db.posRefund.findFirst({ where: { orderId: sale1.payload.saleId } })
    const d2 = await db.edgeStockDelegation.findFirst({ where: { productId: P.id } })
    step('P9. two registers offline (sale on register 2, cross-register refund of register 1\'s sale) reach the central in order: refund applied once, stock returned to the delegation (held 10 - 3 - 2 + 1 = 6), central stock 37 - 2 + 1 = 36',
      ack(pr, rf)?.state === 'APPLIED' && s5?.lastError === null && refund && Number(d2.consumed) === 5 && Number(d2.returned) === 1 && Number(d2.assigned) - Number(d2.consumed) + Number(d2.returned) - Number(d2.released) === 6 && (await centralBalance(P)) === 36 && (await edgeBal(P)) === 6,
      `${ack(pr, rf)?.state}/${ack(pr, rf)?.reasonCode} ${s5?.lastError} refund=${!!refund} consumed=${d2.consumed} returned=${d2.returned} central=${await centralBalance(P)} edge=${await edgeBal(P)}`)

    // ---- Checkpoint 3: downstream price change, atomic bundle; stock release ----
    await db.catalogProduct.update({ where: { id: Q.id }, data: { price: '125.00', priceVersion: { increment: 1 } } })
    const relReq = await C.call('POST', `/edge-central/admin/stock/${d2.id}/release`, { quantity: 2, requestId: await rq() })
    const s6 = await sync()
    const qEdge = await E.db.catalogProduct.findUnique({ where: { id: Q.id } })
    const d3 = await db.edgeStockDelegation.findFirst({ where: { productId: P.id } })
    const rel = await E.db.edgeStockRelease.findMany()
    step('P10. downstream: a central price change reaches the Edge in a new bundle version (Edge stock untouched); a release of 2 leaves the Edge ledger once and frees them centrally once (signed ack)',
      relReq.status === 200 && s6?.lastError === null && String(qEdge.price) === '125' && s6.bundleVersion !== s5.bundleVersion && (await edgeBal(P)) === 4 && Number(d3.released) === 2 && Number(d3.releaseRequested) === 0 && rel.length === 1 && rel[0].state === 'ACKED',
      `${relReq.status} ${s6?.lastError} price=${qEdge?.price} edge=${await edgeBal(P)} released=${d3.released} req=${d3.releaseRequested} rel=${rel.map((r) => r.state)}`)

    // ---- forged requests ----
    const forged = await edgeCall(`${C.url}/edge-central/edge/state`, { ca: C.caPem, headers: { 'x-runly-edge': edgeId, 'x-runly-timestamp': String(Date.now()), 'x-runly-proof': 'AAAA' } })
    const stale = await edgeCall(`${C.url}/edge-central/edge/state`, { ca: C.caPem, headers: { 'x-runly-edge': edgeId, 'x-runly-timestamp': String(Date.now() - 3600_000), 'x-runly-proof': 'AAAA' } })
    step('P11. the central refuses an unsigned or stale Edge request (401 EDGE_UNAUTHENTICATED)', forged.status === 401 && stale.status === 401, `${forged.status} ${stale.status}`)

    // ---- revocation and recovery ----
    C.faults.offline = true
    const late = R1.term.sale([line(P, '1')])
    const pl = await push(R1, [late])
    C.faults.offline = false
    await C.call('POST', `/edge-central/admin/edges/${inst}/revoke`, { kind: 'ADMINISTRATIVE', reason: 'Prueba de laboratorio' })
    const s7 = await sync()
    const blocked = await push(R1, [R1.term.sale([line(P, '1')])])
    const lateReceipt = await db.edgeSyncReceipt.findFirst({ where: { opId: late.opId } })
    await C.call('POST', `/edge-central/admin/edges/${inst}/recovery`, { reason: 'Entregar lo vendido' })
    const s8 = await sync()
    const lateAfter = await db.edgeSyncReceipt.findFirst({ where: { opId: late.opId } })
    step('P12. revocation: the Edge learns it on its next contact and stops new operations (409); what it sold before reaches the central only inside an authorized recovery window, once',
      ack(pl, late)?.state === 'APPLIED' && s7?.linkState === 'REVOKED' && !s7.delegation && blocked.status === 409 && !lateReceipt && s8?.lastError === null && lateAfter?.state === 'APPLIED' && (await db.posOrder.count({ where: { id: late.payload.saleId } })) === 1,
      `${ack(pl, late)?.state} ${s7?.linkState} blocked=${blocked.status} before=${lateReceipt?.state} after=${lateAfter?.state}/${lateAfter?.reasonCode} err=${s8?.lastError}`)

    metrics.centralRequests = C.faults.requests.length
    console.log(`METRICS ${JSON.stringify(metrics)}`)
  } catch (err) {
    step('verification aborted', false, err?.stack ?? err)
  } finally {
    await edge?.stop?.().catch(() => {})
    C?.close()
    await E?.stop?.().catch(() => {})
    await B?.stop?.().catch(() => {})
    rmSync(work, { recursive: true, force: true })
  }
  console.log(`RESULT: ${failed ? 'FAIL' : 'PASS'}`)
  process.exit(failed ? 1 : 0)
}
