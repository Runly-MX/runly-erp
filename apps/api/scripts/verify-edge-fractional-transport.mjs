#!/usr/bin/env node
// F05-C0 CP3-C0: real concurrency over exact Edge delegations. One REAL central (disposable PostgreSQL, HTTPS edge-central routers) and
// two REAL hybrid Edges (own PostgreSQL + process each). Concurrent operations are issued with Promise.all, never serialized by the script.
// Oracle: Prisma.Decimal sums of what the acks and rows say really happened, never a hand-written expected order.
//   node apps/api/scripts/verify-edge-fractional-concurrency.mjs     -> RESULT: PASS|FAIL
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { Prisma } from '@prisma/client'
import { startRealBackend } from './offline-real-backend.mjs'
import { startEdgeProcess, runEdgeCli } from './verify-edge-service.mjs'
import { edgeCall, adminLogin, provisionDevice, devicePost } from './edge-device-client.mjs'
import { startCentral } from './verify-edge-central.mjs'
import { createTerminal } from '../src/routes/pos/__fixtures__/offline-terminal.js'
import { edgeFaultProxy } from './edge-fault-proxy.mjs'

const D = Prisma.Decimal
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
let failed = false
const step = (name, ok, detail = '') => { if (ok !== true) failed = true; console.log(`${ok === true ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 420)}` : ''}`) }
const linkCli = (args) => new Promise((res, rej) => execFile(process.execPath, [join(root, 'apps/api/scripts/edge.mjs'), 'link', ...args], { cwd: join(root, 'apps/api'), encoding: 'utf8' },
  (err, stdout, stderr) => { const out = (stdout || stderr || '').trim().split('\n').pop(); try { res(JSON.parse(out)) } catch { rej(err ?? new Error(out)) } }))
const projection = () => readFileSync(join(root, 'prisma/migrations/20261101180000_commerce_catalog_stock/migration.sql'), 'utf8').match(/CREATE FUNCTION commerce_balance_projection\(\)[\s\S]*?END \$\$;\s*CREATE TRIGGER commerce_balance_projection[^\n]*/)[0]

const work = mkdtempSync(join(tmpdir(), 'runly-cp3d-transport-'))
const caFile = join(work, 'central-ca.pem')
let B, C, E, edge, proxy
try {
  B = await startRealBackend({ products: 4 }); B.sql(projection())
  const A = B.company.id, db = B.db
  await db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const Pk = await db.catalogProduct.create({ data: { id: await B.uuid(), companyId: A, name: 'Frijol', slug: `frijol-${Date.now()}`, price: '89.90', currency: 'MXN', barcode: String(Math.random()).slice(2, 14), trackStock: true, stock: '25.000', productType: 'SIMPLE', quantityUnit: 'KG', quantityMin: '0.050', quantityStep: '0.010' } })
  await db.catalogStockBalance.create({ data: { companyId: A, productId: Pk.id, outletId: B.outletA, scope: 'OUTLET', quantity: '25.000' } })
  const T1 = await B.uuid(); await db.posTerminal.create({ data: { id: T1, companyId: A, outletId: B.outletA, name: 'Caja 1' } })
  C = await startCentral(B); writeFileSync(caFile, C.caPem)
  const bal = async (dbx) => new D((await dbx.catalogStockBalance.findFirst({ where: { productId: Pk.id, outletId: B.outletA } }))?.quantity ?? 0)
  const deleg = () => db.edgeStockDelegation.findFirst({ where: { productId: Pk.id } })
  const rq = () => B.uuid()
  E = await startRealBackend({ empty: true }); E.sql(projection())
  const dataDir = join(work, 'edge-data'), custody = join(work, 'custody', 'root.json')
  runEdgeCli(['init', '--data', dataDir, '--custody', custody, '--database', E.databaseUrl, '--company', A, '--outlet', B.outletA, '--name', 'Sucursal Centro', '--mode', 'hybrid'])
  runEdgeCli(['add-admin', '--data', dataDir, '--identifier', 'admin@edge.test', '--profile', B.users.admin], 'contrasena-larga-de-lab\n')
  const reg = await C.call('POST', '/edge-central/admin/edges', { outletId: B.outletA, name: 'Edge Centro' })
  const link = await linkCli(['--data', dataDir, '--database', E.databaseUrl, '--url', C.url, '--ca', caFile, '--code', reg.body.data.linkCode])
  const inst = reg.body.data.installationId
  edge = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, env: { EDGE_SYNC_INTERVAL_MS: '3600000' } })
  const port = Number(new URL(edge.url).port), url = edge.url
  const edgeCa = JSON.parse(readFileSync(join(dataDir, 'edge.json'), 'utf8')).caCertPem
  let token = await adminLogin(url, edgeCa, 'admin@edge.test', 'contrasena-larga-de-lab'), authz = { authorization: `Bearer ${token}`, 'x-runly-company-id': A }
  const sync = async () => (await edgeCall(`${url}/edge/sync/run`, { method: 'POST', ca: edgeCa, headers: authz })).body?.data
  await sync(); await C.call('POST', `/edge-central/admin/edges/${inst}/approve`, { caFingerprint: link.fingerprint }); await sync()
  const as = await C.call('POST', `/edge-central/admin/edges/${inst}/stock`, { productId: Pk.id, quantity: '10.000', requestId: await rq() })
  await C.call('POST', `/edge-central/admin/edges/${inst}/folios`, { terminalId: T1, code: 'EA', size: 50, requestId: await rq() })
  await sync()
  const edgeId = (await edgeCall(`${url}/edge/identity`, { ca: edgeCa })).body.data.edgeId
  // The lab proxy sits between the register and the Edge (same CA, loopback only); the register talks to it, never to the Edge directly.
  proxy = await edgeFaultProxy({ targetUrl: url, caCertPem: edgeCa, caKeyPem: readFileSync(join(dataDir, 'secrets', 'ca.key'), 'utf8'), edgeId })
  const d = await provisionDevice({ url, ca: edgeCa, token, companyId: A, outletId: B.outletA, terminalId: T1, users: [{ userId: B.users.cashier }, { userId: B.users.supervisor }], label: 'Caja 1' })
  proxy.fault.deviceId = d.deviceId
  const l = await devicePost({ url, ca: edgeCa, path: '/offline-devices/sync/folio-lease', device: d, instanceId: edgeId, body: { requestId: await rq(), size: 50 } })
  const row = await E.db.offlineDevice.findUnique({ where: { id: d.deviceId } })
  const term = createTerminal({ device: { id: d.deviceId, grantSerial: row?.grantSerial }, privateKey: d.key.privateKey, companyId: A, outletId: B.outletA, terminalId: T1, operatorId: B.users.cashier, series: { seriesId: l.body?.series?.seriesId, code: l.body?.series?.code }, lease: l.body?.lease })
  // Every push of the register goes through the lossy proxy; a network failure is a thrown error or a non-200, never a verdict.
  const push = async (ops) => { const r = await devicePost({ url: proxy.url, ca: edgeCa, path: '/offline-devices/sync/commerce', device: d, instanceId: edgeId, body: { ops } }).catch((e) => ({ status: 0, body: null, err: e?.code ?? e?.message })); return { status: r.status, acks: r.body?.acks ?? [], err: r.err } }
  const ackOf = (r, op) => r.acks.find((a) => a.opId === op.opId)
  const line = (q) => ({ productId: Pk.id, quantity: q, unitPrice: '89.90', taxRate: '16', included: true, sku: Pk.name, name: Pk.name })
  const mk = (q) => term.sale([line(q)], { exact: true, tendered: '1000.00' })
  const eCount = async (id) => ({ orders: await E.db.posOrder.count({ where: { id } }), pay: await E.db.posPayment.count({ where: { orderId: id } }), rec: await E.db.posReceipt.count({ where: { orderId: id } }), mv: await E.db.catalogStockMovement.count({ where: { productId: Pk.id, sourceId: id, sourceType: 'POS_SALE' } }) })
  const folioOf = async (dbx, id) => (await dbx.posReceipt.findFirst({ where: { orderId: id } }))?.folioText
  const restartEdge = async () => { await edge.stop(); edge = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, port, env: { EDGE_SYNC_INTERVAL_MS: '3600000' } }); token = await adminLogin(url, edgeCa, 'admin@edge.test', 'contrasena-larga-de-lab'); authz = { authorization: `Bearer ${token}`, 'x-runly-company-id': A } }
  const open = term.open('500.00'); const po = await push([open])
  step('X0. real central + real hybrid Edge + lab proxy; 10.000 kg delegated; the register opens its session through the proxy', as.status === 200 && ackOf(po, open)?.state === 'APPLIED', `${as.status} ${ackOf(po, open)?.state}`)

  // ---- X1: POS -> Edge cut BEFORE the commit ----
  const opA = mk('0.850'); proxy.fault.refuseSale = 1
  const cut = await push([opA]); const none = await eCount(opA.payload.saleId)
  const a2 = await push([opA]); const afterA = await eCount(opA.payload.saleId), folioA = await folioOf(E.db, opA.payload.saleId)
  step('X1. POS -> Edge cut BEFORE the commit (the proxy drops the request): a network error, nothing at the Edge, Edge ledger 10.000; the register re-sends the same operation: APPLIED once (76.42)',
    cut.status !== 200 && proxy.fault.saleRefused.length === 1 && none.orders === 0 && none.mv === 0 && ackOf(a2, opA)?.state === 'APPLIED' && afterA.orders === 1 && afterA.pay === 1 && afterA.rec === 1 && afterA.mv === 1 && (await bal(E.db)).eq('9.15') && !!folioA,
    `cut=${cut.status}/${cut.err} ${JSON.stringify(none)} ack=${ackOf(a2, opA)?.state} ${JSON.stringify(afterA)} edge=${await bal(E.db)}`)

  // ---- X2: commit confirmed, reply lost on the way back ----
  const opB = mk('0.600'); proxy.fault.dropSaleReply = 1
  const lost = await push([opB]); const held = await eCount(opB.payload.saleId), mid = await bal(E.db), folioB = await folioOf(E.db, opB.payload.saleId)
  const b2 = await push([opB]); const afterB = await eCount(opB.payload.saleId)
  step('X2. Edge COMMITTED the sale and the reply is lost (commit confirmed, answer unknown): the Edge already holds the order and its 0.600 kg (9.150 -> 8.550); the same operation re-sent is answered with the same sale (same folio), no second order, payment, receipt or outflow; no authority was released',
    lost.status !== 200 && proxy.fault.saleDropped.length === 1 && held.orders === 1 && mid.eq('8.55') && ['APPLIED', 'DUPLICATE'].includes(ackOf(b2, opB)?.state) && ackOf(b2, opB)?.centralRef === `order:${opB.payload.saleId}` && afterB.orders === 1 && afterB.pay === 1 && afterB.rec === 1 && afterB.mv === 1 && (await bal(E.db)).eq('8.55') && (await folioOf(E.db, opB.payload.saleId)) === folioB,
    `lost=${lost.status} held=${JSON.stringify(held)} mid=${mid} ack=${ackOf(b2, opB)?.state} ${JSON.stringify(afterB)}`)

  // ---- X3: Edge <-> central interrupted: a third sale is made while the central is unreachable ----
  C.faults.offline = true
  const opC = mk('0.300'); const c1 = await push([opC]); const s1 = await sync()
  const dC = await deleg()
  step('X3. Edge <-> central interrupted: the Edge sells 0.300 kg (APPLIED, Edge 8.250), its sync reports the central unreachable and the three sales stay pending; the central has consumed nothing (delegation consumed 0.000, total 25.000)',
    ackOf(c1, opC)?.state === 'APPLIED' && (await bal(E.db)).eq('8.25') && !!s1?.lastError && new D(dC.consumed).eq('0') && (await bal(db)).eq('25'), `${ackOf(c1, opC)?.state} edge=${await bal(E.db)} err=${s1?.lastError} consumed=${dC.consumed} central=${await bal(db)}`)

  // ---- X4: central back; the central COMMITS the batch and its acknowledgement is lost ----
  C.faults.offline = false; C.faults.dropEventsReply = 1
  const s2 = await sync(); const orders1 = await db.posOrder.count({ where: { companyId: A } }), dm = await deleg()
  const s3 = await sync(), s4 = await sync()
  const d2 = await deleg(), orders2 = await db.posOrder.count({ where: { companyId: A } }), mvc = await db.catalogStockMovement.findMany({ where: { productId: Pk.id, sourceType: 'POS_SALE' } })
  const cOrderA = await db.posOrder.findUnique({ where: { id: opA.payload.saleId }, include: { receipts: true } })
  step('X4. the central COMMITS the consolidation and its acknowledgement is lost: the Edge sees an error but the central already holds 3 orders and consumed 1.750; re-syncing finishes without a second discount: still 3 orders and 3 outflows (-1.750), delegation held 8.250, central 23.250; the folio of a sale is the same at the Edge and at the central',
    !!s2?.lastError && orders1 === 3 && new D(dm.consumed).eq('1.75') && s3?.lastError === null && s4?.lastError === null && orders2 === 3 && new D(d2.consumed).eq('1.75') && mvc.length === 3 && mvc.reduce((a, m) => a.plus(m.quantityDelta), new D(0)).eq('-1.75')
      && (await bal(db)).eq('23.25') && new D(d2.assigned).minus(d2.consumed).minus(d2.released).plus(d2.returned).eq('8.25') && cOrderA?.receipts?.[0]?.folioText === folioA,
    `err=${s2?.lastError} orders=${orders1}/${orders2} consumed=${dm.consumed}/${d2.consumed} mv=${mvc.length} central=${await bal(db)} folio=${cOrderA?.receipts?.[0]?.folioText}/${folioA}`)

  // ---- X5: reply lost + Edge restart + simultaneous retries + simultaneous syncs ----
  const opD = mk('0.400'); proxy.fault.dropSaleReply = 1
  await push([opD]); await restartEdge()
  const [r1, r2, r3, sa, sb] = await Promise.all([push([opD]), push([opD]), push([opD]), sync(), sync()])
  const s5 = await sync(), s6 = await sync()
  const afterD = await eCount(opD.payload.saleId), d3 = await deleg(), orders3 = await db.posOrder.count({ where: { companyId: A } })
  const states = [r1, r2, r3].map((r) => ackOf(r, opD)?.state)
  step('X5. reply lost, the Edge RESTARTS, and the register retries three times at once while two syncs run at once: every answer is the same sale (APPLIED/DUPLICATE), one order, payment, receipt and outflow at the Edge and, after consolidation, ONE more central order; delegation consumed 2.150, held 7.850; Edge 7.850; central 22.850',
    states.every((x) => ['APPLIED', 'DUPLICATE'].includes(x)) && afterD.orders === 1 && afterD.pay === 1 && afterD.rec === 1 && afterD.mv === 1 && s5?.lastError === null && s6?.lastError === null && orders3 === 4 && new D(d3.consumed).eq('2.15')
      && new D(d3.assigned).minus(d3.consumed).minus(d3.released).plus(d3.returned).eq('7.85') && (await bal(E.db)).eq('7.85') && (await bal(db)).eq('22.85'), `${states} ${JSON.stringify(afterD)} orders=${orders3} consumed=${d3.consumed} edge=${await bal(E.db)} central=${await bal(db)} errs=${sa?.lastError}/${sb?.lastError}`)

  // ---- X6: independent oracle over the three levels ----
  const sold = ['0.850', '0.600', '0.300', '0.400'].reduce((a, q) => a.plus(q), new D(0))
  const money = (q) => new D(q).mul('89.90').toDecimalPlaces(2, D.ROUND_HALF_UP)
  const cOrders = await db.posOrder.findMany({ where: { companyId: A, lines: { some: { productId: Pk.id } } }, include: { payments: true, receipts: true } })
  step('X6. oracle: 25.000 - 2.150 sold = 22.850 at the central; four central orders totalling the independent sum (76.42 + 53.94 + 26.97 + 35.96), one payment and one receipt each, four distinct folios, Edge ledger + delegation consumed agree',
    sold.eq('2.15') && (await bal(db)).eq(new D(25).minus(sold)) && cOrders.length === 4 && cOrders.every((o) => o.payments.length === 1 && o.receipts.length === 1) && new Set(cOrders.map((o) => o.receipts[0].folioText)).size === 4
      && cOrders.reduce((a, o) => a.plus(o.totalAmount.toString()), new D(0)).eq(['0.850', '0.600', '0.300', '0.400'].reduce((a, q) => a.plus(money(q)), new D(0))), `sold=${sold} central=${await bal(db)} orders=${cOrders.length} total=${cOrders.reduce((a, o) => a.plus(o.totalAmount.toString()), new D(0))}`)
} catch (e) { failed = true; console.log('LAB ERROR', e?.stack ?? e) } finally {
  await proxy?.stop?.().catch(() => {}); C?.close?.(); await edge?.stop?.().catch(() => {}); await E?.stop?.().catch(() => {}); await B?.stop?.().catch(() => {}); rmSync(work, { recursive: true, force: true })
}
console.log(`RESULT: ${failed ? 'FAIL' : 'PASS'}`)
process.exit(failed ? 1 : 0)
