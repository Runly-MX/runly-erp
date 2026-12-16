#!/usr/bin/env node
// F03-C measurements: a hybrid Edge accumulates N sales with the central down (synthetic registers, real Edge process,
// loopback HTTPS), then the central returns and one sync cycle delivers them. Reports local confirmation latency, sync
// throughput (events/s), central application per event, catalog download, Edge CPU/RSS, storage growth, and the
// latency of local sales WHILE a large sync runs. Not a load certification; loopback on one machine.
//   node apps/api/scripts/verify-edge-sync-bench.mjs [--sales 100,1000] [--products 300]
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { startRealBackend } from './offline-real-backend.mjs'
import { startEdgeProcess, runEdgeCli, processUsage } from './verify-edge-service.mjs'
import { startCentral } from './verify-edge-central.mjs'
import { edgeCall, adminLogin, provisionDevice, devicePost } from './edge-device-client.mjs'
import { createTerminal } from '../src/routes/pos/__fixtures__/offline-terminal.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const argv = process.argv.slice(2), arg = (n, d) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d)
const SIZES = arg('sales', '100,1000').split(',').map(Number), PRODUCTS = Number(arg('products', '300'))
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]) }
const projection = () => readFileSync(join(root, 'prisma/migrations/20261101180000_commerce_catalog_stock/migration.sql'), 'utf8').match(/CREATE FUNCTION commerce_balance_projection\(\)[\s\S]*?END \$\$;\s*CREATE TRIGGER commerce_balance_projection[^\n]*/)[0]
const linkCli = (args) => new Promise((res, rej) => execFile(process.execPath, [join(root, 'apps/api/scripts/edge.mjs'), 'link', ...args], { cwd: join(root, 'apps/api'), encoding: 'utf8' },
  (err, stdout, stderr) => { const out = (stdout || stderr || '').trim().split('\n').pop(); try { res(JSON.parse(out)) } catch { rej(err ?? new Error(out)) } }))

