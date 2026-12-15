#!/usr/bin/env node
// F05-C0 CP3-B: exact (decimal) Edge delegations between a REAL central instance and a REAL hybrid Edge. Two disposable PostgreSQL
// databases, the central edge-central routers behind HTTPS, the real Edge process and synthetic registers (the Windows registers:
// edge-hybrid-lab.mjs). Oracle: Prisma.Decimal, never Number.
//   node apps/api/scripts/verify-edge-fractional-hybrid.mjs     -> RESULT: PASS|FAIL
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

const D = Prisma.Decimal
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
let failed = false
const step = (name, ok, detail = '') => { if (ok !== true) failed = true; console.log(`${ok === true ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 360)}` : ''}`) }
const linkCli = (args) => new Promise((res, rej) => execFile(process.execPath, [join(root, 'apps/api/scripts/edge.mjs'), 'link', ...args], { cwd: join(root, 'apps/api'), encoding: 'utf8' },
  (err, stdout, stderr) => { const out = (stdout || stderr || '').trim().split('\n').pop(); try { res(JSON.parse(out)) } catch { rej(err ?? new Error(out)) } }))
const projection = () => readFileSync(join(root, 'prisma/migrations/20261101180000_commerce_catalog_stock/migration.sql'), 'utf8').match(/CREATE FUNCTION commerce_balance_projection\(\)[\s\S]*?END \$\$;\s*CREATE TRIGGER commerce_balance_projection[^\n]*/)[0]

const work = mkdtempSync(join(tmpdir(), 'runly-cp3b-'))
const dataDir = join(work, 'edge-data'), custody = join(work, 'custody', 'root.json'), caFile = join(work, 'central-ca.pem')
let B, E, C, edge
try {
  B = await startRealBackend({ products: 4 }); E = await startRealBackend({ empty: true })
  B.sql(projection()); E.sql(projection())
  const A = B.company.id, db = B.db
  await db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const product = async (name, qty, unit = 'KG', price = '89.90') => {
    const p = await db.catalogProduct.create({ data: { id: await B.uuid(), companyId: A, name, slug: `${name}-${Date.now()}`, price, currency: 'MXN', barcode: String(Math.random()).slice(2, 14), trackStock: true, stock: qty, productType: 'SIMPLE',
      quantityUnit: unit, quantityMin: unit === 'PIECE' ? '1.000' : '0.050', quantityStep: unit === 'PIECE' ? '1.000' : '0.010' } })
    await db.catalogStockBalance.create({ data: { companyId: A, productId: p.id, outletId: B.outletA, scope: 'OUTLET', quantity: qty } })
    return p
  }
  const Pkg = await product('Frijol', '25.000'), Ppc = await product('Pieza', '20.000', 'PIECE', '100.00')
  const [T1, T2] = [await B.uuid(), await B.uuid()]
  for (const [id, n] of [[T1, 'Caja 1'], [T2, 'Caja 2']]) await db.posTerminal.create({ data: { id, companyId: A, outletId: B.outletA, name: n } })
  C = await startCentral(B); writeFileSync(caFile, C.caPem)
  const bal = async (dbx, p) => new D((await dbx.catalogStockBalance.findFirst({ where: { productId: p.id, outletId: B.outletA } }))?.quantity ?? 0)
  const deleg = (p) => db.edgeStockDelegation.findFirst({ where: { productId: p.id } })

  runEdgeCli(['init', '--data', dataDir, '--custody', custody, '--database', E.databaseUrl, '--company', A, '--outlet', B.outletA, '--name', 'Sucursal Centro', '--mode', 'hybrid'])
  runEdgeCli(['add-admin', '--data', dataDir, '--identifier', 'admin@edge.test', '--profile', B.users.admin], 'contrasena-larga-de-lab\n')
  const reg = await C.call('POST', '/edge-central/admin/edges', { outletId: B.outletA, name: 'Edge Centro' })
  const link = await linkCli(['--data', dataDir, '--database', E.databaseUrl, '--url', C.url, '--ca', caFile, '--code', reg.body.data.linkCode])
  const inst = reg.body.data.installationId
  edge = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, env: { EDGE_SYNC_INTERVAL_MS: '3600000' } })
  const edgeCa = JSON.parse(readFileSync(join(dataDir, 'edge.json'), 'utf8')).caCertPem, url = edge.url
  const token = await adminLogin(url, edgeCa, 'admin@edge.test', 'contrasena-larga-de-lab'), authz = { authorization: `Bearer ${token}`, 'x-runly-company-id': A }
  const sync = async () => (await edgeCall(`${url}/edge/sync/run`, { method: 'POST', ca: edgeCa, headers: authz })).body?.data
  await sync(); await C.call('POST', `/edge-central/admin/edges/${inst}/approve`, { caFingerprint: link.fingerprint }); const s1 = await sync()
  step('B0. hybrid Edge linked and approved by the central', s1?.linkState === 'ACTIVE', s1?.linkState)

  // ---- delegation: 25.000 kg at the central, 10.000 delegated ----
  const rq = () => B.uuid()
  const asReq = await rq()
  const as1 = await C.call('POST', `/edge-central/admin/edges/${inst}/stock`, { productId: Pkg.id, quantity: '10.000', requestId: asReq })
  const as1b = await C.call('POST', `/edge-central/admin/edges/${inst}/stock`, { productId: Pkg.id, quantity: '10.000', requestId: asReq })
  const tooMuch = await C.call('POST', `/edge-central/admin/edges/${inst}/stock`, { productId: Pkg.id, quantity: '15.001', requestId: await rq() })
  const fracPiece = await C.call('POST', `/edge-central/admin/edges/${inst}/stock`, { productId: Ppc.id, quantity: '0.500', requestId: await rq() })
  const fourDec = await C.call('POST', `/edge-central/admin/edges/${inst}/stock`, { productId: Pkg.id, quantity: '0.0005', requestId: await rq() })
  const pc = await C.call('POST', `/edge-central/admin/edges/${inst}/stock`, { productId: Ppc.id, quantity: 5, requestId: await rq() })
  const f1 = await C.call('POST', `/edge-central/admin/edges/${inst}/folios`, { terminalId: T1, code: 'EA', size: 50, requestId: await rq() })
  const f2 = await C.call('POST', `/edge-central/admin/edges/${inst}/folios`, { terminalId: T2, code: 'EB', size: 50, requestId: await rq() })
  const s2 = await sync()
  const d0 = await deleg(Pkg)
  step('B1. 25.000 kg at the central, 10.000 delegated (idempotent by request): central free 15.000, one delegation row of 10.000, the Edge ledger receives exactly 10.000; more than the free stock, a fraction of a piece and a 4th decimal are refused; whole pieces still delegate',
    as1.status === 200 && as1b.body?.data?.replayed === true && tooMuch.status === 409 && tooMuch.body?.code === 'INSUFFICIENT_STOCK' && fracPiece.status === 400 && fourDec.status === 400 && pc.status === 200
      && new D(d0.assigned).eq('10') && (await bal(E.db, Pkg)).eq('10') && (await bal(db, Pkg)).eq('25') && (await bal(E.db, Ppc)).eq('5'), `${as1.status} ${as1b.body?.data?.replayed} ${tooMuch.status} ${fracPiece.status} ${fourDec.status} ${pc.status} edge=${await bal(E.db, Pkg)} err=${s2?.lastError}`)

  // ---- compatibility: an Edge that never declared exact-v1 does not see the fractional concession ----
  const inRow = await db.edgeInstallation.findFirst({ where: { edgeId: undefined, id: inst } }).catch(() => null) ?? await db.edgeInstallation.findFirst({ where: { companyId: A } })
  const st = (exact) => C.central.service.state(inRow, { exact })
  const [stExact, stOld] = [await st(true), await st(false)]
  const kgNew = stExact.stock.find((x) => x.productId === Pkg.id), kgOld = stOld.stock.find((x) => x.productId === Pkg.id), pcOld = stOld.stock.find((x) => x.productId === Ppc.id)
  step('B2. compatibility: an exact-v1 Edge gets scale-3 strings; an Edge without the contract gets whole numbers and NO measured delegation (never pieces by mistake); its piece delegation is unchanged',
    kgNew?.assigned === '10.000' && stExact.quantityContract === 'exact-v1' && kgOld === undefined && pcOld?.assigned === 5 && typeof pcOld.assigned === 'number', JSON.stringify([kgNew, kgOld, pcOld]))

  // ---- registers + the 0.850 kg sale with the central disconnected ----
  const edgeId = (await edgeCall(`${url}/edge/identity`, { ca: edgeCa })).body.data.edgeId
  const users = [{ userId: B.users.cashier }, { userId: B.users.supervisor }]
  const register = async (terminalId, label) => {
    const d = await provisionDevice({ url, ca: edgeCa, token, companyId: A, outletId: B.outletA, terminalId, users, label })
    const l = await devicePost({ url, ca: edgeCa, path: '/offline-devices/sync/folio-lease', device: d, instanceId: edgeId, body: { requestId: await rq(), size: 20 } })
    const row = await E.db.offlineDevice.findUnique({ where: { id: d.deviceId } })
    return { d, term: createTerminal({ device: { id: d.deviceId, grantSerial: row?.grantSerial }, privateKey: d.key.privateKey, companyId: A, outletId: B.outletA, terminalId, operatorId: B.users.cashier, series: { seriesId: l.body?.series?.seriesId, code: l.body?.series?.code }, lease: l.body?.lease }) }
  }
  const R1 = await register(T1, 'Caja 1'), R2 = await register(T2, 'Caja 2')
  const line = (p, quantity, unitPrice = '89.90') => ({ productId: p.id, quantity, unitPrice, taxRate: '16', included: true, sku: p.name, name: p.name })
  const push = async (R, ops) => { const r = await devicePost({ url, ca: edgeCa, path: '/offline-devices/sync/commerce', device: R.d, instanceId: edgeId, body: { ops } }); return { status: r.status, acks: r.body?.acks ?? [] } }
  const ack = (r, op) => r.acks.find((a) => a.opId === op.opId)
  C.faults.offline = true
  const o1 = R1.term.open('500.00'), sale = R1.term.sale([line(Pkg, '0.850')], { exact: true, tendered: '100.00' })
  const p1 = await push(R1, [o1, sale])
  const o2 = R2.term.open('100.00'), old = R2.term.sale([line(Pkg, '0.100')], { exact: false }), po = await push(R2, [o2, old])
  step('B3. the central DISCONNECTED: the register sells 0.850 kg under the exact delegation (APPLIED, Edge ledger 10.000 -> 9.150, line 0.850 x 89.90 = 76.42); a register without exact-v1 is refused; the central is untouched',
    ack(p1, sale)?.state === 'APPLIED' && (await bal(E.db, Pkg)).eq('9.15') && ack(po, old)?.state === 'RECONCILE' && (await bal(db, Pkg)).eq('25') && new D((await E.db.posOrder.findFirst({ where: { id: sale.payload.saleId } })).totalAmount.toString()).eq('76.42'),
    `${ack(p1, sale)?.state} edge=${await bal(E.db, Pkg)} old=${ack(po, old)?.state}/${ack(po, old)?.reasonCode}`)

  // ---- reconnect: consolidation exactly once ----
  C.faults.offline = false
  const s3 = await sync()
  const order = await db.posOrder.findUnique({ where: { id: sale.payload.saleId }, include: { payments: true, receipts: true } })
  const d1 = await deleg(Pkg)
  const mv = await db.catalogStockMovement.findMany({ where: { productId: Pkg.id, sourceType: 'POS_SALE' } })
  step('B4. consolidation (central back): ONE order of 76.42, one payment, one folio; the delegation consumes 0.850 (held 9.150); central balance 25.000 -> 24.150 (existencia comercial total) with free central stock 15.000 unchanged; one ledger outflow',
    s3?.lastError === null && order?.status === 'PAID' && new D(order.totalAmount.toString()).eq('76.42') && order.payments.length === 1 && order.receipts.length === 1 && new D(d1.consumed).eq('0.85')
      && (await bal(db, Pkg)).eq('24.15') && new D(d1.assigned).minus(d1.consumed).minus(d1.released).plus(d1.returned).eq('9.15') && mv.length === 1 && new D(mv[0].quantityDelta.toString()).eq('-0.85'), `${s3?.lastError} consumed=${d1?.consumed} central=${await bal(db, Pkg)} mv=${mv.length}`)
  const free = (await bal(db, Pkg)).minus(new D(d1.assigned).minus(d1.consumed).minus(d1.released).plus(d1.returned))
  step('B5. free central stock after the sale = 24.150 - 9.150 held by the Edge = 15.000: a central/online sale can only use that part', free.eq('15'), free.toString())

  // ---- idempotence: resends and acks again do not discount again (the CP2-D double count, revalidated) ----
  const s4 = await sync(), s5 = await sync()
  const d2 = await deleg(Pkg), orders = await db.posOrder.count({ where: { companyId: A } })
  step('B6. repeated syncs and a full resend change nothing: consumed still 0.850, one order, central 24.150, Edge 9.150 (no second discount of inventory or delegation)',
    s4?.lastError === null && s5?.lastError === null && new D(d2.consumed).eq('0.85') && orders === 1 && (await bal(db, Pkg)).eq('24.15') && (await bal(E.db, Pkg)).eq('9.15'), `${d2.consumed} orders=${orders}`)

  // ---- release a part of what is left ----
  const rel = await C.call('POST', `/edge-central/admin/stock/${d2.id}/release`, { quantity: '2.500', requestId: await rq() })
  const tooRel = await C.call('POST', `/edge-central/admin/stock/${d2.id}/release`, { quantity: '9.000', requestId: await rq() })
  const s6 = await sync(), s7 = await sync()
  const d3 = await deleg(Pkg), rels = await E.db.edgeStockRelease.findMany({ where: {} })
  const held3 = new D(d3.assigned).minus(d3.consumed).minus(d3.released).plus(d3.returned)
  step('B7. the central asks 2.500 kg back (more than held is refused): the Edge removes them from its ledger once and reports it (signed ack); released 2.500, held 6.650, Edge 6.650, central total unchanged 24.150, free central 17.500',
    rel.status === 200 && tooRel.status === 400 && s6?.lastError === null && s7?.lastError === null && new D(d3.released).eq('2.5') && new D(d3.releaseRequested).eq('0') && held3.eq('6.65') && (await bal(E.db, Pkg)).eq('6.65')
      && (await bal(db, Pkg)).eq('24.15') && rels.length === 1 && rels[0].state === 'ACKED' && new D(rels[0].quantity).eq('2.5'), `${rel.status} ${tooRel.status} held=${held3} edge=${await bal(E.db, Pkg)} rel=${rels.map((r) => `${r.quantity}:${r.state}`)}`)

  // ---- oversell at the Edge: more than the delegation holds ----
  const big = R1.term.sale([line(Pkg, '7.000')], { exact: true }), pb = await push(R1, [big])
  step('B8. a sale larger than what the Edge holds (7.000 > 6.650) is refused INSUFFICIENT_STOCK with no effects', ack(pb, big)?.state === 'RECONCILE' && ack(pb, big)?.reasonCode === 'INSUFFICIENT_STOCK' && (await bal(E.db, Pkg)).eq('6.65'), `${ack(pb, big)?.reasonCode}`)
  // exact exhaustion of the remainder, then consolidation
  const rest = R1.term.sale([line(Pkg, '6.650')], { exact: true }), pr = await push(R1, [rest]); R1.term.session.sales += 0
  const s8 = await sync(), d4 = await deleg(Pkg)
  step('B9. exact exhaustion at the Edge (6.650 kg) consolidates once: delegation held 0.000, central total 17.500, Edge 0.000',
    ack(pr, rest)?.state === 'APPLIED' && s8?.lastError === null && new D(d4.assigned).minus(d4.consumed).minus(d4.released).plus(d4.returned).eq('0') && (await bal(db, Pkg)).eq('17.5') && (await bal(E.db, Pkg)).eq('0'), `${ack(pr, rest)?.state} central=${await bal(db, Pkg)} err=${s8?.lastError}`)
  // ---- CP4-C: a fractional refund under the hybrid Edge, consolidated to the central ----
  const rf = R1.term.refund(sale, [{ line: 0, qty: '0.300', unit: 'KG' }], { approver: B.users.supervisor, exact: true })
  C.faults.offline = true
  const prf = await push(R1, [rf])
  const edgeAfter = await bal(E.db, Pkg)
  step('B10. the central DISCONNECTED: the register refunds 0.300 kg ($26.97) of its 0.850 kg sale on the hybrid Edge: APPLIED, the Edge ledger takes the 0.300 kg back (0.000 -> 0.300), the central is untouched (17.500)',
    ack(prf, rf)?.state === 'APPLIED' && rf.payload.totals.totalAmount === '26.97' && edgeAfter.eq('0.3') && (await bal(db, Pkg)).eq('17.5'), `${ack(prf, rf)?.state}/${ack(prf, rf)?.reasonCode} edge=${edgeAfter} central=${await bal(db, Pkg)}`)
  C.faults.offline = false
  const s9 = await sync(), s10 = await sync(), s11 = await sync()
  const d5 = await deleg(Pkg), ordR = await db.posOrder.findUnique({ where: { id: sale.payload.saleId }, include: { lines: true } }), refs = await db.posRefund.count({ where: { orderId: sale.payload.saleId } })
  const held5 = new D(d5.assigned).minus(d5.consumed).minus(d5.released).plus(d5.returned)
  step('B11. consolidation (central back, three syncs): ONE refund of 26.97, the line returned 0.300, the delegation records returned 0.300 (held 0.300, never credited twice), central total 17.800 and free central stock still 17.500 (the unit stays at the Edge)',
    [s9, s10, s11].every((x) => x?.lastError === null) && refs === 1 && ordR.refundedAmount.toFixed(2) === '26.97' && new D(ordR.lines[0].returnedQuantity.toString()).eq('0.3') && new D(d5.returned).eq('0.3') && held5.eq('0.3')
      && (await bal(db, Pkg)).eq('17.8') && (await bal(db, Pkg)).minus(held5).eq('17.5') && (await bal(E.db, Pkg)).eq('0.3'), `refs=${refs} returned=${d5.returned} held=${held5} central=${await bal(db, Pkg)} edge=${await bal(E.db, Pkg)} err=${[s9, s10, s11].map((x) => x?.lastError)}`)
} catch (e) { failed = true; console.log('LAB ERROR', e?.stack ?? e) } finally {
  C?.close?.(); await edge?.stop?.().catch(() => {}); await E?.stop?.().catch(() => {}); await B?.stop?.().catch(() => {}); rmSync(work, { recursive: true, force: true })
}
console.log(`RESULT: ${failed ? 'FAIL' : 'PASS'}`)
process.exit(failed ? 1 : 0)
