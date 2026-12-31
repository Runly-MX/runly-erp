// Card terminal lab: the REAL Windows POS binary against the REAL signed routes, import and refund services over a disposable
// PostgreSQL, with a simulated Mercado Pago Point. The amount travels to the terminal, its answer closes the sale, a lost
// answer or a restart never charges twice, and the money goes back to the card. Never 4010/5173, never the real provider.
//   sh apps/local-runtime/scripts/airflow-rebuild.sh
//   node apps/local-runtime/scripts/card-reader-lab.mjs     LAB_SHOTS=<dir>
process.env.JWT_SECRET ??= 'lab-only-secret-lab-only-secret-lab-only'
import { spawn, execFileSync } from 'node:child_process'
import { rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { preflightOrExit } from './lab-preflight.mjs'
import { tap } from './lab-ui.mjs'
import { SIM_TOKEN, SIM_READER, createMercadoPagoSim, serveMercadoPagoSim } from '../../../scripts/fixtures/mercado-pago-sim.mjs'
import { createPosCardTerminalService } from '../../api/src/routes/pos/pos-card-terminal-service.js'

const DEBUG_EXE = resolve(process.env.LAB_EXE ?? 'apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(DEBUG_EXE, { kind: 'debug' })
const ROOT = join(tmpdir(), `runly-reader-lab-${process.pid}`)
const SHOTS = process.env.LAB_SHOTS ?? join(tmpdir(), 'runly-reader-shots')
const CDP = await freeLabPort()
const PIN = { cashier: '735204', supervisor: '481926' }
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 300)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 150) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }

mkdirSync(SHOTS, { recursive: true })
const sim = createMercadoPagoSim(), mp = await serveMercadoPagoSim(0, sim)
process.env.RUNLY_MP_API_BASE = mp.url; process.env.NODE_ENV = 'test'
const B = await startRealBackend({ products: 20 })
const A = B.company.id
const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
const erp = async (method, path, body) => { const r = await fetch(B.apiUrl + path, { method, headers: auth, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) } }

