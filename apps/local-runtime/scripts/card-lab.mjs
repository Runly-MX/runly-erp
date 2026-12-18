// AirFlow Delivery 2 lab: an externally approved card registered on the REAL Windows POS binary, end to end against the
// REAL offline-device, commercial and POS routers over a disposable PostgreSQL (apps/api/scripts/offline-real-backend.mjs).
// Mixed card + cash sale through the AirFlow charge sheet, a crash between the card and the confirmation, recovery,
// the card-data guard, a refund split by method, the cut, sync and the central order/refund/cash effects.
// Synthetic data only; never touches 4010/5173 or a real database.
//   cd apps/local-runtime/src-tauri && RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build
//   node apps/local-runtime/scripts/card-lab.mjs     LAB_SHOTS=<dir>
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, rmSync, mkdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { preflightOrExit } from './lab-preflight.mjs'

const DEBUG_EXE = resolve(process.env.LAB_EXE ?? 'apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(DEBUG_EXE, { kind: 'debug' })
const ROOT = join(tmpdir(), `runly-card-lab-${process.pid}`)
const SHOTS = process.env.LAB_SHOTS ?? join(tmpdir(), 'runly-card-shots')
const CDP = await freeLabPort()
const PIN = { cashier: '735204', supervisor: '482913' }
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 300)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 150) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const cents = (s) => Math.round(Number(s) * 100), money = (c) => (c / 100).toFixed(2)

if (!existsSync(DEBUG_EXE)) throw new Error('Build the debug POS binary first (see header)')
mkdirSync(SHOTS, { recursive: true })
const B = await startRealBackend({ products: 50 })
const A = B.company.id

let app, browser, page
async function launch() {
  app = spawn(DEBUG_EXE, [], { env: { ...process.env, RUNLY_LR_DATA_DIR: join(ROOT, 'data'), WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'wv2'), RUNLY_LR_FAULT: '', WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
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
const login = async () => { const r = await inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier }); await page.evaluate(() => window.runly.refresh()); await sleep(400); return r }
const shot = async (name) => { for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); await page.screenshot({ path: join(SHOTS, `card-${name}-${scheme}.png`) }) } await page.emulateMedia({ colorScheme: 'light' }) }
const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
const admin = async (method, path, body) => { const r = await fetch(B.apiUrl + path, { method, headers: auth, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) } }
const sup = { userId: B.users.supervisor, pin: PIN.supervisor }

