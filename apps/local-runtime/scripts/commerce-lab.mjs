// F02-E integrated lab: two Windows POS terminals (two device identities, two stores) of the REAL binary
// (RUNLY_LR_APP_ID=runly.pos) against the REAL offline-device, commercial and POS routers over a disposable PostgreSQL
// (apps/api/scripts/offline-real-backend.mjs). Offline day, reconnection, a reply lost AFTER the central commit,
// concurrent online sales, ERP verification, revocation with pending work, supervised recovery and isolation from a
// second company. The two terminals run one after the other (one WebView2 profile per lab); each keeps its own store.
// Synthetic data only; never touches 4010/5173 or a real database.
//   cd apps/local-runtime/src-tauri && RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build
//   node apps/local-runtime/scripts/commerce-lab.mjs     LAB_SHOTS=<dir>
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { randomUUID, generateKeyPairSync } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'
import { Hono } from 'hono'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { createPosRouter } from '../../api/src/routes/pos/pos-routes.js'
import { createCatalogRouter } from '../../api/src/routes/catalog/index.js'
import { createPosCommerceImportService } from '../../api/src/routes/pos/pos-commerce-import-service.js'
import { createPosCommerceReconciliationService } from '../../api/src/routes/pos/pos-commerce-reconciliation-service.js'
import { createRunlyClient } from '../../../packages/sdk/src/index.js'
import { preflightOrExit } from './lab-preflight.mjs'
import { tap } from './lab-ui.mjs'

const DEBUG_EXE = resolve(process.env.LAB_EXE ?? 'apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(DEBUG_EXE, { kind: 'debug' })
const ROOT = join(tmpdir(), `runly-f02e-lab-${process.pid}`)
const DATA = { t1: join(ROOT, 't1'), t2: join(ROOT, 't2') }
const SHOTS = process.env.LAB_SHOTS ?? join(tmpdir(), 'runly-f02e-shots')
const CDP = await freeLabPort()
const PIN = { cashier: '735204', plain: '618273', supervisor: '482913' }
const out = { metrics: {} }
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 300)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// AirFlow: commerce sync lives on the connection screen; a revoked register reaches it from the setup checklist (product button).
const toSync = async () => { await until(async () => (await page.isVisible('#setupRecovery')) || (await page.isVisible('#statusBtn')) || (await page.evaluate(() => document.getElementById('app').dataset.screen)) === 'sync', 8000); /* D3: wait for a control a person can see */ if (await page.isVisible('#setupRecovery')) await page.click('#setupRecovery'); else if (await page.isVisible('#statusBtn')) await page.click('#statusBtn'); await page.waitForSelector('#instanceUrl', { state: 'visible', timeout: 8000 }).catch(async (e) => { await page.screenshot({ path: join(SHOTS, 'tosync-failed.png') }); throw new Error(`${e.message} | ${JSON.stringify(await page.evaluate(() => ({ screen: document.getElementById('app').dataset.screen, sheet: document.getElementById('app').dataset.sheet, setup: !document.getElementById('setup').hidden, bar: !document.getElementById('commercebar').hidden })))}`) }) }
async function until(fn, ms = 30000, every = 150) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }

if (!existsSync(DEBUG_EXE)) throw new Error('Build the debug POS binary first (see header)')
mkdirSync(SHOTS, { recursive: true })
const B = await startRealBackend({ products: 300 })
const A = B.company.id

