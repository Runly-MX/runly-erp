// F02-E volume bench and 30-day simulation of offline terminal consolidation: the REAL import service over a disposable
// PostgreSQL (apps/api/scripts/offline-real-backend.mjs; own container, loopback, tmpfs). Synthetic data only.
// Terminal operations are built by the same envelope double the PG suite uses (__fixtures__/offline-terminal.js).
// Measures what it prints; nothing here is an estimate. F02-E2: every 10th sale gets a partial refund (cash,
// supervisor, RESALABLE/DAMAGED alternating) that must consolidate once with its REFUND_OUT.
//   node scripts/bench-pos-commerce-sync.mjs            BENCH_TIERS=100,1000,10000
import { randomUUID, generateKeyPairSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Hono } from 'hono'
import { startRealBackend } from '../apps/api/scripts/offline-real-backend.mjs'
import { createPosCommerceImportService } from '../apps/api/src/routes/pos/pos-commerce-import-service.js'
import { createPosFolioService } from '../apps/api/src/routes/pos/pos-folio-service.js'
import { createPosQuotaService } from '../apps/api/src/routes/pos/pos-quota-service.js'
import { createPosRouter } from '../apps/api/src/routes/pos/pos-routes.js'
import { createCatalogRouter } from '../apps/api/src/routes/catalog/index.js'
import { createTerminal } from '../apps/api/src/routes/pos/__fixtures__/offline-terminal.js'
import { createRunlyClient } from '../packages/sdk/src/index.js'

