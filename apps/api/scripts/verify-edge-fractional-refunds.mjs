#!/usr/bin/env node
// F05-C0 CP4-C: fractional REFUNDS on a PERMANENT Edge: one register sells, another refunds, two refund concurrently. Shared ledger, real Edge. Real Edge process (HTTPS, own CA) + disposable
// PostgreSQL 18 + synthetic registers that build the envelopes the Rust runtime journals. The Windows registers: see edge-pos-lab.mjs.
//   node apps/api/scripts/verify-edge-fractional-refunds.mjs     -> RESULT: PASS|FAIL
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

const work = mkdtempSync(join(tmpdir(), 'runly-cp4c-edge-'))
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
  const Pkg = await product('Frijol', '25.000')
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

  const alloc = (T, Q, c) => (T * BigInt(c) * 2n + BigInt(Q)) / (2n * BigInt(Q)) // independent cumulative half-up allocation: cents x thousandths
  const TOTAL = 7642n, cents = (op) => BigInt(op.payload.totals.totalAmount.replace('.', ''))
  const sale = R1.term.sale([line(Pkg, '0.850')], { exact: true, tendered: '100.00' })
  const rs = await push(R1, [sale])
  const folioText = (await db.posReceipt.findFirst({ where: { orderId: sale.payload.saleId, kind: 'SALE' } })).folioText
  step('B1. register 1 sells 0.850 kg on the Edge: $76.42, stock 24.150', st(rs, sale)?.state === 'APPLIED' && (await stockOf(Pkg)).eq('24.15'), `${st(rs, sale)?.state} ${await stockOf(Pkg)}`)
  const lookup = async (R, id) => (await deviceGet({ url, ca: caPem, path: `/offline-devices/sync/sales/${encodeURIComponent(id)}`, device: R.d, instanceId: inst })).body?.sale
  const pseudo = (s) => ({ opId: s.saleId, payload: { saleId: s.saleId, folio: { text: s.folio }, lines: s.lines.map((l) => ({ lineId: l.lineId, quantity: new Decimal(l.quantity).toFixed(3), totalAmount: Number(l.totalAmount).toFixed(2), taxAmount: Number(l.taxAmount).toFixed(2), snapshot: { itemId: l.variantId ?? l.productId, productId: l.productId, variantId: l.variantId ?? null, sku: l.sku ?? 'SKU-1', name: l.name ?? 'Frijol', currency: 'MXN', unitPrice: l.unitPrice ?? '89.90' } })) } })
  const found = await lookup(R2, folioText)
  const line0 = found?.lines?.[0]
  step('B2. register 2 finds the sale of register 1 by folio with its exact line (0.850 kg, 76.42, nothing returned)', found && new Decimal(line0.quantity).eq('0.85') && new Decimal(line0.returnedQuantity).eq(0) && Number(line0.totalAmount).toFixed(2) === '76.42', JSON.stringify(line0).slice(0, 200))
  const mk = (R, qty, before, o = {}) => R.term.refund(pseudo(found), [{ line: 0, qty, unit: 'KG', disposition: o.disposition ?? 'RESALABLE' }], { approver: B.users.supervisor, returnedBefore: { [line0.lineId]: before }, exact: o.exact ?? true })
  const r1 = mk(R2, '0.300', '0.000')
  const rr1 = await push(R2, [r1])
  const ord1 = await db.posOrder.findUnique({ where: { id: sale.payload.saleId }, include: { lines: true } })
  step('B3. register 2 refunds 0.300 kg: $26.97 (oracle), stock back to 24.450, line returned 0.300, one REFUND_OUT in register 2 only', st(rr1, r1)?.state === 'APPLIED' && cents(r1) === alloc(TOTAL, 850, 300) && r1.payload.totals.totalAmount === '26.97' && (await stockOf(Pkg)).eq('24.45') && new Decimal(ord1.lines[0].returnedQuantity).eq('0.3') && ord1.refundedAmount.toFixed(2) === '26.97'
    && (await db.posCashMovement.count({ where: { kind: 'REFUND_OUT', session: { terminalId: T2 } } })) === 1 && (await db.posCashMovement.count({ where: { kind: 'REFUND_OUT', session: { terminalId: T1 } } })) === 0, `${st(rr1, r1)?.state}/${st(rr1, r1)?.reasonCode} ${r1.payload.totals.totalAmount} ${await stockOf(Pkg)}`)
  // Both registers refund 0.400 kg at the same time; only 0.550 kg remain, so exactly one fits.
  const a = mk(R1, '0.400', '0.300'), b = mk(R2, '0.400', '0.300')
  const [ra, rb] = await Promise.all([push(R1, [a]), push(R2, [b])])
  const sts = [st(ra, a)?.state, st(rb, b)?.state].sort()
  const ord2 = await db.posOrder.findUnique({ where: { id: sale.payload.saleId }, include: { lines: true } })
  step('B4. two registers refund 0.400 kg at once with 0.550 kg left: exactly one is applied, returned 0.700 kg, stock 24.850, money = cumulative allocation of 0.700 kg', sts.join() === 'APPLIED,RECONCILE' && new Decimal(ord2.lines[0].returnedQuantity).eq('0.7') && (await stockOf(Pkg)).eq('24.85') && ord2.refundedAmount.toFixed(2) === (Number(alloc(TOTAL, 850, 700)) / 100).toFixed(2), `${sts} returned=${ord2.lines[0].returnedQuantity} stock=${await stockOf(Pkg)} refunded=${ord2.refundedAmount}`)
  const loserAck = [st(ra, a), st(rb, b)].find((x) => x?.state !== 'APPLIED')
  step('B5. the refused one says why and left no refund, cash movement or stock behind', /REFUND_EXCEEDS_QUANTITY|REFUND_EXCEEDS_AMOUNT|REFUND_STALE/.test(String(loserAck?.reasonCode)) && (await db.posRefund.count({ where: { orderId: sale.payload.saleId } })) === 2 && (await db.posCashMovement.count({ where: { kind: 'REFUND_OUT' } })) === 2, `${loserAck?.reasonCode}`)
  const last = mk(R1, '0.150', '0.700')
  const rl = await push(R1, [last])
  const refunds = await db.posRefund.findMany({ where: { orderId: sale.payload.saleId } })
  const ord3 = await db.posOrder.findUnique({ where: { id: sale.payload.saleId } })
  step('B6. the remaining 0.150 kg exhausts the line: refunds add up to exactly $76.42, order REFUNDED, stock back to 25.000', st(rl, last)?.state === 'APPLIED' && refunds.reduce((x, r) => x + BigInt(r.amount.toFixed(2).replace('.', '')), 0n) === TOTAL && ord3.status === 'REFUNDED' && (await stockOf(Pkg)).eq('25'), `${st(rl, last)?.state}/${st(rl, last)?.reasonCode} ${refunds.map((r) => r.amount)} ${ord3.status} ${await stockOf(Pkg)}`)
  const again = await push(R2, [r1]), again2 = await push(R1, [last])
  step('B7. replaying applied refunds (lost replies) adds nothing: 3 refunds, 3 REFUND_OUT, stock 25.000', [...again.acks, ...again2.acks].every((x) => x.state === 'APPLIED' || x.state === 'DUPLICATE') && (await db.posRefund.count({ where: { orderId: sale.payload.saleId } })) === 3 && (await db.posCashMovement.count({ where: { kind: 'REFUND_OUT' } })) === 3 && (await stockOf(Pkg)).eq('25'), JSON.stringify([...again.acks, ...again2.acks].map((x) => x.state)))
  const sale2 = R1.term.sale([line(Pkg, '0.500')], { exact: true, tendered: '100.00' }); await push(R1, [sale2])
  const f2 = await lookup(R2, (await db.posReceipt.findFirst({ where: { orderId: sale2.payload.saleId, kind: 'SALE' } })).folioText)
  const noC = R2.term.refund(pseudo(f2), [{ line: 0, qty: '0.100', unit: 'KG' }], { approver: B.users.supervisor, returnedBefore: { [f2.lines[0].lineId]: '0.000' }, exact: false })
  const rnc = await push(R2, [noC])
  step('B8. a register that did not declare exact-v1 cannot refund a measured line: refused, nothing moves', st(rnc, noC)?.state !== 'APPLIED' && /UNIT_NOT_SUPPORTED_OFFLINE|REFUND_MISMATCH|LINES_INVALID|ENVELOPE/.test(String(st(rnc, noC)?.reasonCode)) && (await stockOf(Pkg)).eq('24.5'), `${st(rnc, noC)?.state}/${st(rnc, noC)?.reasonCode} ${await stockOf(Pkg)}`)
} catch (e) { failed = true; console.log('LAB ERROR', e?.stack ?? e) } finally {
  await edge?.stop?.().catch(() => {})
  await B?.stop?.().catch(() => {})
  rmSync(work, { recursive: true, force: true })
}
console.log(`RESULT: ${failed ? 'FAIL' : 'PASS'}`)
process.exit(failed ? 1 : 0)