let app, browser, page
async function launch() {
  app = spawn(DEBUG_EXE, [], { env: { ...process.env, RUNLY_LR_DATA_DIR: join(ROOT, 'data'), WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'wv2'), RUNLY_LR_FAULT: '', WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok, 60000)
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`), 30000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyPos && window.runlyTill && window.runlyAirflow), null, { timeout: 30000 })
}
async function kill() {
  await browser?.close().catch(() => {})
  try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
  await sleep(800)
}
const wrap = (fn) => (...a) => page.evaluate(fn, a).catch((e) => ({ ok: false, e: `EVAL:${String(e).slice(0, 120)}` }))
const inv = wrap(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })))
const cartCmd = wrap(([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })))
const T = wrap(([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const login = async (who = 'cashier') => { await inv('identity_login', { userId: B.users[who], pin: PIN[who] }); await page.evaluate(() => window.runly.refresh()); await sleep(500) }
const shot = (name) => page.screenshot({ path: join(SHOTS, `reader-${name}.png`) })

/** A prepared cart of `qty` units for `customer`, shown in the AirFlow charge sheet (cart prep is covered by pos/customer labs). */
async function sheet(sku, qty, customer) {
  const c = (await cartCmd('create')).v
  await cartCmd('add', { cartId: c.cartId, code: sku, qty })
  if (customer) await cartCmd('setCustomer', { cartId: c.cartId, opId: crypto.randomUUID(), customerId: customer })
  const g = (await cartCmd('get', { cartId: c.cartId })).v
  const p = (await cartCmd('prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })).v
  await page.evaluate((x) => { window.runlyPos.render(x); window.runlyTill.charge(x) }, p)
  await page.waitForSelector('#chargebox [data-m=cash]', { timeout: 8000 })
  return p
}
const finish = async () => { await page.click('#chargebox .btn-pay'); await page.waitForSelector('#chargebox .done-page', { timeout: 10000 }); const folio = await page.locator('#chargebox .done-page h1').textContent(); await page.keyboard.press('Enter'); return folio }
// Esc must close the attempt: an attempt left open would come back as an interrupted charge (asserted, never hidden).
const abandon = async () => { await page.keyboard.press('Escape'); const closed = await until(async () => (await T('attempts')).v?.attempts?.length === 0, 8000); if (!closed) step('abandon closes the attempt', false, JSON.stringify((await T('attempts')).v?.attempts ?? null).slice(0, 300)) }
const syncNow = async () => { await tap(page, '#commerceSync'); await sleep(1500); await page.click('#nav button[data-go="sale"]').catch(() => {}) }

const cards = createPosCardTerminalService({ prisma: B.db })
const go = async () => { await page.click('#chargebox [data-m=card]'); await page.waitForSelector('#chargebox .btn-pay:has-text("Cobrar en la terminal")', { timeout: 10000 }); await page.click('#chargebox .btn-pay') }
const waiting = () => page.waitForSelector('#terminalCancel', { timeout: 15000 }).then(async (x) => { const b = await x.boundingBox(), h = await page.evaluate(() => innerHeight); if (!b || b.y + b.height > h) step('the cancel button is on screen while waiting', false, JSON.stringify(b)) })
const paid = () => page.waitForSelector('#chargebox .paid li', { timeout: 15000 })
const box = () => page.locator('#chargebox .terminal-box').textContent()
const central = (total) => until(() => B.db.posOrder.findFirst({ where: { companyId: A, totalAmount: total }, orderBy: { orderNumber: 'desc' }, include: { payments: true } }), 30000)
const authorize = async () => { const pin = page.locator('form.ask input[aria-label="PIN del supervisor"]:visible').last(); await pin.waitFor({ timeout: 8000 }); await pin.fill(PIN.supervisor); await pin.press('Enter') }

try {
  rmSync(ROOT, { recursive: true, force: true }); mkdirSync(ROOT, { recursive: true })
  const T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: A, outletId: B.outletA, name: 'Caja 1' } })
  await erp('POST', '/pos/commercial/series', { outletId: B.outletA, terminalId: T1, code: 'LAB-T01', issuer: 'DEVICE' })
  for (const [name, code, kind] of [['Efectivo', 'cash', 'CASH'], ['Tarjeta', 'card', 'CARD']]) await B.db.posPaymentMethod.create({ data: { companyId: A, name, code, kind } })
  const role = (await B.db.membership.findFirst({ where: { companyId: A, userId: B.users.cashier } })).roleId
  for (const k of ['pos.payments.create', 'pos.refunds.create']) { const p = await B.db.permission.upsert({ where: { key: k }, create: { key: k, name: k }, update: {} }); await B.db.rolePermission.create({ data: { roleId: role, permissionId: p.id } }).catch(() => {}) }
  await cards.connect(A, B.users.admin, { provider: 'MERCADO_PAGO', accessToken: SIM_TOKEN })
  const reader = await B.db.posCardReader.findFirst({ where: { companyId: A, externalId: SIM_READER } })
  await cards.assign(A, B.users.admin, reader.id, T1)
  const P3 = await B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[3] } })

  await launch()
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: A, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
  const first = await inv('sync_run', { baseUrl: '', real: true })
  await login()
  await page.fill('#openFund', '500.00'); await page.press('#openFund', 'Enter')
  await until(async () => (await T('current')).v?.state === 'OPEN', 8000)
  step('C1. linked, synced, till open, terminal given to this register', prov.ok && first.ok, prov.e ?? first.e)

  // C2. Approved: the sale is ready without typing anything, and the central matches the charge by itself.
  const c2 = await sheet(P3.sku, 1, null); await go(); await waiting(); await shot('waiting')
  await page.keyboard.press('Escape'); await sleep(300)
  const held = await page.locator('#terminalCancel').isVisible() && await page.locator('#chargebox .btn-pay').isDisabled()
  await page.click('#simOk'); await paid(); await shot('approved')
  const folio2 = await finish(); await syncNow()
  const o2 = await central(c2.totals.totalAmount)
  const ch2 = await until(() => B.db.posCardCharge.findFirst({ where: { companyId: A, kind: 'CHARGE', paymentId: { not: null } } }), 15000)
  const rev2 = await B.db.posPaymentReview.findFirst({ where: { paymentId: o2?.payments[0]?.id } })
  step('C2. the amount goes to the terminal; while it waits the sale can be neither closed nor left; approved, it is recorded alone, the sale imports and the charge is matched and reconciled',
    held && Boolean(o2) && ch2?.paymentId === o2?.payments[0]?.id && rev2?.state === 'RECONCILED' && sim.orders.size === 1, `${folio2} held=${held} review=${rev2?.state} orders=${sim.orders.size} ${ch2?.paymentId} ${JSON.stringify(o2?.payments.map((p) => [p.id, p.reference]))} ${ch2?.code}`)

  // C3. Declined, then a lost answer: the same order, never one more.
  await sheet(P3.sku, 1, null); await go(); await waiting(); await page.click('#simNo')
  const no3 = await until(async () => { const t = await box(); return !(await page.locator('#terminalCancel').count()) && t }, 15000); await shot('declined')
  const before = sim.orders.size
  sim.drop = 1; await page.click('#chargebox .btn-pay'); await waiting()
  const linked = await until(async () => (await B.db.posCardCharge.findFirst({ where: { companyId: A, state: 'WAITING' } })), 20000)
  step('C3. declined says why and charges nothing; an answer lost on the way is asked again and stays ONE order', Boolean(no3) && Boolean(linked) && sim.orders.size === before + 1, `${no3} | ${sim.orders.size - before}`)

  // C4. The register dies while the customer pays: the interrupted charge picks up the approval.
  await kill(); sim.act(sim.last().id, 'approve'); await launch(); await login()
  await page.click('#tillalert button:has-text("Registrar cobro")'); await paid()
  const t4 = (await T('attempts')).v?.attempts?.[0]?.tenders?.length
  await finish(); await syncNow()
  step('C4. closed in the middle of a payment, it comes back approved and closes the sale once', t4 === 1 && sim.orders.size === before + 1 && Boolean(await until(async () => (await B.db.posCardCharge.count({ where: { companyId: A, kind: 'CHARGE', paymentId: { not: null } } })) === 2, 20000)))

  // C5. Two cards in one sale: two different charges.
  const c5 = await sheet(P3.sku, 2, null); const n5 = sim.orders.size
  await page.click('#chargebox [data-m=mixed]'); await page.fill('#chargebox input[aria-label="Importe con tarjeta"]', '10.00'); await page.click('#chargebox .btn-pay'); await waiting(); await page.click('#simOk'); await paid()
  await page.click('#chargebox [data-m=card]'); await page.click('#chargebox .btn-pay'); await waiting(); await page.click('#simOk')
  const two = await until(async () => (await page.locator('#chargebox .paid li').count()) === 2, 15000)
  step('C5. a sale split between two cards makes two charges and is fully paid', two && sim.orders.size === n5 + 2 && (await page.locator('#chargebox .rest strong').textContent()) === '$0.00', c5.totals.totalAmount)

  // C6. A supervisor removes one: its money goes back to that card.
  await page.locator('#chargebox .paid li button').first().click(); await authorize()
  const back6 = await until(() => B.db.posCardCharge.findFirst({ where: { companyId: A, kind: 'REFUND', state: 'APPROVED' } }), 15000)
  await sleep(500)
  step('C6. removed by a supervisor, the charge is returned to its card', Number(back6?.amount) === 10 && (await page.locator('#chargebox .paid li').count()) === 1, back6 ? back6.amount : JSON.stringify([await page.evaluate(() => document.querySelector('#say, .say, .toast, [role=alert]')?.textContent), await B.db.posCardCharge.findMany({ select: { kind: true, state: true, amount: true, failureCode: true, code: true } })]))
  await page.click('#chargebox [data-m=cash]'); await page.fill('#chargebox input.cash', '100000'); await finish(); await syncNow()

  // C7. Refund of the first sale: the amount is filled in, the money returns alone and the central links both.
  const s7 = (await T('sale', { folio: String(folio2).match(/LAB-T01-\d+/)?.[0] })).v
  await page.evaluate((id) => window.runlyRefund.start(id), s7?.saleId ?? s7?.receipt?.saleId)
  await page.click('button:has-text("Todo (1)")')
  const amt7 = await page.locator('input[aria-label="Importe a devolver a la tarjeta"]').inputValue(); await shot('refund')
  sim.drop = 1
  await page.click('button:has-text("Confirmar devolución")'); await authorize()
  await sleep(2500)
  if (!(await page.locator('text=Devolución confirmada').count())) { await page.click('button:has-text("Confirmar devolución")'); await authorize() }
  await page.waitForSelector('text=Devolución confirmada', { timeout: 15000 }); await shot('refunded')
  await syncNow()
  const link7 = await until(() => B.db.posCardCharge.findFirst({ where: { companyId: A, kind: 'REFUND', refundId: { not: null } } }), 30000)
  const o = [...sim.orders.values()][0]
  step('C7. refunding fills in the amount, a lost answer is not returned twice, and the central links the refund', amt7 === c2.totals.totalAmount && o.transactions.refunds.length === 1 && Boolean(link7), `${amt7} refunds=${o.transactions.refunds.length}`)

  // C8. Without connection the approval is typed, as before.
  B.faults.offline = true
  await sheet(P3.sku, 1, null); await sleep(500); await page.click('#chargebox [data-m=card]')
  const manual = await until(async () => page.locator('#cardCode').isVisible(), 8000)
  B.faults.offline = false
  step('C8. without connection the typed approval is still offered', manual)
  await abandon()
  step('C9. nothing left for a person to solve', (await cards.pending(A)).length === 0)
} catch (e) {
  failed = true
  console.log(`LAB ERROR ${e?.stack ?? e}`)
} finally {
  await kill().catch(() => {})
  await B.stop().catch(() => {})
  rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  console.log(failed ? 'CARD READER LAB FAILED' : 'CARD READER LAB OK')
  process.exit(failed ? 1 : 0)
}