try {
  rmSync(ROOT, { recursive: true, force: true }); mkdirSync(ROOT, { recursive: true })
  const T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: A, outletId: B.outletA, name: 'Caja 1' } })
  const P3 = await B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[3] } })
  const s1 = await admin('POST', '/pos/commercial/series', { outletId: B.outletA, terminalId: T1, code: 'LAB-K01', issuer: 'DEVICE' })
  await B.db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  await B.db.posPaymentMethod.create({ data: { companyId: A, name: 'Tarjeta', code: 'card', kind: 'CARD' } })
  step('S0. lab: device series LAB-K01; the company has a cash and an enabled card method', s1.status === 200, s1.status)

  // ---- K1. Provision: the signed grant carries the card flag because the instance imports card payments ----
  await launch()
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: A, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
  const first = await sync()
  await login()
  const pm = await T('paymentMethods')
  step('K1. provisioned and synced; the grant enables card; transfer, credit and points are offered only through the central instance (linked, address kept)', prov.ok && first.ok && pm.v?.card === true && pm.v?.transfer === true && pm.v?.onlineReason === null, JSON.stringify(pm.v ?? why(pm)))

  // ---- K2. Offline: open the till and register half of a sale on card through the AirFlow charge sheet ----
  B.faults.offline = true
  await page.fill('#openFund', '500.00'); await page.press('#openFund', 'Enter')
  await until(async () => (await T('current')).v?.state === 'OPEN', 8000)
  const cart = (await (async () => { const c = (await cartCmd('create')).v; await cartCmd('add', { cartId: c.cartId, code: P3.sku, qty: 2 }); const g = (await cartCmd('get', { cartId: c.cartId })).v; return cartCmd('prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount }) })()).v
  const total = cart.totals.totalAmount, half = money(Math.floor(cents(total) / 2)), rest = money(cents(total) - cents(half))
  await page.evaluate((c) => { window.runlyPos.render(c); window.runlyTill.charge(c) }, cart)
  await page.waitForSelector('#chargebox [data-m=mixed]:not([disabled])', { timeout: 8000 })
  await page.click('#chargebox [data-m=mixed]')
  await page.fill('#chargebox input[aria-label="Importe con tarjeta"]', half)
  await page.fill('#cardCode', 'a1b2c3'); await page.fill('#cardLast4', '4242')
  await page.click('#chargebox button:has-text("Registrar tarjeta")')
  await page.waitForSelector('#chargebox .paid li', { timeout: 8000 })
  await shot('mixed-ledger')
  const pend = (await T('attempts')).v?.attempts ?? []
  const tender = pend[0]?.tenders?.[0]
  const dueShown = await page.locator('#chargebox .due.rest strong').textContent()
  step('K2. the card approval is recorded at once on the attempt (code upper-cased, last four kept); the sheet shows what is still due', pend.length === 1 && tender?.authCode === 'A1B2C3' && tender?.last4 === '4242' && tender?.amount === half && dueShown === `$${rest}`, `${JSON.stringify(tender)} due ${dueShown} (want $${rest})`)

  // ---- K3. Card data is refused before anything is written ----
  const pan = await T('chargeTender', { attemptId: pend[0].attemptId, tenderId: randomUUID(), tender: { method: 'CARD', amount: '1.00', authCode: '4111111111111111' } })
  const still = (await T('attempts')).v?.attempts?.[0]?.tenders?.length
  step('K3. a card number typed as the approval code is refused (CARD_DATA_FORBIDDEN) and records nothing', !pan.ok && /CARD_DATA_FORBIDDEN/.test(why(pan)) && still === 1, `${why(pan)} tenders ${still}`)

  // ---- K4. Crash between the card and the confirmation: the card survives and the cashier finishes the sale ----
  await kill(); await launch(); await login()
  const alert = await until(async () => { const t = await page.locator('#tillalert').textContent(); return /A1B2C3/.test(t) && t }, 10000)
  await page.click('#tillalert button:has-text("Registrar cobro")')
  await page.waitForSelector('#chargebox .paid li', { timeout: 8000 })
  await page.fill('#chargebox input.cash', '500.00'); await page.press('#chargebox input.cash', 'Enter')
  await page.waitForSelector('#chargebox .done-page', { timeout: 10000 })
  await shot('mixed-done')
  const listed = (await T('sales', { limit: 5 })).v?.sales ?? []
  const sale = (await T('sale', { saleId: listed[0]?.saleId })).v
  const pays = sale?.receipt?.payments ?? []
  const cur = (await T('current')).v?.summary
  step('K4. after a crash the interrupted charge names its card; one confirmation completes ONE sale: card + cash adding up to the total, change only from cash',
    Boolean(alert) && listed.length === 1 && pays.length === 2 && pays[0].method === 'CARD' && pays[0].applied === half && pays[1].method === 'CASH' && pays[1].applied === rest && pays[1].change === money(50000 - cents(rest)),
    `${String(alert).slice(0, 120)} | ${JSON.stringify(pays)}`)
  step('K5. the drawer counts only the cash part; the card total is reported apart', cur?.cashSales === rest && cur?.byMethod?.CARD === half && cur?.expected === money(50000 + cents(rest)), JSON.stringify(cur))

  // ---- K6. Refund by method: never the card part in cash; the card reversal is registered with its own code ----
  const line = sale.receipt.lines[0].lineId
  const attemptId = randomUUID()
  await T('refundBegin', { attemptId, saleId: sale.saleId })
  const req = { attemptId, lines: [{ lineId: line, qty: 2, disposition: 'RESALABLE' }], reason: { code: 'DEFECT', text: null }, approver: sup }
  const allCash = await T('refund', req)
  const tooMuch = await T('refund', { ...req, card: { amount: money(cents(half) + 1), authCode: 'REV123' } })
  const ok = await T('refund', { ...req, card: { amount: half, authCode: 'rev123', last4: '4242' } })
  const rp = ok.v?.receipt?.payments ?? []
  const hand = ok.ok ? await T('refundHandover', { refundId: ok.v.refundId, outcome: 'DELIVERED' }) : ok
  const cur6 = (await T('current')).v?.summary
  step('K6. a full refund all in cash and one giving the card more than it paid are refused (REFUND_METHOD_EXCEEDED); split by method it confirms and the drawer loses only the cash part',
    /REFUND_METHOD_EXCEEDED/.test(why(allCash)) && /REFUND_METHOD_EXCEEDED/.test(why(tooMuch)) && rp.length === 2 && rp[0].method === 'CARD' && rp[0].reference?.authCode === 'REV123' && rp[1].amount === rest && hand.ok && cur6?.expected === '500.00',
    `${why(allCash)} | ${why(tooMuch)} | ${JSON.stringify(rp)} | expected ${cur6?.expected}`)

  // ---- K7. Cut, back online, sync: the instance sees what the register did ----
  const count = await T('count', { counted: '500.00' }); const close = await T('close', { opId: randomUUID() })
  B.faults.offline = false
  const done = await until(async () => { await sync(); const c = (await inv('commerce_status')).v; return c?.status?.pending === 0 && c }, 60000, 1000)
  const order = await B.db.posOrder.findFirst({ where: { companyId: A, terminalId: T1 }, include: { payments: { include: { paymentMethod: true, refundPayments: true }, orderBy: { amount: 'desc' } } } })
  const byKind = Object.fromEntries((order?.payments ?? []).map((p) => [p.paymentMethod.kind, p]))
  const refundOut = await B.db.posCashMovement.findMany({ where: { companyId: A, kind: 'REFUND_OUT' } })
  const session = await B.db.posSession.findFirst({ where: { companyId: A, terminalId: T1 } })
  step('K7. synced: the central order has a CARD payment (code and last four only) and a CASH one; each refunded by its own method; one cash refund movement for the cash part; the cut closes with 500.00',
    count.ok && close.ok && Boolean(done) && order?.payments.length === 2 && byKind.CARD?.reference === 'A1B2C3 ****4242' && Number(byKind.CARD?.amount) === Number(half) && Number(byKind.CASH?.amount) === Number(rest)
      && Number(byKind.CARD?.refundPayments?.[0]?.amount) === Number(half) && Number(byKind.CASH?.refundPayments?.[0]?.amount) === Number(rest) && refundOut.length === 1 && Number(refundOut[0].amount) === Number(rest) && session?.status === 'CLOSED' && Number(session.countedCashAmount) === 500,
    `count ${count.ok} close ${close.ok} pending ${done?.status?.pending} | ${JSON.stringify(order?.payments.map((p) => [p.paymentMethod.kind, String(p.amount), p.reference, p.refundPayments.map((r) => String(r.amount))]))} | refundOut ${refundOut.map((m) => String(m.amount))} | ${session?.status} ${session?.countedCashAmount}`)
} catch (e) { failed = true; console.log('FAIL unexpected', e?.stack ?? e) }
finally { await kill().catch(() => {}); await B.stop(); rmSync(ROOT, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); process.exitCode = failed ? 1 : 0 }
