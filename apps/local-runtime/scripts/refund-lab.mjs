// F02-E2 integrated lab: offline cash refunds on two Windows POS terminals running AT THE SAME TIME (two processes of
// the REAL debug binary, each with its own store, device identity, WebView2 profile and debugging port) against the REAL
// offline-device, commercial and POS routers over a disposable PostgreSQL (apps/api/scripts/offline-real-backend.mjs).
// Refund from the native UI, successive refunds, double confirmation, crashes before/after the commit, the cut, sync,
// ERP verification, the online block while the device holds authority, release, revocation and recovery with refunds.
// Synthetic data only; never touches 4010/5173 or a real database.
//   cd apps/local-runtime/src-tauri && RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build
//   node apps/local-runtime/scripts/refund-lab.mjs     LAB_SHOTS=<dir>  LAB_EXE=<release exe for latency>
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, rmSync, mkdirSync, writeFileSync, readFileSync, cpSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { Hono } from 'hono'
import { RELEASE_LAB_EXE, releaseRun, freeLabPort } from './lab-release.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { createPosRouter } from '../../api/src/routes/pos/pos-routes.js'
import { createCatalogRouter } from '../../api/src/routes/catalog/index.js'
import { createRunlyClient } from '../../../packages/sdk/src/index.js'
import { preflightOrExit } from './lab-preflight.mjs'

const EXE = resolve(process.env.LAB_EXE ?? 'apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(EXE, { kind: 'debug' })
const ROOT = join(tmpdir(), `runly-f02e2-lab-${process.pid}`)
// Release pass (offline, latency): the release-lab build on a copy of terminal 2 in a marked per-run folder.
//   node apps/local-runtime/scripts/build-pos.mjs lab   (release-lab build; release pass in a marked per-run folder, scripts/lab-release.mjs)
const RELEASE_EXE = RELEASE_LAB_EXE
const REL = releaseRun('refund-lab')
const RELEASE_DIR = REL.data
const SHOTS = process.env.LAB_SHOTS ?? join(tmpdir(), 'runly-f02e2-shots')
const PIN = { cashier: '735204', supervisor: '482913' }
const out = { metrics: {} }
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 300)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 150) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))] * 10) / 10 : null }

if (!existsSync(EXE)) throw new Error('Build the debug POS binary first (see header)')
mkdirSync(SHOTS, { recursive: true })
const B = await startRealBackend({ products: 300 })
const A = B.company.id

