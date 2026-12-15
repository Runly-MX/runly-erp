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
import { createCatalogCommerceStock } from '../src/routes/catalog/catalog-commerce-stock.js'

const D = Prisma.Decimal
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
let failed = false
const step = (name, ok, detail = '') => { if (ok !== true) failed = true; console.log(`${ok === true ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 420)}` : ''}`) }
const linkCli = (args) => new Promise((res, rej) => execFile(process.execPath, [join(root, 'apps/api/scripts/edge.mjs'), 'link', ...args], { cwd: join(root, 'apps/api'), encoding: 'utf8' },
  (err, stdout, stderr) => { const out = (stdout || stderr || '').trim().split('\n').pop(); try { res(JSON.parse(out)) } catch { rej(err ?? new Error(out)) } }))
const projection = () => readFileSync(join(root, 'prisma/migrations/20261101180000_commerce_catalog_stock/migration.sql'), 'utf8').match(/CREATE FUNCTION commerce_balance_projection\(\)[\s\S]*?END \$\$;\s*CREATE TRIGGER commerce_balance_projection[^\n]*/)[0]

const work = mkdtempSync(join(tmpdir(), 'runly-cp3c0-'))
const caFile = join(work, 'central-ca.pem')
let B, C; const edges = []
try {
  B = await startRealBackend({ products: 4 })
  B.sql(projection())
  const A = B.company.id, db = B.db
  await db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const product = async (name, qty) => {
    const p = await db.catalogProduct.create({ data: { id: await B.uuid(), companyId: A, name, slug: `${name}-${Date.now()}`, price: '89.90', currency: 'MXN', barcode: String(Math.random()).slice(2, 14), trackStock: true, stock: qty, productType: 'SIMPLE',
      quantityUnit: 'KG', quantityMin: '0.050', quantityStep: '0.010' } })
    await db.catalogStockBalance.create({ data: { companyId: A, productId: p.id, outletId: B.outletA, scope: 'OUTLET', quantity: qty } })
    return p
  }
  const Pa = await product('FrijolA', '25.000'), Pb = await product('FrijolB', '25.000'), Pc = await product('FrijolC', '25.000')
  const terminals = []
  for (let i = 0; i < 4; i++) { const id = await B.uuid(); terminals.push(id); await db.posTerminal.create({ data: { id, companyId: A, outletId: i === 1 ? B.outletB : B.outletA, name: `Caja ${i + 1}` } }) }
  C = await startCentral(B); writeFileSync(caFile, C.caPem)
  const bal = async (dbx, p, outletId = B.outletA) => new D((await dbx.catalogStockBalance.findFirst({ where: { productId: p.id, outletId } }))?.quantity ?? 0)
  const deleg = (p, instId) => db.edgeStockDelegation.findFirst({ where: { productId: p.id, ...(instId ? { edgeId: instId } : {}) } })
  const heldOf = (d) => new D(d.assigned).minus(d.consumed).minus(d.released).plus(d.returned)
  const rq = () => B.uuid()

  const bringEdge = async (n, outletId = B.outletA, mode = 'hybrid') => {
    const E = await startRealBackend({ empty: true }); E.sql(projection())
    const dataDir = join(work, `edge-data-${n}`), custody = join(work, `custody-${n}`, 'root.json')
    runEdgeCli(['init', '--data', dataDir, '--custody', custody, '--database', E.databaseUrl, '--company', A, '--outlet', outletId, '--name', `Sucursal ${n}`, '--mode', mode])
    runEdgeCli(['add-admin', '--data', dataDir, '--identifier', `admin${n}@edge.test`, '--profile', B.users.admin], 'contrasena-larga-de-lab\n')
    const reg = await C.call('POST', '/edge-central/admin/edges', { outletId, name: `Edge ${n}` })
    const link = await linkCli(['--data', dataDir, '--database', E.databaseUrl, '--url', C.url, '--ca', caFile, '--code', reg.body.data.linkCode])
    const inst = reg.body.data.installationId
    const edge = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, env: { EDGE_SYNC_INTERVAL_MS: '3600000' } })
    const edgeCa = JSON.parse(readFileSync(join(dataDir, 'edge.json'), 'utf8')).caCertPem, url = edge.url
    const token = await adminLogin(url, edgeCa, `admin${n}@edge.test`, 'contrasena-larga-de-lab'), authz = { authorization: `Bearer ${token}`, 'x-runly-company-id': A }
    const sync = async () => (await edgeCall(`${url}/edge/sync/run`, { method: 'POST', ca: edgeCa, headers: authz })).body?.data
    await sync(); await C.call('POST', `/edge-central/admin/edges/${inst}/approve`, { caFingerprint: link.fingerprint }); await sync()
    const edgeId = (await edgeCall(`${url}/edge/identity`, { ca: edgeCa })).body.data.edgeId
    const users = [{ userId: B.users.cashier }, { userId: B.users.supervisor }]
    const register = async (terminalId) => {
      const d = await provisionDevice({ url, ca: edgeCa, token, companyId: A, outletId, terminalId, users, label: `R-${terminalId.slice(0, 4)}` })
      await C.call('POST', `/edge-central/admin/edges/${inst}/folios`, { terminalId, code: `E${n}${terminalId.slice(-3).toUpperCase()}`, size: 50, requestId: await rq() })
      await sync()
      const l = await devicePost({ url, ca: edgeCa, path: '/offline-devices/sync/folio-lease', device: d, instanceId: edgeId, body: { requestId: await rq(), size: 20 } })
      const row = await E.db.offlineDevice.findUnique({ where: { id: d.deviceId } }); if (!l.body?.lease) console.log('LEASE?', terminalId.slice(0, 4), l.status, JSON.stringify(l.body).slice(0, 300))
      const term = createTerminal({ device: { id: d.deviceId, grantSerial: row?.grantSerial }, privateKey: d.key.privateKey, companyId: A, outletId, terminalId, operatorId: B.users.cashier, series: { seriesId: l.body?.series?.seriesId, code: l.body?.series?.code }, lease: l.body?.lease })
      const R = { d, term }
      R.push = async (ops) => { const r = await devicePost({ url, ca: edgeCa, path: '/offline-devices/sync/commerce', device: d, instanceId: edgeId, body: { ops } }); return { status: r.status, acks: r.body?.acks ?? [] } }
      await R.push([term.open('500.00')])
      return R
    }
    const handle = { E, edge, inst, outletId, sync, register, row: () => db.edgeInstallation.findFirst({ where: { id: inst } }) }
    edges.push(handle); return handle
  }
  const delegate = async (E, p, quantity) => C.call('POST', `/edge-central/admin/edges/${E.inst}/stock`, { productId: p.id, quantity, requestId: await rq() })
  const line = (p, quantity) => ({ productId: p.id, quantity, unitPrice: '89.90', taxRate: '16', included: true, sku: p.name, name: p.name })
  const stock = createCatalogCommerceStock({ prisma: db })
  const centralSell = async (p, quantity) => {
    try {
      await db.$transaction(async (tx) => {
        await stock.lockItems(tx, A, [{ productId: p.id }])
        await stock.move(tx, { companyId: A, actorId: B.users.admin, productId: p.id, variantId: null, outletId: B.outletA, delta: new D(quantity).neg(), operationKey: `central-sale:${await B.uuid()}`, sourceType: 'POS_SALE', sourceId: await B.uuid() })
      })
      return { ok: true }
    } catch (e) { return { ok: false, code: e?.code ?? e?.message } }
  }
  const ackOf = (r, op) => r.acks.find((a) => a.opId === op.opId)

  // ================= C0-1: the central sells while the Edge consumes its delegation =================
  const E1 = await bringEdge(1)
  const dA = await delegate(E1, Pa, '10.000')
  await E1.sync()
  const R1 = await E1.register(terminals[0])
  const over = await centralSell(Pa, '15.001')
  step('C0-1a. the central cannot sell delegated stock: 25.000 kg with 10.000 delegated, a central sale of 15.001 is refused INSUFFICIENT_STOCK and the central balance stays 25.000',
    dA.status === 200 && over.ok === false && over.code === 'INSUFFICIENT_STOCK' && (await bal(db, Pa)).eq('25'), `${dA.status} ${over.ok} ${over.code}`)
  const edgeSale = R1.term.sale([line(Pa, '10.000')], { exact: true, tendered: '1000.00' })
  const [c1, c2, pushed] = await Promise.all([centralSell(Pa, '15.000'), centralSell(Pa, '15.000'), R1.push([edgeSale])])
  const wins = [c1, c2].filter((x) => x.ok).length
  await E1.sync(); await E1.sync()
  const d1 = await deleg(Pa)
  step('C0-1b. CONCURRENT: two central sales of 15.000 + the Edge selling its whole 10.000: exactly one central sale wins, the other is INSUFFICIENT_STOCK, the Edge sale is APPLIED; after consolidation central 0.000, delegation fully consumed (held 0.000), one order, one ledger outflow per sale',
    wins === 1 && [c1, c2].some((x) => !x.ok && x.code === 'INSUFFICIENT_STOCK') && ackOf(pushed, edgeSale)?.state === 'APPLIED' && (await bal(db, Pa)).eq('0') && new D(d1.consumed).eq('10') && heldOf(d1).eq('0')
      && (await db.posOrder.count({ where: { companyId: A } })) === 1 && (await bal(E1.E.db, Pa)).eq('0'), `wins=${wins} ${c1.code}/${c2.code} ack=${ackOf(pushed, edgeSale)?.state} central=${await bal(db, Pa)} held=${heldOf(d1)}`)

  // ================= C0-2: two independent Edges consume their own delegations =================
  await db.catalogStockBalance.create({ data: { companyId: A, productId: Pb.id, outletId: B.outletB, scope: 'OUTLET', quantity: '8.000' } }); await db.catalogProduct.update({ where: { id: Pb.id }, data: { stock: '33.000' } })
  const E2 = await bringEdge(2, B.outletB)
  const R2 = await E2.register(terminals[1]), R1b = await E1.register(terminals[2])
  await delegate(E1, Pb, '6.000'); await delegate(E2, Pb, '4.000')
  await Promise.all([E1.sync(), E2.sync()])
  const [bE1, bE2] = [await bal(E1.E.db, Pb), await bal(E2.E.db, Pb, B.outletB)]
  const sA = R1b.term.sale([line(Pb, '6.000')], { exact: true, tendered: '1000.00' })
  const sBig = R2.term.sale([line(Pb, '4.500')], { exact: true, tendered: '1000.00' })
  const sB = R2.term.sale([line(Pb, '4.000')], { exact: true, tendered: '1000.00' })
  const [pa, pbBig] = await Promise.all([R1b.push([sA]), R2.push([sBig])])
  const pbOk = await R2.push([sB])
  const sCross = R1b.term.sale([line(Pb, '0.050')], { exact: true })
  const pCross = await R1b.push([sCross])
  await Promise.all([E1.sync(), E2.sync()]); await Promise.all([E1.sync(), E2.sync()])
  const dE1 = await deleg(Pb, (await E1.row()).edgeId), dE2 = await deleg(Pb, (await E2.row()).edgeId)
  step('C0-2. two Edges, delegations 6.000 and 4.000 of the same item (outlet A 25.000, outlet B 8.000): each is limited to its own concession (4.500 > 4.000 refused, 0.050 over Edge 1 refused), each sells its exact total; consolidating both at once leaves central A 19.000 and B 4.000, consumed 6.000 and 4.000, held 0.000 each',
    bE1.eq('6') && bE2.eq('4') && ackOf(pa, sA)?.state === 'APPLIED' && ackOf(pbBig, sBig)?.reasonCode === 'INSUFFICIENT_STOCK' && ackOf(pbOk, sB)?.state === 'APPLIED' && ackOf(pCross, sCross)?.reasonCode === 'INSUFFICIENT_STOCK'
      && (await bal(db, Pb)).eq('19') && (await bal(db, Pb, B.outletB)).eq('4') && new D(dE1.consumed).eq('6') && new D(dE2.consumed).eq('4') && heldOf(dE1).eq('0') && heldOf(dE2).eq('0'),
    `${bE1}/${bE2} ${ackOf(pa, sA)?.state} ${ackOf(pbBig, sBig)?.reasonCode} ${ackOf(pbOk, sB)?.state} ${ackOf(pCross, sCross)?.reasonCode} central=${await bal(db, Pb)}/${await bal(db, Pb, B.outletB)} c=${dE1?.consumed}/${dE2?.consumed}`)

  // ================= C0-3: a release asked while the Edge sells =================
  await delegate(E1, Pc, '10.000'); await E1.sync()
  const R3 = await E1.register(terminals[3]), R3b = R1b
  const rel = await C.call('POST', `/edge-central/admin/stock/${(await deleg(Pc)).id}/release`, { quantity: '6.000', requestId: await rq() })
  const x1 = R3.term.sale([line(Pc, '3.000')], { exact: true, tendered: '1000.00' }), x2 = R3b.term.sale([line(Pc, '2.000')], { exact: true, tendered: '1000.00' })
  const [pr1, pr2] = await Promise.all([R3.push([x1]), R3b.push([x2]), E1.sync()])
    .then(([a, b]) => [a, b])
  await E1.sync(); await E1.sync()
  const d3 = await deleg(Pc), rels = await E1.E.db.edgeStockRelease.findMany({ where: { delegationId: d3.id } })
  const sold = [[pr1, x1, '3'], [pr2, x2, '2']].filter(([r, op]) => ackOf(r, op)?.state === 'APPLIED').reduce((s, [, , q]) => s.plus(q), new D(0))
  const released = rels.reduce((s, r) => s.plus(r.quantity), new D(0))
  const edgeLeft = await bal(E1.E.db, Pc)
  step('C0-3a. CONCURRENT release of 6.000 and Edge sales of 3.000 + 2.000: whatever the order, nothing is created or lost: sold + released + held = 10.000, the Edge ledger equals the delegation held amount, central total = 25.000 - sold, release acked once',
    rel.status === 200 && new D(d3.consumed).eq(sold) && new D(d3.released).eq(released) && sold.plus(released).plus(heldOf(d3)).eq('10') && edgeLeft.eq(heldOf(d3)) && (await bal(db, Pc)).eq(new D(25).minus(sold))
      && rels.every((r) => r.state === 'ACKED') && released.lte(6) && heldOf(d3).gte(0), `sold=${sold} released=${released} held=${heldOf(d3)} edge=${edgeLeft} central=${await bal(db, Pc)} rels=${rels.map((r) => `${r.quantity}:${r.state}`)}`)

  // the ack is spent: replaying the same request or asking for more than is held cannot release again
  const inst1 = await E1.row()
  const before = new D((await deleg(Pc)).released)
  const replay = rels[0] ? await C.central.service.applyRelease(inst1, { requestId: rels[0].requestId, delegationId: d3.id, quantity: rels[0].quantity.toString() }).then((r) => r.state, (e) => e.code) : 'NO_RELEASE'
  const tooBig = await C.central.service.applyRelease(inst1, { requestId: await rq(), delegationId: d3.id, quantity: heldOf(await deleg(Pc)).plus('0.001').toString() }).then(() => 'ACCEPTED', (e) => e.code)
  await E1.sync()
  const d4 = await deleg(Pc)
  const afterSale = R3.term.sale([line(Pc, heldOf(d4).plus('0.010').toFixed(3))], { exact: true })
  const pAfter = await R3.push([afterSale])
  step('C0-3b. a spent release cannot be reused: replaying its request does not release again, a new release above what is held is RELEASE_EXCEEDS, and a sale above the remainder is refused with no effects',
    (rels[0] ? replay === 'RELEASED' : true) && new D(d4.released).eq(before) && tooBig === 'RELEASE_EXCEEDS' && ackOf(pAfter, afterSale)?.reasonCode === 'INSUFFICIENT_STOCK' && (await bal(E1.E.db, Pc)).eq(heldOf(d4)), `${replay} ${tooBig} ${ackOf(pAfter, afterSale)?.reasonCode}`)

  // global conservation across the three items: central total = 25 - consolidated sales for every product
  const totals = []
  for (const p of [Pa, Pb, Pc]) totals.push(`${p.name}=${(await bal(db, p)).plus(p === Pb ? await bal(db, p, B.outletB) : 0)}`)
  const sums = await db.catalogStockMovement.groupBy({ by: ['productId'], where: { sourceType: 'POS_SALE', quantityDelta: { lt: 0 } }, _sum: { quantityDelta: true } })
  step('C0-4. ledger oracle: for every item, 25.000 + the consolidated POS movements equals the central balance (no unrecorded stock and no duplicate outflow; the central direct sales are movements too)',
    [Pa, Pb, Pc].every((p) => new D(p === Pb ? 33 : 25).plus(sums.find((s) => s.productId === p.id)?._sum.quantityDelta ?? 0).eq(totals.find((t) => t.startsWith(p.name)).split('=')[1])), `${totals} ${JSON.stringify(sums.map((s) => s._sum.quantityDelta))}`)
} catch (e) { failed = true; console.log('LAB ERROR', e?.stack ?? e) } finally {
  C?.close?.(); for (const h of edges) { await h.edge?.stop?.().catch(() => {}); await h.E?.stop?.().catch(() => {}) } await B?.stop?.().catch(() => {}); rmSync(work, { recursive: true, force: true })
}
console.log(`RESULT: ${failed ? 'FAIL' : 'PASS'}`)
process.exit(failed ? 1 : 0)
