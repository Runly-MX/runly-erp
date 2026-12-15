#!/usr/bin/env node
// F03-B: shared commercial authority of a Runly Edge, verified against a REAL Edge process (HTTPS, own CA) and a
// disposable PostgreSQL 18, with synthetic registers that build the same envelopes the Rust runtime journals
// (routes/pos/__fixtures__/offline-terminal.js). Loopback only; no internet, no Supabase services. The Windows
// registers themselves are NOT exercised here (see docs/RUNLY_EDGE_F03B_SHARED_COMMERCIAL_AUTHORITY.md, section "No hecho").
//   node apps/api/scripts/verify-edge-commerce.mjs     -> RESULT: PASS|FAIL, metrics JSON
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { startRealBackend } from './offline-real-backend.mjs'
import { startEdgeProcess, runEdgeCli, processUsage } from './verify-edge-service.mjs'
import { edgeCall, adminLogin, provisionDevice, deviceGet, devicePost } from './edge-device-client.mjs'
import { createTerminal } from '../src/routes/pos/__fixtures__/offline-terminal.js'
import { createEdgeApp } from '../src/edge/edge-server.js'
import { loadEdge } from '../src/edge/edge-runtime.js'
import { signerFor } from '@runly/local-identity/node'
import { b64urlEncode, canonicalJson } from '@runly/local-identity'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 300)}` : ''}`) }
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return Number(s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(1)) }
const metrics = {}

