#!/usr/bin/env node
// F03-E checkpoint 0: recovery integrity of a restored Edge without clocks, and legitimacy of re-declared folio ranges.
// REAL Edge process (CLI init/backup/restore/start), disposable PostgreSQL 18, synthetic registers that build the same
// envelopes the Rust runtime journals. Timestamps are FORGED on purpose (far past, far future, equal) to show that no
// decision depends on them; the machine clock is never touched. Loopback only, synthetic keys.
//   node apps/api/scripts/verify-edge-f03e-cp0.mjs      -> RESULT: PASS|FAIL
import { mkdtempSync, rmSync, readFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { PrismaPg } from '@prisma/adapter-pg'
import { startRealBackend } from './offline-real-backend.mjs'
import { startEdgeProcess, runEdgeCli } from './verify-edge-service.mjs'
import { edgeCall, adminLogin, provisionDevice, devicePost } from './edge-device-client.mjs'
import { createTerminal } from '../src/routes/pos/__fixtures__/offline-terminal.js'
import { loadEdge } from '../src/edge/edge-runtime.js'
import { createGrantSigner } from '../src/edge/edge-recovery.js'
import { payloadHash } from '../src/routes/pos/pos-folio-service.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const RUN = `f03e-cp0-${process.pid}-${randomUUID().slice(0, 8)}`
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 500)}` : ''}`) }
const cli = (args, input) => { try { return runEdgeCli(args, input) } catch (e) { const last = String(e.stderr ?? e.stdout ?? e.message).trim().split('\n').pop(); try { return JSON.parse(last) } catch { return { ok: false, code: 'CLI', error: last } } } }
const projection = () => readFileSync(join(root, 'prisma/migrations/20261101180000_commerce_catalog_stock/migration.sql'), 'utf8').match(/CREATE FUNCTION commerce_balance_projection\(\)[\s\S]*?END \$\$;\s*CREATE TRIGGER commerce_balance_projection[^\n]*/)[0]
const PAST = Date.UTC(2001, 0, 1), FUTURE = Date.UTC(2099, 0, 1), AHEAD = () => Date.now() + 9 * 60_000 // inside the importer's 10-minute future tolerance

