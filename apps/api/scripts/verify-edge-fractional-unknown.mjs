#!/usr/bin/env node
// F05-C0 CP3-C P0: unknown commercial results of a FRACTIONAL sale, with controlled fault injection against a REAL permanent Edge
// (HTTPS, own CA, disposable PostgreSQL) and a synthetic register that builds the envelopes the Rust runtime journals. Faults used:
//   before the commit  - the Edge is down when the register pushes (nothing reaches it);
//   after the commit   - the Edge applied the batch and the reply is lost (the register treats it as unknown and keeps the operation);
//   restart            - the Edge restarts with the operation already committed;
//   repeated ack       - the same operation is re-sent concurrently several times;
//   rejected           - an operation the Edge refuses (INSUFFICIENT_STOCK) is re-sent.
// No product guarantee is switched off: the Edge decides every verdict. The register-side block (UNKNOWN_RESULTS_PENDING) is exercised
// with the real Windows binary in edge-permanent-lab.mjs (CP3C-8). Oracle: Prisma.Decimal.
//   node apps/api/scripts/verify-edge-fractional-unknown.mjs     -> RESULT: PASS|FAIL
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Prisma } from '@prisma/client'
import { startRealBackend } from './offline-real-backend.mjs'
import { startEdgeProcess, runEdgeCli } from './verify-edge-service.mjs'
import { edgeCall, adminLogin, provisionDevice, devicePost } from './edge-device-client.mjs'
import { createTerminal } from '../src/routes/pos/__fixtures__/offline-terminal.js'