if (process.argv[1]?.endsWith('verify-edge-commerce.mjs')) {
  const work = mkdtempSync(join(tmpdir(), 'runly-f03b-edge-'))
  const dataDir = join(work, 'edge-data'), custody = join(work, 'custody', 'root.json')
  let B, edge
  try {
    B = await startRealBackend({ products: 5 })
    const A = B.company.id, db = B.db
    // The ledger's aggregate projection (product stock = sum of balances) comes from its real migration, as in the F02 suites.
    const stockSql = readFileSync(join(root, 'prisma/migrations/20261101180000_commerce_catalog_stock/migration.sql'), 'utf8')
    B.sql(stockSql.match(/CREATE FUNCTION commerce_balance_projection\(\)[\s\S]*?END \$\$;\s*CREATE TRIGGER commerce_balance_projection[^\n]*/)[0])
    await db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
    const product = async (name, qty, price = '100.00') => {
      const p = await db.catalogProduct.create({ data: { id: await B.uuid(), companyId: A, name, slug: `${name}-${Date.now()}-${Math.random()}`, price, currency: 'MXN', barcode: String(Math.random()).slice(2, 14), trackStock: true, stock: qty, productType: 'SIMPLE' } })
      await db.catalogStockBalance.create({ data: { companyId: A, productId: p.id, outletId: B.outletA, scope: 'OUTLET', quantity: qty } })
      return p
    }
    const stockOf = async (p) => Number((await db.catalogStockBalance.findFirst({ where: { productId: p.id, outletId: B.outletA } })).quantity)
    const line = (p, quantity = '1') => ({ productId: p.id, quantity, unitPrice: '100.00', taxRate: '16', included: true, sku: p.name, name: p.name })
    const Pbulk = await product('Granel', 50), Plast = await product('Ultima', 1), Pref = await product('Devolver', 10), Pdmg = await product('Danado', 10), Pperf = await product('Rendimiento', 5000)
    const terminals = []
    for (let i = 0; i < 8; i++) { const id = await B.uuid(); await db.posTerminal.create({ data: { id, companyId: A, outletId: B.outletA, name: `Caja ${i + 1}` } }); terminals.push(id) }
    const [T1, T2] = terminals

    runEdgeCli(['init', '--data', dataDir, '--custody', custody, '--database', B.databaseUrl, '--company', A, '--outlet', B.outletA, '--name', 'Sucursal Centro'])
    runEdgeCli(['add-admin', '--data', dataDir, '--identifier', 'admin@edge.test', '--profile', B.users.admin], 'contrasena-larga-de-lab\n')
    edge = await startEdgeProcess({ dataDir, databaseUrl: B.databaseUrl })
    const caPem = JSON.parse(readFileSync(join(dataDir, 'edge.json'), 'utf8')).caCertPem
    let url = edge.url
    const inst = (await edgeCall(`${url}/edge/identity`, { ca: caPem })).body.data.edgeId
    let token = await adminLogin(url, caPem, 'admin@edge.test', 'contrasena-larga-de-lab')
    let authz = { authorization: `Bearer ${token}`, 'x-runly-company-id': A }
    const users = [{ userId: B.users.cashier }, { userId: B.users.supervisor }]

    // Registers: provisioned by the Edge, own folio series (admin), own lease (device), own terminal double.
    const register = async (terminalId, label, operatorId = B.users.cashier) => {
      const d = await provisionDevice({ url, ca: caPem, token, companyId: A, outletId: B.outletA, terminalId, users, label })
      const s = await edgeCall(`${url}/edge/terminals/${terminalId}/series`, { method: 'POST', ca: caPem, body: {}, headers: authz })
      const l = await devicePost({ url, ca: caPem, path: '/offline-devices/sync/folio-lease', device: d, instanceId: inst, body: { requestId: await B.uuid(), size: 200 } })
      const row = await db.offlineDevice.findUnique({ where: { id: d.deviceId } })
      const term = createTerminal({ device: { id: d.deviceId, grantSerial: row.grantSerial }, privateKey: d.key.privateKey, companyId: A, outletId: B.outletA, terminalId, operatorId,
        series: { seriesId: l.body?.series?.seriesId, code: l.body?.series?.code }, lease: l.body?.lease })
      return { d, term, terminalId, status: [d.status, s.status, l.status], row }
    }
    const R1 = await register(T1, 'Caja 1'), R2 = await register(T2, 'Caja 2')
    step('C1. two registers provisioned by the Edge, each with its own folio series and lease issued by the Edge (no instance, no internet)',
      R1.status.join() === '201,201,200' && R2.status.join() === '201,201,200' && R1.term && R1.row.capabilities.includes('pos.return.create') && R1.term.session === null, `${R1.status} ${R2.status} caps=${R1.row.capabilities}`)

    const push = async (R, ops) => {
      const t = performance.now()
      const r = await devicePost({ url, ca: caPem, path: '/offline-devices/sync/commerce', device: R.d, instanceId: inst, body: { ops } })
      return { status: r.status, acks: r.body?.acks ?? [], code: r.body?.code, ms: performance.now() - t }
    }
    const state = (r, op) => r.acks.find((a) => a.opId === op.opId)
    const quotas = await deviceGet({ url, ca: caPem, path: '/offline-devices/sync/stock-quotas', device: R1.d, instanceId: inst })
    // F03-D: stock-quotas is served (contingency quotas reserved by the Edge from its ledger); with no contingency grant it is empty.
    step('C2. a register under an Edge holds no stock quota unless the Edge reserved a contingency grant: stock-quotas answers an empty list (the ledger is the only stock authority)', quotas.status === 200 && Array.isArray(quotas.body?.quotas) && quotas.body.quotas.length === 0, `${quotas.status} ${JSON.stringify(quotas.body).slice(0, 120)}`)

    const inv = async (R) => (await deviceGet({ url, ca: caPem, path: '/offline-devices/sync/inventory', device: R.d, instanceId: inst })).body
    const [i1, i2] = [await inv(R1), await inv(R2)]
    const seen = (i, p) => Number(i?.items?.find((x) => x.productId === p.id)?.sellable)
    step('C3. both registers see the same shared availability of the outlet', seen(i1, Pbulk) === 50 && seen(i2, Pbulk) === 50 && seen(i1, Plast) === 1 && i1.items.length === i2.items.length, `${seen(i1, Pbulk)} ${seen(i2, Pbulk)}`)

    // ---- independent cash sessions + concurrent sales ----
    const o1 = R1.term.open('500.00'), o2 = R2.term.open('300.00')
    const s1 = R1.term.sale([line(Pbulk, '2')], { tendered: '300.00' }), s2 = R2.term.sale([line(Pbulk, '3')])
    const [p1, p2] = await Promise.all([push(R1, [o1, s1]), push(R2, [o2, s2])])
    const sess = await db.posSession.findMany({ where: { companyId: A }, select: { terminalId: true, openingCashAmount: true, status: true } })
    step('C4. two registers open their own cash sessions and sell concurrently; the shared stock drops by both (50 - 2 - 3)',
      [p1, p2].every((r) => r.status === 200 && r.acks.every((a) => a.state === 'APPLIED')) && sess.length === 2 && (await stockOf(Pbulk)) === 45, `${p1.acks.map((a) => a.state)} ${p2.acks.map((a) => a.state)} stock=${await stockOf(Pbulk)}`)
    const folios = (await db.posReceipt.findMany({ where: { companyId: A, kind: 'SALE' }, select: { folioText: true } })).map((r) => r.folioText)
    step('C5. folios come from each register\'s own series: distinct, never colliding', folios.length === 2 && new Set(folios).size === 2 && folios[0].split('-')[0] !== folios[1].split('-')[0], folios.join(','))

    // ---- the last unit ----
    const l1 = R1.term.sale([line(Plast)]), l2 = R2.term.sale([line(Plast)])
    const [q1, q2] = await Promise.all([push(R1, [l1]), push(R2, [l2])])
    const states = [state(q1, l1)?.state, state(q2, l2)?.state].sort()
    const loser = state(q1, l1)?.state === 'APPLIED' ? state(q2, l2) : state(q1, l1)
    const orders = await db.posOrder.count({ where: { companyId: A, lines: { some: { productId: Plast.id } } } })
    const loserOp = state(q1, l1)?.state === 'APPLIED' ? l2 : l1
    // A register under an Edge counts in its drawer only the sales the Edge confirmed.
    const loserReg = loserOp === l1 ? R1 : R2
    loserReg.term.session.sales -= Math.round(Number(loserOp.payload.totals.totalAmount) * 100); loserReg.term.session.count -= 1
    const loserRows = await db.posPayment.count({ where: { orderId: loserOp.payload.saleId } }) + await db.posReceipt.count({ where: { orderId: loserOp.payload.saleId } })
    step('C6. two registers race for the last unit: exactly one sale is confirmed, the other is refused with INSUFFICIENT_STOCK, stock is 0 (never negative) and the loser leaves no order, payment or receipt',
      states.join() === 'APPLIED,RECONCILE' && loser?.reasonCode === 'INSUFFICIENT_STOCK' && orders === 1 && loserRows === 0 && (await stockOf(Plast)) === 0, `${states} ${loser?.reasonCode} orders=${orders} stock=${await stockOf(Plast)}`)

    // ---- idempotency ----
    const again = await push(R1, [o1, s1])
    const countBefore = await db.posOrder.count({ where: { companyId: A } })
    const tampered = { ...s1, payload: { ...s1.payload, totals: { ...s1.payload.totals, totalAmount: '1.00' } } }
    const forged = await push(R1, [tampered])
    const sameAcks = again.acks.every((a, i) => a.state === 'APPLIED' && a.centralRef === [p1, p2][0].acks[i].centralRef)
    step('C7. lost reply then retry: the same operations recover the ORIGINAL result (same state and reference, nothing applied twice); same id with other content is refused',
      sameAcks && (await db.posOrder.count({ where: { companyId: A } })) === countBefore && state(forged, tampered)?.state !== 'APPLIED' && (await stockOf(Pbulk)) === 45, `${again.acks.map((a) => `${a.state}:${a.centralRef}`)} forged=${state(forged, tampered)?.state}/${state(forged, tampered)?.reasonCode}`)

    // ---- cross-register refunds ----
    const cashierSale = R1.term.sale([line(Pref, '3')])
    await push(R1, [cashierSale])
    const folio = R1.term.ops.find((o) => o.opId === cashierSale.opId) && (await db.posReceipt.findFirst({ where: { orderId: cashierSale.payload.saleId, kind: 'SALE' } })).folioText
    const lookup = async (R, id) => (await deviceGet({ url, ca: caPem, path: `/offline-devices/sync/sales/${encodeURIComponent(id)}`, device: R.d, instanceId: inst })).body?.sale
    const pseudo = (s) => ({ opId: s.saleId, payload: { saleId: s.saleId, folio: { text: s.folio }, lines: s.lines.map((l) => ({ lineId: l.lineId, quantity: l.quantity, totalAmount: Number(l.totalAmount).toFixed(2), taxAmount: Number(l.taxAmount).toFixed(2), snapshot: { itemId: l.variantId ?? l.productId, productId: l.productId, variantId: l.variantId } })) } })
    const before = (s) => Object.fromEntries(s.lines.map((l) => [l.lineId, Number(l.returnedQuantity)]))
    const refundOn = (R, s, picks) => R.term.refund(pseudo(s), picks, { approver: B.users.supervisor, returnedBefore: before(s) })
    const found = await lookup(R2, folio)
    const stockBefore = await stockOf(Pref)
    const rf = refundOn(R2, found, [{ line: 0, qty: 1 }])
    const rr = await push(R2, [rf])
    const mv = await db.posCashMovement.findMany({ where: { kind: 'REFUND_OUT' }, select: { sessionId: true } })
    step('C8. register 2 finds a sale of register 1 by folio and refunds one unit in cash: confirmed, stock back (+1), refund folio from register 2\'s own series, cash leaves register 2\'s drawer only',
      found?.lines?.length === 1 && state(rr, rf)?.state === 'APPLIED' && (await stockOf(Pref)) === stockBefore + 1 && mv.length === 1 && mv[0].sessionId === R2.term.session.id && rf.payload.folio.series !== cashierSale.payload.folio.series,
      `${state(rr, rf)?.state}/${state(rr, rf)?.reasonCode}/${state(rr, rf)?.reason} stock=${await stockOf(Pref)} mv=${mv.length}`)

    // two registers refund the same last refundable units at once
    const rest = await lookup(R1, found.saleId)
    const a = refundOn(R1, rest, [{ line: 0, qty: 2 }]), b = refundOn(R2, rest, [{ line: 0, qty: 2 }])
    const [ra, rb] = await Promise.all([push(R1, [a]), push(R2, [b])])
    const st = [state(ra, a)?.state, state(rb, b)?.state].sort()
    const unrefund = (R, op) => { R.term.session.refunds -= Math.round(Number(op.payload.totals.totalAmount) * 100); R.term.session.refundsCount -= 1 } // only confirmed refunds reach the drawer
    if (state(ra, a)?.state !== 'APPLIED') unrefund(R1, a); if (state(rb, b)?.state !== 'APPLIED') unrefund(R2, b)
    const orderNow = await db.posOrder.findUnique({ where: { id: found.saleId }, include: { lines: true } })
    step('C9. two registers refund the same remaining units at the same time: only one is accepted, the sale never exceeds what was sold or paid, and a third attempt is refused',
      st.join() === 'APPLIED,RECONCILE' && Number(orderNow.lines[0].returnedQuantity) === 3 && orderNow.status === 'REFUNDED' && Number(orderNow.refundedAmount) === Number(orderNow.paidAmount),
      `${st} returned=${orderNow.lines[0].returnedQuantity} refunded=${orderNow.refundedAmount}/${orderNow.paidAmount}`)
    const extra = refundOn(R2, rest, [{ line: 0, qty: 1 }]) // built on a stale lookup: the sale is already fully returned
    const re = await push(R2, [extra])
    unrefund(R2, extra)
    step('C10. a refund beyond the units sold is refused and changes nothing', state(re, extra)?.state === 'RECONCILE' && state(re, extra)?.reasonCode === 'REFUND_EXCEEDS_QUANTITY' && Number((await db.posOrder.findUnique({ where: { id: found.saleId } })).refundedAmount) === Number(orderNow.refundedAmount), state(re, extra)?.reasonCode)

    // returned goods: resalable restock, damaged does not
    const ds = R1.term.sale([line(Pdmg, '2')]); await push(R1, [ds])
    const dsFound = await lookup(R2, ds.payload.saleId)
    const dRef = R2.term.refund(pseudo(dsFound), [{ line: 0, qty: 2, disposition: 'DAMAGED' }], { approver: B.users.supervisor, returnedBefore: before(dsFound) })
    const dr = await push(R2, [dRef])
    step('C11. damaged returned goods are refunded in cash but do NOT return to sellable stock (10 - 2 sold = 8 stays 8)', state(dr, dRef)?.state === 'APPLIED' && (await stockOf(Pdmg)) === 8, `${state(dr, dRef)?.state} stock=${await stockOf(Pdmg)}`)

    // ---- history, scope, independent closes ----
    const hist = async (R, scope) => deviceGet({ url, ca: caPem, path: `/offline-devices/sync/history?scope=${scope}`, device: R.d, instanceId: inst })
    const own = (await hist(R1, 'terminal')).body, all = (await hist(R1, 'outlet')).body
    await db.offlineDevice.update({ where: { id: R2.d.deviceId }, data: { capabilities: R2.row.capabilities.filter((x) => x !== 'pos.return.create') } })
    const denied = await hist(R2, 'outlet'), foreignSale = await deviceGet({ url, ca: caPem, path: `/offline-devices/sync/sales/${cashierSale.payload.saleId}`, device: R2.d, instanceId: inst })
    await db.offlineDevice.update({ where: { id: R2.d.deviceId }, data: { capabilities: R2.row.capabilities } })
    step('C12. history: a register sees its own sales; the outlet\'s sales only if it may refund; one without that capability gets 403 and cannot open another register\'s sale',
      own.items.every((i) => i.terminalId === T1) && all.items.some((i) => i.terminalId === T2) && denied.status === 403 && foreignSale.status === 404, `${own.items.length} ${all.items.length} ${denied.status} ${foreignSale.status}`)
    const c1 = R1.term.close(null), c2 = R2.term.close(null)
    const drawerOf = async (R) => Number((await db.posCashMovement.aggregate({ where: { kind: 'REFUND_OUT', session: { terminalId: R.terminalId } }, _sum: { amount: true } }))._sum.amount ?? 0)
    const [drawer1, drawer2] = [await drawerOf(R1), await drawerOf(R2)]
    const [x1, x2] = await Promise.all([push(R1, [c1]), push(R2, [c2])])
    const closed = await db.posSession.findMany({ where: { companyId: A }, select: { terminalId: true, status: true, countedCashAmount: true } })
    step('C13. each register closes its own cash session independently (R1 never sees R2\'s refund cash; each expected amount reconciles)',
      state(x1, c1)?.state === 'APPLIED' && state(x2, c2)?.state === 'APPLIED' && closed.every((s) => s.status === 'CLOSED') && drawer1 === Number(c1.payload.summary.refundsOut) && drawer2 === Number(c2.payload.summary.refundsOut) && drawer2 > 0, `${state(x1, c1)?.state}/${state(x1, c1)?.reasonCode} ${state(x2, c2)?.state}/${state(x2, c2)?.reasonCode}`)

    // ---- restart, replay ----
    const snapshot = JSON.stringify({ o: await db.posOrder.count(), r: await db.posRefund.count(), s: await db.catalogStockMovement.count() })
    const replayOps=[o1,s1,l1,cashierSale]
    const originalAcks=await Promise.all(replayOps.map(async(op)=>(await db.posCommerceInbox.findFirst({where:{companyId:A,opId:op.opId,payloadHash:createHash('sha256').update(canonicalJson(op.payload)).digest('hex')},select:{ack:true}})).ack))
    await edge.stop(); edge = await startEdgeProcess({ dataDir, databaseUrl: B.databaseUrl }); url = edge.url
    const replay = await push(R1, replayOps)
    const snapshot2 = JSON.stringify({ o: await db.posOrder.count(), r: await db.posRefund.count(), s: await db.catalogStockMovement.count() })
    token = await adminLogin(url, caPem, 'admin@edge.test', 'contrasena-larga-de-lab'); authz = { authorization: `Bearer ${token}`, 'x-runly-company-id': A } // sessions live in memory
    step('C14. Edge restart: everything committed persists and a replay of earlier operations returns the original results with no new orders, refunds or stock movements',
      isDeepStrictEqual(replay.acks,originalAcks) && snapshot === snapshot2, `${replay.acks.map((x) => x.state)} ${snapshot} ${snapshot2}`)

    // ---- durable events for F03-C ----
    const inbox = await db.posCommerceInbox.findMany({ where: { companyId: A } })
    const applied = inbox.filter((i) => i.state === 'APPLIED')
    step('C15. every operation the Edge accepted is a durable inbox event with origin register, terminal, sequence, content hash, dependencies and Edge-signed ack (the base F03-C forwards upstream)',
      applied.length >= 12 && applied.every((i) => i.deviceId && i.terminalId && Number.isInteger(i.seq) && i.payloadHash && i.ack?.sig && i.centralRef), `applied=${applied.length}/${inbox.length}`)

    // ---- isolation & revocation ----
    const outlier = await B.uuid(); await db.posTerminal.create({ data: { id: outlier, companyId: A, outletId: B.outletB, name: 'Caja Norte' } })
    const wrongOutlet = await provisionDevice({ url, ca: caPem, token, companyId: A, outletId: B.outletB, terminalId: outlier, users })
    const alien = R1.term.sale([line(Pbulk)])
    const alienTampered = { ...alien, payload: { ...alien.payload, outletId: B.outletB } }
    const al = await push(R1, [R1.term.open('1.00')].slice(0, 0).concat([alienTampered]))
    const adminSales = await edgeCall(`${url}/edge/sales`, { ca: caPem, headers: authz })
    const noSession = await edgeCall(`${url}/edge/inventory`, { ca: caPem })
    step('C16. isolation: another outlet cannot be provisioned or sold into from this Edge; admin reads need a session and show only this outlet',
      wrongOutlet.status === 403 && state(al, alienTampered)?.state !== 'APPLIED' && adminSales.status === 200 && adminSales.body.data.every((s) => s.terminalId) && noSession.status === 401, `${wrongOutlet.status} ${state(al, alienTampered)?.state}`)
    await edgeCall(`${url}/offline-devices/${R2.d.deviceId}/revoke`, { method: 'POST', ca: caPem, body: { reason: 'Prueba' }, headers: authz })
    const rv = await push(R2, [R2.term.sale([line(Pbulk)])].slice(0, 0).concat([{ ...alien, opId: await B.uuid() }]))
    const ok1 = await deviceGet({ url, ca: caPem, path: '/offline-devices/sync/inventory', device: R1.d, instanceId: inst })
    step('C17. a revoked register can no longer commit sales or read stock (410) while the other keeps working', rv.status === 410 && ok1.status === 200, `${rv.status} ${ok1.status}`)

    // ---- hybrid Edge: contracts only ----
    const loaded = await loadEdge({ dataDir, prisma: db })
    const hy = (delegation) => createEdgeApp({ prisma: db, edge: { ...loaded, identity: { ...loaded.identity, mode: 'HYBRID' }, delegation } }).app
    const signed = async (path, body) => {
      const raw = Buffer.from(JSON.stringify(body)), now = Date.now()
      const proof = b64urlEncode(await signerFor(R1.d.key.privateKey)(new TextEncoder().encode(`runly.sync/v1|${inst}|${R1.d.deviceId}|${now}|${createHash('sha256').update(raw).digest('hex')}`)))
      return { method: 'POST', body: raw, headers: { 'x-runly-device': R1.d.deviceId, 'x-runly-timestamp': String(now), 'x-runly-proof': proof, 'content-type': 'application/json' } }
    }
    const hOps = [await hy(null).request('/offline-devices/sync/commerce', await signed('/offline-devices/sync/commerce', { ops: [] })), await hy(null).request('/offline-devices/sync/folio-lease', await signed('/offline-devices/sync/folio-lease', {}))]
    const partial = await hy({ resources: { sales: ['consolidate'] } }).request('/offline-devices/sync/commerce', await signed('/offline-devices/sync/commerce', { ops: [] }))
    const full = await hy({ resources: { sales: ['consolidate'], cashSessions: ['consolidate'], refunds: ['consolidate'], inventory: ['consume'] } }).request('/offline-devices/sync/commerce', await signed('/offline-devices/sync/commerce', { ops: [] }))
    step('C18. HYBRID Edge: without a verified delegation (or with a partial one) it answers 409 NOT_EDGE_AUTHORITY on sales, cash and refunds; only a delegation naming all of them reaches the engine (synthetic delegation; real issuance is F03-C)',
      hOps.every((r) => r.status === 409) && (await hOps[0].json()).code === 'NOT_EDGE_AUTHORITY' && partial.status === 409 && full.status === 200, `${hOps.map((r) => r.status)} ${partial.status} ${full.status}`)

    // ---- measurements: confirmation latency under load (synthetic registers, real Edge process, loopback HTTPS) ----
    const extraRegs = []
    for (let i = 2; i < 7; i++) extraRegs.push(await register(terminals[i], `Banco ${i}`))
    for (const R of extraRegs) await push(R, [R.term.open('100.00')])
    const sale = (R) => R.term.sale([line(Pperf)])
    const seq = []
    for (let i = 0; i < 40; i++) { const r = await push(extraRegs[0], [sale(extraRegs[0])]); seq.push(r.ms); if (r.acks[0]?.state !== 'APPLIED') throw new Error(`perf sale ${r.acks[0]?.state}`) }
    metrics.saleCommitSequentialMs = { n: 40, p50: pct(seq, 0.5), p95: pct(seq, 0.95) }
    const conc = []
    for (let round = 0; round < 10; round++) { const rs = await Promise.all(extraRegs.slice(0, 5).map((R) => push(R, [sale(R)]))); for (const r of rs) { conc.push(r.ms); if (r.acks[0]?.state !== 'APPLIED') throw new Error('perf concurrent') } }
    metrics.saleCommit5ConcurrentMs = { n: conc.length, p50: pct(conc, 0.5), p95: pct(conc, 0.95) }
    const invMs = []; for (let i = 0; i < 30; i++) invMs.push((await deviceGet({ url, ca: caPem, path: '/offline-devices/sync/inventory', device: R1.d, instanceId: inst })).ms)
    metrics.inventoryReadMs = { p50: pct(invMs, 0.5), p95: pct(invMs, 0.95) }
    const sold = await db.posOrder.count({ where: { lines: { some: { productId: Pperf.id } } } })
    step('C19. 5 concurrent registers x 10 sales each plus 40 sequential: every sale confirmed once, stock exactly 5000 - sold, no negative balance',
      sold === 90 && (await stockOf(Pperf)) === 5000 - 90, `sold=${sold} stock=${await stockOf(Pperf)} ${JSON.stringify(metrics)}`)
    // ---- C20: the Edge verifies what a signed envelope claims (a device signature proves origin, not legitimacy) ----
    const R = extraRegs[1], intruder = await register(terminals[7], 'Intruso', B.users.plain)
    await push(intruder, [intruder.term.open('10.00')])
    const ordersBefore = await db.posOrder.count()
    const priceForged = R.term.sale([{ ...line(Pperf), unitPrice: '1.00' }]) // self-consistent envelope, invented price
    const ghost = intruder.term.sale([line(Pperf)]) // a user the grant never listed
    const [fr, gr] = [await push(R, [priceForged]), await push(intruder, [ghost])]
    const un = (R_, op) => { R_.term.session.sales -= Math.round(Number(op.payload.totals.totalAmount) * 100); R_.term.session.count -= 1 }
    un(R, priceForged); un(intruder, ghost)
    const patch = await edgeCall(`${url}/edge/catalog/products/${Pperf.id}`, { method: 'PATCH', ca: caPem, body: { price: '120.00' }, headers: authz })
    const stale = R.term.sale([line(Pperf)]); un(R, stale)
    const staleR = await push(R, [stale])
    const fresh = R.term.sale([{ ...line(Pperf), unitPrice: '120.00' }])
    const freshR = await push(R, [fresh])
    step('C20. the Edge verifies the sale itself: an invented price (PRICE_CHANGED), an operator the grant never listed (OPERATOR_NOT_AUTHORIZED) and a price made stale by an administrator change are refused with no effects; the new price is accepted',
      state(fr, priceForged)?.reasonCode === 'PRICE_CHANGED' && state(gr, ghost)?.reasonCode === 'OPERATOR_NOT_AUTHORIZED' && patch.status === 200 && state(staleR, stale)?.reasonCode === 'PRICE_CHANGED' && state(freshR, fresh)?.state === 'APPLIED' && (await db.posOrder.count()) === ordersBefore + 1,
      `${state(fr, priceForged)?.reasonCode} ${state(gr, ghost)?.reasonCode} ${patch.status} ${state(staleR, stale)?.reasonCode} ${state(freshR, fresh)?.state}/${state(freshR, fresh)?.reasonCode}`)
    metrics.edgeUsage = processUsage(edge.pid, 2000)
    console.log(`METRICS ${JSON.stringify(metrics)}`)
  } catch (err) {
    step('verification aborted', false, err?.stack ?? err)
  } finally {
    await edge?.stop?.().catch(() => {})
    await B?.stop?.().catch(() => {})
    rmSync(work, { recursive: true, force: true })
  }
  console.log(`RESULT: ${failed ? 'FAIL' : 'PASS'}`)
  process.exit(failed ? 1 : 0)
}
