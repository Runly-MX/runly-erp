// AirFlow closure lab: credit, points and transfers on the REAL Windows POS binary against the REAL offline-device,
// commercial, customer and import routers over a disposable PostgreSQL. The central decides every one: a credit or points
// hold before the sale, a transfer only after a person (not the cashier) confirms it; entering a reference never closes a
// sale; the import consumes each authorization once. Synthetic data only; never 4010/5173.
//   sh apps/local-runtime/scripts/airflow-rebuild.sh
//   node apps/local-runtime/scripts/tender-lab.mjs     LAB_SHOTS=<dir>
import { spawn, execFileSync } from 'node:child_process'
import { rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { preflightOrExit } from './lab-preflight.mjs'
import { tap } from './lab-ui.mjs'

const DEBUG_EXE = resolve(process.env.LAB_EXE ?? 'apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(DEBUG_EXE, { kind: 'debug' })
const ROOT = join(tmpdir(), `runly-tender-lab-${process.pid}`)
const SHOTS = process.env.LAB_SHOTS ?? join(tmpdir(), 'runly-tender-shots')
const CDP = await freeLabPort()
const PIN = { cashier: '735204', plain: '481926' }
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 300)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 150) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }

mkdirSync(SHOTS, { recursive: true })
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
const shot = (name) => page.screenshot({ path: join(SHOTS, `tender-${name}.png`) })
// The refusal replaces the static help ("La instancia revisa ..."): only a changed text counts.
const help = async () => { const t = await page.locator('#chargebox .online-form p.help').first().textContent().catch(() => ''); return /^La instancia revisa/.test(t) ? '' : t }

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
const pick = async (m) => { await page.click(`#chargebox [data-m=${m}]`); await page.waitForSelector('#chargebox .online-form:not([hidden])', { timeout: 8000 }) }
const finish = async () => { await page.click('#chargebox .btn-pay'); await page.waitForSelector('#chargebox .done-page', { timeout: 10000 }); const folio = await page.locator('#chargebox .done-page h1').textContent(); await page.keyboard.press('Enter'); return folio }
// Esc must close the attempt: an attempt left open would come back as an interrupted charge (asserted, never hidden).
const abandon = async () => { await page.keyboard.press('Escape'); const closed = await until(async () => (await T('attempts')).v?.attempts?.length === 0, 8000); if (!closed) step('abandon closes the attempt', false, JSON.stringify((await T('attempts')).v?.attempts ?? null).slice(0, 300)) }
const syncNow = async () => { await tap(page, '#commerceSync'); await sleep(1500); await page.click('#nav button[data-go="sale"]').catch(() => {}) }
const review = (where) => B.db.posPaymentReview.findFirst({ where: { companyId: A, ...where }, orderBy: { createdAt: 'desc' } })

