#!/usr/bin/env node
// F03-D checkpoint 0: the open conditions of F03-C, on a REAL central instance and a REAL hybrid Edge process.
//  G. Real generation rotation through the authorized central service (not a fixture field).
//  K. Real key rotation and retirement: managed central signing keys, an independent recovery authority, the Edge
//     pinning it at linking; forged material signed by the retired key and a trust rollback are refused.
//  E. Real delegation expiry by the passage of time (short laboratory validity; the system clock is never touched).
// Disposable PostgreSQL 18 databases, HTTPS with a lab CA, synthetic keys and registers. Loopback only.
//   node apps/api/scripts/verify-edge-f03d-cp0.mjs      -> RESULT: PASS|FAIL
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { signDelegation, signTrustUpdate } from '@runly/local-identity'
import { generateKeyPair, signerFor } from '@runly/local-identity/node'
import { startRealBackend } from './offline-real-backend.mjs'
import { startEdgeProcess, runEdgeCli } from './verify-edge-service.mjs'
import { startCentral } from './verify-edge-central.mjs'
import { edgeCall, adminLogin, provisionDevice, devicePost } from './edge-device-client.mjs'
import { createTerminal } from '../src/routes/pos/__fixtures__/offline-terminal.js'
import { syncAckMessage } from '../src/edge/edge-sync-protocol.js'
import { createOfflineDeviceService } from '../src/services/offline-device-service.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 500)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const kidOf = (pk) => createHash('sha256').update(pk).digest('base64url').slice(0, 16)
const key = () => { const k = generateKeyPair(); return { ...k, kid: kidOf(k.publicKey) } }
const linkCli = (args) => new Promise((res, rej) => execFile(process.execPath, [join(root, 'apps/api/scripts/edge.mjs'), 'link', ...args], { cwd: join(root, 'apps/api'), encoding: 'utf8' },
  (err, stdout, stderr) => { const out = (stdout || stderr || '').trim().split('\n').pop(); try { res(JSON.parse(out)) } catch { rej(err ?? new Error(out)) } }))
const projection = () => readFileSync(join(root, 'prisma/migrations/20261101180000_commerce_catalog_stock/migration.sql'), 'utf8').match(/CREATE FUNCTION commerce_balance_projection\(\)[\s\S]*?END \$\$;\s*CREATE TRIGGER commerce_balance_projection[^\n]*/)[0]
const TTL_MS = 20_000