const work = mkdtempSync(join(tmpdir(), 'runly-f03c-bench-'))
let B, E, C, edge, failed = false
const out = { products: PRODUCTS, runs: [] }
try {
  B = await startRealBackend({ products: PRODUCTS }); E = await startRealBackend({ empty: true })
  B.sql(projection()); E.sql(projection())
  const A = B.company.id, db = B.db
  await db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const total = SIZES.reduce((s, n) => s + n, 0) + 200
  const P = await db.catalogProduct.create({ data: { id: await B.uuid(), companyId: A, name: 'Banco', slug: `banco-${Date.now()}`, price: '10.00', currency: 'MXN', barcode: '7500000009999', trackStock: true, stock: total, productType: 'SIMPLE' } })
  await db.catalogStockBalance.create({ data: { companyId: A, productId: P.id, outletId: B.outletA, scope: 'OUTLET', quantity: total } })
  const T = await B.uuid(); await db.posTerminal.create({ data: { id: T, companyId: A, outletId: B.outletA, name: 'Caja banco' } })
  C = await startCentral(B)
  const caFile = join(work, 'ca.pem'); writeFileSync(caFile, C.caPem)
  const dataDir = join(work, 'edge')
  const init = runEdgeCli(['init', '--data', dataDir, '--custody', join(work, 'custody', 'root.json'), '--database', E.databaseUrl, '--company', A, '--outlet', B.outletA, '--name', 'Banco', '--mode', 'hybrid'])
  runEdgeCli(['add-admin', '--data', dataDir, '--identifier', 'admin@edge.test', '--profile', B.users.admin], 'contrasena-larga-de-lab\n')
  const reg = await C.call('POST', '/edge-central/admin/edges', { outletId: B.outletA, name: 'Edge banco' })
  const link = await linkCli(['--data', dataDir, '--database', E.databaseUrl, '--url', C.url, '--ca', caFile, '--code', reg.body.data.linkCode])
  const inst = reg.body.data.installationId
  await C.call('POST', `/edge-central/admin/edges/${inst}/approve`, { caFingerprint: link.fingerprint })
  await C.call('POST', `/edge-central/admin/edges/${inst}/stock`, { productId: P.id, quantity: total, requestId: await B.uuid() })
  await C.call('POST', `/edge-central/admin/edges/${inst}/folios`, { terminalId: T, code: 'BN', size: 10000, requestId: await B.uuid() })
  edge = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, env: { EDGE_SYNC_INTERVAL_MS: '3600000' } })
  const ca = JSON.parse(readFileSync(join(dataDir, 'edge.json'), 'utf8')).caCertPem
  const token = await adminLogin(edge.url, ca, 'admin@edge.test', 'contrasena-larga-de-lab')
  const authz = { authorization: `Bearer ${token}`, 'x-runly-company-id': A }
  const sync = async () => { const t = performance.now(); const r = (await edgeCall(`${edge.url}/edge/sync/run`, { method: 'POST', ca, headers: authz })).body?.data; return { r, ms: Math.round(performance.now() - t) } }
  const first = await sync()
  out.catalogDownloadMs = first.ms; out.catalogDownloadOk = first.r?.lastError === null
  const d = await provisionDevice({ url: edge.url, ca, token, companyId: A, outletId: B.outletA, terminalId: T, users: [{ userId: B.users.cashier }], label: 'Banco' })
  const l = await devicePost({ url: edge.url, ca, path: '/offline-devices/sync/folio-lease', device: d, instanceId: init.edgeId, body: { requestId: await B.uuid(), size: 10000 } })
  const row = await E.db.offlineDevice.findUnique({ where: { id: d.deviceId } })
  const term = createTerminal({ device: { id: d.deviceId, grantSerial: row.grantSerial }, privateKey: d.key.privateKey, companyId: A, outletId: B.outletA, terminalId: T, operatorId: B.users.cashier, series: { seriesId: l.body.series.seriesId, code: l.body.series.code }, lease: l.body.lease })
  const line = { productId: P.id, quantity: '1', unitPrice: '10.00', taxRate: '16', included: true, sku: 'B', name: 'Banco' }
  // The Edge limits each address to 600 requests per minute; one synthetic register sending 1000 sales in a row
  // waits out the window and resends the same operation (idempotent). Only the accepted attempt is timed.
  let throttled = 0
  const sell = async () => {
    const op = term.sale([line])
    for (;;) {
      const t = performance.now()
      const r = await devicePost({ url: edge.url, ca, path: '/offline-devices/sync/commerce', device: d, instanceId: init.edgeId, body: { ops: [op] } })
      if (r.body?.code === 'RATE_LIMITED') { throttled++; await new Promise((ok) => setTimeout(ok, 2000)); continue }
      if (r.body?.acks?.[0]?.state !== 'APPLIED') throw new Error(`sale ${JSON.stringify(r.body).slice(0, 200)}`)
      return performance.now() - t
    }
  }
  await devicePost({ url: edge.url, ca, path: '/offline-devices/sync/commerce', device: d, instanceId: init.edgeId, body: { ops: [term.open('100.00')] } })
  await sync()
  const size = async () => Number((await E.db.$queryRaw`SELECT pg_database_size(current_database())::bigint AS b`)[0].b)
  for (const n of SIZES) {
    throttled = 0
    C.faults.offline = true
    const before = await size(), lat = []
    for (let i = 0; i < n; i++) lat.push(await sell())
    const grown = await size() - before
    const idle = processUsage(edge.pid, 2000)
    C.faults.offline = false
    // Local sales while this sync runs: the Edge keeps confirming (its own transactions; the central is a client).
    const during = [], ordersBefore = await db.posOrder.count({ where: { companyId: A } })
    const s = sync()
    for (let i = 0; i < 20; i++) during.push(await sell())
    const done = await s
    const tail = await sync() // the 20 sold during the sync
    const delivered = (await db.posOrder.count({ where: { companyId: A } })) - ordersBefore
    out.runs.push({ sales: n, throttledRetries: throttled, localConfirmMs: { p50: pct(lat, 0.5), p95: pct(lat, 0.95) }, storageGrowthKb: Math.round(grown / 1024), storagePerSaleBytes: Math.round(grown / n),
      edgeIdle: idle, syncMs: done.ms, eventsPerSecond: Math.round((n / done.ms) * 1000), centralApplyMsPerEvent: Number((done.ms / n).toFixed(1)),
      localConfirmDuringSyncMs: { p50: pct(during, 0.5), p95: pct(during, 0.95) }, delivered, expected: n + 20, errors: [done.r?.lastError, tail.r?.lastError] })
    if (delivered !== n + 20 || done.r?.lastError || tail.r?.lastError) failed = true
    console.log(`RUN ${JSON.stringify(out.runs.at(-1))}`)
  }
  const held = await db.edgeStockDelegation.findFirst({ where: { productId: P.id } })
  out.conservation = { consumed: held.consumed, sold: SIZES.reduce((s, n) => s + n + 20, 0) }
  if (Number(held.consumed) !== out.conservation.sold) failed = true // consumed is a Decimal since F05-C0
  out.edgeUsageAfter = processUsage(edge.pid, 2000)
} catch (err) {
  failed = true; console.log(`ERROR ${err?.stack ?? err}`)
} finally {
  await edge?.stop?.().catch(() => {}); C?.close()
  await E?.stop?.().catch(() => {}); await B?.stop?.().catch(() => {})
  rmSync(work, { recursive: true, force: true })
}
console.log(`METRICS ${JSON.stringify(out)}`)
console.log(`RESULT: ${failed ? 'FAIL' : 'PASS'}`)
process.exit(failed ? 1 : 0)
