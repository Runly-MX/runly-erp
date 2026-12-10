#!/usr/bin/env node
// F03-D checkpoint 0: does the central keep serving its own online registers while Edges consolidate? Two registers
// connected directly to the central sell one sale per request (the real F02 device commerce path, same tables and
// stock ledger the Edge import writes) in three windows: no sync, one Edge consolidating N accumulated sales, and two
// Edges consolidating N each at the same time. Reports p50/p95, errors, retries, central process CPU, central
// PostgreSQL CPU, peak connections and duration. Loopback on one machine, central API in this process: not a load
// certification.
//   node apps/api/scripts/verify-edge-central-load.mjs [--sales 100,1000]
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { startRealBackend } from './offline-real-backend.mjs'
import { startEdgeProcess, runEdgeCli } from './verify-edge-service.mjs'
import { startCentral } from './verify-edge-central.mjs'
import { edgeCall, adminLogin, provisionDevice, devicePost } from './edge-device-client.mjs'
import { createTerminal } from '../src/routes/pos/__fixtures__/offline-terminal.js'
import { createPosFolioService } from '../src/routes/pos/pos-folio-service.js'
import { createPosQuotaService } from '../src/routes/pos/pos-quota-service.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const argv = process.argv.slice(2), arg = (n, d) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d)
const SIZES = arg('sales', '100,1000').split(',').map(Number)
const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]) }
const run = promisify(execFile)
const projection = () => readFileSync(join(root, 'prisma/migrations/20261101180000_commerce_catalog_stock/migration.sql'), 'utf8').match(/CREATE FUNCTION commerce_balance_projection\(\)[\s\S]*?END \$\$;\s*CREATE TRIGGER commerce_balance_projection[^\n]*/)[0]
const linkCli = (args) => new Promise((res, rej) => execFile(process.execPath, [join(root, 'apps/api/scripts/edge.mjs'), 'link', ...args], { cwd: join(root, 'apps/api'), encoding: 'utf8' },
  (err, stdout, stderr) => { const out = (stdout || stderr || '').trim().split('\n').pop(); try { res(JSON.parse(out)) } catch { rej(err ?? new Error(out)) } }))

