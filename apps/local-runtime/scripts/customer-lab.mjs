// AirFlow Delivery 2 lab: customers on the REAL Windows POS binary against the REAL offline-device, commercial and
// import routers over a disposable PostgreSQL. The store's customers (name and price group only) reach the register;
// the cashier names one through the AirFlow cart; the group's price rule applies offline; the central order links the
// customer; a group changed since the register synced sends the sale to review. Synthetic data only; never 4010/5173.
//   sh .artifacts/airflow-e1/rebuild.sh   (or the debug build in the card-lab header)
//   node apps/local-runtime/scripts/customer-lab.mjs     LAB_SHOTS=<dir>
import { spawn, execFileSync } from 'node:child_process'
import { rmSync, mkdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { createCatalogPriceRules } from '../../api/src/routes/catalog/catalog-price-rules.js'
import { preflightOrExit } from './lab-preflight.mjs'

const DEBUG_EXE = resolve(process.env.LAB_EXE ?? 'apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(DEBUG_EXE, { kind: 'debug' })
const ROOT = join(tmpdir(), `runly-customer-lab-${process.pid}`)
const SHOTS = process.env.LAB_SHOTS ?? join(tmpdir(), 'runly-customer-shots')
const CDP = await freeLabPort()
const PIN = { cashier: '735204' }
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 300)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 150) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }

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
const sync = () => inv('sync_run', { baseUrl: B.apiUrl, real: true })
const login = async () => { await inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier }); await page.evaluate(() => window.runly.refresh()); await sleep(500) }
const shot = async (name) => { for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); await page.screenshot({ path: join(SHOTS, `customer-${name}-${scheme}.png`) }) } await page.emulateMedia({ colorScheme: null }) }
/** Charges the cart on screen in cash for exactly its total (IPC: the charge sheet itself is covered by card-lab/till-lab). */
async function charge() {
  const c = await page.evaluate(() => window.runlyPos.current)
  const p = (await cartCmd('prepare', { cartId: c.cartId, expectedTotal: c.totals.totalAmount })).v
  const att = randomUUID()
  await T('chargeBegin', { attemptId: att, cartId: p.cartId, hash: p.preparedHash })
  const r = await T('charge', { attemptId: att, payments: [{ method: 'CASH', tendered: p.totals.totalAmount }] })
  await page.evaluate(() => window.runlyPos.clear())
  return r
}
/** The cashier names the customer through the AirFlow cart: header button, search, pick. */
async function pickCustomer(text) {
  await page.click('#customerBtn')
  await page.fill('input[aria-label="Buscar cliente"]', text)
  await page.locator('#tillform button.pick').first().waitFor({ timeout: 8000 })
  await page.locator('#tillform button.pick').first().click()
  await until(async () => Boolean(await page.evaluate(() => window.runlyPos.current?.customer)), 8000)
}

