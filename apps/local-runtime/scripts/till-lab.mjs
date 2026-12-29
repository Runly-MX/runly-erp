// F02-C integrated lab: the POS binary (RUNLY_LR_APP_ID=runly.pos) driven through WebView2's DevTools port with REAL
// keyboard events, against the REAL offline-device/commercial routers over a disposable PostgreSQL
// (apps/api/scripts/offline-real-backend.mjs). Synthetic data only; no 4010/5173, no real DB, no TLS relaxation:
// provisioning and sync run on the debug build over loopback HTTP; the release pass only runs OFFLINE flows on a copy
// of the provisioned data in its own marked per-run folder (F02-F), removed afterwards.
//   cd apps/local-runtime/src-tauri
//   RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build
//   node apps/local-runtime/scripts/build-pos.mjs lab   (release-lab build; release pass in a marked per-run folder, scripts/lab-release.mjs)
//   node apps/local-runtime/scripts/till-lab.mjs        LAB_SHOTS=<dir>  LAB_PERF_SALES=30
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, rmSync, readFileSync, statSync, mkdirSync, cpSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { RELEASE_LAB_EXE, releaseRun, freeLabPort } from './lab-release.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { validateEnvelopeV2 } from '../../../packages/local-identity/src/commerce-v2.js'
import { lineTotals as serverLineTotals } from '../../api/src/routes/pos/pos-contracts.js'
import { createPosSessionService } from '../../api/src/routes/pos/pos-session-service.js'
import { preflightOrExit } from './lab-preflight.mjs'
import { tap } from './lab-ui.mjs'

const DEBUG_EXE = resolve(process.env.LAB_EXE ?? 'apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(DEBUG_EXE, { kind: 'debug' })
// Release pass: the release-lab build in its own marked per-run folder (scripts/lab-release.mjs, F02-F).
const RELEASE_EXE = RELEASE_LAB_EXE
const REL = releaseRun('till-lab')
const RELEASE_DIR = REL.data
const DATA = join(tmpdir(), `runly-f02c-lab-${process.pid}`)
const SHOTS = process.env.LAB_SHOTS ?? join(tmpdir(), 'runly-f02c-shots')
const CDP = await freeLabPort()
const DAY = 86_400_000
const out = { metrics: {} }
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 260)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 120) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const sha256Hex = (s) => createHash('sha256').update(s).digest('hex')
const cents = (s) => { const [i, f = ''] = String(s).split('.'); return BigInt(i) * 100n + BigInt(f.padEnd(2, '0')) }
const fmt = (c) => `${c / 100n}.${String(c % 100n).padStart(2, '0')}`
const med = (a) => { const v = [...a].sort((x, y) => x - y); return v[Math.floor(v.length / 2)] }
const p95 = (a) => { const v = [...a].sort((x, y) => x - y); return v[Math.min(v.length - 1, Math.floor(v.length * 0.95))] }
const PIN = { cashier: '735204', plain: '618273', supervisor: '482913' }
if (!existsSync(DEBUG_EXE)) throw new Error('Build the debug POS binary first (see header)')
// LAB_SKIP_RELEASE=1 runs every functional step without the release pass and never touches RELEASE_DIR.
const WITH_RELEASE = !process.env.LAB_SKIP_RELEASE
mkdirSync(SHOTS, { recursive: true })
const B = await startRealBackend({ products: Number(process.env.LAB_PRODUCTS ?? 1000) })