const work = mkdtempSync(join(tmpdir(), 'runly-f03d-load-'))
let B, C, failed = false
const edges = [], dbs = []
const out = { sizes: SIZES, windows: [] }
try {
  B = await startRealBackend({ products: 50 })
  B.sql(projection())
  const A = B.company.id, db = B.db
  const pgPort = B.databaseUrl.match(/:(\d+)\//)[1]
  const pgName = execFileSync('docker', ['ps', '--filter', 'label=runly.test=f01e', '--format', '{{.Names}} {{.Ports}}'], { encoding: 'utf8' }).split('\n').find((l) => l.includes(`127.0.0.1:${pgPort}->`))?.split(' ')[0]
  if (!pgName) throw new Error('central database container not found')
  await db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const perEdge = SIZES.reduce((s, n) => s + 2 * n, 0) + 100
  const product = async (name, outletId, qty) => {
    const p = await db.catalogProduct.create({ data: { id: await B.uuid(), companyId: A, name, slug: `${name}-${Date.now()}`, price: '10.00', currency: 'MXN', barcode: String(Math.random()).slice(2, 14), trackStock: true, stock: qty, productType: 'SIMPLE' } })
    await db.catalogStockBalance.create({ data: { companyId: A, productId: p.id, outletId, scope: 'OUTLET', quantity: qty } })
    return p
  }
  C = await startCentral(B)
  const caFile = join(work, 'ca.pem'); writeFileSync(caFile, C.caPem)

  // Two hybrid Edges (outlets A and B), each with its own database, delegated stock and folios.
  for (const [i, outletId] of [B.outletA, B.outletB].entries()) {
    const E = await startRealBackend({ empty: true }); dbs.push(E); E.sql(projection())
    const P = await product(`Edge${i}`, outletId, perEdge)
    const T = await B.uuid(); await db.posTerminal.create({ data: { id: T, companyId: A, outletId, name: `Caja edge ${i}` } })
    const dataDir = join(work, `edge${i}`)
    const init = runEdgeCli(['init', '--data', dataDir, '--custody', join(work, `custody${i}`, 'root.json'), '--database', E.databaseUrl, '--company', A, '--outlet', outletId, '--name', `Edge ${i}`, '--mode', 'hybrid'])
    runEdgeCli(['add-admin', '--data', dataDir, '--identifier', 'admin@edge.test', '--profile', B.users.admin], 'contrasena-larga-de-lab\n')
    const reg = await C.call('POST', '/edge-central/admin/edges', { outletId, name: `Edge ${i}` })
    const link = await linkCli(['--data', dataDir, '--database', E.databaseUrl, '--url', C.url, '--ca', caFile, '--code', reg.body.data.linkCode])
    const inst = reg.body.data.installationId
    await C.call('POST', `/edge-central/admin/edges/${inst}/approve`, { caFingerprint: link.fingerprint })
    await C.call('POST', `/edge-central/admin/edges/${inst}/stock`, { productId: P.id, quantity: perEdge, requestId: await B.uuid() })
    await C.call('POST', `/edge-central/admin/edges/${inst}/folios`, { terminalId: T, code: `E${i}`, size: 10000, requestId: await B.uuid() })
    const proc = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, env: { EDGE_SYNC_INTERVAL_MS: '3600000' } })
    const ca = JSON.parse(readFileSync(join(dataDir, 'edge.json'), 'utf8')).caCertPem
    const token = await adminLogin(proc.url, ca, 'admin@edge.test', 'contrasena-larga-de-lab')
    const authz = { authorization: `Bearer ${token}`, 'x-runly-company-id': A }
    const sync = async () => { const t = performance.now(); const r = (await edgeCall(`${proc.url}/edge/sync/run`, { method: 'POST', ca, headers: authz })).body?.data; return { r, ms: Math.round(performance.now() - t) } }
    await sync()
    const d = await provisionDevice({ url: proc.url, ca, token, companyId: A, outletId, terminalId: T, users: [{ userId: B.users.cashier }], label: `Edge ${i}` })
    const l = await devicePost({ url: proc.url, ca, path: '/offline-devices/sync/folio-lease', device: d, instanceId: init.edgeId, body: { requestId: await B.uuid(), size: 10000 } })
    if (!l.body?.series) throw new Error(`edge ${i} lease ${JSON.stringify(l.body).slice(0, 200)}`)
    const row = await E.db.offlineDevice.findUnique({ where: { id: d.deviceId } })
    const term = createTerminal({ device: { id: d.deviceId, grantSerial: row.grantSerial }, privateKey: d.key.privateKey, companyId: A, outletId, terminalId: T, operatorId: B.users.cashier, series: { seriesId: l.body.series.seriesId, code: l.body.series.code }, lease: l.body.lease })
    const line = { productId: P.id, quantity: '1', unitPrice: '10.00', taxRate: '16', included: true, sku: `E${i}`, name: `Edge ${i}` }
    const post = (ops) => devicePost({ url: proc.url, ca, path: '/offline-devices/sync/commerce', device: d, instanceId: init.edgeId, body: { ops } })
    await post([term.open('100.00')]); await sync()
    // Accumulation is not what is measured here: batches of 50 keep under the Edge's 600 requests/min limiter.
    const accumulate = async (n) => { for (let k = 0; k < n; k += 50) { const r = await post(Array.from({ length: Math.min(50, n - k) }, () => term.sale([line]))); if (!r.body?.acks?.every((a) => a.state === 'APPLIED')) throw new Error(`edge ${i} accumulate ${JSON.stringify(r.body).slice(0, 200)}`) } }
    edges.push({ proc, sync, accumulate, P })
  }

  // Two registers connected directly to the central, at a third outlet, with plenty of central stock.
  const outletC = await db.posOutlet.create({ data: { id: await B.uuid(), companyId: A, name: 'Sucursal Sur', mode: 'RETAIL' } })
  const Pc = await product('Central', outletC.id, 100000)
  const folios = createPosFolioService({ prisma: db }), quotas = createPosQuotaService({ prisma: db })
  const registers = []
  for (let i = 0; i < 2; i++) {
    const T = await B.uuid(); await db.posTerminal.create({ data: { id: T, companyId: A, outletId: outletC.id, name: `Caja central ${i}` } })
    await folios.createSeries({ companyId: A, outletId: outletC.id, terminalId: T, code: `C${i}`, issuer: 'DEVICE' })
    // The F02 register sells tracked stock against its quota (ADR-05), online or not.
    await quotas.assign({ companyId: A, actorId: B.users.admin, outletId: outletC.id, terminalId: T, productId: Pc.id, quantity: 40000, requestId: await B.uuid() })
    const d = await provisionDevice({ url: B.apiUrl, token: 'lab-token', companyId: A, outletId: outletC.id, terminalId: T, users: [{ userId: B.users.cashier }], label: `Central ${i}` })
    const instanceId = d.trust.instanceId
    const l = await devicePost({ url: B.apiUrl, path: '/offline-devices/sync/folio-lease', device: d, instanceId, body: { requestId: await B.uuid(), size: 10000 } })
    if (!l.body?.lease) throw new Error(`central lease ${JSON.stringify(l.body).slice(0, 200)}`)
    const row = await db.offlineDevice.findUnique({ where: { id: d.deviceId } })
    const term = createTerminal({ device: { id: d.deviceId, grantSerial: row.grantSerial }, privateKey: d.key.privateKey, companyId: A, outletId: outletC.id, terminalId: T, operatorId: B.users.cashier, series: { seriesId: l.body.series.seriesId, code: l.body.series.code }, lease: l.body.lease })
    const post = (ops) => devicePost({ url: B.apiUrl, path: '/offline-devices/sync/commerce', device: d, instanceId, body: { ops } })
    const open = await post([term.open('100.00')])
    if (open.body?.acks?.[0]?.state !== 'APPLIED') throw new Error(`central open ${JSON.stringify(open.body).slice(0, 200)}`)
    registers.push({ term, post, line: { productId: Pc.id, quantity: '1', unitPrice: '10.00', taxRate: '16', included: true, sku: 'C', name: 'Central' } })
  }

  const cgroupCpu = async () => Number((await run('docker', ['exec', pgName, 'cat', '/sys/fs/cgroup/cpu.stat'])).stdout.match(/usage_usec (\d+)/)[1])
  // One window: both central registers sell one sale per request until `until` settles (and at least `min` each).
  const window = async (label, until, min) => {
    const lat = [], errors = [], st = { retries: 0, peakConnections: 0, stop: false }
    const cpu0 = process.cpuUsage(), pg0 = await cgroupCpu(), t0 = performance.now()
    const sampler = (async () => { while (!st.stop) { const n = Number((await db.$queryRaw`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database()`)[0].n); st.peakConnections = Math.max(st.peakConnections, n); await new Promise((r) => setTimeout(r, 250)) } })()
    let done = false; const settled = until.then((v) => { done = true; return v })
    const seller = async (reg) => {
      let count = 0
      while (!done || count < min) {
        const op = reg.term.sale([reg.line])
        for (let attempt = 0; ; attempt++) {
          const t = performance.now(), r = await reg.post([op])
          if (r.body?.acks?.[0]?.state === 'APPLIED') { lat.push(performance.now() - t); break }
          // A failed request is resent once with the same operation (idempotent); a second failure is an error.
          if (attempt === 0) { st.retries++; continue }
          errors.push(r.error ?? `${r.status} ${r.body?.acks?.[0]?.state ?? ''} ${r.body?.acks?.[0]?.reasonCode ?? r.body?.code ?? ''}`.trim()); break
        }
        count++
      }
    }
    await Promise.all(registers.map(seller))
    const result = await settled
    const ms = performance.now() - t0
    st.stop = true; await sampler
    const cpu = process.cpuUsage(cpu0), pg1 = await cgroupCpu()
    const w = { window: label, durationMs: Math.round(ms), centralSales: lat.length, p50Ms: pct(lat, 0.5), p95Ms: pct(lat, 0.95), maxMs: pct(lat, 1), errors: errors.length, errorSample: errors.slice(0, 3), retries: st.retries,
      centralProcessCpuPercent: Number((((cpu.user + cpu.system) / 1000) / ms * 100).toFixed(1)), centralDbCpuPercent: Number((((pg1 - pg0) / 1000) / ms * 100).toFixed(1)), peakDbConnections: st.peakConnections, ...result }
    out.windows.push(w); console.log(`WINDOW ${JSON.stringify(w)}`)
    if (errors.length) failed = true
    return w
  }
  const consolidate = async (list, n) => {
    const before = await db.posOrder.count({ where: { companyId: A, outletId: { in: [B.outletA, B.outletB] } } })
    const runs = await Promise.all(list.map((e) => e.sync()))
    const delivered = (await db.posOrder.count({ where: { companyId: A, outletId: { in: [B.outletA, B.outletB] } } })) - before
    const ok = delivered === n * list.length && runs.every((s) => s.r?.lastError === null)
    if (!ok) failed = true
    return { edgeSyncMs: runs.map((s) => s.ms), edgeEventsDelivered: delivered, edgeEventsExpected: n * list.length, edgeErrors: runs.map((s) => s.r?.lastError ?? null) }
  }

  for (const n of SIZES) {
    await window(`none (before ${n})`, Promise.resolve({}), 100)
    C.faults.offline = true; await edges[0].accumulate(n); C.faults.offline = false
    await window(`one Edge consolidating ${n}`, consolidate([edges[0]], n), 50)
    C.faults.offline = true; await edges[0].accumulate(n); await edges[1].accumulate(n); C.faults.offline = false
    await window(`two Edges consolidating ${n} each`, consolidate(edges, n), 50)
  }
  // Conservation: every Edge sale consumed exactly one delegated unit; the central stock moved only by its own sales.
  for (const [i, e] of edges.entries()) {
    const held = await db.edgeStockDelegation.findFirst({ where: { productId: e.P.id } })
    const expected = SIZES.reduce((s, n) => s + (i === 0 ? 2 * n : n), 0)
    out[`edge${i}Consumed`] = { consumed: held.consumed, expected }
    if (held.consumed !== expected) failed = true
  }
  const centralSold = out.windows.reduce((s, w) => s + w.centralSales, 0)
  const balance = await db.catalogStockBalance.findFirst({ where: { productId: Pc.id, outletId: outletC.id } })
  out.centralStock = { remaining: Number(balance.quantity), expected: 100000 - centralSold }
  if (Number(balance.quantity) !== 100000 - centralSold) failed = true
} catch (err) {
  failed = true; console.log(`ERROR ${err?.stack ?? err}`)
} finally {
  for (const e of edges) await e.proc?.stop?.().catch(() => {})
  C?.close()
  for (const E of dbs) await E.stop().catch(() => {})
  await B?.stop?.().catch(() => {})
  rmSync(work, { recursive: true, force: true })
}
console.log(`METRICS ${JSON.stringify(out)}`)
console.log(`RESULT: ${failed ? 'FAIL' : 'PASS'}`)
process.exit(failed ? 1 : 0)