try {
  rmSync(ROOT, { recursive: true, force: true }); mkdirSync(ROOT, { recursive: true })
  const T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: A, outletId: B.outletA, name: 'Caja 1' } })
  const s1 = await fetch(B.apiUrl + '/pos/commercial/series', { method: 'POST', headers: { authorization: 'Bearer lab-token', 'content-type': 'application/json' }, body: JSON.stringify({ outletId: B.outletA, terminalId: T1, code: 'LAB-C01', issuer: 'DEVICE' }) })
  await B.db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const contact = async (name, group) => { const c = await B.db.contact.create({ data: { companyId: A, type: 'PERSON', name } }); await B.db.posCustomerProfile.create({ data: { companyId: A, contactId: c.id, priceGroup: group } }); return c }
  const ana = await contact('Ana Pérez Lab', 'MAYOREO'), beto = await contact('Beto Ruiz Lab', null)
  await createCatalogPriceRules({ prisma: B.db }).save(A, B.users.admin, null, { kind: 'PERCENT', percent: '10', name: 'Mayoreo 10%', customerGroups: ['MAYOREO'] })
  const P3 = await B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[3] } })
  step('S0. lab: two POS customers (Ana in MAYOREO, Beto without group) and a 10% rule for MAYOREO', s1.status === 200 && Boolean(ana && beto), s1.status)

  // ---- C1. Provision and sync: the grant allows customers; the register holds the minimal list ----
  await launch()
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: A, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }] } })
  const first = await sync()
  await login()
  const list = (await cartCmd('customers', { query: '' })).v
  step('C1. synced: the register lists the two customers with name and price group only (no phone, email, credit or points)', prov.ok && first.ok && list?.enabled === true && list.customers?.length === 2
    && list.customers.every((c) => Object.keys(c).sort().join() === 'id,name,priceGroup') && first.v?.summary?.commercial?.customers?.installed === 2, JSON.stringify(list ?? first.e))

  // ---- C2. Offline: the cashier names Ana; the MAYOREO rule applies to the cart ----
  B.faults.offline = true
  await page.fill('#openFund', '500.00'); await page.press('#openFund', 'Enter')
  await until(async () => (await T('current')).v?.state === 'OPEN', 8000)
  await page.fill('#scan', P3.sku); await page.press('#scan', 'Enter')
  await until(async () => (await page.evaluate(() => window.runlyPos.current?.lines?.length)) === 1, 8000)
  await page.waitForFunction(() => window.runlyPos.current?.totals)
  const before = await page.evaluate(() => window.runlyPos.current.totals.totalAmount)
  await pickCustomer('ana')
  const named = await page.evaluate(() => ({ title: document.getElementById('cartTitle').textContent, total: window.runlyPos.current.totals.totalAmount, customer: window.runlyPos.current.customer }))
  await shot('cart')
  const expected = (Math.round(Number(before) * 100) - Math.round(Number(before) * 10)) / 100
  step('C2. offline, the cashier names Ana from the cart: the title shows her name and the 10% MAYOREO rule applies', named.title.includes('Ana') && Number(named.total) === expected, `${before} -> ${JSON.stringify(named)}`)

  // ---- C3. The sale records the customer: receipt name, envelope id + group ----
  const sale = await charge()
  const doc = sale.ok ? (await inv('pos_doc', { action: 'preview', args: { kind: 'SALE', id: sale.v.saleId } })).v : null
  const docText = (doc?.lines ?? []).map((l) => l.t).join('\n')
  step('C3. the confirmed sale names Ana on its receipt', sale.ok && sale.v.receipt?.customer?.id === ana.id && /Cliente\s+Ana P/.test(docText), `${sale.ok} ${JSON.stringify(sale.v?.receipt?.customer)} ${docText.split('\n').find((l) => l.includes('Cliente')) ?? '(no Cliente line)'}`)

  // ---- C4. Back online: the central order links Ana and the import accepts the rule discount ----
  B.faults.offline = false
  await sync()
  const order = await until(() => B.db.posOrder.findUnique({ where: { id: sale.v.saleId } }), 20000)
  const inbox1 = await B.db.posCommerceInbox.findFirst({ where: { companyId: A, opId: sale.v.opId ?? undefined, state: { not: 'APPLIED' } } })
  step('C4. synced: the central order is PAID, linked to Ana, with the MAYOREO total (no review needed)', order?.customerId === ana.id && Number(order?.totalAmount) === expected && !inbox1, `${order?.customerId} ${order?.totalAmount} ${inbox1?.reasonCode ?? ''}`)

  // ---- C5. A group changed since the register synced: the sale goes to review, never applied silently ----
  B.faults.offline = true
  await page.fill('#scan', P3.sku); await page.press('#scan', 'Enter')
  await until(async () => (await page.evaluate(() => window.runlyPos.current?.lines?.length)) === 1, 8000)
  await pickCustomer('ana')
  const sale2 = await charge()
  await B.db.posCustomerProfile.update({ where: { companyId_contactId: { companyId: A, contactId: ana.id } }, data: { priceGroup: 'MENUDEO' } })
  B.faults.offline = false
  await sync()
  const held = await until(() => B.db.posCommerceInbox.findFirst({ where: { companyId: A, reasonCode: 'CUSTOMER_GROUP_CHANGED' } }), 20000)
  const order2 = await B.db.posOrder.findUnique({ where: { id: sale2.v?.saleId ?? randomUUID() } })
  step('C5. Ana\'s group changed on the instance before the second sale arrived: it is held for review (CUSTOMER_GROUP_CHANGED), not applied', sale2.ok && held?.state === 'RECONCILE' && !order2, `${held?.state} ${held?.reasonCode} order=${Boolean(order2)}`)
} catch (e) { failed = true; console.log('FAIL unexpected', e?.stack ?? e) }
finally { await kill().catch(() => {}); await B.stop(); try { rmSync(ROOT, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }) } catch (e) { console.log(`cleanup: ${ROOT} still locked (${e.code})`) } console.log(failed ? 'CUSTOMER LAB FAILED' : 'CUSTOMER LAB OK'); process.exitCode = failed ? 1 : 0 }
