#!/usr/bin/env node
// F05-C0 CP3-A: a PERMANENT Edge sells measured items (kg, L, m) from its shared ledger. Real Edge process (HTTPS, own CA) + disposable
// PostgreSQL 18 + synthetic registers that build the envelopes the Rust runtime journals. The Windows registers: see edge-pos-lab.mjs.
//   node apps/api/scripts/verify-edge-fractional.mjs     -> RESULT: PASS|FAIL
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Prisma } from '@prisma/client'
import { startRealBackend } from './offline-real-backend.mjs'
import { startEdgeProcess, runEdgeCli } from './verify-edge-service.mjs'
import { edgeCall, adminLogin, provisionDevice, deviceGet, devicePost } from './edge-device-client.mjs'
import { createTerminal } from '../src/routes/pos/__fixtures__/offline-terminal.js'

const Decimal = Prisma.Decimal
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
let failed = false
const step = (name, ok, detail = '') => { if (ok !== true) failed = true; console.log(`${ok === true ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 300)}` : ''}`) }

const work = mkdtempSync(join(tmpdir(), 'runly-cp3a-edge-'))
const dataDir = join(work, 'edge-data'), custody = join(work, 'custody', 'root.json')
let B, edge
try {
  B = await startRealBackend({ products: 5 })
  const A = B.company.id, db = B.db
  const stockSql = readFileSync(join(root, 'prisma/migrations/20261101180000_commerce_catalog_stock/migration.sql'), 'utf8')
  B.sql(stockSql.match(/CREATE FUNCTION commerce_balance_projection\(\)[\s\S]*?END \$\$;\s*CREATE TRIGGER commerce_balance_projection[^\n]*/)[0])
  await db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const product = async (name, qty, unit = 'KG', price = '89.90', min = '0.050', stepQ = '0.010') => {
    const p = await db.catalogProduct.create({ data: { id: await B.uuid(), companyId: A, name, slug: `${name}-${Date.now()}-${Math.random()}`, price, currency: 'MXN', barcode: String(Math.random()).slice(2, 14), trackStock: true, stock: qty, productType: 'SIMPLE',
      quantityUnit: unit, quantityMin: unit === 'PIECE' ? '1.000' : min, quantityStep: unit === 'PIECE' ? '1.000' : stepQ } })
    await db.catalogStockBalance.create({ data: { companyId: A, productId: p.id, outletId: B.outletA, scope: 'OUTLET', quantity: qty } })
    return p
  }
  const stockOf = async (p) => new Decimal((await db.catalogStockBalance.findFirst({ where: { productId: p.id, outletId: B.outletA } })).quantity.toString())
  const line = (p, quantity, unitPrice = '89.90') => ({ productId: p.id, quantity, unitPrice, taxRate: '16', included: true, sku: p.name, name: p.name })
  const Pkg = await product('Frijol', '1.000'), Pl = await product('Aceite', '10.000', 'L', '30.00'), Pm = await product('Cable', '50.000', 'M', '12.50', '0.100', '0.100'), Ppc = await product('Pieza', '20.000', 'PIECE', '100.00')
  const [T1, T2] = [await B.uuid(), await B.uuid()]
  for (const [i, id] of [T1, T2].entries()) await db.posTerminal.create({ data: { id, companyId: A, outletId: B.outletA, name: `Caja ${i + 1}` } })

  runEdgeCli(['init', '--data', dataDir, '--custody', custody, '--database', B.databaseUrl, '--company', A, '--outlet', B.outletA, '--name', 'Sucursal Centro'])
  runEdgeCli(['add-admin', '--data', dataDir, '--identifier', 'admin@edge.test', '--profile', B.users.admin], 'contrasena-larga-de-lab\n')
  edge = await startEdgeProcess({ dataDir, databaseUrl: B.databaseUrl })
  const caPem = JSON.parse(readFileSync(join(dataDir, 'edge.json'), 'utf8')).caCertPem
  const url = edge.url
  const inst = (await edgeCall(`${url}/edge/identity`, { ca: caPem })).body.data.edgeId
  const token = await adminLogin(url, caPem, 'admin@edge.test', 'contrasena-larga-de-lab')
  const authz = { authorization: `Bearer ${token}`, 'x-runly-company-id': A }
  const users = [{ userId: B.users.cashier }, { userId: B.users.supervisor }]
  const register = async (terminalId, label) => {
    const d = await provisionDevice({ url, ca: caPem, token, companyId: A, outletId: B.outletA, terminalId, users, label })
    await edgeCall(`${url}/edge/terminals/${terminalId}/series`, { method: 'POST', ca: caPem, body: {}, headers: authz })
    const l = await devicePost({ url, ca: caPem, path: '/offline-devices/sync/folio-lease', device: d, instanceId: inst, body: { requestId: await B.uuid(), size: 200 } })
    const row = await db.offlineDevice.findUnique({ where: { id: d.deviceId } })
    const term = createTerminal({ device: { id: d.deviceId, grantSerial: row.grantSerial }, privateKey: d.key.privateKey, companyId: A, outletId: B.outletA, terminalId, operatorId: B.users.cashier,
      series: { seriesId: l.body?.series?.seriesId, code: l.body?.series?.code }, lease: l.body?.lease })
    return { d, term }
  }
  const R1 = await register(T1, 'Caja 1'), R2 = await register(T2, 'Caja 2')
  const push = async (R, ops) => { const r = await devicePost({ url, ca: caPem, path: '/offline-devices/sync/commerce', device: R.d, instanceId: inst, body: { ops } }); return { status: r.status, acks: r.body?.acks ?? [] } }
  const st = (r, op) => r.acks.find((a) => a.opId === op.opId)
  const open = [R1.term.open('500.00'), R2.term.open('500.00')]
  const o = await Promise.all([push(R1, [open[0]]), push(R2, [open[1]])])
  step('A0. two registers open their cash sessions on the Edge', o.every((r) => r.status === 200 && r.acks.every((a) => a.state === 'APPLIED')), JSON.stringify(o.map((r) => r.acks.map((a) => a.state))))

  const inv = async (R) => (await deviceGet({ url, ca: caPem, path: '/offline-devices/sync/inventory', device: R.d, instanceId: inst })).body
  const seen = (i, p) => i?.items?.find((x) => x.productId === p.id)?.sellable
  const i1 = await inv(R1)
  step('A1. both registers read the exact shared availability (1.000 kg, 10.000 L, 50.000 m, 20 pieces) from the Edge', [seen(i1, Pkg), seen(i1, Pl), seen(i1, Pm), seen(i1, Ppc)].map((x) => new Decimal(x ?? NaN).toFixed(3)).join() === '1.000,10.000,50.000,20.000', JSON.stringify([seen(i1, Pkg), seen(i1, Pl), seen(i1, Pm), seen(i1, Ppc)]))

  // The headline scenario: 1.000 kg, two registers ask 0.600 kg at once.
  const a = R1.term.sale([line(Pkg, '0.600')], { exact: true, tendered: '100.00' }), b = R2.term.sale([line(Pkg, '0.600')], { exact: true, tendered: '100.00' })
  const [ra, rb] = await Promise.all([push(R1, [a]), push(R2, [b])])
  const states = [st(ra, a)?.state, st(rb, b)?.state].sort(), loser = st(ra, a)?.state === 'APPLIED' ? st(rb, b) : st(ra, a)
  const winnerOp = st(ra, a)?.state === 'APPLIED' ? a : b, loserOp = winnerOp === a ? b : a
  const orders = await db.posOrder.findMany({ where: { companyId: A, lines: { some: { productId: Pkg.id } } }, include: { payments: true, receipts: true } })
  const moves = await db.catalogStockMovement.findMany({ where: { companyId: A, productId: Pkg.id } })
  const loserRows = await db.posPayment.count({ where: { orderId: loserOp.payload.saleId } }) + await db.posReceipt.count({ where: { orderId: loserOp.payload.saleId } })
  step('A2. 1.000 kg, two registers ask 0.600 kg at once: exactly one is confirmed, the other is refused INSUFFICIENT_STOCK, 0.400 kg remain; one order, one payment, one folio, one ledger outflow; the loser leaves nothing',
    states.join() === 'APPLIED,RECONCILE' && loser?.reasonCode === 'INSUFFICIENT_STOCK' && (await stockOf(Pkg)).eq('0.4') && orders.length === 1 && orders[0].payments.length === 1 && orders[0].receipts.length === 1
      && moves.filter((m) => new Decimal(m.quantityDelta.toString()).eq('-0.6')).length === 1 && loserRows === 0, `${states} ${loser?.reasonCode} stock=${await stockOf(Pkg)} orders=${orders.length} moves=${moves.length} loserRows=${loserRows}`)
  const ol = await db.posOrderLine.findFirst({ where: { orderId: orders[0].id } })
  step('A3. the confirmed sale keeps its exact line: 0.600 kg x 89.90 = 53.94, unit KG', new Decimal(ol.quantity.toString()).eq('0.6') && ol.quantityUnit === 'KG' && new Decimal(orders[0].totalAmount.toString()).eq('53.94'), `${ol.quantity} ${ol.quantityUnit} ${orders[0].totalAmount}`)

  // Retry (lost reply): same operation, nothing applied twice.
  const again = await push(winnerOp === a ? R1 : R2, [winnerOp])
  const ordersAfter = await db.posOrder.count({ where: { companyId: A, lines: { some: { productId: Pkg.id } } } })
  step('A4. the winner is sent again (lost reply): same result, still one order, stock unchanged', again.acks.every((x) => x.state === 'APPLIED' || x.state === 'DUPLICATE') && ordersAfter === 1 && (await stockOf(Pkg)).eq('0.4'), JSON.stringify(again.acks.map((x) => x.state)))

  // A mixed cart: kg + L + m + piece.
  const mixed = R1.term.sale([line(Pkg, '0.150'), line(Pl, '2.500', '30.00'), line(Pm, '3.200', '12.50'), line(Ppc, '2', '100.00')], { exact: true })
  const rm = await push(R1, [mixed])
  const after = await Promise.all([Pkg, Pl, Pm, Ppc].map(stockOf))
  step('A5. a mixed cart (0.150 kg, 2.500 L, 3.200 m, 2 pieces) is applied once and consumes exactly each quantity', st(rm, mixed)?.state === 'APPLIED' && after.map((x) => x.toFixed(3)).join() === '0.250,7.500,46.800,18.000', `${st(rm, mixed)?.state} ${after.map((x) => x.toFixed(3))}`)

  // Refusals.
  const noContract = R2.term.sale([line(Pl, '1.000', '30.00')], { exact: false })
  const rnc = await push(R2, [noContract])
  step('A6. a register that did not declare exact-v1 cannot sell a measured item: refused UNIT_NOT_SUPPORTED_OFFLINE, nothing consumed', st(rnc, noContract)?.reasonCode === 'UNIT_NOT_SUPPORTED_OFFLINE' && (await stockOf(Pl)).eq('7.5'), `${st(rnc, noContract)?.reasonCode} ${await stockOf(Pl)}`)
  const badStep = R2.term.sale([line(Pm, '0.250', '12.50')], { exact: true })
  const rbs = await push(R2, [badStep])
  step('A7. a quantity that breaks the product increment (0.250 m with step 0.100) is refused QUANTITY_RULE', st(rbs, badStep)?.reasonCode === 'QUANTITY_RULE' && (await stockOf(Pm)).eq('46.8'), `${st(rbs, badStep)?.reasonCode} ${await stockOf(Pm)}`)
  const exact = R2.term.sale([line(Pkg, '0.250')], { exact: true })
  const rex = await push(R2, [exact])
  step('A8. exact exhaustion: the last 0.250 kg are sold and the ledger shows 0.000 (never negative)', st(rex, exact)?.state === 'APPLIED' && (await stockOf(Pkg)).eq('0'), `${st(rex, exact)?.state} ${await stockOf(Pkg)}`)
  const over = R1.term.sale([line(Pkg, '0.050')], { exact: true })
  const rov = await push(R1, [over])
  step('A9. one more 0.050 kg over an empty ledger is refused INSUFFICIENT_STOCK', st(rov, over)?.reasonCode === 'INSUFFICIENT_STOCK' && (await stockOf(Pkg)).eq('0'), `${st(rov, over)?.reasonCode}`)

  // Restart: the shared inventory survives.
  const before = JSON.stringify([await stockOf(Pl), await stockOf(Pm), await stockOf(Pkg)])
  await edge.stop?.()
  edge = await startEdgeProcess({ dataDir, databaseUrl: B.databaseUrl })
  const i2 = await deviceGet({ url: edge.url, ca: caPem, path: '/offline-devices/sync/inventory', device: R2.d, instanceId: inst }).then((r) => r.body).catch(() => null)
  step('A10. after restarting the Edge the shared availability is the same (7.500 L, 46.800 m, 0.000 kg)', i2 && [seen(i2, Pl), seen(i2, Pm), seen(i2, Pkg)].map((x) => new Decimal(x ?? NaN).toFixed(3)).join() === '7.500,46.800,0.000' && before === JSON.stringify([await stockOf(Pl), await stockOf(Pm), await stockOf(Pkg)]), JSON.stringify(i2 && [seen(i2, Pl), seen(i2, Pm), seen(i2, Pkg)]))
} catch (e) { failed = true; console.log('LAB ERROR', e?.stack ?? e) } finally {
  await edge?.stop?.().catch(() => {})
  await B?.stop?.().catch(() => {})
  rmSync(work, { recursive: true, force: true })
}
console.log(`RESULT: ${failed ? 'FAIL' : 'PASS'}`)
process.exit(failed ? 1 : 0)