const work = mkdtempSync(join(tmpdir(), 'runly-f03d-cp0-'))
const dataDir = join(work, 'edge-data'), custody = join(work, 'custody', 'root.json'), caFile = join(work, 'central-ca.pem')
let B, E, C, edge
try {
  B = await startRealBackend({ products: 4 })
  E = await startRealBackend({ empty: true })
  B.sql(projection()); E.sql(projection())
  const A = B.company.id, db = B.db
  await db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const P = await db.catalogProduct.create({ data: { id: await B.uuid(), companyId: A, name: 'Delegado', slug: `d-${Date.now()}`, price: '100.00', currency: 'MXN', barcode: '7500000000011', trackStock: true, stock: 60, productType: 'SIMPLE' } })
  await db.catalogStockBalance.create({ data: { companyId: A, productId: P.id, outletId: B.outletA, scope: 'OUTLET', quantity: 60 } })
  const T1 = await B.uuid()
  await db.posTerminal.create({ data: { id: T1, companyId: A, outletId: B.outletA, name: 'Caja 1' } })

  // Central with a MANAGED signing key k1 and an independent recovery authority R (its private half never reaches the server).
  const R = key(), k1 = key(), k2 = key(), k3 = key()
  const envOf = (current, retiring) => ({ RUNLY_OFFLINE_SIGNING_KEY: current.pkcs8, ...(retiring ? { RUNLY_OFFLINE_SIGNING_KEY_RETIRING: retiring.pkcs8 } : {}), RUNLY_OFFLINE_RECOVERY_PUBLIC_KEY: R.publicKey })
  C = await startCentral(B, { env: envOf(k1), delegationTtlMs: TTL_MS })
  writeFileSync(caFile, C.caPem)

  runEdgeCli(['init', '--data', dataDir, '--custody', custody, '--database', E.databaseUrl, '--company', A, '--outlet', B.outletA, '--name', 'Sucursal Centro', '--mode', 'hybrid'])
  runEdgeCli(['add-admin', '--data', dataDir, '--identifier', 'admin@edge.test', '--profile', B.users.admin], 'contrasena-larga-de-lab\n')
  const reg = await C.call('POST', '/edge-central/admin/edges', { outletId: B.outletA, name: 'Edge Centro' })
  const inst = reg.body.data.installationId
  const link = await linkCli(['--data', dataDir, '--database', E.databaseUrl, '--url', C.url, '--ca', caFile, '--code', reg.body.data.linkCode])
  edge = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, env: { EDGE_SYNC_INTERVAL_MS: '3600000' } })
  const edgeCa = JSON.parse(readFileSync(join(dataDir, 'edge.json'), 'utf8')).caCertPem
  const url = edge.url
  const token = await adminLogin(url, edgeCa, 'admin@edge.test', 'contrasena-larga-de-lab')
  const authz = { authorization: `Bearer ${token}`, 'x-runly-company-id': A }
  const sync = async () => (await edgeCall(`${url}/edge/sync/run`, { method: 'POST', ca: edgeCa, headers: authz })).body?.data
  await C.call('POST', `/edge-central/admin/edges/${inst}/approve`, { caFingerprint: link.fingerprint })
  await C.call('POST', `/edge-central/admin/edges/${inst}/stock`, { productId: P.id, quantity: 30, requestId: await B.uuid() })
  await C.call('POST', `/edge-central/admin/edges/${inst}/folios`, { terminalId: T1, code: 'EA', size: 200, requestId: await B.uuid() })
  const s0 = await sync()
  const edgeId = (await edgeCall(`${url}/edge/identity`, { ca: edgeCa })).body.data.edgeId
  const d = await provisionDevice({ url, ca: edgeCa, token, companyId: A, outletId: B.outletA, terminalId: T1, users: [{ userId: B.users.cashier }, { userId: B.users.supervisor }], label: 'Caja 1' })
  const l = await devicePost({ url, ca: edgeCa, path: '/offline-devices/sync/folio-lease', device: d, instanceId: edgeId, body: { requestId: await B.uuid(), size: 100 } })
  const devRow = await E.db.offlineDevice.findUnique({ where: { id: d.deviceId } })
  const term = createTerminal({ device: { id: d.deviceId, grantSerial: devRow.grantSerial }, privateKey: d.key.privateKey, companyId: A, outletId: B.outletA, terminalId: T1, operatorId: B.users.cashier, series: { seriesId: l.body.series.seriesId, code: l.body.series.code }, lease: l.body.lease })
  const line = (q = '1') => ({ productId: P.id, quantity: q, unitPrice: '100.00', taxRate: '16', included: true, sku: 'D', name: 'Delegado' })
  const push = async (ops) => { const r = await devicePost({ url: edge.url, ca: edgeCa, path: "/offline-devices/sync/commerce", device: d, instanceId: edgeId, body: { ops } }); return { status: r.status, code: r.body?.code, acks: r.body?.acks ?? [] } }
  const ackOf = (r, op) => r.acks.find((a) => a.opId === op.opId)
  const receipt = (op) => db.edgeSyncReceipt.findFirst({ where: { opId: op.opId } })
  const held = async () => { const x = await db.edgeStockDelegation.findFirst({ where: { productId: P.id } }); return x.assigned - x.consumed + x.returned - x.released }
  step('S. setup: hybrid Edge linked to a central with a managed key and a recovery authority; the Edge pinned that authority; generation 1, 30 units and a folio range delegated',
    s0?.linkState === 'ACTIVE' && s0.delegation?.generation === 1 && s0.trust?.recoveryPinned === true && s0.trust.keys.includes(k1.kid) && d.deviceId && l.status === 200,
    `${s0?.linkState} gen=${s0?.delegation?.generation} trust=${JSON.stringify(s0?.trust)} err=${s0?.lastError}`)

  // ================= G. real generation rotation =================
  C.faults.offline = true
  const open = term.open('500.00'), saleA = term.sale([line('2')])
  const pA = await push([open, saleA])
  await sleep(50)
  const heldBefore = await held(), foliosBefore = await db.edgeFolioDelegation.count({ where: { status: 'ACTIVE' } })
  const rot = await C.call('POST', `/edge-central/admin/edges/${inst}/rotate`, { reason: 'Rotación programada de laboratorio' })
  const noReason = await C.call('POST', `/edge-central/admin/edges/${inst}/rotate`, {})
  await sleep(50)
  const saleC = term.sale([line('1')]) // the Edge has not learned the rotation yet: still stamps generation 1
  const pC = await push([saleC])
  const retiredRows = await db.edgeDelegation.findMany({ where: { generation: 1 } })
  step('G1. the authorized service rotates the Edge to generation 2: generation-1 delegations RETIRED with the instant, a new delegation signed; held stock and delegated folio ranges unchanged (rotation frees nothing)',
    ackOf(pA, saleA)?.state === 'APPLIED' && rot.status === 200 && rot.body.data.generation === 2 && noReason.status === 400 && retiredRows.length > 0 && retiredRows.every((r) => r.status === 'RETIRED' && r.revokedAt) && (await held()) === heldBefore && (await db.edgeFolioDelegation.count({ where: { status: 'ACTIVE' } })) === foliosBefore,
    `${rot.status} gen=${rot.body?.data?.generation} ${noReason.status} retired=${retiredRows.map((r) => r.status)} held ${heldBefore}->${await held()}`)

  C.faults.offline = false
  const s1 = await sync()
  const rA = await receipt(saleA), rC = await receipt(saleC)
  const orderC = await db.posOrder.findUnique({ where: { id: saleC.payload.saleId } })
  step('G2. the Edge receives and persists generation 2 (minGeneration 2); its generation-1 sale from BEFORE the retirement consolidates (legitimate history); the one stamped AFTER the retirement goes to reconciliation (GENERATION_FENCED, nothing applied centrally)',
    s1?.lastError === null && s1.delegation?.generation === 2 && s1.minGeneration === 2 && JSON.parse(readFileSync(join(dataDir, 'edge.json'), 'utf8')).upstream.minGeneration === 2
      && rA?.state === 'APPLIED' && rA.generation === 1 && rC?.state === 'RECONCILE' && rC.reasonCode === 'GENERATION_FENCED' && !orderC,
    `${s1?.lastError} gen=${s1?.delegation?.generation} min=${s1?.minGeneration} A=${rA?.state}/${rA?.generation} C=${rC?.state}/${rC?.reasonCode} orderC=${!!orderC}`)

  const saleB = term.sale([line('1')])
  const pB = await push([saleB])
  await sync()
  const rB = await receipt(saleB)
  // Rollback: a man-in-the-middle (or a stale central replica) answers the old generation-1 delegation.
  const oldToken = retiredRows.at(-1).token
  C.faults.mutate = (path, json) => (path === '/edge-central/edge/state' ? { ...json, data: { ...json.data, delegation: oldToken } } : null)
  const s2 = await sync()
  C.faults.mutate = null
  await edge.stop(); edge = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, env: { EDGE_SYNC_INTERVAL_MS: '3600000' } })
  const token2 = await adminLogin(edge.url, edgeCa, 'admin@edge.test', 'contrasena-larga-de-lab')
  Object.assign(authz, { authorization: `Bearer ${token2}` })
  const sync2 = async () => (await edgeCall(`${edge.url}/edge/sync/run`, { method: 'POST', ca: edgeCa, headers: authz })).body?.data
  const s3 = await sync2()
  step('G3. new operations under generation 2 consolidate; the old generation-1 delegation is refused by the Edge (FENCED) even replayed by the central channel, and still after a restart',
    ackOf(pB, saleB)?.state === 'APPLIED' && rB?.state === 'APPLIED' && rB.generation === 2 && s2?.delegationRefusal === 'FENCED' && s2.delegation?.generation === 2 && s3?.delegation?.generation === 2 && s3.minGeneration === 2,
    `B=${rB?.state}/${rB?.generation} refusal=${s2?.delegationRefusal} gen=${s2?.delegation?.generation} afterRestart=${s3?.delegation?.generation}`)
  const resolved = await C.central.importer.resolve({ companyId: A, actorId: B.users.admin, receiptId: rC.id, action: 'ACCEPT', note: 'Venta de buena fe antes de conocer la rotación' })
  step('G4. the fenced sale is not lost: a person reviews it and accepts it explicitly (reviewable reason), applied once', resolved.state === 'APPLIED' && (await db.posOrder.count({ where: { id: saleC.payload.saleId } })) === 1, `${resolved.state}/${resolved.reasonCode}`)

  // ================= K. real key rotation and retirement =================
  const pinnedAtLink = s0.trust
  const trustV1 = await C.central.devices.trust()
  C.reconfigure(envOf(k2, k1)) // ordinary env-to-env rotation: k1 endorses k2
  const row = await db.edgeInstallation.findUnique({ where: { id: inst } })
  await C.central.service.issueDelegation(row) // renewal now signed by k2
  const k2s = await sync2()
  step('K1. ordinary rotation: the central moves to k2 endorsed by k1; the Edge trusts k2 through the endorsement and accepts a delegation signed by it',
    k2s?.lastError === null && k2s.trust.keys.includes(k2.kid) && k2s.trust.keys.includes(k1.kid) && k2s.delegation?.generation === 2 && pinnedAtLink.version === 1,
    `${k2s?.lastError} keys=${k2s?.trust?.keys} refusal=${k2s?.delegationRefusal}`)

  // Compromise of k2: the recovery authority (offline, its own key) retires every earlier key and adds k3.
  C.faults.offline = true
  const saleK = term.sale([line('1')]) // pending at the Edge before the retirement
  const pK = await push([saleK])
  const oldKids = trustV1.keys.map((x) => x.kid).concat(k2.kid).filter((x, i, a) => a.indexOf(x) === i)
  const update = await signTrustUpdate({ instanceId: trustV1.instanceId, trustVersion: 2, action: 'RETIRE', retireKids: oldKids, keepKids: [], addKeys: [{ kid: k3.kid, publicKey: k3.publicKey }], minGrantSerial: 0 }, signerFor(R.privateKey))
  await db.instanceConfig.upsert({ where: { key: 'offline_trust_updates' }, update: { value: JSON.stringify([update]) }, create: { key: 'offline_trust_updates', value: JSON.stringify([update]) } })
  C.reconfigure(envOf(k3))
  let k2signs = 'signed'
  try { await createOfflineDeviceService({ prisma: db, env: envOf(k2) }).signToken({ x: 1 }) } catch (e) { k2signs = e.code }
  C.faults.offline = false
  const ackBefore = await E.db.edgeUpstreamAck.count()
  await C.central.service.issueDelegation(await db.edgeInstallation.findUnique({ where: { id: inst } })) // renewal signed by k3
  const k3s = await sync2()
  const rK = await receipt(saleK)
  step('K2. retirement by compromise: the central refuses to sign with the retired key (KEY_RETIRED); the Edge applies the recovery-signed update (version 2), retires k1/k2, trusts k3; its pending sale from before the retirement consolidates with a k3 ack; earlier acks stay as history',
    k2signs === 'KEY_RETIRED' && k3s?.lastError === null && k3s.trust.version === 2 && k3s.trust.keys.join() === k3.kid && oldKids.every((x) => k3s.trust.retired.includes(x)) && rK?.state === 'APPLIED' && rK.ack.kid === k3.kid && (await E.db.edgeUpstreamAck.count()) >= ackBefore,
    `${k2signs} ${k3s?.lastError} v=${k3s?.trust?.version} keys=${k3s?.trust?.keys} retired=${k3s?.trust?.retired?.length} K=${rK?.state}/${rK?.ack?.kid}`)

  // Forged material signed by the retired k2: a delegation and an ack, through the central channel.
  const now = Date.now()
  const forgedDelegation = await signDelegation({ centralInstanceId: trustV1.instanceId, edgeId, edgeKey: JSON.parse(Buffer.from(JSON.parse(readFileSync(join(dataDir, 'edge.json'), 'utf8')).upstream.delegation.split('.')[0], 'base64url').toString()).edgeKey,
    companyId: A, outletId: B.outletA, generation: 2, resources: { sales: ['consolidate'] }, notBefore: now - 1000, notAfter: now + 3600_000, iat: now + 1 }, { kid: k2.kid, sign: signerFor(k2.privateKey) })
  C.faults.mutate = (path, json) => (path === '/edge-central/edge/state' ? { ...json, data: { ...json.data, delegation: forgedDelegation } } : null)
  const f1 = await sync2()
  C.faults.offline = true
  const saleF = term.sale([line('1')]); await push([saleF])
  C.faults.offline = false
  const resign = async (a) => ({ ...a, kid: k2.kid, sig: Buffer.from(await signerFor(k2.privateKey)(new TextEncoder().encode(syncAckMessage(a)))).toString('base64url') })
  const forgedAcks = []
  const cursor0 = (await E.db.instanceConfig.findUnique({ where: { key: 'edge_upstream_cursor' } }))?.value ?? '0'
  C.faults.mutate = (path, json) => (path === '/edge-central/edge/events' ? (forgedAcks.push(json.data.acks), json) : null)
  const before = (await sync2())?.pendingEvents
  C.faults.mutate = null
  // Replay the captured acks re-signed by k2: the Edge must not advance over them.
  const captured = forgedAcks.flat()
  const reSigned = await Promise.all(captured.map(resign))
  await E.db.instanceConfig.update({ where: { key: 'edge_upstream_cursor' }, data: { value: cursor0 } })
  C.faults.mutate = (path, json) => (path === '/edge-central/edge/events' ? { ...json, data: { acks: reSigned } } : null)
  const f2 = await sync2()
  C.faults.mutate = null
  const f3 = await sync2()
  step('K3. a delegation signed by the retired key is refused (UNKNOWN_KEY, the k3 delegation stays); acks re-signed by the retired key never advance the cursor; with genuine k3 acks it advances',
    f1?.delegationRefusal === 'UNKNOWN_KEY' && f1.delegation?.generation === 2 && before === 0 && captured.length > 0 && f2?.pendingEvents === captured.length && f3?.pendingEvents === 0,
    `refusal=${f1?.delegationRefusal} acks=${captured.length} pendingWithForged=${f2?.pendingEvents} after=${f3?.pendingEvents}`)

  const bundleBefore = f3?.bundleVersion
  C.faults.mutate = (path, json) => (path === '/edge-central/edge/state' ? { ...json, data: { ...json.data, trust: trustV1 } } : null)
  const rb = await sync2()
  C.faults.mutate = null
  const ok2 = await sync2()
  step('K4. a trust rollback to the version before the retirement is refused (TRUST_ROLLBACK): nothing is applied in that cycle, the pinned trust stays at version 2 with k1/k2 retired',
    rb?.lastError === 'TRUST_ROLLBACK' && rb.trust.version === 2 && rb.trust.keys.join() === k3.kid && rb.bundleVersion === bundleBefore && ok2?.lastError === null,
    `${rb?.lastError} v=${rb?.trust?.version} keys=${rb?.trust?.keys} then=${ok2?.lastError}`)

  // ================= E. real delegation expiry =================
  await C.central.service.issueDelegation(await db.edgeInstallation.findUnique({ where: { id: inst } }))
  const e0 = await sync2()
  const saleE1 = term.sale([line('1')])
  const pE1 = await push([saleE1])
  C.faults.offline = true
  const waitMs = e0.delegation.notAfter - Date.now() + 1500
  await sleep(Math.max(0, waitMs))
  const ordersBefore = await E.db.posOrder.count({ where: { companyId: A } })
  const saleE2 = term.sale([line('1')])
  const pE2 = await push([saleE2])
  const closeOp = term.close()
  const pClose = await push([closeOp])
  const e1 = await (async () => (await edgeCall(`${edge.url}/edge/sync`, { ca: edgeCa, headers: authz })).body?.data)()
  step('E1. before expiry the Edge confirms; after the delegation really expires (time passes, central unreachable) a new sale and the cash close are refused (409) with no effect; confirmed sales are kept',
    ackOf(pE1, saleE1)?.state === 'APPLIED' && pE2.status === 409 && pClose.status === 409 && e1?.delegation === null && (await E.db.posOrder.count({ where: { companyId: A } })) === ordersBefore,
    `E1=${ackOf(pE1, saleE1)?.state} E2=${pE2.status}/${pE2.code} close=${pClose.status} delegation=${JSON.stringify(e1?.delegation)} waited=${waitMs}ms`)
  C.faults.offline = false
  const e2 = await sync2()
  const pE2b = await push([saleE2]), pClose2 = await push([closeOp])
  await sync2()
  step('E2. an authorized renewal from the central restores the capabilities: the SAME pending sale and close are confirmed once',
    e2?.delegation && e2.delegation.notAfter > Date.now() && ackOf(pE2b, saleE2)?.state === 'APPLIED' && ackOf(pClose2, closeOp)?.state === 'APPLIED' && (await db.posOrder.count({ where: { id: saleE2.payload.saleId } })) === 1,
    `notAfter=${e2?.delegation?.notAfter} E2=${ackOf(pE2b, saleE2)?.state} close=${ackOf(pClose2, closeOp)?.state}/${ackOf(pClose2, closeOp)?.reasonCode}`)
  console.log(`METRICS ${JSON.stringify({ delegationTtlMs: TTL_MS, centralRequests: C.faults.requests.length })}`)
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