let app, browser, page
async function launch(which, { offsetMs = 0 } = {}) {
  app = spawn(DEBUG_EXE, [], { env: { ...process.env, RUNLY_LR_DATA_DIR: DATA[which], WEBVIEW2_USER_DATA_FOLDER: join(ROOT,`${which}-wv2`), RUNLY_LR_CLOCK_OFFSET_MS: String(offsetMs), RUNLY_LR_FAULT: '', WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok, 60000)
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`), 30000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyPos && window.runlyTill), null, { timeout: 30000 })
}
async function kill() {
  await browser?.close().catch(() => {})
  try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
  await until(async () => { try { await fetch(`http://127.0.0.1:${CDP}/json/version`); return false } catch { return true } }, 20000)
  await sleep(600)
}
const wrap = (fn) => (...a) => page.evaluate(fn, a).catch((e) => ({ ok: false, e: `EVAL:${String(e).slice(0, 120)}` }))
const inv = wrap(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })))
const cartCmd = wrap(([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })))
const T = wrap(([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const why = (r) => r.e ?? r.v?.reason ?? r.v?.error ?? String(JSON.stringify(r.v)).slice(0, 160)
const sync = () => inv('sync_run', { baseUrl: B.apiUrl, real: true })
const login = async (user, pin) => { const r = await inv('identity_login', { userId: user, pin }); await page.evaluate(() => window.runly.refresh()); await sleep(300); return r }
async function prepCart(codes) {
  const c = (await cartCmd('create')).v
  for (const [code, qty] of codes) { const r = await cartCmd('add', { cartId: c.cartId, ...code, qty }); if (!r.ok) return r }
  const g = (await cartCmd('get', { cartId: c.cartId })).v
  return cartCmd('prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })
}
async function sell(codes, tendered = '1000.00') {
  const cart = (await prepCart(codes)).v
  const attemptId = randomUUID()
  const b = await T('chargeBegin', { attemptId, cartId: cart.cartId, hash: cart.preparedHash })
  if (!b.ok) return b
  return T('charge', { attemptId, payments: [{ method: 'CASH', tendered }] })
}
const shot = async (name) => { for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); await page.screenshot({ path: join(SHOTS, `f02e-${name}-${scheme}.png`) }) } await page.emulateMedia({ colorScheme: 'light' }) }
const commerce = async () => (await inv('commerce_status')).v
const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
const admin = async (method, path, body) => { const r = await fetch(B.apiUrl + path, { method, headers: auth, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) } }
/** Central commercial effects of company A: the numbers that must never move on a replay. */
async function effects() {
  const w = { companyId: A }
  const [orders, payments, receipts, movements, sessions, stockMoves, inbox, resolutions] = await Promise.all([B.db.posOrder.count({ where: w }), B.db.posPayment.count({ where: w }), B.db.posReceipt.count({ where: w }), B.db.posCashMovement.count({ where: w }),
    B.db.posSession.count({ where: w }), B.db.catalogStockMovement.count({ where: w }), B.db.posCommerceInbox.count({ where: w }), B.db.posCommerceResolution.count({ where: w })])
  const paid = await B.db.posPayment.aggregate({ where: w, _sum: { amount: true } })
  return { orders, payments, receipts, movements, sessions, stockMoves, inbox, resolutions, paid: String(paid._sum.amount ?? 0) }
}

try {
  rmSync(ROOT, { recursive: true, force: true }); mkdirSync(ROOT, { recursive: true })
  // ---- 0. Tenant: two device terminals and one online terminal at the same outlet; a tracked product with quotas ----
  const T1 = await B.uuid(), T2 = await B.uuid(), T3 = await B.uuid()
  for (const [id, name] of [[T1, 'Caja 1'], [T2, 'Caja 2'], [T3, 'Caja en linea']]) await B.db.posTerminal.create({ data: { id, companyId: A, outletId: B.outletA, name } })
  const prod = (k) => B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[k] } })
  const [P3, P4] = await Promise.all([prod(3), prod(4)])
  const X = B.ids.simple[10]
  await B.db.catalogProduct.update({ where: { id: X }, data: { trackStock: true, stock: 20 } })
  await B.db.catalogStockBalance.create({ data: { companyId: A, productId: X, outletId: B.outletA, scope: 'OUTLET', quantity: 20 } })
  const PX = await prod(10)
  // The lab schema comes from schema.prisma (no SQL-only objects). Install the REAL balance->aggregate projection trigger
  // verbatim from its migration so central stock behaves as in production (fixtures above were written before it).
  const mig = readFileSync(resolve('prisma/migrations/20261101180000_commerce_catalog_stock/migration.sql'), 'utf8')
  B.sql(mig.slice(mig.indexOf('CREATE FUNCTION commerce_balance_projection()'), mig.indexOf('CREATE FUNCTION commerce_new_stock_item()')))
  const s1 = await admin('POST', '/pos/commercial/series', { outletId: B.outletA, terminalId: T1, code: 'LAB-C01', issuer: 'DEVICE' })
  const s2 = await admin('POST', '/pos/commercial/series', { outletId: B.outletA, terminalId: T2, code: 'LAB-C02', issuer: 'DEVICE' })
  const q1 = await admin('POST', '/pos/commercial/quotas', { outletId: B.outletA, terminalId: T1, productId: X, quantity: 5, requestId: await B.uuid() })
  const q2 = await admin('POST', '/pos/commercial/quotas', { outletId: B.outletA, terminalId: T2, productId: X, quantity: 5, requestId: await B.uuid() })
  const cash = await B.db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  // The ONLINE POS of the same company, through the real POS routers (session stubbed as the administrator).
  const online = new Hono()
  online.use('*', async (c, next) => { c.set('companyId', A); c.set('userId', B.users.admin); c.set('userContext', { isAdmin: true, permissionSet: new Set() }); return next() })
  const pass = () => async (_c, next) => next()
  online.route('', createCatalogRouter({ prisma: B.db, requirePermission: pass, requireAnyPermission: pass })); online.route('', createPosRouter({ prisma: B.db, requirePermission: pass, requireAnyPermission: pass }))
  const client = createRunlyClient({ baseUrl: 'https://example.test', getActiveCompanyId: () => A, fetch: async (u, o) => online.request(new URL(u).pathname + new URL(u).search, o) })
  const key = () => randomUUID()
  const onSession = (await client.commerce.openSession({ outletId: B.outletA, terminalId: T3, openingCashAmount: '0.00' }, 'token', { idempotencyKey: key() })).data
  // Like the real POS client: a retryable 5xx is retried with the SAME idempotency key (counted, never hidden).
  const retried = []
  async function call(fn) {
    const k = key()
    for (let i = 0; ; i++) {
      try { return (await fn(k)).data } catch (e) { if (i >= 4 || !(e.status >= 500)) throw e; retried.push(e.code); await sleep(100 * (i + 1)) }
    }
  }
  async function onlineSale() {
    const t0 = Date.now()
    let o = await call((k) => client.commerce.createOrder({ outletId: B.outletA, terminalId: T3, sessionId: onSession.id, experience: 'RETAIL', fulfillmentType: 'TAKEAWAY' }, 'token', { idempotencyKey: k }))
    o = await call((k) => client.commerce.addLine(o.id, { expectedVersion: o.version, productId: X, quantity: '1' }, 'token', { idempotencyKey: k }))
    o = await call((k) => client.commerce.addPayment(o.id, { expectedVersion: o.version, paymentMethodId: cash.id, sessionId: onSession.id, amount: o.remainingAmount, tenderedAmount: o.remainingAmount }, 'token', { idempotencyKey: k }))
    return { ms: Date.now() - t0 }
  }
  step('S0. lab: device series LAB-C01/LAB-C02, 5-unit quotas of a tracked product for each device terminal, an online terminal with an open session', [s1, s2, q1, q2].every((r) => r.status === 200) && onSession?.id, `${s1.status} ${s2.status} ${q1.status} ${q2.status}`)

  // ---- 1-2. Provision both terminals; first sync downloads catalog, quota and folio range ----
  const ops = { t1: [], t2: [] }, devices = {}
  for (const [which, terminalId, label] of [['t1', T1, 'Caja 1'], ['t2', T2, 'Caja 2']]) {
    await launch(which)
    const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: A, label, validity: '30d', branchId: B.outletA, terminalId, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
    const first = await sync()
    devices[which] = (await inv('identity_status')).v.deviceId
    step(`L1-2 (${label}). provisioned; first sync installs catalog, quota and folio range`, prov.ok && first.v?.summary?.pull?.verdict?.state === 'COMPLETE' && first.v.summary.commercial?.folio?.ok === true, JSON.stringify(first.v?.summary?.commercial ?? prov.e ?? first.e).slice(0, 200))
    await kill()
  }

  // ---- 3-9. Offline: open the till, independent sales, cash, receipts, movements; terminal 1 closes its cut ----
  B.faults.offline = true
  const local = {}
  for (const [which, closeIt] of [['t1', true], ['t2', false]]) {
    await launch(which); await login(B.users.cashier, PIN.cashier)
    const open = await T('open', { opId: randomUUID(), opening: '500.00' })
    const sales = []
    for (const codes of [[[{ code: PX.sku }, 2]], [[{ code: P3.sku }, 1], [{ code: P4.sku }, 2]], [[{ code: PX.sku }, 1], [{ code: P3.sku }, 1]]]) sales.push(await sell(codes))
    const mv = await T('movement', { opId: randomUUID(), kind: 'IN', amount: '100.00', reason: 'Cambio para caja' })
    let close = { ok: true }
    if (closeIt) {
      const exp = (await T('current')).v.summary.expected
      const count = await T('count', { counted: exp }); close = await T('close', { opId: randomUUID() })
      local.t1Expected = exp
      if (!count.ok) close = count
    }
    const list = (await T('sales', { limit: 50 })).v.sales
    local[which] = { sales: list, folios: list.map((s) => s.folio).filter(Boolean).sort() }
    step(`L3-9 (${which === 't1' ? 'Caja 1' : 'Caja 2'}). offline till opened with 500.00, 3 cash sales with folios and receipts, one cash-in${closeIt ? ', counted and closed' : ' (till left open)'}`, open.ok && sales.every((s) => s.ok) && mv.ok && close.ok && list.length === 3 && local[which].folios.length === 3, `${why(open)} | ${sales.map(why).join(',')} | ${why(mv)} | ${why(close)} | folios ${local[which].folios}`)
    await kill()
  }

  // ---- 10. Restart: everything is still there and still pending ----
  await launch('t1'); await login(B.users.cashier, PIN.cashier)
  const afterRestart = await commerce()
  step('L10. after restarting terminal 1, its sales are still there and every commercial operation is pending delivery', (await T('sales', { limit: 50 })).v.sales.length === 3 && afterRestart.status.pending >= 6 && afterRestart.status.consolidated === 0, JSON.stringify(afterRestart.status))

  // ---- 11-14. Reconnect while the online POS sells the same product; the reply of the commit is lost ----
  B.faults.offline = false; B.faults.dropCommerceReply = 1
  const before = await effects()
  const t0 = Date.now()
  const [lost, ...onlineRuns] = await Promise.all([sync(), onlineSale(), onlineSale(), onlineSale()])
  out.metrics.firstSyncMs = Date.now() - t0
  out.metrics.onlineSaleDuringSyncMs = onlineRuns.map((r) => r.ms); out.metrics.onlineRetriesDuringSync = retried.length
  const committed = await B.db.posCommerceInbox.count({ where: { companyId: A, deviceId: devices.t1, state: 'APPLIED' } })
  const st14 = await commerce()
  step('L11. three online sales of the tracked product complete while terminal 1 delivers its day', (await B.db.posOrder.count({ where: { companyId: A, terminalId: T3, status: 'PAID' } })) === 3, `${JSON.stringify(onlineRuns)} retries ${retried.length}`)
  step('L12-14. the server committed the batch but the reply was lost: the terminal marks nothing as consolidated (REPLY_LOST, retried later)', committed >= 6 && st14.status.consolidated === 0 && /REPLY_LOST|UNREACHABLE/.test(JSON.stringify(lost.v?.summary?.commerce ?? {})), `applied on server ${committed}, local ${JSON.stringify(st14.status)}, ${JSON.stringify(lost.v?.summary?.commerce)}`)

  // ---- 15. Retry through the cashier UI ("Sincronizar ahora") ----
  await sleep(2500)
  await toSync(); if (await page.inputValue('#instanceUrl') !== B.apiUrl) await page.fill('#instanceUrl', B.apiUrl) /* D1: a linked register shows its stored address, read-only */; await tap(page, '#commerceSync')
  const st15 = await until(async () => { const s = await commerce(); return s.status.pending === 0 && s.status.consolidated === 6 && s }, 30000, 400)
  await page.evaluate(() => window.runly.refresh()); await sleep(500)
  const pill = await page.evaluate(() => document.getElementById('commercePill').textContent)
  await shot('till-consolidated')
  step('L15. the retry from "Sincronizar ahora" replays the same operations; verified acks consolidate everything (0 pending)', Boolean(st15) && /Por consolidar: 0/.test(pill), `${JSON.stringify(st15?.status)} | ${pill}`)

  // ---- 16-23. ERP verification of terminal 1 ----
  const after = await effects()
  const t1Orders = await B.db.posOrder.findMany({ where: { companyId: A, terminalId: T1 }, include: { payments: true, receipts: true, lines: true } })
  const inboxT1 = await B.db.posCommerceInbox.findMany({ where: { companyId: A, deviceId: devices.t1 } })
  step('L16. no duplicates: one central order per local sale, one inbox row per operation id, the lost reply added nothing', t1Orders.length === 3 && new Set(inboxT1.map((r) => r.opId)).size === inboxT1.length && inboxT1.every((r) => ['APPLIED', 'DUPLICATE'].includes(r.state)), `orders ${t1Orders.length}, inbox ${inboxT1.length} ${[...new Set(inboxT1.map((r) => r.state))]}`)
  const term = (await admin('GET', '/pos/commercial/sync/terminals')).body.data?.find((d) => d.id === devices.t1)
  const listed = (await client.commerce.listOrders({ terminalId: T1, page: 1, pageSize: 20 }, 'token')).data
  step('L17. the ERP shows the sales: imported from the device, original time kept apart from the import time; the sync center has nothing pending for Caja 1', listed.length === 3 && listed.every((o) => o.source === 'OFFLINE_DEVICE' && o.deviceId === devices.t1 && o.importedAt && new Date(o.paidAt) < new Date(o.importedAt)) && term?.attention === 0, `${listed.map((o) => `${o.source}:${o.paidAt}<${o.importedAt}`).join(' ')} | attention ${term?.attention}`)
  const localTotal = local.t1.sales.reduce((s, x) => s + Number(x.total), 0)
  const payTotal = t1Orders.flatMap((o) => o.payments).reduce((s, p) => s + Number(p.amount), 0)
  step('L18. payments: one cash payment per sale; central sum equals the local totals', t1Orders.every((o) => o.payments.length === 1) && Math.abs(payTotal - localTotal) < 0.005, `central ${payTotal.toFixed(2)} local ${localTotal.toFixed(2)}`)
  const s1Central = await B.db.posSession.findFirst({ where: { companyId: A, terminalId: T1 }, include: { cashMovements: true } })
  step('L19. the manual cash-in is imported once with its op id', s1Central?.cashMovements?.filter((m) => m.sourceOpId).length === 1, JSON.stringify(s1Central?.cashMovements?.map((m) => [m.kind, String(m.amount), Boolean(m.sourceOpId)])))
  const moves = await B.db.catalogStockMovement.findMany({ where: { companyId: A, productId: X, sourceType: 'POS_SALE' } })
  const balance = (await B.db.catalogStockBalance.findFirst({ where: { companyId: A, productId: X, outletId: B.outletA } })).quantity
  const quota1 = await B.db.posTerminalStockQuota.findFirst({ where: { companyId: A, terminalId: T1, productId: X } })
  const offlineMoves = moves.filter((m) => m.operationKey.startsWith('sale:') && t1Orders.some((o) => m.sourceId === o.id))
  step('L20. stock ledger: terminal 1 sold 3 units of the tracked product: one movement per line (-3 total), quota consumed 3; online sales moved their own 3; outlet 20 -> 14', offlineMoves.length === 2 && offlineMoves.reduce((s, m) => s + Number(m.quantityDelta), 0) === -3 && Number(quota1.consumed) === 3 && Number(balance) === 14, `offline moves ${offlineMoves.length} ${offlineMoves.map((m) => String(m.quantityDelta))}, all POS_SALE ${moves.length}, quota consumed ${quota1.consumed}, outlet ${balance}`)
  const centralFolios = t1Orders.flatMap((o) => o.receipts.map((r) => r.folioText)).sort()
  step('L21. folios exactly as issued by the device (no renumbering)', JSON.stringify(centralFolios) === JSON.stringify(local.t1.folios), `${centralFolios} vs ${local.t1.folios}`)
  step('L22. the cut: the central session of Caja 1 is CLOSED with the counted amount of the device', s1Central?.status === 'CLOSED' && Number(s1Central.countedCashAmount) === Number(local.t1Expected), `${s1Central?.status} ${s1Central?.countedCashAmount} vs ${local.t1Expected}`)
  step('L23. receipts: each central receipt keeps the device snapshot and its envelope hash', t1Orders.every((o) => o.receipts.length === 1 && o.receipts[0].payload?.source === 'OFFLINE_DEVICE' && o.receipts[0].payload?.deviceReceipt && o.receipts[0].payload?.envelopeHash), t1Orders.map((o) => o.receipts[0]?.payload?.source).join(','))
  out.metrics.effectsAfterT1 = after; out.metrics.effectsBefore = before
  await kill()

  // ---- 24. Revoke terminal 2 with pending work; it sells once more before learning about it ----
  const rv = await admin('POST', `/offline-devices/${devices.t2}/revoke`, { reason: 'Equipo retirado de la tienda', kind: 'ADMINISTRATIVE' })
  await sleep(1200)
  B.faults.offline = true
  await launch('t2'); await login(B.users.cashier, PIN.cashier)
  const late = await sell([[{ code: PX.sku }, 1]])
  B.faults.offline = false
  const rsync = await sync()
  const st24 = await commerce()
  step('L24. revoked (administrative) while offline; the next sync is refused with 410: the terminal stops, its 6 pending operations stay on disk', rv.status === 200 && late.ok && st24.revoked === true && st24.status.lastError === 'REVOKED' && st24.status.pending >= 6, `${rv.status} ${why(late)} revoked=${rsync.v?.summary?.revoked} ${JSON.stringify(st24.status)}`)

  // ---- 25. Supervised recovery: the ERP authorizes, the terminal seals and delivers its journal ----
  const auth25 = await admin('POST', '/pos/commercial/sync/recoveries', { deviceId: devices.t2, reason: 'Recuperar ventas del equipo retirado' })
  await page.evaluate(() => window.runly.refresh()); await sleep(500)
  await toSync(); if (await page.inputValue('#instanceUrl') !== B.apiUrl) await page.fill('#instanceUrl', B.apiUrl) /* D1: a linked register shows its stored address, read-only */; await page.fill('#recoveryToken', auth25.body.data?.token ?? '')
  await shot('till-revoked-recovery')
  await tap(page, '#recoverySend')
  const recMsg = await until(async () => { const t = await page.evaluate(() => document.getElementById('recoveryMsg').textContent); return /Recuperacion entregada/.test(t) && t }, 30000, 300)
  await shot('till-recovery-delivered')
  const inboxT2 = await B.db.posCommerceInbox.findMany({ where: { companyId: A, deviceId: devices.t2 } })
  const pre = inboxT2.filter((r) => r.state === 'APPLIED').length, post = inboxT2.filter((r) => r.state === 'RECONCILE' && r.reasonCode === 'AFTER_REVOCATION')
  step('L25. recovery from the till UI: the instance-signed authorization is pasted, the sealed package goes by network; work before the revocation is consolidated', auth25.status === 200 && Boolean(recMsg) && pre === 5 && inboxT2.every((r) => r.channel === 'RECOVERY'), `${auth25.status} ${recMsg} | applied ${pre} of ${inboxT2.length}`)

  // ---- 26. The incident: the sale made after the revocation waits for a person ----
  const attention = (await admin('GET', '/pos/commercial/sync/inbox?state=ATTENTION')).body.data?.items ?? []
  const forced = await admin('POST', `/pos/commercial/sync/inbox/${post[0]?.id}/resolve`, { action: 'RETRY', note: 'Intento sin revision' })
  const ordersBeforeAccept = await B.db.posOrder.count({ where: { companyId: A, terminalId: T2 } })
  const accepted = await admin('POST', `/pos/commercial/sync/inbox/${post[0]?.id}/resolve`, { action: 'ACCEPT_REVIEWED', note: 'Venta confirmada con el cajero y el corte fisico' })
  const ordersAfterAccept = await B.db.posOrder.count({ where: { companyId: A, terminalId: T2 } })
  const detail = (await admin('GET', `/pos/commercial/sync/inbox/${post[0]?.id}`)).body.data
  step('L26. the post-revocation sale is in the reconciliation center (AFTER_REVOCATION); a retry keeps it there; accepting it after review imports it once and leaves the decision in the trail', post.length === 1 && attention.some((i) => i.id === post[0].id) && forced.body.data?.state === 'RECONCILE' && accepted.body.data?.state === 'APPLIED' && ordersAfterAccept === ordersBeforeAccept + 1 && detail.resolutions.length === 2, `${post.length} ${forced.body.data?.state} ${accepted.body.data?.state} ${ordersBeforeAccept}->${ordersAfterAccept} trail ${detail?.resolutions?.length}`)

  // ---- 27-28. Repeat the import (device resend + ERP file upload of the same package) and terminal 1 sync: no effect ----
  const snap = await effects()
  const again = await inv('commerce_recovery', { token: auth25.body.data.token, mode: 'network', baseUrl: B.apiUrl })
  const file = await inv('commerce_recovery', { token: auth25.body.data.token, mode: 'file' })
  const upload = await admin('POST', `/pos/commercial/sync/recoveries/${auth25.body.data.recoveryId}/package`, file.v?.package)
  const other = await admin('POST', '/pos/commercial/sync/recoveries', { deviceId: devices.t2, reason: 'Segunda autorizacion de prueba' })
  await kill()
  await launch('t1'); const resync = await sync(); await kill()
  const snap2 = await effects()
  step('L27. the same package again (from the till and uploaded as a file in the ERP) gets the same answers: replayed', again.v?.ok && again.v.replayed === true && upload.status === 200 && upload.body.data?.replayed === true && other.status === 200, `${JSON.stringify(again.v).slice(0, 120)} | upload ${upload.status} ${upload.body.data?.replayed}`)
  step('L28. no additional effect: orders, payments, receipts, cash movements, sessions, stock movements, inbox and money are unchanged', JSON.stringify({ ...snap, resolutions: 0 }) === JSON.stringify({ ...snap2, resolutions: 0 }) && resync.ok, `${JSON.stringify(snap)} -> ${JSON.stringify(snap2)}`)

  // ---- Isolation between two companies (real rows, same database) ----
  const G = await B.db.company.create({ data: { id: await B.uuid(), name: 'Otra empresa', slug: `lab-g-${Date.now()}` } })
  const gOutlet = await B.db.posOutlet.create({ data: { companyId: G.id, name: 'Centro G', mode: 'RETAIL' } })
  const gTerm = await B.db.posTerminal.create({ data: { companyId: G.id, outletId: gOutlet.id, name: 'Caja G' } })
  const gDev = await B.db.offlineDevice.create({ data: { companyId: G.id, appId: 'runly.pos', label: 'Caja G', publicKey: generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64url'), provisionRequestId: randomUUID(), grantSerial: 1, policy: {}, users: [], capabilities: ['pos.sale.create', 'pos.session.open'], branchId: gOutlet.id, terminalId: gTerm.id, createdBy: B.users.admin } })
  const importer = createPosCommerceImportService({ prisma: B.db, sign: B.service.sign, instanceId: B.service.instanceId })
  const recon = createPosCommerceReconciliationService({ prisma: B.db, importer })
  const stolen = inboxT1.filter((r) => r.opType === 'SALE').slice(0, 1).map((r) => ({ opId: r.opId, opType: 'commerce.sale.commit', seq: r.seq, payload: r.payload, attachments: r.attachments }))
  const gAcks = await importer.ingest(gDev, stolen)
  const gOrders = await B.db.posOrder.count({ where: { companyId: G.id } })
  const gList = await recon.list({ companyId: G.id }), aTerms = await recon.terminals({ companyId: A })
  step('I1. isolation: a company-A sale replayed under a company-B device is refused and creates nothing in B; each company sees only its own inbox and terminals', gAcks.every((a) => !['APPLIED', 'DUPLICATE'].includes(a.state)) && gOrders === 0 && gList.items.every((i) => i.deviceId === gDev.id) && !aTerms.some((d) => d.id === gDev.id), `${gAcks.map((a) => `${a.state}:${a.reasonCode ?? ''}`)} orders ${gOrders} B-list ${gList.items.length}`)
  writeFileSync(join(SHOTS, 'f02e-lab-metrics.json'), JSON.stringify(out.metrics, null, 2))
  console.log(JSON.stringify(out.metrics))
  console.log(`screenshots: ${SHOTS}`)
  console.log(failed ? 'COMMERCE LAB FAILED' : 'COMMERCE LAB OK')
} catch (e) { failed = true; console.error('LAB ERROR', e) }
finally { await kill().catch(() => {}); await B.stop(); rmSync(ROOT, { recursive: true, force: true }); process.exitCode = failed ? 1 : 0 }