const work = mkdtempSync(join(tmpdir(), 'runly-f03e-cp0-'))
const dataDir = join(work, 'edge-data'), custody = join(work, 'custody', 'root.json'), newDir = join(work, 'edge-new')
let B, edge, rdb
try {
  process.env.RUNLY_LAB_SESSION = RUN
  B = await startRealBackend({ products: 4 })
  B.sql(projection())
  const A = B.company.id, db = B.db
  const container = execFileSync('docker', ['ps', '-q', '--filter', `label=runly.session=${RUN}`], { encoding: 'utf8' }).trim().split('\n')[0]
  process.env.EDGE_PG_DUMP = JSON.stringify(['docker', 'exec', '-i', container, 'pg_dump', '-U', 'postgres', '-Fc', '--no-owner', '--no-privileges', '-d', '{db}'])
  process.env.EDGE_PG_RESTORE = JSON.stringify(['docker', 'exec', '-i', container, 'pg_restore', '-U', 'postgres', '--no-owner', '--no-privileges', '--exit-on-error', '-d', '{db}'])
  await db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const P = await db.catalogProduct.create({ data: { id: await B.uuid(), companyId: A, name: 'Granel', slug: `g-${Date.now()}`, price: '100.00', currency: 'MXN', barcode: '7500000000099', trackStock: true, stock: 100, productType: 'SIMPLE' } })
  await db.catalogStockBalance.create({ data: { companyId: A, productId: P.id, outletId: B.outletA, scope: 'OUTLET', quantity: 100 } })
  const terms = []
  for (let i = 0; i < 3; i++) { const id = await B.uuid(); await db.posTerminal.create({ data: { id, companyId: A, outletId: B.outletA, name: `Caja ${i + 1}` } }); terms.push(id) }

  runEdgeCli(['init', '--data', dataDir, '--custody', custody, '--database', B.databaseUrl, '--company', A, '--outlet', B.outletA, '--name', 'Sucursal Centro'])
  runEdgeCli(['add-admin', '--data', dataDir, '--identifier', 'admin@edge.test', '--profile', B.users.admin], 'contrasena-larga-de-lab\n')
  edge = await startEdgeProcess({ dataDir, databaseUrl: B.databaseUrl })
  const port = Number(new URL(edge.url).port)
  const ca = JSON.parse(readFileSync(join(dataDir, 'edge.json'), 'utf8')).caCertPem
  const url = edge.url, inst = (await edgeCall(`${url}/edge/identity`, { ca })).body.data.edgeId
  let token = await adminLogin(url, ca, 'admin@edge.test', 'contrasena-larga-de-lab')
  const admin = (method, path, body) => edgeCall(`${url}${path}`, { method, ca, body, headers: { authorization: `Bearer ${token}`, 'x-runly-company-id': A } })
  const users = [{ userId: B.users.cashier }, { userId: B.users.supervisor }]
  const lease = (d, size = 50) => devicePost({ url, ca, path: '/offline-devices/sync/folio-lease', device: d, instanceId: inst, body: { requestId: randomUUID(), size } })
  const register = async (terminalId, label) => {
    const d = await provisionDevice({ url, ca, token, companyId: A, outletId: B.outletA, terminalId, users, label })
    await admin('POST', `/edge/terminals/${terminalId}/series`, {})
    const l = await lease(d)
    const row = await db.offlineDevice.findUnique({ where: { id: d.deviceId } })
    const term = createTerminal({ device: { id: d.deviceId, grantSerial: row.grantSerial }, privateKey: d.key.privateKey, companyId: A, outletId: B.outletA, terminalId, operatorId: B.users.cashier, series: { seriesId: l.body?.series?.seriesId, code: l.body?.series?.code }, lease: l.body?.lease })
    return { d, term, terminalId, leases: [l.body?.lease], series: l.body?.series }
  }
  const R1 = await register(terms[0], 'Caja 1'), R2 = await register(terms[1], 'Caja 2'), R3 = await register(terms[2], 'Caja 3')
  const push = async (R, ops) => { const r = await devicePost({ url, ca, path: '/offline-devices/sync/commerce', device: R.d, instanceId: inst, body: { ops } }); return { status: r.status, acks: r.body?.acks ?? [], held: r.body?.held ?? 0, code: r.body?.code } }
  const line = (q = '1') => ({ productId: P.id, quantity: q, unitPrice: '100.00', taxRate: '16', included: true, sku: 'G', name: 'Granel' })
  const stock = async (client = db) => (await client.catalogStockBalance.findFirst({ where: { productId: P.id, outletId: B.outletA } })).quantity
  const ev = R1.leases[0]?.evidence
  step('X1. every lease the Edge grants carries signed grant evidence naming the Edge, generation, register, terminal and exact range',
    ev?.doc?.edgeId === inst && ev.doc.deviceId === R1.d.deviceId && ev.doc.terminalId === R1.terminalId && ev.doc.from === R1.leases[0].from && ev.doc.to === R1.leases[0].to && ev.sig && ev.identity, JSON.stringify(ev?.doc ?? null).slice(0, 200))

  // ---- before the backup: sessions and sales on all registers ----
  const acked = new Map([[R1, []], [R2, []], [R3, []]])
  const deliver = async (R, ops) => { const r = await push(R, ops); for (const op of ops) if (['APPLIED', 'DUPLICATE'].includes(r.acks.find((a) => a.opId === op.opId)?.state)) acked.get(R).push(op); return r }
  await deliver(R1, [R1.term.open('500.00'), R1.term.sale([line('2')]), R1.term.sale([line()], { at: PAST })])
  await deliver(R2, [R2.term.open('300.00'), R2.term.sale([line()])])
  await deliver(R3, [R3.term.open('100.00')])
  const recPriv = join(work, 'offline', 'recovery.json'), recPub = join(work, 'recovery.pub.json'); mkdirSync(join(work, 'offline'))
  cli(['recovery-keygen', '--out', recPriv, '--public', recPub])
  const bk = cli(['backup', '--data', dataDir, '--database', B.databaseUrl, '--out', join(work, 'backups'), '--recipient', recPub])

  // ---- after the backup (lost with the server): new lease for R1, sales with forged clocks, a lost register R3 ----
  const late = await lease(R1.d, 30)
  R1.leases.push(late.body?.lease); R1.term.useLease(late.body?.lease)
  const a1 = R1.term.sale([line('3')], { at: PAST }), a2 = R1.term.sale([line()], { at: AHEAD() })
  await deliver(R1, [a1, a2])
  const b1 = R2.term.sale([line()], { at: a1.payload.localAt })
  await deliver(R2, [b1])
  const c1 = R3.term.sale([line('4')])
  await deliver(R3, [c1])
  const lostOrders = await db.posOrder.count({ where: { companyId: A } }), lostStock = await stock()
  const neverSent = R1.term.sale([line()], { at: AHEAD() }) // created before R1 learns of the restore, never delivered: prior work
  const farFuture = R1.term.sale([line()], { at: FUTURE }) // prior work with an absurd clock: the importer future check sends it to review
  await edge.stop()

  // ---- restore of the (now old) backup on a replacement server ----
  execFileSync('docker', ['exec', container, 'psql', '-U', 'postgres', '-d', 'f01e', '-c', 'CREATE DATABASE edge_new'], { stdio: 'ignore' })
  const newUrl = B.databaseUrl.replace(/\/[^/]+$/, '/edge_new')
  const restored = cli(['restore', '--data', newDir, '--database', newUrl, '--backup', bk.file, '--recovery', recPriv, '--custody', custody])
  edge = await startEdgeProcess({ dataDir: newDir, databaseUrl: newUrl, port })
  rdb = new (db.constructor)({ adapter: new PrismaPg({ connectionString: newUrl }) })
  token = await adminLogin(url, ca, 'admin@edge.test', 'contrasena-larga-de-lab')
  const restoredOrders = await rdb.posOrder.count({ where: { companyId: A } })
  step('X2. old backup restored into quarantine with the backup generation recorded; the operations made after it are missing from the database',
    restored.ok && restored.state === 'RECOVERY_REQUIRED' && restored.backupGeneration === 1 && restoredOrders === lostOrders - 4, `${restored.code ?? restored.state} gen=${restored.backupGeneration}->${restored.generation} orders=${restoredOrders}/${lostOrders}`)

  // ---- 1/2/3: no report yet -> held whatever the clock says; a post-restore op is held, prior work flows ----
  const early = await push(R1, [neverSent])
  step('X3. clock behind/ahead do not matter: before a register reports its boundary, its operations get no answer (held) even with a year-2001 or year-2099 timestamp',
    early.status === 200 && early.held === 1 && early.acks.length === 0, `held=${early.held} acks=${early.acks.length}`)

  // ---- folio ranges: genuine, repeated, manipulated, invented, other register, foreign issuer, stolen old key ----
  const reattest = (R, leases) => devicePost({ url, ca, path: '/offline-devices/sync/folio-reattest', device: R.d, instanceId: inst, body: { leases } })
  const decl = (l) => ({ leaseId: l.leaseId, seriesId: l.seriesId, from: l.from, to: l.to, epoch: l.epoch, purpose: l.purpose, evidence: l.evidence })
  const results = (r) => (r.body?.results ?? []).map((x) => `${x.state}${x.code ? `:${x.code}` : ''}`)
  const genuine = await reattest(R1, [decl(R1.leases[0]), decl(late.body.lease)])
  const again = await reattest(R1, [decl(late.body.lease)])
  const widened = await reattest(R1, [{ ...decl(late.body.lease), leaseId: randomUUID(), to: late.body.lease.to + 500 }])
  const invented = await reattest(R1, [{ leaseId: randomUUID(), seriesId: R1.series.seriesId, from: 9000, to: 9100, epoch: 0, purpose: 'NORMAL' }])
  const stolenByR2 = await reattest(R2, [decl(late.body.lease)])
  const otherEdgeDir = join(work, 'other-edge')
  runEdgeCli(['init', '--data', otherEdgeDir, '--custody', join(work, 'other-custody', 'root.json'), '--database', newUrl, '--company', A, '--outlet', B.outletA, '--name', 'Impostor', '--mode', 'hybrid'])
  const fakeLease = { leaseId: randomUUID(), seriesId: R1.series.seriesId, series: R1.series.code, outletId: B.outletA, terminalId: R1.terminalId, from: 5000, to: 5010, epoch: 0, purpose: 'NORMAL' }
  const foreignPrisma = { instanceConfig: { findUnique: async ({ where }) => ({ value: where.key === 'edge_id' || where.key === 'instance_id' ? JSON.parse(Buffer.from(JSON.parse(readFileSync(join(otherEdgeDir, 'edge.json'), 'utf8')).identity.split('.')[0], 'base64url')).edgeId : null }) } }
  const foreignEv = await createGrantSigner(await loadEdge({ dataDir: otherEdgeDir, prisma: foreignPrisma }))(fakeLease, { id: R1.d.deviceId, companyId: A })
  const foreign = await reattest(R1, [{ ...decl({ ...fakeLease }), evidence: foreignEv }])
  // An attacker holding the OLD server's operational key (generation 1, retired by the restore) forges an overlapping range.
  const oldPrisma = { instanceConfig: { findUnique: async ({ where }) => ({ value: ['edge_id', 'instance_id'].includes(where.key) ? inst : null }) } }
  const oldEdge = await loadEdge({ dataDir, prisma: oldPrisma })
  const overlap = { ...fakeLease, leaseId: randomUUID(), from: R1.leases[0].from + 5, to: R1.leases[0].from + 15 }
  const forgedOverlap = await reattest(R1, [{ ...decl(overlap), evidence: await createGrantSigner(oldEdge)(overlap, { id: R1.d.deviceId, companyId: A }) }])
  const conflicts = await rdb.auditLog.count({ where: { action: 'edge.recovery.lease_conflict' } })
  const kept = await rdb.posFolioLease.findUnique({ where: { id: late.body.lease.leaseId } })
  step('X4. folio ranges: the genuine post-backup range is recorded again exactly as signed (REATTESTED) and repeating it is KNOWN; widened, invented, another register\'s, a foreign Edge\'s and an overlapping range forged with the stolen old key are refused; every refusal is kept as audit evidence',
    results(genuine).join() === 'KNOWN,REATTESTED' && results(again).join() === 'KNOWN' && results(widened).join() === 'REFUSED:EVIDENCE_RANGE_MISMATCH'
    && results(invented).join() === 'REFUSED:EVIDENCE_REQUIRED' && results(stolenByR2).join() === 'REFUSED:EVIDENCE_OTHER_TERMINAL' && results(foreign).join() === 'REFUSED:EVIDENCE_FOREIGN_ISSUER'
    && results(forgedOverlap).join() === 'REFUSED:LEASE_OVERLAP' && conflicts === 5 && Number(kept?.rangeTo) === late.body.lease.to,
    `genuine=${results(genuine)} again=${results(again)} widened=${results(widened)} invented=${results(invented)} R2=${results(stolenByR2)} foreign=${results(foreign)} overlap=${results(forgedOverlap)} audit=${conflicts}`)
  const grant = await lease(R1.d, 10)
  step('X5. a declaration creates no new authority: the next fresh lease starts above every recovered range (no folio can repeat)',
    grant.status === 200 && grant.body.lease.from > late.body.lease.to, `next=${grant.body?.lease?.from}-${grant.body?.lease?.to} recovered<=${late.body.lease.to}`)

  // ---- boundary + walk (6/7/8/10): which acknowledged ops the restore lacks, divergent content, repeats, out of order ----
  const reconcile = (R, body) => devicePost({ url, ca, path: '/offline-devices/sync/restore-reconcile', device: R.d, instanceId: inst, body: { restoreId: restored.restoreId, ...body } })
  const walk = (R) => acked.get(R).map((o) => ({ opId: o.opId, seq: o.seq, hash: payloadHash(o.payload) }))
  const boundary1 = R1.term.seq
  const w1 = await reconcile(R1, { boundarySeq: boundary1, ops: walk(R1), last: true })
  const lie = await reconcile(R1, { boundarySeq: boundary1 + 1000, ops: [], last: true })
  const divergentWalk = walk(R2).map((o, i) => (i === 1 ? { ...o, hash: 'f'.repeat(64) } : o))
  const w2 = await reconcile(R2, { boundarySeq: R2.term.seq, ops: divergentWalk, last: true })
  step('X6. the walk finds exactly the acknowledged operations the old backup lacks (R1: both post-backup sales, stamped in 2001 and 9 minutes ahead), flags divergent content (R2 pre-backup sale with another hash) and fixes the boundary at the first report',
    w1.status === 200 && [...w1.body.unknown].sort().join() === [a1.opId, a2.opId].sort().join() && w1.body.divergent.length === 0 && lie.body?.boundarySeq === boundary1
    && w2.body?.unknown?.join() === b1.opId && w2.body?.divergent?.length === 1, `R1 unknown=${w1.body?.unknown?.length} boundary=${lie.body?.boundarySeq} R2 unknown=${w2.body?.unknown?.length} divergent=${w2.body?.divergent?.length}`)

  // re-delivery: reverse order, repeated; the never-sent prior op (seq <= boundary, year 2099) flows; new work is held
  const fresh = R1.term.sale([line()], { at: PAST })
  const redo1 = await push(R1, [a2, a1, a1, neverSent, farFuture, fresh])
  const redo2 = await push(R2, [b1])
  const st = (r, op) => r.acks.filter((a) => a.opId === op.opId).map((a) => a.state)
  step('X7. re-delivery out of order and repeated applies each lost sale once with its original folio; prior work never delivered (stamped 9 minutes ahead, i.e. after the restore time; seq below the boundary) is processed; new work (seq above the boundary, year-2001 timestamp) stays held',
    st(redo1, a1)[0] === 'APPLIED' && st(redo1, a2)[0] === 'APPLIED' && st(redo1, neverSent)[0] === 'APPLIED' && redo1.held === 1 && st(redo1, fresh).length === 0 && st(redo2, b1)[0] === 'APPLIED',
    `a1=${st(redo1, a1)} a2=${st(redo1, a2)} prior=${st(redo1, neverSent)} held=${redo1.held} fresh=${st(redo1, fresh)} b1=${st(redo2, b1)}`)
  const ff = redo1.acks.find((a) => a.opId === farFuture.opId)
  step('X7b. a timestamp is auxiliary only: prior work stamped in 2099 is not lost and not applied blindly; the importer future check sends it to human reconciliation (FUTURE_TIME)',
    ff?.state === 'RECONCILE' && ff.reasonCode === 'FUTURE_TIME', `${ff?.state}/${ff?.reasonCode}`)
  const twice = await rdb.posOrder.count({ where: { id: a1.payload.saleId } })
  const div = await push(R2, [{ ...acked.get(R2)[1], payload: { ...acked.get(R2)[1].payload, totals: { ...acked.get(R2)[1].payload.totals, totalAmount: '1.00' } } }])
  const folioOk = (await rdb.posReceipt.findFirst({ where: { orderId: a1.payload.saleId, kind: 'SALE' } }))?.folioText === a1.payload.folio.text
  step('X8. no duplicates and no overwrite: the repeated sale exists once with its original folio; a divergent history (same id, other content) is refused and kept for reconciliation',
    twice === 1 && folioOk && !['APPLIED', 'DUPLICATE'].includes(div.acks[0]?.state), `orders(a1)=${twice} folio=${folioOk} divergent=${div.acks[0]?.state}/${div.acks[0]?.reasonCode}`)

  // ---- closing: the lost register R3 never reports ----
  const blocked = await admin('POST', '/edge/admin/recovery/complete', {})
  const adjust = await admin('POST', `/edge/admin/products/${P.id}/stock`, { quantityDelta: 5, reason: 'x', requestId: randomUUID() })
  const view = (await admin('GET', '/edge/admin/recovery')).body?.data
  const accepted = await admin('POST', '/edge/admin/recovery/complete', { acceptMissing: [R3.d.deviceId] })
  const after = await push(R1, [fresh])
  const missingStock = (await stock(rdb)) - lostStock // consumption the restored Edge does not know yet
  step('X9. a register that never reported (lost after the backup) blocks the close; stock administration stays refused; the administrator sees per-register progress and closes only by accepting that register explicitly (audited); held new work is then applied once',
    blocked.status === 409 && blocked.body?.code === 'DEVICES_PENDING' && blocked.body.missing.join() === R3.d.deviceId && adjust.body?.code === 'EDGE_RECOVERY_REQUIRED' && view?.registers?.filter((r) => r.reported).length === 2
    && accepted.status === 200 && accepted.body?.data?.acceptedMissing?.join() === R3.d.deviceId && st(after, fresh)[0] === 'APPLIED',
    `blocked=${blocked.body?.code} adjust=${adjust.body?.code} reported=${view?.registers?.filter((r) => r.reported).length} close=${accepted.status} fresh=${st(after, fresh)}`)
  step('X10. potential loss is explicit: what only the lost register held (its post-backup sale) is missing until it reconnects; RPO is not universal zero',
    missingStock === 4 - 2 && (await rdb.posOrder.count({ where: { id: c1.payload.saleId } })) === 0, `stock gap=${missingStock} (R3 sold 4 after the backup; the prior and the new R1 sale, 1 each, were applied after the restore)`)
  const late3 = await reconcile(R3, { boundarySeq: R3.term.seq, ops: walk(R3), last: true })
  const r3 = await push(R3, [c1])
  step('X11. the lost register reconnects after the close: its walk still works and its sale is applied once (no clock involved)',
    late3.body?.unknown?.join() === c1.opId && st(r3, c1)[0] === 'APPLIED', `unknown=${late3.body?.unknown} c1=${st(r3, c1)}`)
} catch (err) {
  step('lab aborted', false, err?.stack ?? err)
} finally {
  await rdb?.$disconnect().catch(() => {})
  await edge?.stop?.().catch(() => {})
  await B?.stop().catch(() => {})
  rmSync(work, { recursive: true, force: true, maxRetries: 5 })
  console.log(failed ? 'RESULT: FAIL' : 'RESULT: PASS')
  process.exit(failed ? 1 : 0)
}