const TIERS = (process.env.BENCH_TIERS ?? '100,1000,10000').split(',').map(Number)
const DAY = 86_400_000, BATCH = 200
const pct = (a, p) => { const v = [...a].sort((x, y) => x - y); return v[Math.min(v.length - 1, Math.floor(v.length * p))] }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = false
const check = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`) }

const B = await startRealBackend({ products: 20 })
const db = B.db
try {
  const mig = readFileSync(resolve('prisma/migrations/20261101180000_commerce_catalog_stock/migration.sql'), 'utf8')
  B.sql(mig.slice(mig.indexOf('CREATE FUNCTION commerce_balance_projection()'), mig.indexOf('CREATE FUNCTION commerce_new_stock_item()')))
  const raw = (pub) => pub.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64url')
  let clock = Date.now()
  const importer = createPosCommerceImportService({ prisma: db, sign: B.service.sign, instanceId: B.service.instanceId, now: () => clock })
  const sizeOf = async () => Number((await db.$queryRaw`SELECT sum(pg_total_relation_size(c.oid))::bigint AS b FROM pg_class c WHERE c.relname IN ('pos_commerce_inbox','pos_order','pos_order_line','pos_payment','pos_receipt','pos_session','pos_cash_movement','catalog_stock_movement','pos_terminal_stock_quota_event','pos_commercial_identity')`)[0].b)
  const conns = async () => Number((await db.$queryRaw`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database()`)[0].n)

  /** One company with one device terminal, a tracked product with outlet stock + quota, and an online terminal. */
  async function tenant(n) {
    const company = await db.company.create({ data: { id: randomUUID(), name: `Bench ${n}`, slug: `bench-${n}-${Date.now()}` } })
    const actor = await db.userProfile.create({ data: { id: randomUUID(), authUserId: randomUUID(), displayName: 'Cajera', email: `bench-${randomUUID()}@example.test` } })
    await db.posSettings.create({ data: { companyId: company.id, currency: 'MXN', defaultTaxRate: 16, pricesIncludeTax: false } })
    const outlet = await db.posOutlet.create({ data: { companyId: company.id, name: 'Centro', mode: 'RETAIL' } })
    const terminal = await db.posTerminal.create({ data: { companyId: company.id, outletId: outlet.id, name: 'Caja 1' } })
    const online = await db.posTerminal.create({ data: { companyId: company.id, outletId: outlet.id, name: 'Caja en linea' } })
    const cash = await db.posPaymentMethod.create({ data: { companyId: company.id, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
    // Quota (2n+100) for the terminal plus free outlet stock for the online sales that run during the import.
    const stock = 2 * n + 100 + 50_000
    const product = await db.catalogProduct.create({ data: { id: randomUUID(), companyId: company.id, name: 'Café', slug: 'cafe', price: 100, currency: 'MXN', barcode: randomUUID().slice(-12), trackStock: true, stock, productType: 'SIMPLE' } })
    await db.catalogStockBalance.create({ data: { companyId: company.id, productId: product.id, outletId: outlet.id, scope: 'OUTLET', quantity: stock } })
    const free = await db.catalogProduct.create({ data: { id: randomUUID(), companyId: company.id, name: 'Servicio', slug: 'servicio', price: 50, currency: 'MXN', barcode: randomUUID().slice(-12), trackStock: false, stock: 0, productType: 'SIMPLE' } })
    const keys = generateKeyPairSync('ed25519')
    const device = await db.offlineDevice.create({ data: { companyId: company.id, appId: 'runly.pos', label: 'Caja 1', publicKey: raw(keys.publicKey), provisionRequestId: randomUUID(), grantSerial: 1, policy: {}, users: [],
      capabilities: ['pos.sale.create', 'pos.session.open', 'pos.return.create'], branchId: outlet.id, terminalId: terminal.id, createdBy: actor.id } })
    const folios = createPosFolioService({ prisma: db })
    const s = await folios.createSeries({ companyId: company.id, outletId: outlet.id, terminalId: terminal.id, code: `B${String(n).slice(0, 5)}`, issuer: 'DEVICE' })
    const lease = await folios.grantLease({ companyId: company.id, seriesId: s.id, deviceId: device.id, size: Math.min(10000, Math.ceil(n * 1.15) + 50), requestId: randomUUID() })
    await createPosQuotaService({ prisma: db }).assign({ companyId: company.id, actorId: actor.id, outletId: outlet.id, terminalId: terminal.id, productId: product.id, quantity: 2 * n + 100, requestId: randomUUID() })
    const term = createTerminal({ device, privateKey: keys.privateKey, companyId: company.id, outletId: outlet.id, terminalId: terminal.id, operatorId: actor.id, series: { seriesId: s.id, code: s.code }, lease })
    // Online POS of the same company through the real routers.
    const app = new Hono()
    app.use('*', async (c, next) => { c.set('companyId', company.id); c.set('userId', actor.id); c.set('userContext', { isAdmin: true, permissionSet: new Set() }); return next() })
    const pass = () => async (_c, next) => next()
    app.route('', createCatalogRouter({ prisma: db, requirePermission: pass, requireAnyPermission: pass })); app.route('', createPosRouter({ prisma: db, requirePermission: pass, requireAnyPermission: pass }))
    const client = createRunlyClient({ baseUrl: 'https://example.test', getActiveCompanyId: () => company.id, fetch: async (u, o) => app.request(new URL(u).pathname + new URL(u).search, o) })
    const onSession = (await client.commerce.openSession({ outletId: outlet.id, terminalId: online.id, openingCashAmount: '0.00' }, 'token', { idempotencyKey: randomUUID() })).data
    const retries = []
    const call = async (fn) => { const k = randomUUID(); for (let i = 0; ; i++) { try { return (await fn(k)).data } catch (e) { if (i >= 5 || !(e.status >= 500)) throw e; retries.push(e.code); await sleep(50 * (i + 1)) } } }
    async function onlineSale() {
      const t0 = performance.now()
      let o = await call((k) => client.commerce.createOrder({ outletId: outlet.id, terminalId: online.id, sessionId: onSession.id, experience: 'RETAIL', fulfillmentType: 'TAKEAWAY' }, 'token', { idempotencyKey: k }))
      o = await call((k) => client.commerce.addLine(o.id, { expectedVersion: o.version, productId: product.id, quantity: '1' }, 'token', { idempotencyKey: k }))
      await call((k) => client.commerce.addPayment(o.id, { expectedVersion: o.version, paymentMethodId: cash.id, sessionId: onSession.id, amount: o.remainingAmount, tenderedAmount: o.remainingAmount }, 'token', { idempotencyKey: k }))
      return performance.now() - t0
    }
    const line = (q = '1', extra = {}) => ({ productId: product.id, quantity: q, unitPrice: '100.00', taxRate: '16', sku: 'CAF-1', name: 'Café', ...extra })
    const service = (q = '1', taxRate = '0') => ({ productId: free.id, quantity: q, unitPrice: '50.00', taxRate, tracked: false, sku: 'SRV-1', name: 'Servicio' })
    return { company, device, term, line, service, product, outlet, onlineSale, retries, boss: randomUUID() }
  }
  /** Mixed day: products, taxes 16/8/0, discounts, a movement every 50 sales, one session per 500 sales. */
  function day(f, sales, start) {
    let at = start
    f.term.open('500.00', at)
    for (let i = 0; i < sales; i++) {
      at += 20_000
      const mix = i % 4
      const sale = f.term.sale(mix === 0 ? [f.line('1')] : mix === 1 ? [f.line('2', { discount: '10.00' }), f.service('1', '8')] : mix === 2 ? [f.service('1')] : [f.line('1', { taxRate: '0' }), f.service('2', '16')], { at })
      if (i % 10 === 5) { at += 1000; f.term.refund(sale, [{ line: 0, qty: 1, disposition: i % 20 === 5 ? 'RESALABLE' : 'DAMAGED' }], { approver: f.boss, at }) }
      if (i % 50 === 49) f.term.movement(i % 100 === 99 ? 'OUT' : 'IN', '20.00', 'Movimiento de banco', at + 1)
    }
    f.term.close(null, at + 60_000)
    return at + 60_000
  }
  async function deliver(f, ops) {
    const lat = [], states = {}
    let peakConns = 0, peakRss = 0
    const cpu0 = process.cpuUsage(), t0 = performance.now()
    for (let i = 0; i < ops.length; i += BATCH) {
      const b0 = performance.now()
      const acks = await importer.ingest(f.device, ops.slice(i, i + BATCH))
      lat.push(performance.now() - b0)
      for (const a of acks) states[a.state] = (states[a.state] ?? 0) + 1
      if (i % (BATCH * 5) === 0) { peakConns = Math.max(peakConns, await conns()); peakRss = Math.max(peakRss, process.memoryUsage().rss) }
    }
    const wall = performance.now() - t0, cpu = process.cpuUsage(cpu0)
    return { wallMs: Math.round(wall), opsPerSec: +(ops.length / (wall / 1000)).toFixed(1), batchP50Ms: Math.round(pct(lat, 0.5)), batchP95Ms: Math.round(pct(lat, 0.95)), nodeCpuPct: +((cpu.user + cpu.system) / 1000 / wall * 100).toFixed(1), peakRssMb: Math.round(peakRss / 1048576), peakPgConnections: peakConns, states }
  }

  /** Every refund op is one imported refund with one REFUND_OUT; replays added none. */
  async function refundCheck(name, f) {
    const sent = f.term.ops.filter((o) => o.payload?.kind === 'REFUND').length
    const [refunds, outs] = await Promise.all([db.posRefund.count({ where: { companyId: f.company.id, source: 'OFFLINE_DEVICE' } }),
      db.posCashMovement.count({ where: { kind: 'REFUND_OUT', companyId: f.company.id } })])
    check(`${name}. ${sent} offline refunds consolidate once, each with its REFUND_OUT`, sent > 0 && refunds === sent && outs === sent, `${refunds}/${outs} of ${sent}`)
  }

  // ---- Volume tiers ----
  const results = {}
  for (const n of TIERS) {
    const f = await tenant(n)
    // The whole backlog must lie in the past (20 s per sale + session gaps), or the last sales are FUTURE_TIME.
    let start = Date.now() - n * 21_000 - Math.ceil(n / 500) * 120_000 - DAY
    for (let left = n; left > 0; left -= 500) start = day(f, Math.min(500, left), start + 1000)
    const ops = f.term.ops
    const base = []; for (let i = 0; i < 10; i++) base.push(await f.onlineSale())
    const size0 = await sizeOf()
    // Online sales of the same product run continuously while the terminal's backlog is consolidated.
    let stop = false; const during = [], onlineErrors = []
    const loop = (async () => { while (!stop) { try { during.push(await f.onlineSale()) } catch (e) { onlineErrors.push(e.code ?? String(e)); if (onlineErrors.length > 20) stop = true } } })()
    const r = await deliver(f, ops)
    stop = true; await loop
    const size1 = await sizeOf()
    const bad = await db.posCommerceInbox.groupBy({ by: ['state', 'reasonCode'], where: { companyId: f.company.id, state: { not: 'APPLIED' } }, _count: { _all: true } })
    if (bad.length) console.log(`tier ${n} non-applied:`, JSON.stringify(bad.map((b) => [b.state, b.reasonCode, b._count._all])))
    const orders = await db.posOrder.count({ where: { companyId: f.company.id, source: 'OFFLINE_DEVICE' } })
    const replay = await deliver(f, ops.slice(0, Math.min(ops.length, 400)))
    const orders2 = await db.posOrder.count({ where: { companyId: f.company.id, source: 'OFFLINE_DEVICE' } })
    const moves = Number((await db.$queryRaw`SELECT count(*)::int AS n FROM catalog_stock_movement m JOIN pos_order o ON o.id = m.source_id WHERE m.company_id = ${f.company.id}::uuid AND m.source_type = 'POS_SALE' AND o.source = 'OFFLINE_DEVICE'`)[0].n)
    const trackedLines = ops.filter((o) => o.opType === 'commerce.sale.commit').reduce((s, o) => s + o.payload.lines.filter((l) => l.snapshot.productId === f.product.id).length, 0)
    results[n] = { ops: ops.length, ...r, salesPerMin: Math.round(n / (r.wallMs / 60000)), storageGrowthKb: Math.round((size1 - size0) / 1024), bytesPerSale: Math.round((size1 - size0) / n),
      onlineBaselineP50Ms: Math.round(pct(base, 0.5)), onlineDuringP50Ms: Math.round(pct(during, 0.5)), onlineDuringP95Ms: Math.round(pct(during, 0.95)), onlineSalesDuring: during.length, onlineRetries: f.retries.length, onlineErrors: onlineErrors.length, replayOpsPerSec: replay.opsPerSec }
    check(`V${n}. ${n} sales (${ops.length} operations) consolidate exactly once; a replay of the first 400 adds nothing; online sales of the same product never fail meanwhile`, (r.states.APPLIED ?? 0) === ops.length && orders === n && orders2 === n && onlineErrors.length === 0, JSON.stringify(results[n]))
    check(`V${n}b. one stock movement per tracked sale line`, moves === trackedLines, `${moves} of ${trackedLines}`)
    await refundCheck(`V${n}c`, f)
  }

  // ---- 30-day simulation: one terminal accumulates a month offline, reconnects 41 days after its first sale ----
  const f = await tenant(1700)
  const t0 = Date.now() - 31 * DAY
  let at = t0
  for (let d = 0; d < 30; d++) { at = day(f, 40 + (d % 7) * 5, t0 + d * DAY) }
  // Central changes during the month: the price and tax of the product change; the old sales keep theirs.
  await db.catalogProduct.update({ where: { id: f.product.id }, data: { price: 175 } })
  clock = t0 + 41 * DAY
  const month = await deliver(f, f.term.ops)
  const reasons = await db.posCommerceInbox.groupBy({ by: ['state', 'reasonCode', 'opType'], where: { companyId: f.company.id, state: { notIn: ['APPLIED'] } }, _count: { _all: true } })
  if (reasons.length) console.log('month non-applied:', JSON.stringify(reasons.map((r) => [r.state, r.reasonCode, r.opType, r._count._all])))
  const lines = await db.posOrderLine.findMany({ where: { order: { companyId: f.company.id } }, select: { unitPrice: true, productId: true }, take: 2000 })
  const firstOp = f.term.ops[1]
  const again = await importer.ingest(f.device, [firstOp])
  const sessions = await db.posSession.count({ where: { companyId: f.company.id, status: 'CLOSED', source: 'OFFLINE_DEVICE' } })
  const sales30 = f.term.ops.filter((o) => o.opType === 'commerce.sale.commit').length
  check('M1. 30 simulated days (30 sessions, open/sales/movements/close per day) delivered 41 days after the first sale: everything consolidates', (month.states.APPLIED ?? 0) === f.term.ops.length && sessions === 30, `${sales30} sales, ${f.term.ops.length} ops ${JSON.stringify(month)}`)
  check('M2. historic prices are kept: no imported line takes the new central price (175.00)', lines.filter((l) => l.productId === f.product.id).every((l) => Number(l.unitPrice) === 100), `${lines.length} lines checked`)
  await refundCheck('M4', f)
  check('M3. an operation older than the generic 30-day idempotency window replays to the same answer (permanent identity)', again[0]?.state === 'APPLIED' && again[0]?.centralRef, JSON.stringify(again[0]).slice(0, 160))
  console.log(JSON.stringify({ tiers: results, month: { sales: sales30, ops: f.term.ops.length, ...month } }, null, 1))
  console.log(failed ? 'BENCH FAILED' : 'BENCH OK')
} catch (e) { failed = true; console.error('BENCH ERROR', e) }
finally { await B.stop(); process.exitCode = failed ? 1 : 0 }
