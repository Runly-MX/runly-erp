#!/usr/bin/env node
// F05-C0 final: fractional REFUND results of unknown outcome over the real lab transport (loss proxy between register and Edge, lossy central acks, Edge restart). One REAL central and
// one REAL hybrid Edge. Concurrent operations are issued with Promise.all, never serialized by the script.
// Oracle: Prisma.Decimal sums of what the acks and rows say really happened, never a hand-written expected order.
//   node apps/api/scripts/verify-edge-fractional-refund-transport.mjs     -> RESULT: PASS|FAIL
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

const work = mkdtempSync(join(tmpdir(), 'runly-final-refund-transport-'))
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

  // ---- the sale to be refunded, consolidated at the central ----
  const saleOp = term.sale([line('0.850')], { exact: true, tendered: '1000.00' })
  const ps = await push([saleOp]); const sy0 = await sync()
  const saleId = saleOp.payload.saleId
  const alloc = (c) => (7642n * BigInt(c) * 2n + 850n) / (2n * 850n) // independent cumulative half-up share of 76.42 over 0.850 kg
  const money2 = (c) => `${c / 100n}.${String(c % 100n).padStart(2, '0')}`
  const refund = (qty, before) => term.refund(saleOp, [{ line: 0, qty, unit: 'KG' }], { approver: B.users.supervisor, exact: true, ...(before ? { returnedBefore: { [saleOp.payload.lines[0].lineId]: before } } : {}) })
  const rCount = async (dbx) => ({ refunds: await dbx.posRefund.count({ where: { orderId: saleId } }), out: await dbx.posCashMovement.count({ where: { kind: 'REFUND_OUT' } }), restock: await dbx.catalogStockMovement.count({ where: { productId: Pk.id, sourceType: 'POS_REFUND' } }) })
  const held = (dg) => new D(dg.assigned).minus(dg.consumed).minus(dg.released).plus(dg.returned)
  step('Y0. the 0.850 kg sale is APPLIED at the Edge and consolidated at the central: Edge 9.150, central 24.150, delegation held 9.150, no refunds yet', ackOf(ps, saleOp)?.state === 'APPLIED' && sy0?.lastError === null && (await bal(E.db)).eq('9.15') && (await bal(db)).eq('24.15') && held(await deleg()).eq('9.15') && (await rCount(db)).refunds === 0, `${ackOf(ps, saleOp)?.state} edge=${await bal(E.db)} central=${await bal(db)}`)

  // ---- Y1: POS -> Edge cut BEFORE the refund commit ----
  const rA = refund('0.300'); proxy.fault.refuseRefund = 1
  const cut = await push([rA]); const none = await rCount(E.db), edgeNone = await bal(E.db)
  const a2 = await push([rA]); const afterA = await rCount(E.db), folioRA = (await E.db.posRefund.findFirst({ where: { id: rA.payload.refundId } }))?.folioText
  step('Y1. POS -> Edge cut BEFORE the commit of a 0.300 kg refund: network error, nothing at the Edge (0 refunds, 0 cash out, ledger 9.150); the same operation re-sent is APPLIED once ($26.97, ledger 9.450)',
    cut.status !== 200 && proxy.fault.refused.length === 1 && none.refunds === 0 && none.out === 0 && edgeNone.eq('9.15') && ackOf(a2, rA)?.state === 'APPLIED' && rA.payload.totals.totalAmount === money2(alloc(300)) && afterA.refunds === 1 && afterA.out === 1 && afterA.restock === 1 && (await bal(E.db)).eq('9.45') && !!folioRA,
    `cut=${cut.status}/${cut.err} ${JSON.stringify(none)} ack=${ackOf(a2, rA)?.state}/${ackOf(a2, rA)?.reasonCode} ${JSON.stringify(afterA)} edge=${await bal(E.db)}`)

  // ---- Y2: the Edge COMMITTED a refund and the reply is lost; a competing refund must not take the committed quantity ----
  const rB = refund('0.200'); proxy.fault.dropNextRefund = 1
  const lost = await push([rB]); const heldB = await rCount(E.db), midB = await bal(E.db)
  const rC = refund('0.400', '0.300') // built by a register that did not know about rB: 0.400 + 0.500 already refunded > 0.850
  const cc = await push([rC]); const afterC = await rCount(E.db)
  const b2 = await push([rB]); const afterB = await rCount(E.db)
  step('Y2. the Edge COMMITTED a 0.200 kg refund and the reply is lost: it already holds the refund and 0.200 kg (9.450 -> 9.650); a competing 0.400 kg refund is refused (the committed quantity stays protected) and leaves nothing; re-sending the original is answered with the same refund (same folio), no second refund, cash out or restock',
    lost.status !== 200 && proxy.fault.dropped.length === 1 && heldB.refunds === 2 && midB.eq('9.65') && ackOf(cc, rC)?.state !== 'APPLIED' && /REFUND_EXCEEDS|REFUND_STALE/.test(String(ackOf(cc, rC)?.reasonCode)) && afterC.refunds === 2 && ['APPLIED', 'DUPLICATE'].includes(ackOf(b2, rB)?.state) && afterB.refunds === 2 && afterB.out === 2 && afterB.restock === 2 && (await bal(E.db)).eq('9.65')
      && (await E.db.posRefund.findFirst({ where: { id: rB.payload.refundId } }))?.folioText === rB.payload.folio.text,
    `lost=${lost.status} held=${JSON.stringify(heldB)} mid=${midB} competing=${ackOf(cc, rC)?.state}/${ackOf(cc, rC)?.reasonCode} after=${JSON.stringify(afterB)} ack=${ackOf(b2, rB)?.state}`)

  // ---- Y3: Edge <-> central interrupted ----
  term.session.refunds -= Math.round(Number(rC.payload.totals.totalAmount) * 100); term.session.refundsCount -= 1 // the refused refund never reached the drawer
  C.faults.offline = true
  const rD = refund('0.150', '0.500'); const d1 = await push([rD]); const s1 = await sync(); const dY3 = await deleg()
  step('Y3. Edge <-> central interrupted: the Edge refunds 0.150 kg more (APPLIED, ledger 9.800), its sync reports the central unreachable, three refunds stay pending; the central has none of them (0 refunds) and the delegation `returned` is still 0.000',
    ackOf(d1, rD)?.state === 'APPLIED' && (await bal(E.db)).eq('9.8') && !!s1?.lastError && (await rCount(db)).refunds === 0 && new D(dY3.returned).eq('0') && (await bal(db)).eq('24.15'), `${ackOf(d1, rD)?.state} edge=${await bal(E.db)} err=${s1?.lastError} returned=${dY3.returned} central=${await bal(db)}`)

  // ---- Y4: central back; it COMMITS the batch and its acknowledgement is lost ----
  C.faults.offline = false; C.faults.dropEventsReply = 1
  const s2 = await sync(); const cr1 = await rCount(db), dm = await deleg()
  const s3 = await sync(), s4 = await sync()
  const cr2 = await rCount(db), dY4 = await deleg()
  step('Y4. the central COMMITS the consolidation and its acknowledgement is lost: the Edge sees an error but the central already holds 3 refunds; re-syncing finishes without a second credit: still 3 refunds, 3 cash outs, 3 restocks, delegation returned 0.650 (held 9.800), central 24.800',
    !!s2?.lastError && cr1.refunds === 3 && new D(dm.returned).eq('0.65') && s3?.lastError === null && s4?.lastError === null && cr2.refunds === 3 && cr2.out === 3 && cr2.restock === 3 && new D(dY4.returned).eq('0.65') && held(dY4).eq('9.8') && (await bal(db)).eq('24.8'),
    `err=${s2?.lastError} refunds=${cr1.refunds}/${cr2.refunds} out=${cr2.out} restock=${cr2.restock} returned=${dm.returned}/${dY4.returned} central=${await bal(db)}`)

  // ---- Y5: reply lost + Edge restart + simultaneous retries + simultaneous syncs, exhausting the line ----
  const rE = refund('0.200'); proxy.fault.dropNextRefund = 1
  await push([rE]); await restartEdge()
  const [q1, q2, q3, sa, sb] = await Promise.all([push([rE]), push([rE]), push([rE]), sync(), sync()])
  const s5 = await sync(), s6 = await sync()
  const afterE = await rCount(E.db), dY5 = await deleg(), cr3 = await rCount(db)
  const states = [q1, q2, q3].map((r) => ackOf(r, rE)?.state)
  step('Y5. a final 0.200 kg refund (exhausts the line): reply lost, the Edge RESTARTS, three simultaneous retries and two simultaneous syncs: every answer is the same refund, 4 refunds at the Edge and, after consolidation, 4 at the central (4 cash outs, 4 restocks); delegation returned 0.850, held 10.000; Edge 10.000; central 25.000',
    states.every((x) => ['APPLIED', 'DUPLICATE'].includes(x)) && afterE.refunds === 4 && afterE.out === 4 && afterE.restock === 4 && s5?.lastError === null && s6?.lastError === null && cr3.refunds === 4 && cr3.out === 4 && cr3.restock === 4 && new D(dY5.returned).eq('0.85') && held(dY5).eq('10') && (await bal(E.db)).eq('10') && (await bal(db)).eq('25'),
    `${states} edge=${JSON.stringify(afterE)} central=${JSON.stringify(cr3)} returned=${dY5.returned} edgeLedger=${await bal(E.db)} central=${await bal(db)} errs=${sa?.lastError}/${sb?.lastError}`)

  // ---- Y6: independent oracle ----
  const expected = [[0, 300], [300, 500], [500, 650], [650, 850]].map(([a, b]) => alloc(b) - alloc(a))
  const crs = await db.posRefund.findMany({ where: { orderId: saleId }, orderBy: { createdAt: 'asc' } })
  const order = await db.posOrder.findUnique({ where: { id: saleId }, include: { lines: true } })
  step('Y6. oracle: refunds of $26.97, $17.98, $13.49 and $17.98 add up to exactly $76.42 (cumulative allocation); four distinct refund folios different from the sale folio; the order is REFUNDED with 0.850 kg returned; cash out equals the refunds',
    expected.reduce((a, b) => a + b, 0n) === 7642n && crs.map((r) => BigInt(r.amount.toFixed(2).replace('.', ''))).sort().join() === [...expected].sort().join() && new Set(crs.map((r) => r.folioText)).size === 4 && !crs.some((r) => r.folioText === saleOp.payload.folio.text)
      && order.status === 'REFUNDED' && order.refundedAmount.toFixed(2) === '76.42' && new D(order.lines[0].returnedQuantity.toString()).eq('0.85'), `${expected.map(money2)} central=${crs.map((r) => r.amount)} ${order.status} ${order.refundedAmount}`)
} catch (e) { failed = true; console.log('LAB ERROR', e?.stack ?? e) } finally {
  await proxy?.stop?.().catch(() => {}); C?.close?.(); await edge?.stop?.().catch(() => {}); await E?.stop?.().catch(() => {}); await B?.stop?.().catch(() => {}); rmSync(work, { recursive: true, force: true })
}
console.log(`RESULT: ${failed ? 'FAIL' : 'PASS'}`)
process.exit(failed ? 1 : 0)