/** One running terminal: its own process, data dir, WebView2 profile and CDP port, so two can run at once. */
const term = {}
async function launch(which, { fault = '', exe = EXE, env = {} } = {}) {
  const port = await freeLabPort()
  const app = spawn(exe, [], { env: { ...process.env, RUNLY_LR_DATA_DIR: join(ROOT, which), RUNLY_LR_FAULT: fault, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, `${which}-wv2`), ...env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${port}/json/version`)).ok, 60000)
  const browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${port}`), 30000, 300)
  const page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyPos && window.runlyTill && window.runlyRefund), null, { timeout: 30000 })
  term[which] = { app, browser, page, port }
  return term[which]
}
async function kill(which) {
  const t = term[which]; if (!t) return
  await t.browser?.close().catch(() => {})
  try { execFileSync('taskkill', ['/F', '/T', '/PID', String(t.app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
  await until(async () => { try { await fetch(`http://127.0.0.1:${t.port}/json/version`); return false } catch { return true } }, 20000)
  delete term[which]; await sleep(600)
}
const ev = (which, fn, a) => term[which].page.evaluate(fn, a).catch((e) => ({ ok: false, e: `EVAL:${String(e).slice(0, 160)}` }))
const inv = (w, c, a) => ev(w, ([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [c, a])
const cart = (w, a, x) => ev(w, ([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
const T = (w, a, x) => ev(w, ([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
/** Timed in the page (IPC round trip included), the latency the cashier perceives. */
const timed = (w, a, x) => ev(w, async ([a, x]) => { const t0 = performance.now(); const v = await window.runlyTill.till(a, x).catch((e) => ({ ok: false, reason: String(e) })); return { ok: v?.ok !== false, v, ms: performance.now() - t0 } }, [a, x])
const why = (r) => r.e ?? r.v?.reason ?? r.v?.error ?? String(JSON.stringify(r.v)).slice(0, 160)
const sync = (w) => inv(w, 'sync_run', { baseUrl: B.apiUrl, real: true })
const login = async (w) => { const r = await inv(w, 'identity_login', { userId: B.users.cashier, pin: PIN.cashier }); await ev(w, () => window.runly.refresh()); await sleep(300); return r }
const sup = { userId: B.users.supervisor, pin: PIN.supervisor }
async function sell(w, codes) {
  const c = (await cart(w, 'create')).v
  for (const [code, qty] of codes) { const r = await cart(w, 'add', { cartId: c.cartId, ...code, qty }); if (!r.ok) return r }
  const g = (await cart(w, 'get', { cartId: c.cartId })).v
  const p = (await cart(w, 'prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })).v
  const attemptId = randomUUID()
  if (!(await T(w, 'chargeBegin', { attemptId, cartId: p.cartId, hash: p.preparedHash })).ok) return { ok: false, e: 'BEGIN' }
  return timed(w, 'charge', { attemptId, payments: [{ method: 'CASH', tendered: '2000.00' }] })
}
async function refund(w, saleId, lines, { reason = { code: 'DEFECT', text: null }, attemptId = randomUUID() } = {}) {
  const b = await T(w, 'refundBegin', { attemptId, saleId }); if (!b.ok) return b
  return { ...(await timed(w, 'refund', { attemptId, lines, reason, approver: sup })), attemptId }
}
const shot = async (w, name) => { const p = term[w].page; for (const scheme of ['light', 'dark']) { await p.emulateMedia({ colorScheme: scheme }); await p.screenshot({ path: join(SHOTS, `f02e2-${name}-${scheme}.png`) }) } await p.emulateMedia({ colorScheme: 'light' }) }
const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
const admin = async (method, path, body) => { const r = await fetch(B.apiUrl + path, { method, headers: auth, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) } }
async function effects() {
  const w = { companyId: A }
  const [orders, refunds, refundLines, receipts, movements, stockMoves, inbox] = await Promise.all([B.db.posOrder.count({ where: w }), B.db.posRefund.count({ where: w }), B.db.posRefundLine.count({ where: { refund: w } }),
    B.db.posReceipt.count({ where: w }), B.db.posCashMovement.count({ where: w }), B.db.catalogStockMovement.count({ where: w }), B.db.posCommerceInbox.count({ where: w })])
  const refunded = await B.db.posRefund.aggregate({ where: w, _sum: { amount: true } })
  return { orders, refunds, refundLines, receipts, movements, stockMoves, inbox, refunded: String(refunded._sum.amount ?? 0) }
}

try {
  rmSync(ROOT, { recursive: true, force: true }); mkdirSync(ROOT, { recursive: true })
  // ---- 0. Tenant ----
  const T1 = await B.uuid(), T2 = await B.uuid(), T3 = await B.uuid()
  for (const [id, name] of [[T1, 'Caja 1'], [T2, 'Caja 2'], [T3, 'Caja en linea']]) await B.db.posTerminal.create({ data: { id, companyId: A, outletId: B.outletA, name } })
  const prod = (k) => B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[k] } })
  const [P3, P4] = await Promise.all([prod(3), prod(4)])
  const X = B.ids.simple[10]
  await B.db.catalogProduct.update({ where: { id: X }, data: { trackStock: true, stock: 20 } })
  await B.db.catalogStockBalance.create({ data: { companyId: A, productId: X, outletId: B.outletA, scope: 'OUTLET', quantity: 20 } })
  const PX = await prod(10)
  const mig = readFileSync(resolve('prisma/migrations/20261101180000_commerce_catalog_stock/migration.sql'), 'utf8')
  B.sql(mig.slice(mig.indexOf('CREATE FUNCTION commerce_balance_projection()'), mig.indexOf('CREATE FUNCTION commerce_new_stock_item()')))
  const series = [await admin('POST', '/pos/commercial/series', { outletId: B.outletA, terminalId: T1, code: 'LAB-R01', issuer: 'DEVICE' }), await admin('POST', '/pos/commercial/series', { outletId: B.outletA, terminalId: T2, code: 'LAB-R02', issuer: 'DEVICE' })]
  const quotas = [await admin('POST', '/pos/commercial/quotas', { outletId: B.outletA, terminalId: T1, productId: X, quantity: 5, requestId: await B.uuid() }), await admin('POST', '/pos/commercial/quotas', { outletId: B.outletA, terminalId: T2, productId: X, quantity: 5, requestId: await B.uuid() })]
  const cash = await B.db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const online = new Hono()
  online.use('*', async (c, next) => { c.set('companyId', A); c.set('userId', B.users.admin); c.set('userContext', { isAdmin: true, permissionSet: new Set() }); return next() })
  const pass = () => async (_c, next) => next()
  online.route('', createCatalogRouter({ prisma: B.db, requirePermission: pass, requireAnyPermission: pass })); online.route('', createPosRouter({ prisma: B.db, requirePermission: pass, requireAnyPermission: pass }))
  const client = createRunlyClient({ baseUrl: 'https://example.test', getActiveCompanyId: () => A, fetch: async (u, o) => online.request(new URL(u).pathname + new URL(u).search, o) })
  const onSession = (await client.commerce.openSession({ outletId: B.outletA, terminalId: T3, openingCashAmount: '1000.00' }, 'token', { idempotencyKey: randomUUID() })).data
  /** The ERP refund path (preview + refund) of an imported order, as the online POS does it. */
  async function onlineRefund(orderId) {
    try {
      const o = await B.db.posOrder.findUnique({ where: { id: orderId }, include: { lines: true } })
      const input = { expectedVersion: o.version, lines: [{ orderLineId: o.lines[0].id, quantity: '1', restock: false }] }
      const q = (await client.commerce.refundPreview(orderId, input, 'token')).data
      const body = { ...input, sessionId: onSession.id, reason: 'Devolucion en mostrador', payments: q.payments.filter((p) => Number(p.amount) > 0).map(({ paymentId, amount }) => ({ paymentId, amount })) }
      return { ok: true, v: await client.commerce.refund(orderId, body, 'token', { idempotencyKey: randomUUID() }) }
    } catch (e) { return { ok: false, code: e.code, e: e.message } }
  }
  step('S0. lab: device series LAB-R01/LAB-R02, quotas of a tracked product, an online terminal with an open session', [...series, ...quotas].every((r) => r.status === 200) && onSession?.id)

  // ---- 1. Provision both terminals ----
  const devices = {}
  for (const [which, terminalId, label] of [['t1', T1, 'Caja 1'], ['t2', T2, 'Caja 2']]) {
    await launch(which)
    const prov = await inv(which, 'identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: A, label, validity: '30d', branchId: B.outletA, terminalId, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
    const first = await sync(which)
    devices[which] = (await inv(which, 'identity_status')).v.deviceId
    step(`R1 (${label}). provisioned with the refund capability and its signed refund policy; first sync installs catalog, quota and folios`, prov.ok && first.v?.summary?.commercial?.folio?.ok === true
      && (await B.db.offlineDevice.findUnique({ where: { id: devices[which] } })).capabilities.includes('pos.return.create'), why(prov))
    await kill(which)
  }

  // ---- 2-3. Offline, both terminals at the same time: tills and sales ----
  B.faults.offline = true
  await Promise.all([launch('t1'), launch('t2')])
  await Promise.all([login('t1'), login('t2')])
  const pids = [term.t1.app.pid, term.t2.app.pid]
  const opens = await Promise.all(['t1', 't2'].map((w) => T(w, 'open', { opId: randomUUID(), opening: '500.00' })))
  const [sA, sC] = await Promise.all([sell('t1', [[{ code: PX.sku }, 2], [{ code: P3.sku }, 1]]), sell('t2', [[{ code: PX.sku }, 1], [{ code: P3.sku }, 1]])])
  const [sB, sD] = await Promise.all([sell('t1', [[{ code: P4.sku }, 3]]), sell('t2', [[{ code: P4.sku }, 2]])])
  step('R2-3. two terminal processes run at once (own store, profile and port), offline: each opens its till and sells', pids[0] !== pids[1] && opens.every((o) => o.ok) && [sA, sB, sC, sD].every((s) => s.ok), [sA, sB, sC, sD].map(why).join(' | '))
  const saleA = sA.v, saleB = sB.v, saleC = sC.v

  // ---- 4. Refund from the native UI (folio by keyboard/scanner, supervisor PIN, cash handover) ----
  const p1 = term.t1.page
  await p1.keyboard.press('F12')
  await p1.fill('#refundbox input', saleA.folio); await p1.keyboard.press('Enter')
  await p1.waitForSelector('#refundbox li input', { timeout: 10000 })
  await p1.locator('#refundbox li input').first().fill('1')
  await shot('t1', 'refund-panel')
  await p1.getByRole('button', { name: /Confirmar devolucion/ }).click()
  await p1.locator('#refundbox select[aria-label="Supervisor"]').selectOption(B.users.supervisor)
  await p1.fill('#refundbox input[type=password]', PIN.supervisor); await p1.keyboard.press('Enter')
  const uiDone = await until(async () => (await p1.locator('#refundbox .done').count()) > 0, 15000)
  await shot('t1', 'refund-done')
  await p1.getByRole('button', { name: /Efectivo entregado/ }).click(); await sleep(400)
  const afterUi = (await T('t1', 'refunds', { saleId: saleA.saleId })).v
  step('R4. refund from the native UI: folio typed/scanned + Enter, one piece, supervisor PIN, confirmed with its own folio and the handover recorded', Boolean(uiDone) && afterUi?.refunds?.length === 1 && afterUi.refunds[0].handover === 'DELIVERED' && afterUi.refunds[0].folio !== saleA.folio, JSON.stringify(afterUi?.refunds?.[0] ?? afterUi).slice(0, 200))

  // ---- 5. Successive refund until the sale is fully returned; nothing more is allowed ----
  const q5 = (await T('t1', 'refundQuote', { saleId: saleA.saleId })).v
  const r5 = await refund('t1', saleA.saleId, [{ lineId: q5.lines[0].lineId, qty: 1, disposition: 'DAMAGED' }, { lineId: q5.lines[1].lineId, qty: 1, disposition: 'NOT_RECEIVED' }], { reason: { code: 'OTHER', text: 'Cliente devolvio el resto' } })
  await T('t1', 'refundHandover', { refundId: r5.v?.refundId, outcome: 'DELIVERED' })
  const q5b = (await T('t1', 'refundQuote', { saleId: saleA.saleId })).v
  const more = await refund('t1', saleA.saleId, [{ lineId: q5.lines[0].lineId, qty: 1, disposition: 'RESALABLE' }])
  await T('t1', 'refundAbandon', { attemptId: more.attemptId, reason: 'Nada pendiente de devolver' })
  const sum = (await T('t1', 'refunds', { saleId: saleA.saleId })).v.refunds.reduce((s, x) => s + Number(x.total), 0)
  step('R5. successive refund returns the rest; the sale is FULL, the refunds add up to the sale total and a further refund is refused by the runtime', r5.ok && q5b.lines.every((l) => l.availableQty === 0) && !more.ok && /REFUND_EXCEEDS_QUANTITY/.test(why(more)) && Math.abs(sum - Number(saleA.total)) < 0.005, `${why(r5)} | ${why(more)} | ${sum} vs ${saleA.total}`)

  // ---- 6. Double confirmation and same attempt with other content ----
  const qB = (await T('t1', 'refundQuote', { saleId: saleB.saleId })).v
  const att = randomUUID()
  await T('t1', 'refundBegin', { attemptId: att, saleId: saleB.saleId })
  const req = { attemptId: att, lines: [{ lineId: qB.lines[0].lineId, qty: 1, disposition: 'RESALABLE' }], reason: { code: 'DISSATISFIED', text: null }, approver: sup }
  const [d1, d2] = await Promise.all([T('t1', 'refund', req), T('t1', 'refund', req)])
  const other = await T('t1', 'refund', { ...req, lines: [{ ...req.lines[0], qty: 2 }] })
  const bRefunds = (await T('t1', 'refunds', { saleId: saleB.saleId })).v.refunds
  await T('t1', 'refundHandover', { refundId: d1.v?.refundId, outcome: 'DELIVERED' })
  step('R6. a double Enter (two concurrent confirmations of one attempt) gives ONE refund; the same attempt with another quantity is a conflict incident', d1.ok && d2.ok && d1.v.refundId === d2.v.refundId && bRefunds.length === 1 && !other.ok && /ATTEMPT_CONFLICT/.test(why(other)), `${why(d1)} ${why(d2)} ${why(other)} n=${bRefunds.length}`)

  // ---- 7. The other terminal cannot refund a sale it did not make ----
  const foreign = await T('t2', 'refundQuote', { folio: saleA.folio })
  step('R7. terminal 2 cannot find or refund a sale of terminal 1 (exclusive authority stays with the selling terminal)', !foreign.ok && /SALE_NOT_FOUND/.test(why(foreign)), why(foreign))

  // ---- 8. Crashes: after the commit (cash may or may not have left) and before it ----
  const qC = (await T('t2', 'refundQuote', { saleId: saleC.saleId })).v
  await kill('t2'); await launch('t2', { fault: 'refund_postcommit:abort' }); await login('t2')
  const crash = await refund('t2', saleC.saleId, [{ lineId: qC.lines[1].lineId, qty: 1, disposition: 'RESALABLE' }])
  await kill('t2'); await launch('t2'); await login('t2')
  const pend = (await T('t2', 'refundPending')).v
  await ev('t2', () => window.runly.refresh()); await sleep(700)
  const alertText = await term.t2.page.evaluate(() => document.getElementById('tillalert').textContent)
  await shot('t2', 'refund-pending-handover')
  const noSup = await T('t2', 'refundHandover', { refundId: pend.handovers[0]?.refundId, outcome: 'DELIVERED' })
  const withSup = await T('t2', 'refundHandover', { refundId: pend.handovers[0]?.refundId, outcome: 'DELIVERED', approver: sup, note: 'El cliente confirma que recibio el efectivo' })
  const inc = (await T('t2', 'incidents')).v.incidents.map((i) => i.kind)
  step('R8a. crash right after the commit: the refund exists once; after restart the UI asks for the handover and only a supervisor can record it (incident)', !crash.ok && pend.handovers.length === 1 && /falta registrar/.test(alertText) && !noSup.ok && withSup.ok && inc.includes('REFUND_HANDOVER_AFTER_RESTART'), `${why(crash)} | ${why(noSup)} | ${inc}`)
  await kill('t2'); await launch('t2', { fault: 'refund_journal:abort' }); await login('t2')
  const crash2 = await refund('t2', saleC.saleId, [{ lineId: qC.lines[0].lineId, qty: 1, disposition: 'RESALABLE' }])
  await kill('t2'); await launch('t2'); await login('t2')
  const pend2 = (await T('t2', 'refundPending')).v
  const cRefunds = (await T('t2', 'refunds', { saleId: saleC.saleId })).v.refunds
  const abandon = await T('t2', 'refundAbandon', { attemptId: pend2.attempts[0]?.attemptId, reason: 'No se entrego efectivo: el equipo se apago' })
  step('R8b. crash before the commit: nothing was recorded (no refund, no cash out); the interrupted attempt is closed with a reason', !crash2.ok && cRefunds.length === 1 && pend2.attempts.length === 1 && pend2.attempts[0].interrupted && abandon.ok, `${why(crash2)} refunds ${cRefunds.length} ${why(abandon)}`)

  // ---- 9. The cut of terminal 1 includes its refunds ----
  const cur = (await T('t1', 'current')).v
  const count = await T('t1', 'count', { counted: cur.summary.expected })
  const close = await T('t1', 'close', { opId: randomUUID() })
  const expectedT1 = (500 + Number(saleA.total) + Number(saleB.total) - Number(cur.summary.refundsOut)).toFixed(2)
  step('R9. terminal 1 cut: refunds are their own line and the expected cash subtracts them', count.ok && close.ok && cur.summary.refundsCount === 3 && cur.summary.expected === expectedT1 && close.v.close.summary.refundsOut === cur.summary.refundsOut, `${JSON.stringify(cur.summary).slice(0, 200)} | ${why(close)}`)

  // ---- 10-11. Reconnect both at once; ERP verification ----
  B.faults.offline = false
  const [y1, y2] = await Promise.all([sync('t1'), sync('t2')])
  const st = await until(async () => { const [a, b] = await Promise.all([inv('t1', 'commerce_status'), inv('t2', 'commerce_status')]); return a.v.status.pending === 0 && b.v.status.pending === 0 && [a.v.status, b.v.status] }, 30000, 500) ?? (await sync('t1'), await sync('t2'), null)
  const refundsDb = await B.db.posRefund.findMany({ where: { companyId: A }, include: { lines: true } })
  const localFolios = [...(await T('t1', 'refunds', {})).v.refunds, ...(await T('t2', 'refunds', {})).v.refunds].map((r) => r.folio).sort()
  step('R10. both terminals deliver at the same time; every refund is consolidated with its device folio', y1.ok && y2.ok && Boolean(st) && refundsDb.length === 4 && JSON.stringify(refundsDb.map((r) => r.folioText).sort()) === JSON.stringify(localFolios), `${JSON.stringify(st)} | ${refundsDb.length} ${localFolios}`)
  const oA = await B.db.posOrder.findUnique({ where: { id: saleA.saleId } }), oB = await B.db.posOrder.findUnique({ where: { id: saleB.saleId } })
  const sessT1 = await B.db.posSession.findFirst({ where: { companyId: A, terminalId: T1 }, include: { cashMovements: true } })
  const outletX = (await B.db.catalogStockBalance.findFirst({ where: { companyId: A, productId: X, outletId: B.outletA } })).quantity
  const quotaT1 = await B.db.posTerminalStockQuota.findFirst({ where: { companyId: A, terminalId: T1, productId: X } })
  step('R11a. ERP order states: sale A fully refunded, sale B partially; refunded amounts equal the device refunds', oA.status === 'REFUNDED' && oB.status === 'PAID' && Number(oB.refundedAmount) > 0 && Number(oA.refundedAmount) === Number(oA.paidAmount), `${oA.status} ${oA.refundedAmount}/${oA.paidAmount} ${oB.status} ${oB.refundedAmount}`)
  step('R11b. cash: one REFUND_OUT per refund in the session where it was made; terminal 1 session CLOSED with its counted cash', sessT1.status === 'CLOSED' && sessT1.cashMovements.filter((m) => m.kind === 'REFUND_OUT').length === 3 && Number(sessT1.countedCashAmount) === Number(expectedT1), `${sessT1.status} ${sessT1.countedCashAmount} ${sessT1.cashMovements.map((m) => m.kind)}`)
  step('R11c. goods: only RESALABLE units returned to the outlet ledger; device quotas never refilled', Number(quotaT1.consumed) === 2 && Number(outletX) === 20 - 3 + 1, `outlet ${outletX} quota consumed ${quotaT1.consumed} dispositions ${refundsDb.flatMap((r) => r.lines.map((l) => l.disposition))}`)

  // ---- 12. The instance refuses its own refund of a sale whose authority the device holds ----
  const blocked = await onlineRefund(saleB.saleId)
  step('R12. ERP/online refund of an offline sale is refused while terminal 1 holds the refund authority', !blocked.ok && blocked.code === 'REFUND_AUTHORITY_DEVICE', JSON.stringify(blocked).slice(0, 160))

  // ---- 13. Terminal 2 releases sale C; then the instance may refund it ----
  const rel = await T('t2', 'refundRelease', { opId: randomUUID(), saleId: saleC.saleId, approver: sup })
  await sync('t2')
  const oC = await B.db.posOrder.findUnique({ where: { id: saleC.saleId } })
  const afterRel = await onlineRefund(saleC.saleId)
  const localAfter = await T('t2', 'refundQuote', { saleId: saleC.saleId })
  step('R13. release journaled by terminal 2 (supervisor) moves the authority to the instance; the ERP refund now works and the terminal no longer refunds it', rel.ok && oC.refundAuthority === 'CENTRAL' && afterRel.ok && localAfter.v?.blocked === 'REFUND_AUTHORITY_RELEASED', `${why(rel)} ${oC.refundAuthority} ${JSON.stringify(afterRel).slice(0, 120)} ${localAfter.v?.blocked}`)

  // ---- 14. Latency (charge and refund confirmation, perceived in the page) ----
  const saleMs = [], refundMs = []
  for (let i = 0; i < 15; i++) {
    const s = await sell('t2', [[{ code: P3.sku }, 1]]); if (s.ok) saleMs.push(s.ms)
    const q = (await T('t2', 'refundQuote', { saleId: s.v?.saleId })).v
    const r = await refund('t2', s.v?.saleId, [{ lineId: q?.lines?.[0]?.lineId, qty: 1, disposition: 'RESALABLE' }]); if (r.ok) { refundMs.push(r.ms); await T('t2', 'refundHandover', { refundId: r.v.refundId, outcome: 'DELIVERED' }) }
  }
  // ---- 15. R06 on the AUTONOMOUS register (no Edge): full cancellation keeps the sale folio, is idempotent, survives a lost response and consolidates once ----
  const cancelOf = async (saleId, attemptId = randomUUID()) => {
    const q = (await T('t2', 'refundQuote', { saleId })).v
    const lines = q.lines.map((l) => ({ lineId: l.lineId, qty: l.availableQty, disposition: 'RESALABLE' }))
    const b = await T('t2', 'refundBegin', { attemptId, saleId }); if (!b.ok) return b
    return { ...(await timed('t2', 'refund', { cancellation: true, attemptId, lines, reason: { code: 'CAPTURE_ERROR', text: null }, approver: sup })), attemptId }
  }
  const c1 = await sell('t2', [[{ code: P3.sku }, 2]]), c1Folio = c1.v?.receipt?.folio?.text
  const x1 = await cancelOf(c1.v.saleId), x1b = await cancelOf(c1.v.saleId)
  const partial = await sell('t2', [[{ code: P3.sku }, 2]]), pq = (await T('t2', 'refundQuote', { saleId: partial.v.saleId })).v
  const pr = await refund('t2', partial.v.saleId, [{ lineId: pq.lines[0].lineId, qty: 1, disposition: 'RESALABLE' }]); if (pr.ok) await T('t2', 'refundHandover', { refundId: pr.v.refundId, outcome: 'DELIVERED', approver: sup, note: 'Entregado' })
  const xp = await cancelOf(partial.v.saleId)
  step('R06A-a. autonomous register: a full cancellation keeps the sale folio and says CANCELADO; a second cancellation and a cancellation after a partial refund are both refused', x1.ok && x1.v?.receipt?.cancellation === true && x1.v?.saleFolio === c1Folio && !x1b.ok && !xp.ok, `${why(x1)} | ${why(x1b)} | ${why(xp)}`)
  const c2 = await sell('t2', [[{ code: P3.sku }, 1]]); const c2Attempt = randomUUID()
  await kill('t2'); await launch('t2', { fault: 'refund_postcommit:abort' }); await login('t2')
  const lost = await cancelOf(c2.v.saleId, c2Attempt)
  await kill('t2'); await launch('t2'); await login('t2')
  const pendC = (await T('t2', 'refundPending')).v
  const handedC = pendC.handovers[0] ? await T('t2', 'refundHandover', { refundId: pendC.handovers[0].refundId, outcome: 'DELIVERED', approver: sup, note: 'El cliente confirma el efectivo' }) : { ok: false }
  const againC = await cancelOf(c2.v.saleId)
  const localCancels = (await T('t2', 'refunds', { saleId: c2.v.saleId })).v.refunds
  step('R06A-b. lost response right after the cancellation commit: after restart exactly ONE cancellation exists, its handover is recorded by a supervisor and a retry creates nothing', !lost.ok && localCancels.length === 1 && handedC.ok && !againC.ok, `lost=${why(lost)} handovers=${pendC.handovers.length} local=${localCancels.length} again=${why(againC)}`)
  const preOrders = await B.db.posSaleCancellation.count({ where: { companyId: A } })
  await Promise.all([sync('t1'), sync('t2')]); await sync('t2')
  const cancels = await B.db.posSaleCancellation.findMany({ where: { companyId: A } })
  const refundsAfter = await B.db.posRefund.findMany({ where: { companyId: A, orderId: { in: [c1.v.saleId, c2.v.saleId, partial.v.saleId] } }, include: { lines: true } })
  const oc1 = await B.db.posOrder.findUnique({ where: { id: c1.v.saleId } })
  step('R06A-c. consolidation is idempotent: each cancelled sale has exactly ONE central cancellation (sale folio kept) and ONE refund, classified as a cancellation and not as a refund twice; the partially refunded sale has none', cancels.length - preOrders === 2 && cancels.filter((x) => x.orderId === c1.v.saleId || x.orderId === c2.v.saleId).length === 2 && refundsAfter.filter((r) => r.orderId === c1.v.saleId).length === 1 && refundsAfter.filter((r) => r.orderId === c2.v.saleId).length === 1 && !cancels.some((x) => x.orderId === partial.v.saleId) && oc1.status === 'REFUNDED', `cancels=${cancels.length}(pre ${preOrders}) refunds=${refundsAfter.length} status=${oc1.status}`)
  out.metrics.binary = EXE.includes('release') ? 'release' : 'debug'
  out.metrics.chargeConfirmMs = { n: saleMs.length, p50: pct(saleMs, 0.5), p95: pct(saleMs, 0.95), max: pct(saleMs, 1) }
  out.metrics.refundConfirmMs = { n: refundMs.length, p50: pct(refundMs, 0.5), p95: pct(refundMs, 0.95), max: pct(refundMs, 1) }
  step('R14. latency measured on the debug build (charge and refund confirmation incl. supervisor PIN)', saleMs.length === 15 && refundMs.length === 15, JSON.stringify(out.metrics))
  await sync('t2') // deliver what the measurement created, so the replay check below compares settled states
  if (existsSync(RELEASE_EXE)) {
    await kill('t2')
    REL.prepare(join(ROOT, 't2'))
    try {
      await launch('t2', { exe: RELEASE_EXE, env: REL.env })
      const tl = await ev('t2', async ([u, p]) => { const t = performance.now(); await window.runly.invoke('identity_login', { userId: u, pin: p }); return performance.now() - t }, [B.users.cashier, PIN.cashier])
      await ev('t2', () => window.runly.refresh()); await sleep(300)
      const rs = [], rr = [], rq = []
      for (let i = 0; i < 30; i++) {
        const s = await sell('t2', [[{ code: P3.sku }, 1]]); if (s.ok) rs.push(s.ms)
        const tq = await timed('t2', 'refundQuote', { saleId: s.v?.saleId }); rq.push(tq.ms)
        const r = await refund('t2', s.v?.saleId, [{ lineId: tq.v?.lines?.[0]?.lineId, qty: 1, disposition: 'RESALABLE' }]); if (r.ok) { rr.push(r.ms); await T('t2', 'refundHandover', { refundId: r.v.refundId, outcome: 'DELIVERED' }) }
      }
      out.metrics.release = { pinVerifyMs: Math.round(tl), chargeConfirmMs: { n: rs.length, p50: pct(rs, 0.5), p95: pct(rs, 0.95), max: pct(rs, 1) }, refundQuoteMs: { p50: pct(rq, 0.5), p95: pct(rq, 0.95) }, refundConfirmMs: { n: rr.length, p50: pct(rr, 0.5), p95: pct(rr, 0.95), max: pct(rr, 1) } }
      step('P1. release build, offline: charge and refund confirmation (refund includes the supervisor PIN check) under 300 ms p95', rs.length === 30 && rr.length === 30 && pct(rs, 0.95) < 300 && pct(rr, 0.95) < 300, JSON.stringify(out.metrics.release))
      await kill('t2')
      // The release copy is now the newest state of this device: bring it back so folios never fork.
      rmSync(join(ROOT, 't2'), { recursive: true, force: true }); cpSync(RELEASE_DIR, join(ROOT, 't2'), { recursive: true })
    } finally { await kill('t2').catch(() => {}); REL.cleanup() }
    await launch('t2'); await login('t2'); await sync('t2')
  } else console.log('SKIP P1. release lab binary not built or its lab data folder already exists')

  // ---- 15-16. Revocation with a refund made after it; supervised recovery; replay ----
  await kill('t1')
  const rv = await admin('POST', `/offline-devices/${devices.t1}/revoke`, { reason: 'Equipo retirado', kind: 'ADMINISTRATIVE' })
  await sleep(1200)
  B.faults.offline = true
  await launch('t1'); await login('t1')
  await T('t1', 'open', { opId: randomUUID(), opening: '500.00' })
  const qB2 = (await T('t1', 'refundQuote', { saleId: saleB.saleId })).v
  const lateRefund = await refund('t1', saleB.saleId, [{ lineId: qB2.lines[0].lineId, qty: 1, disposition: 'INSPECTION' }])
  await T('t1', 'refundHandover', { refundId: lateRefund.v?.refundId, outcome: 'DELIVERED' })
  B.faults.offline = false
  await sync('t1')
  const recAuth = await admin('POST', '/pos/commercial/sync/recoveries', { deviceId: devices.t1, reason: 'Recuperar devoluciones del equipo retirado' })
  const rec = await inv('t1', 'commerce_recovery', { token: recAuth.body.data?.token, mode: 'network', baseUrl: B.apiUrl })
  const row = await B.db.posCommerceInbox.findFirst({ where: { companyId: A, deviceId: devices.t1, opType: 'REFUND', entityId: lateRefund.v?.refundId } })
  // A person reviews what the revoked terminal did after the revocation, in journal order (the till opening first).
  for (const r of await B.db.posCommerceInbox.findMany({ where: { companyId: A, deviceId: devices.t1, state: 'RECONCILE', reasonCode: 'AFTER_REVOCATION' }, orderBy: { seq: 'asc' } })) {
    await admin('POST', `/pos/commercial/sync/inbox/${r.id}/resolve`, { action: 'ACCEPT_REVIEWED', note: 'Verificado con el corte fisico y el cliente' })
  }
  const accepted = { body: { data: await B.db.posCommerceInbox.findUnique({ where: { id: row?.id ?? randomUUID() } }) } }
  step('R15. a refund made after the revocation arrives only by supervised recovery, waits in reconciliation (AFTER_REVOCATION) and imports once when a reviewer accepts it', rv.status === 200 && lateRefund.ok && rec.ok && row?.reasonCode === 'AFTER_REVOCATION' && accepted.body.data?.state === 'APPLIED', `${rv.status} ${why(lateRefund)} ${why(rec)} ${row?.state}:${row?.reasonCode} ${accepted.body.data?.state}`)
  const snap = await effects()
  const again = await inv('t1', 'commerce_recovery', { token: recAuth.body.data?.token, mode: 'network', baseUrl: B.apiUrl })
  await sync('t2')
  const snap2 = await effects()
  step('R16. the same recovery again and another sync change nothing (refunds, lines, receipts, cash, stock, inbox, money)', again.ok && JSON.stringify(snap) === JSON.stringify(snap2), `${JSON.stringify(snap)} -> ${JSON.stringify(snap2)}`)

  writeFileSync(join(SHOTS, 'f02e2-lab-metrics.json'), JSON.stringify(out.metrics, null, 2))
  console.log(JSON.stringify(out.metrics))
  console.log(`screenshots: ${SHOTS}`)
  console.log(failed ? 'REFUND LAB FAILED' : 'REFUND LAB OK')
} catch (e) { failed = true; console.error('LAB ERROR', e) }
finally { await kill('t1').catch(() => {}); await kill('t2').catch(() => {}); await B.stop(); rmSync(ROOT, { recursive: true, force: true }); process.exitCode = failed ? 1 : 0 }