const D = Prisma.Decimal
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
let failed = false
const step = (name, ok, detail = '') => { if (ok !== true) failed = true; console.log(`${ok === true ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 360)}` : ''}`) }

const work = mkdtempSync(join(tmpdir(), 'runly-cp3c-unknown-'))
const dataDir = join(work, 'edge-data'), custody = join(work, 'custody', 'root.json')
let B, edge
try {
  B = await startRealBackend({ products: 5 })
  const A = B.company.id, db = B.db
  B.sql(readFileSync(join(root, 'prisma/migrations/20261101180000_commerce_catalog_stock/migration.sql'), 'utf8').match(/CREATE FUNCTION commerce_balance_projection\(\)[\s\S]*?END \$\$;\s*CREATE TRIGGER commerce_balance_projection[^\n]*/)[0])
  await db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const Pkg = await db.catalogProduct.create({ data: { id: await B.uuid(), companyId: A, name: 'Frijol', slug: `frijol-${Date.now()}`, price: '89.90', currency: 'MXN', barcode: String(Math.random()).slice(2, 14), trackStock: true, stock: '25.000', productType: 'SIMPLE',
    quantityUnit: 'KG', quantityMin: '0.050', quantityStep: '0.010' } })
  await db.catalogStockBalance.create({ data: { companyId: A, productId: Pkg.id, outletId: B.outletA, scope: 'OUTLET', quantity: '25.000' } })
  const T1 = await B.uuid(); await db.posTerminal.create({ data: { id: T1, companyId: A, outletId: B.outletA, name: 'Caja 1' } })

  runEdgeCli(['init', '--data', dataDir, '--custody', custody, '--database', B.databaseUrl, '--company', A, '--outlet', B.outletA, '--name', 'Sucursal Centro'])
  runEdgeCli(['add-admin', '--data', dataDir, '--identifier', 'admin@edge.test', '--profile', B.users.admin], 'contrasena-larga-de-lab\n')
  edge = await startEdgeProcess({ dataDir, databaseUrl: B.databaseUrl })
  const port = Number(new URL(edge.url).port), url = edge.url
  const caPem = JSON.parse(readFileSync(join(dataDir, 'edge.json'), 'utf8')).caCertPem
  const inst = (await edgeCall(`${url}/edge/identity`, { ca: caPem })).body.data.edgeId
  const token = await adminLogin(url, caPem, 'admin@edge.test', 'contrasena-larga-de-lab')
  const authz = { authorization: `Bearer ${token}`, 'x-runly-company-id': A }
  const d = await provisionDevice({ url, ca: caPem, token, companyId: A, outletId: B.outletA, terminalId: T1, users: [{ userId: B.users.cashier }, { userId: B.users.supervisor }], label: 'Caja 1' })
  await edgeCall(`${url}/edge/terminals/${T1}/series`, { method: 'POST', ca: caPem, body: {}, headers: authz })
  const l = await devicePost({ url, ca: caPem, path: '/offline-devices/sync/folio-lease', device: d, instanceId: inst, body: { requestId: await B.uuid(), size: 200 } })
  const row = await db.offlineDevice.findUnique({ where: { id: d.deviceId } })
  const term = createTerminal({ device: { id: d.deviceId, grantSerial: row.grantSerial }, privateKey: d.key.privateKey, companyId: A, outletId: B.outletA, terminalId: T1, operatorId: B.users.cashier, series: { seriesId: l.body?.series?.seriesId, code: l.body?.series?.code }, lease: l.body?.lease })

  // The register's retry queue: it re-sends the SAME operation (same opId, same envelope) until it gets a verdict.
  const post = async (ops) => { const r = await devicePost({ url, ca: caPem, path: '/offline-devices/sync/commerce', device: d, instanceId: inst, body: { ops } }); return { status: r.status, acks: r.body?.acks ?? [] } }
  const ackOf = (r, op) => r.acks.find((a) => a.opId === op.opId)
  const line = (qty) => ({ productId: Pkg.id, quantity: qty, unitPrice: '89.90', taxRate: '16', included: true, sku: Pkg.name, name: Pkg.name })
  const stock = async () => new D((await db.catalogStockBalance.findFirst({ where: { productId: Pkg.id, outletId: B.outletA } })).quantity)
  const sale = (qty, extra = {}) => term.sale([line(qty)], { exact: true, tendered: '1000.00', ...extra })
  const count = async (id) => ({ orders: await db.posOrder.count({ where: { id } }), payments: await db.posPayment.count({ where: { order: { id } } }), mv: await db.catalogStockMovement.count({ where: { productId: Pkg.id, sourceId: id, sourceType: 'POS_SALE' } }), folios: await db.posReceipt.count({ where: { orderId: id } }) })
  const restart = async () => { await edge.stop(); edge = await startEdgeProcess({ dataDir, databaseUrl: B.databaseUrl, port }) }
  const opOpen = term.open('500.00'), oAck = ackOf(await post([opOpen]), opOpen)
  step('U0. a register opens its cash session on the Edge', oAck?.state === 'APPLIED', oAck?.state)

  // ---- U1: failure BEFORE the commit: the Edge is down when the register pushes ----
  const opA = sale('0.850')
  await edge.stop()
  const lostR = await post([opA]).catch((e) => ({ status: 0, acks: [], err: e?.code ?? e?.message })), lost = lostR.status === 200 || lostR.acks.length ? 'REACHED' : `NETWORK:${lostR.status}:${lostR.err ?? ''}`
  edge = await startEdgeProcess({ dataDir, databaseUrl: B.databaseUrl, port })
  const none = await count(opA.payload.saleId)
  step('U1. failure BEFORE the commit: with the Edge down the push never arrives (network error), nothing exists at the Edge and the 25.000 kg are untouched',
    lost.startsWith('NETWORK:') && none.orders === 0 && (await stock()).eq('25'), `${lost} ${JSON.stringify(none)} stock=${await stock()}`)
  const a1 = await post([opA])
  const afterA = await count(opA.payload.saleId)
  step('U1b. the register re-sends the same operation once the Edge is back: APPLIED once (0.850 kg x 89.90 = 76.42), one order, one payment, one receipt, one ledger outflow, stock 24.150',
    ackOf(a1, opA)?.state === 'APPLIED' && afterA.orders === 1 && afterA.payments === 1 && afterA.folios === 1 && afterA.mv === 1 && (await stock()).eq('24.15')
      && new D((await db.posOrder.findUnique({ where: { id: opA.payload.saleId } })).totalAmount).eq('76.42'), `${ackOf(a1, opA)?.state} ${JSON.stringify(afterA)} stock=${await stock()}`)

  // ---- U2: COMMIT confirmed, reply lost: the register never saw the verdict ----
  const opB = sale('0.600')
  await post([opB]) // the Edge commits; this reply is discarded below as if the connection dropped
  const committed = await count(opB.payload.saleId), stockMid = await stock()
  const b2 = await post([opB]) // the retry
  const afterB = await count(opB.payload.saleId)
  const refB = ackOf(b2, opB)
  step('U2. COMMIT confirmed with the reply lost: the Edge already holds the sale and its 0.600 kg are already out (24.150 -> 23.550); the register cannot know it, keeps the operation and re-sends it with the SAME identity: the Edge answers the same sale (no second order, payment, folio or movement) and the stock does not move again',
    committed.orders === 1 && stockMid.eq('23.55') && ['APPLIED', 'DUPLICATE'].includes(refB?.state) && refB?.centralRef === `order:${opB.payload.saleId}` && afterB.orders === 1 && afterB.payments === 1 && afterB.folios === 1 && afterB.mv === 1 && (await stock()).eq('23.55'),
    `${JSON.stringify(committed)} mid=${stockMid} ack=${refB?.state}/${refB?.centralRef} ${JSON.stringify(afterB)} stock=${await stock()}`)

  // ---- U3 + U4: the Edge restarts with the operation committed, then the same ack is demanded concurrently ----
  const opC = sale('0.300')
  await post([opC])
  await restart()
  const c1 = await Promise.all([post([opC]), post([opC]), post([opC])])
  const afterC = await count(opC.payload.saleId)
  const states = c1.map((r) => ackOf(r, opC)?.state)
  step('U3/U4. the Edge RESTARTS with the sale committed and the register asks three times at once: every answer is a verdict of the same sale (APPLIED or DUPLICATE, same reference), still one order, one payment, one receipt, one outflow; stock 23.250',
    states.every((s) => ['APPLIED', 'DUPLICATE'].includes(s)) && new Set(c1.map((r) => ackOf(r, opC)?.centralRef)).size === 1 && afterC.orders === 1 && afterC.payments === 1 && afterC.folios === 1 && afterC.mv === 1 && (await stock()).eq('23.25'),
    `${states} ${JSON.stringify(afterC)} stock=${await stock()}`)

  // ---- U5: a REJECTED operation: more than the ledger holds ----
  const opR = sale('30.000', { tendered: '5000.00' })
  const r1 = await post([opR]), r2 = await post([opR])
  const rej = await count(opR.payload.saleId)
  step('U5. an operation the Edge refuses (30.000 kg > 23.250 held) is RECONCILE with INSUFFICIENT_STOCK, and re-sending it answers the same verdict with no effects: no order, no movement, stock still 23.250',
    ackOf(r1, opR)?.state === 'RECONCILE' && ackOf(r1, opR)?.reasonCode === 'INSUFFICIENT_STOCK' && ackOf(r2, opR)?.state === 'RECONCILE' && ackOf(r2, opR)?.reasonCode === 'INSUFFICIENT_STOCK' && rej.orders === 0 && rej.mv === 0 && (await stock()).eq('23.25'),
    `${ackOf(r1, opR)?.state}/${ackOf(r1, opR)?.reasonCode} ${ackOf(r2, opR)?.state} ${JSON.stringify(rej)} stock=${await stock()}`)

  // ---- U6: global oracle ----
  const mv = await db.catalogStockMovement.findMany({ where: { productId: Pkg.id, sourceType: 'POS_SALE' } })
  const sum = mv.reduce((s, m) => s.plus(m.quantityDelta), new D(0))
  const orders = await db.posOrder.findMany({ where: { companyId: A, id: { in: [opA, opB, opC].map((o) => o.payload.saleId) } } })
  const expected = [new D('0.850').mul('89.90'), new D('0.600').mul('89.90'), new D('0.300').mul('89.90')].map((x) => x.toDecimalPlaces(2, D.ROUND_HALF_UP))
  step('U6. oracle after three commits (one with the Edge down first, one with a lost reply, one across a restart) and one refusal: 25.000 - 1.750 = 23.250 kg, exactly three orders and three outflows totalling -1.750, order totals equal the independent computation (76.42, 53.94, 26.97)',
    (await stock()).eq('23.25') && sum.eq('-1.75') && mv.length === 3 && orders.length === 3 && orders.map((o) => new D(o.totalAmount)).sort((x, y) => x.cmp(y)).every((t, i) => t.eq(expected.sort((x, y) => x.cmp(y))[i])), `stock=${await stock()} mv=${mv.length}/${sum} totals=${orders.map((o) => o.totalAmount)}`)
} catch (e) { failed = true; console.log('LAB ERROR', e?.stack ?? e) } finally {
  await edge?.stop?.().catch(() => {}); await B?.stop?.().catch(() => {}); rmSync(work, { recursive: true, force: true })
}
console.log(`RESULT: ${failed ? 'FAIL' : 'PASS'}`)
process.exit(failed ? 1 : 0)