try {
  rmSync(ROOT, { recursive: true, force: true }); mkdirSync(ROOT, { recursive: true })
  const T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: A, outletId: B.outletA, name: 'Caja 1' } })
  const s1 = await erp('POST', '/pos/commercial/series', { outletId: B.outletA, terminalId: T1, code: 'LAB-T01', issuer: 'DEVICE' })
  for (const [name, code, kind] of [['Efectivo', 'cash', 'CASH'], ['Crédito', 'credit', 'CREDIT'], ['Puntos', 'points', 'POINTS'], ['Transferencia', 'transfer', 'TRANSFER']]) await B.db.posPaymentMethod.create({ data: { companyId: A, name, code, kind } })
  // The cashier role may charge (pos.payments.create) as in the ERP; the plain cashier may not.
  const cashierRole = (await B.db.membership.findFirst({ where: { companyId: A, userId: B.users.cashier } })).roleId
  const perm = await B.db.permission.upsert({ where: { key: 'pos.payments.create' }, create: { key: 'pos.payments.create', name: 'Cobrar' }, update: {} })
  await B.db.rolePermission.create({ data: { roleId: cashierRole, permissionId: perm.id } })
  const ana = await B.db.contact.create({ data: { companyId: A, type: 'PERSON', name: 'Ana Crédito Lab' } })
  await B.db.posCustomerProfile.create({ data: { companyId: A, contactId: ana.id, creditLimit: '300.00', creditDays: 30, loyaltyEnabled: true } })
  await B.db.posLoyaltySetting.create({ data: { companyId: A, enabled: true, earnPer100: '5.00', redeemValue: '1.0000' } })
  await B.db.posLoyaltyEntry.create({ data: { companyId: A, contactId: ana.id, kind: 'ADJUST', points: 500 } })
  const P3 = await B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[3] } })
  step('S0. lab: credit, points and transfer methods enabled; Ana with a 300.00 limit and 500 points; the cashier may charge, the plain cashier may not', s1.status === 200 && Boolean(P3))

  await launch()
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: A, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.plain, pin: PIN.plain }] } })
  const first = await inv('sync_run', { baseUrl: '', real: true })
  await login()
  await page.fill('#openFund', '500.00'); await page.press('#openFund', 'Enter')
  await until(async () => (await T('current')).v?.state === 'OPEN', 8000)
  step('S1. linked and synced; till open', prov.ok && first.ok, JSON.stringify(first.e ?? first.v?.summary?.pull?.error ?? ''))

  // ---- U1. Without a customer, credit and points say why they are off; transfer is offered ----
  await sheet(P3.sku, 1, null)
  const offNoCustomer = await page.evaluate(() => ['credit', 'points', 'transfer'].map((m) => { const b = document.querySelector(`#chargebox [data-m=${m}]`); return `${m}:${b.disabled ? b.querySelector('small')?.textContent : 'on'}` }))
  await shot('no-customer')
  step('U1. no customer on the sale: Crédito and Puntos are disabled with "Asigna un cliente"; Transferencia is offered', offNoCustomer.join() === 'credit:Asigna un cliente,points:Asigna un cliente,transfer:on', offNoCustomer.join())
  await abandon()

  // ---- U2. Credit authorized online, sale confirmed, consolidated: one CHARGE on Ana's account, hold consumed ----
  const price = Number(P3.price)
  const c2 = await sheet(P3.sku, 1, ana.id)
  await pick('credit'); await page.click('#onlineGo')
  await page.waitForSelector('#chargebox .paid li', { timeout: 15000 })
  const paidLabel = await page.locator('#chargebox .paid li').first().textContent()
  await shot('credit-authorized')
  const folio2 = await finish()
  await syncNow()
  const order2 = await until(() => B.db.posOrder.findFirst({ where: { companyId: A, totalAmount: c2.totals.totalAmount }, include: { payments: true } }), 30000)
  const hold2 = await review({ kind: 'CREDIT' })
  const book2 = await B.db.posCreditEntry.findMany({ where: { companyId: A, contactId: ana.id } })
  step('U2. credit: the central authorizes a hold, the sale confirms with "Crédito del cliente", and the import writes ONE charge on Ana\'s account with the order (hold consumed)',
    /Crédito del cliente/.test(paidLabel) && Boolean(order2) && hold2?.state === 'CONSUMED' && book2.length === 1 && book2[0].kind === 'CHARGE' && book2[0].orderId === order2?.id && Number(book2[0].amount) === Number(c2.totals.totalAmount),
    `${folio2} | hold=${hold2?.state} book=${book2.map((e) => `${e.kind}:${e.amount}:${e.orderId === order2?.id}`)}`)

  // ---- U3. Over the limit: refused by the central with the reason on screen; nothing recorded ----
  const c3 = await sheet(P3.sku, Math.ceil(300 / price) + 1, ana.id)
  await pick('credit'); await page.click('#onlineGo')
  const why3 = await until(async () => { const t = await help(); return /límite/.test(t) && t }, 15000)
  const holds3 = await B.db.posPaymentReview.count({ where: { companyId: A, kind: 'CREDIT' } })
  step('U3. a sale over the remaining credit is refused by the central and the sheet says why; no hold, no tender', Boolean(why3) && holds3 === 1 && (await page.locator('#chargebox .paid li').count()) === 0, `${why3} total=${c3.totals.totalAmount}`)

  // ---- U4. Release: a hold is taken and then removed by the cashier; the central marks it released ----
  await page.click('#chargebox [data-m=cash]'); await pick('points')
  await page.fill('#chargebox .online-form input[aria-label="Importe"]', '10.00'); await page.click('#onlineGo')
  await page.waitForSelector('#chargebox .paid li', { timeout: 15000 })
  await page.locator('#chargebox .paid li button[aria-label^="Quitar"]').first().click()
  await until(async () => (await page.locator('#chargebox .paid li').count()) === 0, 15000)
  const rel4 = await review({ kind: 'POINTS' })
  step('U4. points: a hold of 10 points is taken and removed by the cashier: released at the central first (REJECTED, nothing on the points book)', rel4?.state === 'REJECTED' && rel4.points === 10 && (await B.db.posLoyaltyEntry.count({ where: { companyId: A, contactId: ana.id, kind: 'REDEEM' } })) === 0, `${rel4?.state} ${rel4?.points}`)
  await abandon()

  // ---- U5. Transfer: registered, the sale waits; a person confirms in the ERP; only then the sale closes ----
  const c5 = await sheet(P3.sku, 1, null)
  await pick('transfer')
  await page.fill('#transferRef', 'SPEI-LAB-0001'); await page.click('#onlineGo')
  await page.waitForSelector('#transferCheck', { timeout: 15000 })
  const waiting = await page.locator('#chargebox .online-form .alert').textContent()
  await shot('transfer-waiting')
  await page.click('#transferCheck'); await sleep(1200)
  const stillOpen = (await page.locator('#chargebox .paid li').count()) === 0 && !(await page.locator('#chargebox .done-page').count())
  const req5 = await review({ kind: 'TRANSFER' })
  const dec5 = await erp('POST', `/pos/payment-reviews/${req5.id}/decide`, { decision: 'CONFIRM', bankReference: 'MOV-778899' })
  await page.click('#transferCheck')
  await page.waitForSelector('#chargebox .paid li', { timeout: 15000 })
  const folio5 = await finish()
  await syncNow()
  const order5 = await until(() => B.db.posOrder.findFirst({ where: { companyId: A, totalAmount: c5.totals.totalAmount, payments: { some: { reference: req5.id } } }, include: { payments: true } }), 30000)
  step('U5. transfer: entering the reference leaves the sale open ("Esperando transferencia"); after an ERP person confirms it against the bank, the register records it, the sale closes and the import consumes the request once',
    /Esperando transferencia/.test(waiting) && stillOpen && dec5.status === 200 && dec5.body.data?.state === 'CONFIRMED' && Boolean(order5) && (await review({ id: req5.id }))?.state === 'CONSUMED',
    `${folio5} decide=${dec5.status} state=${(await review({ id: req5.id }))?.state}`)

  // ---- U6. A rejected transfer: the sheet says so; nothing is charged ----
  await sheet(P3.sku, 1, null)
  await pick('transfer')
  await page.fill('#transferRef', 'SPEI-LAB-0002'); await page.click('#onlineGo')
  await page.waitForSelector('#transferCheck', { timeout: 15000 })
  const req6 = await review({ kind: 'TRANSFER', reference: 'SPEI-LAB-0002' })
  const dec6 = await erp('POST', `/pos/payment-reviews/${req6.id}/decide`, { decision: 'REJECT', note: 'No aparece en el estado de cuenta.' })
  await page.click('#transferCheck')
  const rej6 = await until(async () => { const t = await page.locator('#chargebox .online-form .alert').textContent(); return /rechazada/.test(t) && t }, 15000)
  await shot('transfer-rejected')
  step('U6. a rejected transfer is shown with the reason and nothing is charged', dec6.status === 200 && Boolean(rej6) && (await page.locator('#chargebox .paid li').count()) === 0, rej6)
  await abandon()

  // ---- U7. An operator without pos.payments.create is refused by the central ----
  await login('plain')
  await sheet(P3.sku, 1, ana.id)
  await pick('credit'); await page.click('#onlineGo')
  const why7 = await until(async () => { const t = await help(); return /permiso/i.test(t) && t }, 15000)
  step('U7. the plain cashier (no pos.payments.create at the instance) is refused with "Sin permiso"; no hold', Boolean(why7) && (await B.db.posPaymentReview.count({ where: { companyId: A, kind: 'CREDIT' } })) === 1, why7)
  await abandon(); await login()

  // ---- U8. Instance unreachable: the request is refused with the reason, nothing recorded ----
  B.faults.offline = true
  await sheet(P3.sku, 1, ana.id)
  await pick('credit'); await page.click('#onlineGo')
  const why8 = await until(async () => { const t = await help(); return t }, 20000)
  step('U8. instance unreachable: credit is refused with a reason on screen and nothing is recorded (no offline authority)', Boolean(why8) && (await page.locator('#chargebox .paid li').count()) === 0, why8)
  await abandon()
  B.faults.offline = false

  // ---- U9. A sale paid on credit cannot be refunded on the register: the quote says where ----
  const q9 = await T('refundQuote', { folio: String(folio2).match(/LAB-T01-\d+/)?.[0] })
  step('U9. refunding the credit sale on the register is blocked with REFUND_AT_INSTANCE (the account is returned centrally)', q9.v?.blocked === 'REFUND_AT_INSTANCE', JSON.stringify(q9.v?.blocked ?? q9.e ?? q9.v?.reason))

  // ---- U10. Abandon with a credit hold only: no supervisor, the hold is released at the central at once ----
  await sheet(P3.sku, 1, ana.id)
  await pick('credit'); await page.click('#onlineGo')
  await page.waitForSelector('#chargebox .paid li', { timeout: 15000 })
  const hold10 = await review({ kind: 'CREDIT', state: 'CONFIRMED' })
  await abandon()
  const closed10 = await until(async () => page.locator('#chargebox').isHidden(), 8000)
  const supervisor10 = await page.locator('input[aria-label="ID de supervisor"]').count()
  step('U10. cancelling a sale that holds only a credit authorization asks no supervisor and releases the hold at the central (REJECTED)', Boolean(hold10) && closed10 && supervisor10 === 0 && (await review({ id: hold10?.id }))?.state === 'REJECTED', `${(await review({ id: hold10?.id }))?.state}`)

  // ---- U11. Lost answer, then the register restarts mid-charge: the central kept a hold the register never heard of.
  // The cashier resolves the interrupted charge ("No se cobró", reason in the notice) and the next sync releases it ----
  B.faults.dropTenderReply = 1
  await sheet(P3.sku, 1, ana.id)
  await pick('credit'); await page.click('#onlineGo')
  const why11 = await until(async () => { const t = await help(); return t }, 20000)
  const lost11 = await review({ kind: 'CREDIT', state: 'CONFIRMED' })
  const att11 = (await T('attempts')).v?.attempts?.at(-1)?.cartId?.slice(-6)
  await kill(); await launch(); await login()
  await page.click(`#tillalert .row:has-text("${att11}") button:has-text("No se cobro")`)
  await page.fill('#tillalert input[aria-label="Motivo (obligatorio)"]', 'El cliente se fue; la caja se reinicio')
  await page.press('#tillalert input[aria-label="Motivo (obligatorio)"]', 'Enter')
  await until(async () => !(await T('attempts')).v?.attempts?.some((a) => a.interrupted), 10000)
  await syncNow()
  const after11 = await until(async () => { const r = await review({ id: lost11?.id }); return r?.state === 'REJECTED' && r }, 20000)
  step('U11. the authorization answer is lost (central holds, register shows a reason), the register restarts mid-charge, the cashier marks it "No se cobró" in the notice: the next sync releases the orphan hold', Boolean(why11) && Boolean(lost11) && Boolean(after11), `${why11} | ${lost11?.state} -> ${after11?.state}`)

  // ---- U12. Repeated consolidation: more sync rounds change nothing (one charge, nothing more to release) ----
  const again12 = [await inv('sync_run', { baseUrl: '', real: true }), await inv('sync_run', { baseUrl: '', real: true })]
  const charges12 = await B.db.posCreditEntry.count({ where: { companyId: A, contactId: ana.id, kind: 'CHARGE' } })
  const consumed12 = await B.db.posPaymentReview.count({ where: { companyId: A, kind: 'CREDIT', state: 'CONSUMED' } })
  step('U12. two more sync rounds: still one CHARGE on Ana\'s account, one consumed hold, and nothing left to release', again12.every((x) => x.ok) && charges12 === 1 && consumed12 === 1 && again12[1].v?.summary?.holds?.released === 0 && again12[1].v?.summary?.holds?.left === 0, `charges=${charges12} consumed=${consumed12} holds=${JSON.stringify(again12[1].v?.summary?.holds)}`)

  // ---- U13. Quote from the register: the central prices and keeps it (the register only asks) ----
  const c13 = (await cartCmd('create')).v
  await cartCmd('add', { cartId: c13.cartId, code: P3.sku, qty: 2 })
  const g13 = (await cartCmd('get', { cartId: c13.cartId })).v
  await page.evaluate((x) => window.runlyPos.render(x), g13)
  await page.evaluate(() => window.runlyAirflow.openSheet())
  await page.click('#tillQuotes')
  await page.click('#tillout button:has-text("Cotizar esta venta")')
  const q13 = await until(() => B.db.posQuote.findFirst({ where: { companyId: A }, orderBy: { number: 'desc' } }), 15000)
  await shot('quote-list')
  step('U13. "Cotizar esta venta" creates the quote at the central with today\'s price (DRAFT, the cart total)', q13?.status === 'DRAFT' && Number(q13.totalAmount).toFixed(2) === g13.totals.totalAmount, `${q13?.status} ${q13?.totalAmount} vs ${g13.totals.totalAmount}`)
  await cartCmd('cancel', { cartId: c13.cartId, reason: 'cotizada' }); await page.evaluate(() => window.runlyPos.clear())

  // ---- U14. The price rises; charging the quote keeps the quoted price and uses the quote once ----
  await B.db.catalogProduct.update({ where: { id: P3.id }, data: { price: Number(P3.price) + 50 } })
  await page.click('#tillQuotes')
  await page.click(`#tillout li:has-text("Cotización ${q13?.number} ") button:has-text("Cobrar")`)
  const pinned14 = await until(async () => { const c = await page.evaluate(() => window.runlyPos.current); return c?.lines?.[0]?.quote && c }, 10000)
  const locked14 = await cartCmd('setQty', { cartId: pinned14?.cartId, lineId: pinned14?.lines?.[0]?.lineId, qty: 3 })
  await shot('quote-cart')
  const p14 = (await cartCmd('prepare', { cartId: pinned14?.cartId, expectedTotal: pinned14?.totals?.totalAmount })).v
  await page.evaluate((x) => { window.runlyPos.render(x); window.runlyTill.charge(x) }, p14)
  await page.waitForSelector('#chargebox input.cash', { timeout: 8000 })
  await page.fill('#chargebox input.cash', p14?.totals?.totalAmount ?? '')
  await finish()
  await syncNow()
  const q14 = await until(async () => { const q = await B.db.posQuote.findUnique({ where: { id: q13?.id } }); return q?.status === 'CONVERTED' && q }, 20000)
  const order14 = await B.db.posOrderLine.findFirst({ where: { productId: P3.id, order: { companyId: A } }, orderBy: { id: 'desc' } })
  step('U14. the quoted line is locked on the register (QUOTE_LINE_LOCKED); after the price rose the sale keeps the quoted price and the import marks the quote CONVERTED', /QUOTE_LINE_LOCKED/.test(locked14.e ?? '') && pinned14?.totals?.totalAmount === g13.totals.totalAmount && Boolean(q14) && Number(order14?.unitPrice).toFixed(2) === Number(P3.price).toFixed(2), `${locked14.e} | total ${pinned14?.totals?.totalAmount} | quote ${q14?.status} | line ${order14?.unitPrice} vs quoted ${P3.price}`)

  // ---- U15. A charged quote cannot be charged again (the central says so, the list offers no "Cobrar") ----
  await page.evaluate(() => window.runlyAirflow.openSheet())
  await page.click('#tillQuotes')
  await page.waitForSelector(`#tillout li:has-text("Cotización ${q13?.number} ")`, { timeout: 10000 })
  const row15 = page.locator(`#tillout li:has-text("Cotización ${q13?.number} ")`)
  const again15 = await inv('quote_online', { action: 'get', args: { quoteId: q13?.id } })
  const reuse15 = await cartCmd('fromQuote', { quote: again15.v?.quote })
  step('U15. the charged quote shows "Cobrada" without "Cobrar", and building a cart from it is refused (QUOTE_NOT_CHARGEABLE)', /Cobrada/.test(await row15.textContent()) && (await row15.locator('button:has-text("Cobrar")').count()) === 0 && /QUOTE_NOT_CHARGEABLE/.test(reuse15.e ?? ''), `${await row15.textContent()} | ${reuse15.e}`)
} catch (e) {
  failed = true
  console.log(`LAB ERROR ${e?.stack ?? e}`)
} finally {
  await kill().catch(() => {})
  await B.stop().catch(() => {})
  rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  console.log(failed ? 'TENDER LAB FAILED' : 'TENDER LAB OK')
  process.exit(failed ? 1 : 0)
}