let app, browser, page
async function launch({ offsetMs = 0, env = {}, exe = DEBUG_EXE } = {}) {
  const t0 = Date.now()
  app = spawn(exe, [], { env: { ...process.env, RUNLY_LR_DATA_DIR: DATA, WEBVIEW2_USER_DATA_FOLDER: join(DATA,'wv2'), RUNLY_LR_CLOCK_OFFSET_MS: String(offsetMs), RUNLY_LR_FAULT: '', ...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok, 60000)
  // WebView2 may answer /json/version before its browser endpoint is ready: retry the attach.
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`), 30000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyPos && window.runlyTill), null, { timeout: 30000 })
  return Date.now() - t0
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
const why = (r) => r.e ?? r.v?.reason ?? JSON.stringify(r.v).slice(0, 120)
const sync = () => inv('sync_run', { baseUrl: B.apiUrl, real: true })
const login = async (user, pin) => { const r = await inv('identity_login', { userId: user, pin }); await page.evaluate(() => window.runly.refresh()); await sleep(300); return r }
const msg = () => page.evaluate(() => document.getElementById('posmsg').textContent)
const box = () => page.evaluate(() => { const b = document.getElementById('chargebox'); return b.hidden ? '' : b.textContent })
async function scan(code) { await page.focus('#scan'); await page.fill('#scan', ''); await page.keyboard.type(code, { delay: 0 }); await page.keyboard.press('Enter'); await sleep(80) }
// F02-F: one release pass in three timed out here once; keep what the cashier would have seen.
async function chargeBoxOrEvidence(tag) {
  try { await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 }) } catch (err) {
    const seen = await page.evaluate(() => ({ msg: document.getElementById('posmsg')?.textContent, review: document.getElementById('review')?.textContent, active: document.activeElement?.id, lines: document.querySelectorAll('#lines li').length })).catch(() => null)
    await page.screenshot({ path: join(tmpdir(), `runly-till-lab-${tag}-f8-timeout-${process.pid}.png`) }).catch(() => {})
    console.log(`EVIDENCE F8 timeout (${tag}): ${JSON.stringify(seen)}`)
    throw err
  }
}
/** Answers the next inline prompt of the till bar (no native dialogs exist). */
async function answer(text) { const i = page.locator('#tillform input').last(); await i.waitFor({ timeout: 5000 }); await i.fill(text); await i.press('Enter'); await sleep(150) }
async function prepCart(codes) {
  const c = (await cartCmd('create')).v
  for (const [code, qty] of codes) { const r = await cartCmd('add', { cartId: c.cartId, ...code, qty }); if (!r.ok) return r }
  const g = (await cartCmd('get', { cartId: c.cartId })).v
  return cartCmd('prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })
}
async function chargeDirect(cart, tendered, attemptId = randomUUID()) {
  const b = await T('chargeBegin', { attemptId, cartId: cart.cartId, hash: cart.preparedHash })
  if (!b.ok) return b
  return T('charge', { attemptId, payments: [{ method: 'CASH', tendered }] })
}
const salesN = async () => (await T('sales', { limit: 500 })).v?.sales?.length ?? -1
/** UI sale: scan codes, F8 prepares and opens the charge panel, cash typed at human speed, Enter confirms. */
async function uiSale(codes, tendered) {
  await page.evaluate(() => window.runlyPos.clear()); for (const c of codes) await scan(c)
  await page.keyboard.press('F8')
  await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 })
  if (tendered === 'EXACT') await page.click('#chargebox button:has-text("Exacto")'); else await page.type('#chargebox input.cash', tendered, { delay: 60 })
  await page.focus('#chargebox input.cash'); await page.keyboard.press('Enter')
  return until(async () => /Venta confirmada/.test(await box()) && box(), 10000, 50)
}
const shot = async (name) => { for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); await page.screenshot({ path: join(SHOTS, `f02c-${name}-${scheme}.png`) }) } await page.emulateMedia({ colorScheme: 'light' }) }

try {
  rmSync(DATA, { recursive: true, force: true })
  const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
  const admin = async (method, path, body) => { const r = await fetch(B.apiUrl + path, { method, headers: auth, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) } }
  const T1 = await B.uuid(), T2 = await B.uuid()
  for (const [id, name] of [[T1, 'Caja 1'], [T2, 'Caja 2']]) await B.db.posTerminal.create({ data: { id, companyId: B.company.id, outletId: B.outletA, name } })
  const prod = async (k) => B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[k] } })
  const [SK3, SK4, SK5] = (await Promise.all([3, 4, 5].map(prod))).map((p) => p.sku)
  // F02-E fixture change: a company sells in cash only with an active CASH method; without it imported sales wait in NO_CASH_METHOD.
  await B.db.posPaymentMethod.create({ data: { companyId: B.company.id, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const X = B.ids.simple[10]
  await B.db.catalogProduct.update({ where: { id: X }, data: { trackStock: true, stock: 10 } })
  await B.db.catalogStockBalance.create({ data: { companyId: B.company.id, productId: X, outletId: B.outletA, scope: 'OUTLET', quantity: 10 } })
  // rc.4: a cafe menu without SKU or barcode (acceptance A-1) and a product sold by weight (C0 family).
  const cat0 = await B.db.catalogCategory.findFirst({ where: { companyId: B.company.id } })
  const mkP = async (name, sku, price, extra = {}) => { const id = await B.uuid(); await B.db.catalogProduct.create({ data: { id, companyId: B.company.id, categoryId: cat0.id, productType: 'SIMPLE', name, slug: `m-${id.slice(-12)}`, sku, barcode: null, price, currency: 'MXN', stock: 0, trackStock: false, attributes: [], ...extra } }); return id }
  const MENU = [await mkP('Chilaquiles verdes', null, 129), await mkP('Molletes con pico de gallo', null, 98), await mkP('Enfrijoladas', null, 105)]
  const KGP = { id: await mkP('Frijol a granel', 'KG-001', 89.9, { barcode: '9900000000017', quantityUnit: 'KG', quantityMin: '0.050', quantityStep: '0.005' }), sku: 'KG-001' }
  const s1 = await admin('POST', '/pos/commercial/series', { outletId: B.outletA, terminalId: T1, code: 'LAB-C01', issuer: 'DEVICE' })
  const qx = await admin('POST', '/pos/commercial/quotas', { outletId: B.outletA, terminalId: T1, productId: X, quantity: 5, requestId: await B.uuid() })
  step('S0. lab setup: device-issued series LAB-C01 and a 5-unit quota for terminal 1', s1.status === 200 && qx.status === 200, `${s1.status} ${qx.status}`)

  // ---- 1. One authority per till: the server refuses an online session on a device-authority terminal ----
  const sessions = createPosSessionService({ prisma: B.db })
  const tryOpen = (terminalId) => sessions.openSession({ companyId: B.company.id, actorId: B.users.admin, data: { outletId: B.outletA, terminalId, openingCashAmount: '0' } }).then((v) => ({ ok: true, v }), (e) => ({ ok: false, status: e.status ?? e.statusCode, e: e.message }))
  const g1 = await tryOpen(T1), g2 = await tryOpen(T2)
  step('A1. online session on terminal 1 (device-issued series) is refused with 409; terminal 2 (no device series) still opens online', !g1.ok && g1.status === 409 && /caja local/i.test(g1.e) && g2.ok, `${g1.status} ${g1.e} | T2 ${g2.ok ? 'opened' : g2.e}`)

  // ---- 2. Provision, download, disconnect, cold start ----
  await launch()
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: B.company.id, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.plain, pin: PIN.plain }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
  const first = await sync()
  step('N1. provisioned with three operators; first sync installs catalog, quota and folio range', prov.ok && first.v?.summary?.pull?.verdict?.state === 'COMPLETE' && first.v.summary.commercial?.folio?.ok === true, JSON.stringify(first.v?.summary?.commercial ?? prov.e).slice(0, 160))
  await kill(); B.faults.offline = true
  out.metrics.coldStartMs = await launch()

  // ---- 3. Operator lock screen (UI) ----
  await page.waitForSelector('#lock input[aria-label="PIN"]', { timeout: 8000 })
  const label = await page.evaluate((u) => { const x = window.runlyTill.status.grant.users.find((v) => v.userId === u); return x.name ?? u.slice(-6) }, B.users.cashier)
  await page.click(`#lock .lg-ops button:has-text("${label}")`) // AirFlow cashier screen (login.js)
  await page.fill('#lock input[aria-label="PIN"]', '000000'); await page.press('#lock input[aria-label="PIN"]', 'Enter')
  const badMsg = (await until(async () => (await msg()) || null, 4000)) ?? ''
  await page.fill('#lock input[aria-label="PIN"]', PIN.cashier); await page.press('#lock input[aria-label="PIN"]', 'Enter')
  const opOk = await until(async () => (await page.evaluate(() => window.runlyTill.status?.operator)) || null, 6000)
  step('U1. offline cold start shows the PIN lock; a wrong PIN is refused, the right one unlocks the cashier', /PIN/i.test(badMsg) && opOk === B.users.cashier, `${badMsg} | ${opOk}`)
  await shot('lock-after-login')

  // ---- 4. Session: no charge without it, open through the UI, no second live session ----
  const noSess = await prepCart([[{ code: SK3 }, 1]])
  const noCharge = await chargeDirect(noSess.v, '100.00')
  step('T1. with no open till a prepared sale cannot be charged', !noCharge.ok && /NO_OPEN_SESSION/.test(why(noCharge)), why(noCharge))
  await cartCmd('cancel', { cartId: noSess.v.cartId })
  await page.fill('#openFund', '500.00'); await page.press('#openFund', 'Enter') // AirFlow opening card
  const cur1 = await until(async () => { const c = await T('current'); return c.v?.state === 'OPEN' && c.v })
  step('T2. the cashier opens the till from the UI with a 500.00 float', cur1?.opening === '500.00' && cur1.salesCount === 0, JSON.stringify(cur1).slice(0, 160))
  const opId = randomUUID()
  const dupOpen = await T('open', { opId, opening: '10.00' })
  step('T3. a second open (new op id) is refused while the session is live: one session per terminal', !dupOpen.ok && /SESSION_ALREADY_OPEN/.test(why(dupOpen)), why(dupOpen))

  // ---- 5. Cash sale through the UI: insufficient cash, exact change, double Enter ----
  // F03-A: the last code's Enter and F8 back to back (no pause), as a fast cashier or a scanner + key does. Before the fix
  // F8 was ignored silently while the add was still in flight (cause of the F02-F release-pass timeout).
  // C0b (acceptance 2026-12-19), deterministic: the two reads and F8 are dispatched in ONE browser task, so when F8 runs the
  // first read has not reached the sale yet and the second is queued behind it. The charge panel is held closed (no attempt,
  // no folio); the prepared cart in Rust must hold every read and its total, and no read may be refused.
  await page.evaluate(() => window.runlyPos.clear()); await scan(SK3)
  const c0b = await page.evaluate(async ([a, b]) => {
    const real = window.runlyTill.charge; window.runlyTill.charge = () => {}
    const fire = (key) => document.getElementById('scan').dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true }))
    try {
      for (const code of [a, b]) { for (const ch of code) fire(ch); fire('Enter') }
      fire('F8')
      await new Promise((r) => setTimeout(r, 1500))
      const id = window.runlyPos.current?.cartId
      const c = id ? await window.runlyPos.cart('get', { cartId: id }) : null
      return { state: c?.state, lines: (c?.lines ?? []).map((l) => [l.sku, Number(l.qty), l.totalAmount]), total: c?.totals?.totalAmount, msg: document.getElementById('posmsg').textContent, cartId: id }
    } finally { window.runlyTill.charge = real }
  }, [SK3, SK4])
  const c0bSum = c0b.lines.reduce((s, l) => s + cents(l[2]), 0n)
  step('C0b. two reads and F8 in one task (first read not yet in the sale, second queued): Rust prepared the cart with all 3 units, total = sum of lines, no read refused',
    c0b.state === 'READY_FOR_PAYMENT' && c0b.lines.reduce((s, l) => s + l[1], 0) === 3 && Boolean(c0b.total) && c0bSum === cents(c0b.total) && !/CART_NOT_EDITABLE|editable|no se puede/i.test(c0b.msg), JSON.stringify(c0b))
  if (c0b.cartId) await cartCmd('cancel', { cartId: c0b.cartId })
  // Acceptance 2026-12-19: the harder form. Two reads back to back and F8 with no pause, so the last read is still QUEUED
  // in the Scan Engine behind the one in flight when F8 arrives (a reader firing twice, then the cashier's key).
  await page.evaluate(() => window.runlyPos.clear()); await scan(SK3)
  await page.focus('#scan'); await page.fill('#scan', '')
  for (const code of [SK3, SK4]) { await page.keyboard.type(code, { delay: 0 }); await page.keyboard.press('Enter') }
  await page.keyboard.press('F8')
  let racedOk = true
  try { await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 }) } catch { racedOk = false }
  await sleep(300) // a late add would land (and be refused) here
  const raced = await page.evaluate(() => { const c = window.runlyPos.current; return { state: c?.state, lines: (c?.lines ?? []).map((l) => [l.sku, Number(l.qty), l.totalAmount]), total: c?.totals?.totalAmount, msg: document.getElementById('posmsg').textContent } })
  const lineSum = raced.lines.reduce((a, l) => a + cents(l[2]), 0n)
  step('C0. two reads and F8 with no pause (last read still queued): the charge panel opens on the prepared cart with all 3 units, its total is the sum of the lines, no read was refused',
    racedOk && raced.state === 'READY_FOR_PAYMENT' && raced.lines.reduce((a, l) => a + l[1], 0) === 3 && Boolean(raced.total) && lineSum === cents(raced.total) && !/CART_NOT_EDITABLE|no se puede|editable/i.test(raced.msg), JSON.stringify({ opened: racedOk, ...raced }))
  const due = (await page.evaluate(() => window.runlyPos.current.totals.totalAmount))
  await shot('charge-panel')
  await page.type('#chargebox input.cash', '1', { delay: 60 }); await page.keyboard.press('Enter'); await sleep(400)
  const insuff = await msg(); const n0 = await salesN()
  step('C1. F8 prepares and opens the cash panel; 1.00 for a larger total is refused and nothing is recorded', /insuficiente/i.test(insuff) && n0 === 0, `${insuff} sales=${n0} due=${due}`)
  await page.fill('#chargebox input.cash', ''); await page.type('#chargebox input.cash', '1000', { delay: 60 })
  const preview = await page.evaluate(() => document.querySelector('#chargebox .change').textContent)
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter')
  const done1 = await until(async () => /Venta confirmada/.test(await box()) && box(), 10000, 50)
  const n1 = await salesN()
  const expChange = fmt(cents('1000.00') - cents(due))
  step('C2. 1000 tendered: one sale only despite a double Enter; folio LAB-C01-00000001; change = tendered - total in exact cents (preview equals the committed value)', n1 === 1 && /LAB-C01-00000001/.test(done1) && done1.includes(`Cambio ${expChange}`) && preview.includes(expChange), `${done1} | preview ${preview} | sales ${n1}`)
  await shot('charge-done')
  const sale1 = (await T('sales', { limit: 5 })).v.sales[0]
  const det = (await T('sale', { saleId: sale1.saleId })).v
  const srvMatch = det.receipt.lines.every((l) => { const s = serverLineTotals({ quantity: l.quantity, unitPrice: l.snapshot.unitPrice, taxRate: l.snapshot.tax.rate, taxIncluded: l.snapshot.tax.included, discountAmount: l.discountAmount ?? '0' }); return s.totalAmount === l.totalAmount && s.taxAmount === l.taxAmount })
  step('C3. the receipt snapshot verifies its own integrity, says it is not a CFDI, and every line equals the server pos-contracts Decimal result', det.receiptIntact === true && /No es un CFDI/.test(det.receipt.notice) && srvMatch && det.receipt.totals.totalAmount === due, JSON.stringify(det.receipt.totals))
  const hist = (await inv('local_history', { limit: 50 })).v.items
  const commit = hist.find((h) => h.type === 'commerce.sale.commit')
  const envErr = validateEnvelopeV2(commit?.payload, { sha256Hex })
  step('C4. the journal holds a commerce.sale.commit whose payload is a valid envelope v2 (JS validator + sha256 of canonical JSON), PENDING in the outbox', commit && envErr.length === 0 && commit.state === 'PENDING' && commit.payload.receiptHash === det.receipt.integrity.payloadHash, envErr.join(','))

  // ---- 6. Scanner burst in the cash field, exact-amount button ----
  await page.click('#chargebox button:has-text("Nueva venta")')
  await scan(SK5); await page.keyboard.press('F8')
  await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 })
  await page.focus('#chargebox input.cash'); await page.keyboard.type('7501234567890', { delay: 0 }); await page.keyboard.press('Enter'); await sleep(400)
  const burst = await msg(), n2 = await salesN(), cashVal = await page.inputValue('#chargebox input.cash')
  // F04-C: the Scan Engine refuses the read first (the till.js timing guard stays behind it as defense in depth).
  step('C5. a barcode burst typed into the cash field is ignored: no sale, field cleared', /Escaneo ignorado|Lectura rechazada: termina primero el cobro/.test(burst) && n2 === 1 && cashVal === '', `${burst} sales=${n2} field='${cashVal}'`)
  await page.click('#chargebox button:has-text("Exacto")'); await page.focus('#chargebox input.cash'); await page.keyboard.press('Enter')
  const done2 = await until(async () => /Venta confirmada/.test(await box()) && box(), 10000, 50)
  step('C6. the exact-amount button charges with change 0.00 and the next folio', /LAB-C01-00000002/.test(done2) && /Cambio 0\.00/.test(done2), done2)
  await page.click('#chargebox button:has-text("Nueva venta")')

  // ---- 7. Idempotency at the runtime boundary ----
  const pc = (await prepCart([[{ code: SK3 }, 1]])).v
  const att = randomUUID()
  await T('chargeBegin', { attemptId: att, cartId: pc.cartId, hash: pc.preparedHash })
  const [r1, r2] = await Promise.all([T('charge', { attemptId: att, payments: [{ method: 'CASH', tendered: '500.00' }] }), T('charge', { attemptId: att, payments: [{ method: 'CASH', tendered: '500.00' }] })])
  const conflict = await T('charge', { attemptId: att, payments: [{ method: 'CASH', tendered: '600.00' }] })
  step('I1. two concurrent confirms of the same attempt give ONE sale (one replayed); the same attempt with another amount is a grave conflict', r1.ok && r2.ok && r1.v.saleId === r2.v.saleId && [r1.v.replayed, r2.v.replayed].filter(Boolean).length === 1 && !conflict.ok && /ATTEMPT_CONFLICT/.test(why(conflict)) && (await salesN()) === 3, `${why(conflict)}`)
  const again = await T('chargeBegin', { attemptId: randomUUID(), cartId: pc.cartId, hash: pc.preparedHash })
  step('I2. a new attempt on an already charged cart reports ALREADY_CHARGED with the sale id (never a second charge)', again.v?.reason === 'ALREADY_CHARGED' && again.v.saleId === r1.v.saleId, JSON.stringify(again.v ?? again.e))
  const pcard = (await prepCart([[{ code: SK4 }, 1]])).v, acard = randomUUID()
  await T('chargeBegin', { attemptId: acard, cartId: pcard.cartId, hash: pcard.preparedHash })
  const card = await T('charge', { attemptId: acard, payments: [{ method: 'CARD', tendered: '10.00' }] })
  const split = await T('charge', { attemptId: acard, payments: [{ method: 'CASH', tendered: '1.00' }, { method: 'CASH', tendered: '1.00' }] })
  const transfer = await T('charge', { attemptId: acard, payments: [{ method: 'TRANSFER', tendered: '10.00' }] })
  // AirFlow D2: a card is only ever a tender recorded under a grant that enables it (this lab's instance has no card method).
  const tender = await T('chargeTender', { attemptId: acard, tenderId: randomUUID(), tender: { method: 'CARD', amount: '1.00', authCode: 'AAAA' } })
  step('I3. no card inline in the charge, no two cash entries, transfer unavailable offline; a card tender needs a grant that enables card', /INVALID_PAYMENT/.test(why(card)) && /INVALID_PAYMENT/.test(why(split)) && /PAYMENT_METHOD_UNAVAILABLE_OFFLINE/.test(why(transfer)) && /PAYMENT_METHOD_NOT_ENABLED/.test(why(tender)), `${why(card)} | ${why(split)} | ${why(transfer)} | ${why(tender)}`)
  await T('chargeAbandon', { attemptId: acard }); await cartCmd('cancel', { cartId: pcard.cartId })

  // ---- 8. Real crash before and after the commit (debug-only fault injection, real process abort) ----
  const crashCart = (await prepCart([[{ code: SK5 }, 2]])).v
  await kill(); await launch({ env: { RUNLY_LR_FAULT: 'precommit:abort' } }); await login(B.users.cashier, PIN.cashier)
  const crashAtt = randomUUID()
  await T('chargeBegin', { attemptId: crashAtt, cartId: crashCart.cartId, hash: crashCart.preparedHash })
  const dead = await T('charge', { attemptId: crashAtt, payments: [{ method: 'CASH', tendered: '1000.00' }] })
  await sleep(800); await kill(); await launch(); await login(B.users.cashier, PIN.cashier)
  await page.waitForSelector('#tillalert:not([hidden]) button:has-text("Registrar cobro")', { timeout: 8000 }).catch(() => {})
  const alertTxt = await page.evaluate(() => document.getElementById('tillalert').textContent)
  const n3 = await salesN()
  step('F1. the process dies just before the commit: after restart no sale exists and the UI asks for an explicit resolution of the interrupted charge', !dead.ok && n3 === 3 && /Cobro interrumpido/.test(alertTxt), `${dead.e?.slice(0, 60)} | sales=${n3} | ${alertTxt.slice(0, 80)}`)
  await shot('interrupted-alert')
  await page.click('#tillalert button:has-text("Registrar cobro")')
  await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 })
  await page.type('#chargebox input.cash', '1000', { delay: 60 }); await page.keyboard.press('Enter')
  const done3 = await until(async () => /Venta confirmada/.test(await box()) && box(), 10000, 50)
  const st3 = await T('chargeStatus', { attemptId: crashAtt })
  step('F2. "Registrar cobro" completes the SAME attempt exactly once (no automatic charge happened)', /LAB-C01-00000004/.test(done3) && st3.v?.attemptState === 'CONFIRMED' && (await salesN()) === 4, `${done3?.slice(0, 80)} ${st3.v?.attemptState}`)
  await page.click('#chargebox button:has-text("Nueva venta")')
  const postCart = (await prepCart([[{ code: SK3 }, 1]])).v
  await kill(); await launch({ env: { RUNLY_LR_FAULT: 'postcommit:abort' } }); await login(B.users.cashier, PIN.cashier)
  const postAtt = randomUUID()
  await T('chargeBegin', { attemptId: postAtt, cartId: postCart.cartId, hash: postCart.preparedHash })
  const dead2 = await T('charge', { attemptId: postAtt, payments: [{ method: 'CASH', tendered: '200.00' }] })
  await sleep(800); await kill(); await launch(); await login(B.users.cashier, PIN.cashier)
  const st4 = await T('chargeStatus', { attemptId: postAtt }), pend4 = (await T('attempts')).v?.attempts ?? []
  const rep4 = await T('charge', { attemptId: postAtt, payments: [{ method: 'CASH', tendered: '200.00' }] })
  step('F3. the process dies right after the commit: the sale survives, the attempt is CONFIRMED, nothing is pending, a retry only replays it', !dead2.ok && st4.v?.attemptState === 'CONFIRMED' && st4.v.folio === 'LAB-C01-00000005' && pend4.length === 0 && rep4.v?.replayed === true && (await salesN()) === 5, `${st4.v?.attemptState} ${st4.v?.folio} pending=${pend4.length}`)

  // ---- 9. Cash movements, roles ----
  await tap(page, '#tillMove'); await page.fill('#tillform input[aria-label="Importe"]', '100.00'); await page.fill('#tillform input[aria-label="Motivo"]', 'Cambio adicional'); await page.keyboard.press('Enter')
  const mvIn = await until(async () => (await T('movements')).v?.movements?.find((m) => m.kind === 'IN'))
  const outNoSup = await T('movement', { opId: randomUUID(), kind: 'OUT', amount: '50.00', reason: 'Pago proveedor' })
  const outSelf = await T('movement', { opId: randomUUID(), kind: 'OUT', amount: '50.00', reason: 'Pago proveedor', approver: { userId: B.users.cashier, pin: PIN.cashier } })
  const outBad = await T('movement', { opId: randomUUID(), kind: 'OUT', amount: '50.00', reason: 'Pago proveedor', approver: { userId: B.users.supervisor, pin: '111111' } })
  const outOp = randomUUID(); const outOk = await T('movement', { opId: outOp, kind: 'OUT', amount: '50.00', reason: 'Pago proveedor', approver: { userId: B.users.supervisor, pin: PIN.supervisor } })
  const outRe = await T('movement', { opId: outOp, kind: 'OUT', amount: '50.00', reason: 'Pago proveedor', approver: { userId: B.users.supervisor, pin: PIN.supervisor } })
  const tooBig = await T('movement', { opId: randomUUID(), kind: 'OUT', amount: '999999.00', reason: 'x', approver: { userId: B.users.supervisor, pin: PIN.supervisor } })
  const noReason = await T('movement', { opId: randomUUID(), kind: 'IN', amount: '5.00', reason: '' })
  step('M1. cash in from the UI with a reason; a withdrawal needs a supervisor other than the cashier with a correct PIN; a retry with the same op id is not counted twice; no withdrawal above the expected cash; no movement without reason', mvIn?.amount === '100.00' && !outNoSup.ok && !outSelf.ok && !outBad.ok && outOk.ok && (await T('movements')).v.movements.filter((m) => m.kind === 'OUT').length === 1 && !tooBig.ok && !noReason.ok, [why(outNoSup), why(outSelf), why(outBad), why(outRe), why(tooBig), why(noReason)].join(' | '))
  await page.keyboard.press('F3'); await page.waitForSelector('#lock input[aria-label="PIN"]', { timeout: 6000 })
  await login(B.users.plain, PIN.plain)
  const plainMv = await T('movement', { opId: randomUUID(), kind: 'IN', amount: '5.00', reason: 'x' }), plainCount = await T('count', { counted: '1.00' })
  const plainSale = (await prepCart([[{ code: SK3 }, 1]])).v, plainCharge = await chargeDirect(plainSale, '100.00')
  step('M2. F3 locks the terminal; an operator with only pos.caja.operate can sell into the open till but cannot move cash or count/close it', plainCharge.ok && !plainMv.ok && !plainCount.ok, `${why(plainMv)} | ${why(plainCount)} | sale ${plainCharge.ok}`)
  await login(B.users.cashier, PIN.cashier)

  // ---- 10. Stock: the quota is consumed by sales, not by carts ----
  const itemX = (await inv('local_catalog_search', { query: (await B.db.catalogProduct.findUnique({ where: { id: X } })).sku, limit: 2 })).v.items[0]
  const sx = (await prepCart([[{ itemId: itemX.id }, 5]])).v, sxr = await chargeDirect(sx, '100000.00')
  const qv = (await cartCmd('quotas')).v.quotas.find((q) => q.itemId === itemX.id)
  const more = await cartCmd('add', { cartId: (await cartCmd('create')).v.cartId, itemId: itemX.id, qty: 1 })
  step('K1. selling the last 5 quota units turns reservations into local consumption (soldLocal 5, reserved 0, available 0); the next unit is refused', sxr.ok && qv.soldLocal === 5 && qv.reserved === 0 && qv.available === 0 && /QUOTA_EXCEEDED/.test(more.e ?? ''), JSON.stringify(qv))
  await page.evaluate(() => window.runlyPos.clear())

  // ---- 11. Restart keeps session, sales, consumption ----
  const before = (await T('current')).v
  await kill(); await launch(); await login(B.users.cashier, PIN.cashier)
  const after = (await T('current')).v, qAfter = (await cartCmd('quotas')).v.quotas.find((q) => q.itemId === itemX.id), sv = await inv('storage_verify')
  step('R1. after a restart the till is still OPEN with the same sales, expected cash and consumption; storage verifies', after.state === 'OPEN' && after.sessionId === before.sessionId && after.salesCount === before.salesCount && after.summary.expected === before.summary.expected && qAfter.soldLocal === 5 && sv.v?.ok === true, `${after.salesCount} sales, expected ${after.summary?.expected}`)

  // ---- 12. Release measurement (offline only, own lab identifier, copy of the provisioned data) ----
  if (WITH_RELEASE && existsSync(RELEASE_EXE)) {
    await kill()
    REL.prepare(DATA)
    try {
      out.metrics.releaseColdStartMs = await launch({ exe: RELEASE_EXE, env: REL.env })
      const tl = Date.now(); await inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier }); out.metrics.releaseLoginMs = Date.now() - tl; await page.evaluate(() => window.runly.refresh()); await sleep(300)
      const dbKiB = () => Math.round(['store.db', 'store.db-wal'].map((f) => join(RELEASE_DIR, f)).filter(existsSync).reduce((a, f) => a + statSync(f).size, 0) / 1024)
      const kib0 = dbKiB()
      const ui = [], ipc = [], n = Number(process.env.LAB_PERF_SALES ?? 30)
      for (let i = 0; i < n; i++) { await page.evaluate(() => window.runlyPos.clear()); await scan(SK3); const t = Date.now(); await page.keyboard.press('F8'); await chargeBoxOrEvidence('release'); await page.click('#chargebox button:has-text("Exacto")'); await page.focus('#chargebox input.cash'); await page.keyboard.press('Enter'); await until(async () => /Venta confirmada/.test(await box()), 10000, 10); ui.push(Date.now() - t); await page.click('#chargebox button:has-text("Nueva venta")') }
      for (let i = 0; i < n; i++) { const c = (await prepCart([[{ code: SK4 }, 1]])).v; ipc.push(await page.evaluate(async ([cart]) => { const a = crypto.randomUUID(); await window.runlyTill.till('chargeBegin', { attemptId: a, cartId: cart.cartId, hash: cart.preparedHash }); const t = performance.now(); await window.runlyTill.till('charge', { attemptId: a, payments: [{ method: 'CASH', tendered: '1000.00' }] }); return performance.now() - t }, [c])) }
      out.metrics.releaseSalesListMs = await page.evaluate(async () => { const t = performance.now(); await window.runlyTill.till('sales', { limit: 50 }); return Number((performance.now() - t).toFixed(1)) })
      out.metrics.releaseJournalHistoryMs = await page.evaluate(async () => { const t = performance.now(); await window.runly.invoke('local_history', { limit: 100 }); return Number((performance.now() - t).toFixed(1)) })
      const expNow = (await T('current')).v.summary.expected
      out.metrics.releaseCountMs = await page.evaluate(async (c) => { const t = performance.now(); await window.runlyTill.till('count', { counted: c }); return Number((performance.now() - t).toFixed(1)) }, expNow); await T('resume')
      Object.assign(out.metrics, { releaseStoreKiBBefore: kib0, releaseStoreKiBAfter: dbKiB(), releaseStoreKiBPerSale: Number(((dbKiB() - kib0) / (2 * n)).toFixed(1)) })
      const mem = (() => { try { return Number(execFileSync('powershell', ['-NoProfile', '-Command', '(Get-Process runly_local_runtime | Measure-Object WorkingSet64 -Sum).Sum / 1MB'], { encoding: 'utf8' }).trim()).toFixed(0) } catch { return null } })()
      Object.assign(out.metrics, { products: Number(process.env.LAB_PRODUCTS ?? 1000), releaseSales: n, releaseF8ToConfirmedUiMsMedian: med(ui), releaseF8ToConfirmedUiMsP95: p95(ui), releaseF8ToConfirmedUiMsMax: Math.max(...ui), releaseChargeIpcMsMedian: Number(med(ipc).toFixed(1)), releaseChargeIpcMsP95: Number(p95(ipc).toFixed(1)), releaseChargeIpcMsMax: Number(Math.max(...ipc).toFixed(1)), releaseMemoryMb: mem })
      step('P1. release build, offline: F8 to confirmed sale through the UI under 300 ms median; confirm IPC under 50 ms median', med(ui) < 300 && med(ipc) < 50, `ui med ${med(ui)} p95 ${p95(ui)} ms | ipc med ${med(ipc).toFixed(1)} ms`)
      await kill()
      // The release copy is now the newest state of this device: bring it back so folios never fork.
      rmSync(DATA, { recursive: true, force: true }); cpSync(RELEASE_DIR, DATA, { recursive: true })
    } finally { await kill().catch(() => {}); REL.cleanup() }
    await launch(); await login(B.users.cashier, PIN.cashier)
  } else console.log('SKIP P1. release binary not built (see header)')

  const menuLocal = (await inv('local_catalog_search', { query: 'Chilaquiles', limit: 5 })).v?.items ?? [], kgLocal = (await inv('local_catalog_search', { query: KGP.sku, limit: 5 })).v?.items ?? []
  step('N1b. a catalog with three products without SKU syncs (A-1): they are searchable, with no SKU and no invented code; the weighed product keeps unit KG', menuLocal.some((i) => i.id === MENU[0] && i.sku === null) && kgLocal.some((i) => i.id === KGP.id && i.quantityUnit === 'KG'), JSON.stringify([menuLocal.map((i) => [i.name, i.sku]), kgLocal.map((i) => i.quantityUnit)]))
  // ---- 12b. rc.4 acceptance (after the count-dependent steps; Y1 then proves these sales consolidate centrally): scan/charge race family, weight, cancel and recover, products without SKU ----
  const cur = () => page.evaluate(() => { const c = window.runlyPos.current; return { id: c?.cartId, state: c?.state, lines: (c?.lines ?? []).map((l) => ({ item: l.itemId, sku: l.sku ?? null, qty: String(l.qtyText ?? l.qty), total: l.totalAmount, tax: l.taxAmount })), total: c?.totals?.totalAmount, tax: c?.totals?.taxAmount } })
  const sumOf = (ls, k) => ls.reduce((a, l) => a + cents(l[k] ?? '0'), 0n)
  const drafts = async () => ((await cartCmd('list', { states: ['DRAFT'] })).v?.carts ?? []).length
  const confirmExact = async () => { await page.click('#chargebox button:has-text("Exacto")'); await page.focus('#chargebox input.cash'); await page.keyboard.press('Enter'); return until(async () => /Venta confirmada/.test(await box()) && box(), 10000, 50) }
  const lastReceipt = async () => { const s0 = (await T('sales', { limit: 1 })).v.sales[0]; return (await T('sale', { saleId: s0.saleId })).v.receipt }
  // C7b: a slow computer finishes one add while the same code is already typed again and waiting for its Enter: both count.
  await page.evaluate(() => window.runlyPos.clear()); await page.focus('#scan')
  await page.evaluate(async (code) => {
    const f = document.getElementById('scan'), enter = () => f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    for (let i = 0; i < 3; i++) { f.value = code; enter(); f.value = code; await window.runlyScan.engine.idle(); enter(); await window.runlyScan.engine.idle() }
  }, SK3)
  const c7b = await cur()
  step('C7b. the same product read again while the previous add is still finishing is never lost (6 reads, 6 pieces)', c7b.lines.length === 1 && Number(c7b.lines[0].qty) === 6, JSON.stringify(c7b.lines))
  // C7: consecutive and repeated reads with no pause aggregate on the same lines of the same sale.
  await page.evaluate(() => window.runlyPos.clear()); await page.focus('#scan'); await page.fill('#scan', '')
  for (const code of [SK3, SK3, SK3, SK3, SK4, SK4]) { await page.keyboard.type(code, { delay: 0 }); await page.keyboard.press('Enter') }
  await page.keyboard.press('F8')
  await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 }).catch(() => null); await sleep(300)
  const c7 = await cur(), q7 = Object.fromEntries(c7.lines.map((l) => [l.sku, l.qty]))
  step('C7. six reads with repeated codes and F8 with no pause: one prepared sale, SK3 x4 and SK4 x2, total = sum of lines', c7.state === 'READY_FOR_PAYMENT' && Number(q7[SK3]) === 4 && Number(q7[SK4]) === 2 && c7.lines.length === 2 && sumOf(c7.lines, 'total') === cents(c7.total), JSON.stringify(c7))
  // C10 (cancel and recover): Escape cancels the charge, the SAME cart is editable again, a new read joins it, and the
  // confirmed sale matches what was on screen line by line (quantities, taxes, total).
  await page.keyboard.press('Escape')
  const back = await until(async () => { const c = await cur(); return c.state === 'DRAFT' && c }, 6000)
  await scan(SK5)
  const c10 = await cur()
  await page.keyboard.press('F8'); await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 })
  const shown = await cur(), done10 = await confirmExact(), r10 = await lastReceipt()
  const recv = Object.fromEntries(r10.lines.map((l) => [l.snapshot.itemId ?? l.snapshot.sku, l.quantity]))
  const same = shown.lines.every((l) => Number(recv[l.item] ?? recv[l.sku]) === Number(l.qty)) && r10.lines.length === shown.lines.length
  step('C10. Esc cancels the charge and the same cart returns to editing; a new read joins it; the confirmed sale has exactly the lines, quantities, taxes and total that were on screen',
    Boolean(back) && back.id === c7.id && c10.id === c7.id && c10.lines.length === 3 && Boolean(done10) && same && r10.totals.totalAmount === shown.total && sumOf(r10.lines, 'totalAmount') === cents(r10.totals.totalAmount) && sumOf(r10.lines, 'taxAmount') === cents(r10.totals.taxAmount ?? '0'),
    JSON.stringify({ back: back?.id === c7.id, shown: shown.total, receipt: r10.totals, lines: r10.lines.length }))
  await page.click('#chargebox button:has-text("Nueva venta")')
  // C8: a read that arrives while the sale is being prepared or charged is refused in sight, never put in a new sale.
  await page.evaluate(() => window.runlyPos.clear()); await scan(SK3)
  const d0 = await drafts() /* includes this cart until it is prepared */, b0 = await page.evaluate(() => window.runlyScan.engine.stats().blocked)
  const c8 = await page.evaluate(async (code) => {
    const fire = (key) => document.getElementById('scan').dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true }))
    fire('F8')
    for (let i = 0; i < 2000 && !(window.runlyPos.preparing || window.runlyTill.busy()); i++) await new Promise((r) => setTimeout(r, 0))
    const during = window.runlyPos.preparing ? 'preparing' : window.runlyTill.busy() ? 'charging' : 'none'
    document.getElementById('scan').focus(); for (const ch of code) fire(ch); fire('Enter')
    await new Promise((r) => setTimeout(r, 1200))
    return { during, blocked: window.runlyScan.engine.stats().blocked, field: document.getElementById('scan').value, msg: document.getElementById('posmsg').textContent }
  }, SK4)
  const after8 = await cur()
  step('C8. a read arriving during preparation/charge is refused with a visible message to scan it again; the prepared sale keeps its single line and no other sale receives it',
    c8.during !== 'none' && c8.blocked === b0 + 1 && /rechazada.*vuelve a escanearla/i.test(c8.msg) && after8.state === 'READY_FOR_PAYMENT' && after8.lines.length === 1 && after8.lines[0].sku === SK3 && (await drafts()) === d0 - 1, JSON.stringify({ ...c8, b0, lines: after8.lines.map((l) => l.sku), drafts: [d0, await drafts()] }))
  await page.keyboard.press('Escape'); await until(async () => (await cur()).state === 'DRAFT', 6000); await cartCmd('cancel', { cartId: after8.id }); await page.evaluate(() => window.runlyPos.clear())
  // C9: weight. F8 right after reading a weighed product never prepares a sale without its weight; with the weight it does.
  await scan(KGP.sku); await page.keyboard.press('F8'); await sleep(600)
  const c9a = await cur(), capOpen = await page.locator('[data-scan-sensitive] input[aria-label^="Cantidad de"]').isVisible().catch(() => false)
  if (capOpen) { await page.fill('[data-scan-sensitive] input[aria-label^="Cantidad de"]', '0.845'); await page.press('[data-scan-sensitive] input[aria-label^="Cantidad de"]', 'Enter') }
  await until(async () => (await cur()).lines.length === 1, 5000)
  await page.keyboard.press('F8'); await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 }).catch(() => null)
  const c9 = await cur(), done9 = await confirmExact(), r9 = await lastReceipt()
  step('C9. weight: F8 right after reading a weighed product waits for its weight (no sale prepared without it); 0.845 kg x 89.90 charges 75.97, receipt = screen',
    capOpen && c9a.state !== 'READY_FOR_PAYMENT' && c9.lines.length === 1 && c9.lines[0].qty.startsWith('0.845') && c9.total === '75.97' && Boolean(done9) && r9.totals.totalAmount === '75.97', JSON.stringify({ capOpen, before: c9a.state ?? null, line: c9.lines[0], total: c9.total, receipt: r9.totals.totalAmount }))
  await page.click('#chargebox button:has-text("Nueva venta")')
  // A-1 on the register: a menu without SKU sold by tile (the same call the tile makes), charged and kept on the receipt.
  await page.evaluate(() => window.runlyPos.clear())
  for (const id of [MENU[0], MENU[1], MENU[1], MENU[2]]) { const it = (await inv('local_catalog_search', { query: id === MENU[0] ? 'Chilaquiles' : id === MENU[1] ? 'Molletes' : 'Enfrijoladas', limit: 5 })).v.items.find((i) => i.id === id); await page.evaluate((x) => window.runlyPos.pick(x), it); await sleep(250) }
  const cm = await cur()
  await page.keyboard.press('F8'); await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 }).catch(() => null)
  const doneM = await confirmExact(), rm = await lastReceipt()
  step('A1. three products without SKU sell on the register: three lines (Molletes x2), no line borrows another product, receipt total 430.00 with no SKU printed',
    cm.lines.length === 3 && cm.lines.every((l) => l.sku === null) && Number(cm.lines.find((l) => l.item === MENU[1])?.qty) === 2 && Boolean(doneM) && rm.totals.totalAmount === '430.00' && rm.lines.every((l) => !l.snapshot.sku), JSON.stringify({ lines: cm.lines.map((l) => [l.item.slice(-4), l.qty]), total: rm.totals.totalAmount }))
  await page.click('#chargebox button:has-text("Nueva venta")')

  // ---- 13. Count and close through the UI (shortage of 10.00 needs a reason, no supervisor below 50.00) ----
  const exp = (await T('current')).v.summary.expected
  const counted = fmt(cents(exp) - 1000n)
  await page.keyboard.press('F7'); await answer(counted)
  await page.waitForSelector('#tillform button:has-text("Cerrar caja")', { timeout: 6000 })
  const countTxt = await page.evaluate(() => document.getElementById('tillform').textContent)
  const busyCharge = await chargeDirect((await prepCart([[{ code: SK3 }, 1]])).v, '100.00')
  await shot('count')
  await page.fill('#tillform input[aria-label="Motivo de la diferencia"]', 'Faltante en arqueo de laboratorio'); await page.click('#tillform button:has-text("Cerrar caja")')
  const closed = await until(async () => (await T('current')).v?.state === 'NONE')
  const inc = (await T('incidents')).v.incidents
  const cutTxt = await page.evaluate(() => document.getElementById('tillout').textContent)
  step('X1. F7 counts: expected vs counted with a -10.00 difference; while counting no sale is accepted; closing asks for the reason and records a CASH_SHORTAGE incident', /Falta\$10\.00/.test(countTxt) && !busyCharge.ok && closed && inc.some((i) => i.kind === 'CASH_SHORTAGE' && i.detail.difference === '-10.00') && /Diferencia\s+-10\.00/i.test(cutTxt), `${countTxt.slice(0, 90)} | ${why(busyCharge)} | ${cutTxt.slice(0, 120)}`)
  await shot('closed')
  const reclose = await T('close', { opId: randomUUID(), reason: 'x' }), afterClose = await chargeDirect((await prepCart([[{ code: SK3 }, 1]])).v, '100.00')
  const hist2 = (await T('sessions')).v.sessions
  step('X2. after closing: a second close and any sale are refused; the closed session stays in the local history with its cut', !reclose.ok && !afterClose.ok && /NO_OPEN_SESSION/.test(why(afterClose)) && hist2.some((s) => s.state === 'CLOSED'), `${why(reclose)} | ${why(afterClose)}`)
  await page.evaluate(() => window.runlyPos.clear())

  // ---- 14. Reconnect: since F02-E the till's commercial operations are delivered and consolidated (verified acks) ----
  B.faults.offline = false
  const sy = await sync(); const h3 = (await inv('local_history', { limit: 500 })).v.items.filter((h) => h.type.startsWith('commerce.'))
  const srvReceipts = await B.db.posReceipt.count({ where: { companyId: B.company.id } }), srvT1Sessions = await B.db.posSession.count({ where: { companyId: B.company.id, terminalId: T1 } })
  // F02-E changed this assertion (was: nothing pushed, all PENDING). Now every local sale has one central receipt and the closed till one session.
  const localSales = await salesN(), stuck = h3.filter((h) => !['ACKNOWLEDGED', 'COMMITTED'].includes(h.state))
  const why14 = (await B.db.posCommerceInbox.groupBy({ by: ['state', 'reasonCode', 'opType'], where: { companyId: B.company.id, state: { not: 'APPLIED' } }, _count: { _all: true } })).map((g) => `${g.opType}:${g.state}:${g.reasonCode}x${g._count._all}`)
  step('Y1. reconnecting consolidates the till (F02-E): every commerce op acknowledged; one central receipt per local sale and the closed session of terminal 1 on the server', sy.ok && h3.length > 0 && stuck.length === 0 && srvReceipts === localSales && srvT1Sessions === 1, `server ${why14.join(' ')} | ${h3.length} commerce ops, ${stuck.length} not acknowledged, receipts=${srvReceipts}/${localSales}, T1 sessions=${srvT1Sessions}`)

  // ---- 15. Expiry: closing what is open stays possible, selling does not ----
  const open2 = await T('open', { opId: randomUUID(), opening: '200.00' })
  await kill(); B.faults.offline = true; await launch({ offsetMs: 40 * DAY }); await login(B.users.cashier, PIN.cashier)
  const expBegin = await T('chargeBegin', { attemptId: randomUUID(), cartId: randomUUID(), hash: '0'.repeat(64) })
  const expMv = await T('movement', { opId: randomUUID(), kind: 'IN', amount: '1.00', reason: 'x' })
  const expCount = await T('count', { counted: '200.00' }), expClose = await T('close', { opId: randomUUID() })
  step('E1. with the authorization expired (simulated +40 days): no sale and no movement, but the open till can still be counted and closed', !expBegin.ok && !expMv.ok && expCount.ok && expClose.ok && expClose.v.state === 'CLOSED', `${why(expBegin)} | ${why(expMv)} | count ${why(expCount)} | close ${why(expClose)} | reopen ${why(open2)}`)

  // ---- 16. Revocation keeps every commercial record ----
  B.clock.offset = 40 * DAY; B.faults.offline = false
  await inv('identity_renew', { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass' }); await login(B.users.cashier, PIN.cashier)
  const op3 = await T('open', { opId: randomUUID(), opening: '0.00' })
  const devId = (await inv('identity_status')).v.deviceId
  await B.service.revoke({ companyId: B.company.id, actorId: B.users.admin, deviceId: devId, reason: 'lab' })
  const rv = await sync(); const denied = await T('current')
  await kill()
  const files = ['store.db', 'store.db-wal'].map((f) => join(DATA, f)).filter(existsSync)
  step('V1. revoked: the device stops selling at once, and the store with every sale and session stays on disk for supervised reconciliation', op3.ok && rv.v?.summary?.revoked === true && !denied.ok && files.length >= 1 && statSync(files[0]).size > 0, `revoked=${rv.v?.summary?.revoked} ${why(denied)} open3 ${why(op3)} files ${files.length}`)

  // ---- 17. Data at rest ----
  const raw = files.map((f) => readFileSync(f).toString('latin1'))
  step('G1. receipts, payments and cash bodies are sealed: no tendered amounts, cashier names or receipt notice in store.db / WAL', !raw.some((t) => t.includes('"tendered"') || t.includes('No es un CFDI') || t.includes('"openingAmount"') || t.includes('"cashier"')))
  console.log(JSON.stringify(out.metrics))
  console.log(`screenshots: ${SHOTS}`)
  console.log(failed ? 'TILL LAB FAILED' : 'TILL LAB OK')
} catch (e) { failed = true; console.error('LAB ERROR', e) }
finally { await kill().catch(() => {}); await B.stop(); rmSync(DATA, { recursive: true, force: true }); if (WITH_RELEASE) REL.cleanup(); process.exitCode = failed ? 1 : 0 }
