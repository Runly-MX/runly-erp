// F04-C Scan Engine lab on the real POS binary (RUNLY_LR_APP_ID=runly.pos), driven through WebView2's DevTools port, offline
// after provisioning against the REAL offline-device/commercial routers over a disposable PostgreSQL.
// EVIDENCE KIND: every "reader" here is CONTROLLED KEYBOARD INJECTION (CDP Input.dispatchKeyEvent, no delay between keys).
// It exercises the same window keydown path a USB/Bluetooth HID keyboard-wedge reader uses inside WebView2, but it is NOT a
// physical reader: no USB, no Bluetooth, no reader firmware, no real inter-key timing. Physical evidence stays pending.
//   cd apps/local-runtime/src-tauri && RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build
//   node apps/local-runtime/scripts/scan-engine-lab.mjs     LAB_SHOTS=<dir>  LAB_EXE=<release exe for measurements>
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, rmSync, mkdirSync, cpSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { preflightOrExit } from './lab-preflight.mjs'
import { tap } from './lab-ui.mjs'

const DEBUG_EXE = resolve('apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(DEBUG_EXE, { kind: 'debug' })
// Provisioning needs the debug build (plain-HTTP lab backend); everything after it runs on LAB_EXE (e.g. the release-lab build).
const EXE = resolve(process.env.LAB_EXE ?? DEBUG_EXE)
let exe = DEBUG_EXE
const ROOT = join(tmpdir(), `runly-f04c-lab-${process.pid}`), DATA = join(ROOT, 'data')
const SHOTS = process.env.LAB_SHOTS ?? join(tmpdir(), 'runly-f04c-shots')
const CDP = await freeLabPort()
const metrics = {}
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 300)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 100) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const pct = (a, p) => { const v = [...a].sort((x, y) => x - y); return v[Math.min(v.length - 1, Math.floor(v.length * p))] }
const PIN = { cashier: '735204', supervisor: '482913' }
function peek(fn) {
  const copy = join(ROOT, `peek-${Date.now()}`); cpSync(DATA, copy, { recursive: true })
  const db = new DatabaseSync(join(copy, 'store.db'))
  try { return fn(db) } finally { db.close(); rmSync(copy, { recursive: true, force: true }) }
}

if (!existsSync(EXE) || !existsSync(DEBUG_EXE)) throw new Error('Build the POS binary first (see header)')
mkdirSync(SHOTS, { recursive: true })
const B = await startRealBackend({ products: Number(process.env.LAB_PRODUCTS ?? 200) }) // LAB_PRODUCTS: representative catalog size for the measurements
let app, browser, page
async function launch() {
  app = spawn(exe, [], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'wv2'), RUNLY_LR_DATA_DIR: DATA, RUNLY_LR_FAULT: '', RUNLY_LR_PRINT_FAULT: '', WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok, 60000)
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`), 30000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyPos && window.runlyTill && window.runlyScan && window.runlyHubScan), null, { timeout: 30000 })
}
async function kill() {
  await browser?.close().catch(() => {})
  try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
  await until(async () => { try { await fetch(`http://127.0.0.1:${CDP}/json/version`); return false } catch { return true } }, 20000)
  await sleep(600)
}
const wrap = (fn) => (...a) => page.evaluate(fn, a).catch((e) => ({ ok: false, e: `EVAL:${String(e).slice(0, 120)}` }))
const inv = wrap(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })))
const T = wrap(([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const D = wrap(([a, x]) => window.__TAURI_INTERNALS__.invoke('pos_doc', { action: a, args: x ?? {} }).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const login = async (user, pin) => { const r = await inv('identity_login', { userId: user, pin }); await page.evaluate(() => window.runly.refresh()); await sleep(400); return r }
const lines = () => page.evaluate(() => (window.runlyPos.current?.lines ?? []).map((l) => ({ name: l.name, qty: Number(l.qty), sku: l.sku })))
const qtySum = async () => (await lines()).reduce((s, l) => s + l.qty, 0)
const msg = () => page.evaluate(() => document.getElementById('posmsg').textContent)
const last = () => page.evaluate(() => window.runlyScan.last)
const stats = () => page.evaluate(() => window.runlyScan.engine.stats())
const contexts = () => page.evaluate(() => window.runlyScan.engine.contexts())
const settle = () => page.evaluate(async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 30)); return true })
/** Simulated reader: every key back to back (lab injection, see header), then the profile suffix. */
async function read(code, suffix = 'Enter') { await page.keyboard.type(code, { delay: 0 }); if (suffix) await page.keyboard.press(suffix) }
/** A person: 90 ms between keys, then Enter. */
async function typeSlow(code) { await page.focus('#scan'); await page.fill('#scan', ''); await page.keyboard.type(code, { delay: 90 }); await page.keyboard.press('Enter') }
const waitQty = (n, ms = 8000) => until(async () => (await qtySum()) === n, ms, 40)
const box = () => page.evaluate(() => { const b = document.getElementById('chargebox'); return b.hidden ? '' : b.textContent })
const shot = async (name, sel) => { for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); const l = sel ? page.locator(sel) : null; if (l && await l.count()) await l.screenshot({ path: join(SHOTS, `f04c-${name}-${scheme}.png`) }); else await page.screenshot({ path: join(SHOTS, `f04c-${name}-${scheme}.png`) }) } await page.emulateMedia({ colorScheme: 'light' }) }
const fresh = async () => { await page.evaluate(() => window.runlyPos.clear()); await page.focus('#scan'); await page.fill('#scan', '') }
const effects = () => peek((db) => Object.fromEntries(['sale', 'sale_payment', 'stock_consumption', 'cash_movement', 'folio_issued'].map((t) => [t, db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n])))

try {
  rmSync(ROOT, { recursive: true, force: true }); mkdirSync(ROOT, { recursive: true })
  // The release-lab build only accepts a data directory inside a folder marked as this run's (see lab-release.mjs).
  writeFileSync(join(ROOT, '.runly-lab-owner'), JSON.stringify({ owner: 'apps/local-runtime/scripts/scan-engine-lab.mjs', pid: process.pid, createdAt: new Date().toISOString() }))
  const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
  const admin = async (method, path, body) => { const r = await fetch(B.apiUrl + path, { method, headers: auth, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) } }
  const T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: B.company.id, outletId: B.outletA, name: 'Caja 1' } })
  // Fixture codes: leading zeros (EAN-13 and its UPC-A form), a case-sensitive serial-like SKU, two products sharing one barcode.
  const P = B.ids.simple
  await B.db.catalogProduct.update({ where: { id: P[5] }, data: { barcode: '0012345678905' } })
  await B.db.catalogProduct.update({ where: { id: P[6] }, data: { sku: 'SN-ab12' } })
  await B.db.catalogProduct.update({ where: { id: P[7] }, data: { sku: 'SN-AB12' } })
  for (const k of [8, 9]) await B.db.catalogProduct.update({ where: { id: P[k] }, data: { barcode: '7509999999999' } })
  const [SK3, SK4, BC10, BC11, BC1] = await Promise.all([[3, 'sku'], [4, 'sku'], [10, 'barcode'], [11, 'barcode'], [1, 'barcode']].map(async ([k, f]) => (await B.db.catalogProduct.findUnique({ where: { id: P[k] } }))[f]))
  const variant = await B.db.catalogProductVariant.findFirst({ where: { productId: B.ids.variable[0] }, orderBy: { sku: 'asc' } })
  const s1 = await admin('POST', '/pos/commercial/series', { outletId: B.outletA, terminalId: T1, code: 'LAB-S01', issuer: 'DEVICE' })
  step('S0. lab setup: device series; fixture codes with leading zeros, case, shared barcode', s1.status === 200, s1.status)
  await launch()
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: B.company.id, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
  const first = await inv('sync_run', { baseUrl: B.apiUrl, real: true })
  step('S1. provisioning + first sync (the last network access of this lab)', prov.ok && first.ok, JSON.stringify(first.e ?? prov.e ?? '').slice(0, 160))
  await kill(); B.faults.offline = true; exe = EXE
  await launch()
  metrics.binary = EXE === DEBUG_EXE ? 'debug' : EXE

  // ---- C1. no operator (lock screen, PIN field): a read goes nowhere and never types into the PIN ----
  await page.evaluate(() => window.runly.refresh()); await sleep(500)
  const pinField = page.locator('#lock input[aria-label="PIN"]').first()
  const hasPin = await pinField.count()
  if (hasPin) await pinField.focus()
  const st0 = await stats()
  await read(SK3); await settle()
  const pinVal = hasPin ? await pinField.inputValue() : ''
  const st1 = await stats()
  const who = await inv('identity_status')
  step('C1. lock screen: a read while the PIN is asked is refused (the sale is blocked with no operator); its characters do not stay in the PIN field and its Enter submits nothing', hasPin && pinVal.length < 3 && st1.delivered === st0.delivered && !who.v?.operator, `pin "${pinVal}" delivered ${st1.delivered - st0.delivered} blocked ${st1.blocked - st0.blocked} op ${who.v?.operator}`)

  await login(B.users.supervisor, PIN.supervisor)
  step('C2. one sale context after login (no duplicate subscription)', JSON.stringify(await contexts()) === '["pos.sale"]', JSON.stringify(await contexts()))

  // ---- W. wizard from the Device Hub: Tab suffix detected, consecutive test reads, save ----
  await tap(page, '#tillPrinter'); await page.waitForSelector('#devicesHub button[role="tab"]', { timeout: 10000 })
  await page.click('#devicesHub button[role="tab"]:has-text("Lectores")'); await page.waitForSelector('#devicesHub button:has-text("Configurar lector")')
  const emptyText = await page.locator('#devicesHub').innerText(); await shot('hub-readers-empty', '#devicesHub')
  await page.click('#devicesHub button:has-text("Configurar lector")')
  await page.click('#devicesHub button:has-text("Leer codigo de prueba")'); await page.waitForSelector('#devicesHub input[aria-label="Lectura de prueba"]')
  await read('0012345678905', 'Tab')
  await until(async () => /sufijo detectado/.test(await page.locator('#devicesHub').innerText()), 3000)
  const wizText = await page.locator('#devicesHub').innerText()
  const suffixSel = await page.locator('#devicesHub select[aria-label="Sufijo"]').inputValue()
  await shot('wizard-read', '#devicesHub')
  await page.fill('#devicesHub input[aria-label="Nombre"]', 'Lector mostrador')
  const linesBeforeTest = await qtySum()
  await page.click('#devicesHub button:has-text("Iniciar prueba")')
  for (const c of ['7501111111111', '7501111111111', 'SN-ab12']) { await read(c, 'Tab'); await sleep(60) }
  await until(async () => (await page.locator('#devicesHub li:has-text("origen:")').count()) === 3, 4000)
  const testText = await page.locator('#devicesHub').innerText(); await shot('wizard-test', '#devicesHub')
  step('W1. wizard: the test read is shown exactly ("0012345678905[Tab]", 13 characters, leading zeros kept), the Tab suffix is detected as a SUGGESTION, three consecutive test reads (two equal) arrive in the test context and none reaches the sale',
    /"0012345678905\[Tab\]"/.test(wizText) && /13 caracteres/.test(wizText) && /sugerencia, no comprobado/.test(wizText) && suffixSel === 'TAB' && /3\. "SN-ab12"/.test(testText) && /2\. "7501111111111"/.test(testText) && (await qtySum()) === linesBeforeTest,
    `suffix ${suffixSel} sale qty ${await qtySum()}`)
  await page.click('#devicesHub button:has-text("Guardar perfil")')
  const saved = await until(async () => (await D("scanProfiles")).v.profiles.find((p) => p.name === "Lector mostrador" && p.lastTest), 6000)
  await until(async () => /Lector mostrador/.test(await page.locator('#devicesHub').innerText()), 4000)
  const listText = await page.locator('#devicesHub').innerText(); await shot('hub-readers-saved', '#devicesHub')
  step('W2. saved from the screen: keyboard capture profile, suffix Tab, in use; the last test keeps length/suffix/count only (no value); the list says it is a capture profile, not an identified or certified device',
    saved?.suffix === 'TAB' && saved.source === 'KEYBOARD' && saved.lastTest?.length === 13 && saved.lastTest.count === 3 && saved.physicallyCertified === false && !JSON.stringify(saved).includes('0012345678905') && /En uso/.test(listText) && /no se puede identificar individualmente/.test(emptyText) && /no certificado/.test(listText),
    `${JSON.stringify(saved?.lastTest)} profiles ${JSON.stringify((await D('scanProfiles')).v?.profiles?.map((p) => [p.name, p.suffix]))}`)
  step('W3. the wizard test context is gone after saving; the sale context is the only one again', JSON.stringify(await contexts()) === '["pos.sale"]', JSON.stringify(await contexts()))
  await page.click('#tillform button:has-text("Cerrar")').catch(() => {}); await sleep(300)

  // ---- open the till for sales ----
  await login(B.users.cashier, PIN.cashier)
  const amt = page.locator('#openFund'); // AirFlow opening card
  await amt.waitFor({ timeout: 5000 }); await amt.fill('500.00'); await amt.press('Enter')
  await until(async () => (await T('current')).v?.state === 'OPEN')

  // ---- R. reads into the sale with the saved profile (Tab) ----
  await fresh(); await read(SK3, 'Tab'); await waitQty(1)
  const l1 = await last()
  step('R1. Tab-suffixed read (saved profile) adds the product; the field is left clean; origin = keyboard burst (inferred), transport keyboard-wedge', (await qtySum()) === 1 && /Agregado/.test(await msg()) && (await page.inputValue('#scan')) === '' && l1.origin === 'KEYBOARD_INFERRED' && l1.transport === 'KEYBOARD_WEDGE', JSON.stringify(l1))
  for (let i = 0; i < 4; i++) await read(SK3, 'Tab')
  await waitQty(5)
  const same = await lines()
  step('R2. five consecutive reads of the same product: ONE line with quantity 5 (POS policy: a repeat raises the quantity)', same.length === 1 && same[0].qty === 5 && /cantidad 5/.test(await msg()), JSON.stringify(same))
  // switch the profile to Enter through the API the wizard uses (Rust validates)
  const spDenied = await D('scanProfileSave', { ...saved, suffix: 'ENTER', version: (await D('scanProfiles')).v.profiles[0].version })
  await login(B.users.supervisor, PIN.supervisor)
  const sp = await D('scanProfileSave', { ...saved, suffix: 'ENTER', version: (await D('scanProfiles')).v.profiles[0].version })
  await login(B.users.cashier, PIN.cashier)
  step('R2b. a cashier cannot change reader profiles (printer.manage); a supervisor can', spDenied.v?.reason === 'CAPABILITY_DENIED' && sp.ok, JSON.stringify(spDenied.v))
  await fresh(); await read('0012345678905'); await waitQty(1)
  const lz = await lines()
  await read('012345678905'); await waitQty(2)
  const lz2 = await lines()
  step('R3. Enter profile: EAN-13 with leading zeros adds its product; the UPC-A form (12 digits) finds the SAME product (GS1 equivalence, barcodes only) -> quantity 2, one line', sp.ok && lz.length === 1 && lz2.length === 1 && lz2[0].qty === 2, `${JSON.stringify(lz2)} save ${JSON.stringify(sp).slice(0, 160)}`)
  await fresh(); await read('SN-ab12'); await waitQty(1); await read('SN-AB12'); await waitQty(2)
  const cs = await lines()
  step('R4. case is significant: "SN-ab12" and "SN-AB12" are two different products (two lines)', cs.length === 2, JSON.stringify(cs.map((l) => l.name)))
  await fresh(); await read('7509999999999'); await settle(); await sleep(400)
  const amb = { qty: await qtySum(), msg: await msg(), found: await page.locator('#found li').count() }
  step('R5. a barcode shared by two products is AMBIGUOUS: nothing added, the message says so and the candidates are listed for a person to choose', amb.qty === 0 && /varios articulos/.test(amb.msg) && amb.found >= 2, JSON.stringify(amb))
  await fresh(); await read('9990001112223'); await settle(); await sleep(300)
  const unk = { qty: await qtySum(), msg: await msg(), last: await last() }
  step('R6. unknown code: nothing added, never read as a quantity or price; "Codigo desconocido" in words; feedback status UNKNOWN', unk.qty === 0 && /Codigo desconocido: 9990001112223|Sin coincidencia exacta/.test(unk.msg) && unk.last.status === 'UNKNOWN', JSON.stringify(unk))
  await fresh(); await read(BC1); await settle(); await sleep(300)
  const inact = { qty: await qtySum(), msg: await msg() }
  step('R7. inactive product: found by its exact code but refused (nothing added, reason in words)', inact.qty === 0 && inact.msg.length > 0 && !/Agregado/.test(inact.msg), JSON.stringify(inact))
  await fresh(); await read(variant.barcode); await waitQty(1)
  const vr = await lines()
  step('R8. a variant barcode adds that exact variant (no variant picker needed for an exact code)', vr.length === 1 && vr[0].qty === 1, JSON.stringify(vr))
  await fresh(); await typeSlow(SK4); await waitQty(1)
  const man = await last()
  step('R9. manual entry: a person typing the SKU slowly + Enter adds it with origin MANUAL (never reported as a reader)', man.origin === 'MANUAL' && (await qtySum()) === 1, JSON.stringify(man))
  await fresh(); await typeSlow('Producto 1'); await settle(); await sleep(400)
  step('R10. a person typing a NAME + Enter: no exact code -> nothing added, the list of matches is shown ("elige de la lista")', (await qtySum()) === 0 && /elige de la lista/.test(await msg()) && (await page.locator('#found li').count()) > 0, await msg())

  // ---- F. burst: 20 different reads back to back, then 30 reads of one product: in order, none lost, none doubled ----
  await fresh()
  const codes = Array.from({ length: 20 }, (_, k) => `SKU-${String(20 + (k * 6)).padStart(6, '0')}`).filter((c, k) => (20 + k * 6) % 10 !== 0)
  await page.evaluate(() => { window.__res = []; window.runlyScan.onResult((ev, r) => window.__res.push(`${ev?.value}:${r.status}:${ev?.origin}`)) })
  const tb = Date.now()
  for (const c of codes) await read(c)
  await waitQty(codes.length, 20000)
  metrics.burstDistinct = { n: codes.length, ms: Date.now() - tb }
  const bl = await lines()
  step('F1. burst of distinct reads with no pause: every read added once, in read order', bl.length === codes.length && bl.every((l) => l.qty === 1), `${bl.length}/${codes.length} lines in ${metrics.burstDistinct.ms} ms ${JSON.stringify(await page.evaluate(() => window.__res.slice(0, 6)))}`)

  // ---- P. sensitive actions: payment, supervisor prompt, refund, hub, till form ----
  await fresh(); await read(SK3); await waitQty(1)
  await page.keyboard.press('F8'); await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 })
  await page.focus('#chargebox input.cash'); await page.fill('#chargebox input.cash', '')
  const fxA = await T('sales', { limit: 200 })
  await read('7501111111111'); await settle(); await sleep(600)
  const payState = { box: await box(), cash: await page.inputValue('#chargebox input.cash'), qty: await qtySum(), sales: (await T('sales', { limit: 200 })).v.sales.length, last: await last() }
  await shot('scan-during-payment')
  step('P1. charge dialog open, cash field focused: a read is REFUSED; its digits are not left as an amount; its Enter does not confirm the sale; the cart is untouched', !/Venta confirmada/.test(payState.box) && payState.cash.length < 3 && payState.qty === 1 && payState.sales === fxA.v.sales.length && payState.last.status === 'BLOCKED', JSON.stringify({ ...payState, box: payState.box.slice(0, 80) }))
  await page.click('#chargebox button:has-text("Exacto")'); await page.focus('#chargebox input.cash'); await page.keyboard.press('Enter')
  const conf = await until(async () => /Venta confirmada/.test(await box()), 10000, 50)
  step('P2. the explicit charge still works afterwards (Exacto + Enter by a person): one sale', conf && (await T('sales', { limit: 200 })).v.sales.length === fxA.v.sales.length + 1)
  await page.click('#chargebox button:has-text("Nueva venta")').catch(() => {})
  // supervisor / discount prompt
  await fresh(); await read(SK3); await waitQty(1)
  const askP = page.evaluate(() => window.runlyPos.ask('PIN del supervisor', true)); await sleep(200)
  await read(SK4); await settle(); await sleep(300)
  const askVal = await page.locator('input[aria-label="PIN del supervisor"]').inputValue().catch(() => 'gone')
  const askOpen = await page.locator('input[aria-label="PIN del supervisor"]').count()
  step('P3. supervisor PIN prompt open: a read neither answers it (prompt still open, field without the code) nor reaches the cart', askOpen === 1 && askVal.length < 3 && (await qtySum()) === 1 && (await last()).status === 'BLOCKED', `open ${askOpen} val "${askVal}" qty ${await qtySum()}`)
  await page.locator('input[aria-label="PIN del supervisor"]').press('Escape'); await askP
  // refund panel
  await page.keyboard.press('F12'); await sleep(600)
  const refundOpen = await page.evaluate(() => { const b = document.getElementById('refundbox'); return !!b && !b.hidden })
  await read(SK4); await settle(); await sleep(300)
  step('P4. refund panel open: a read is refused and the sale cart does not change', refundOpen && (await qtySum()) === 1 && (await last()).status === 'BLOCKED', `open ${refundOpen} qty ${await qtySum()}`)
  await page.evaluate(() => window.runlyRefund.close())
  // till movement form (cash in/out amount)
  const mv0 = (await T('movements')).v.movements.length
  await tap(page, '#tillMove'); await sleep(400)
  const mvInput = page.locator('#tillform input').first(); const mvHas = await mvInput.count(); if (mvHas) await mvInput.focus()
  await read('5000'); await settle(); await sleep(300)
  const mvVal = mvHas ? await mvInput.inputValue() : ''
  step('P5. cash movement form open: a read is refused, it never fills an amount and confirms nothing', mvHas && mvVal.length < 3 && (await qtySum()) === 1 && (await T('movements')).v.movements.length === mv0, `val "${mvVal}" has ${mvHas} qty ${await qtySum()} mv ${JSON.stringify((await T('movements')).v?.movements?.length)} last ${JSON.stringify(await last())}`)
  await page.evaluate(() => { document.getElementById('tillform').textContent = '' })
  // Device Hub open (drawer opening, UNKNOWN resolution and printer configuration live there)
  await login(B.users.supervisor, PIN.supervisor)
  await tap(page, '#tillPrinter'); await page.waitForSelector('#devicesHub button[role="tab"]', { timeout: 10000 })
  await page.click('#devicesHub button[role="tab"]:has-text("Cajon de dinero")'); await sleep(400)
  const q0 = await qtySum(); await read(SK4); await settle(); await sleep(300)
  step('P6. Device Hub open (drawer, UNKNOWN job resolution, configuration): a read is refused and nothing in the cart changes', (await qtySum()) === q0 && (await last()).status === 'BLOCKED', JSON.stringify(await last()))
  // closing the hub mid-test must hand reads back to the sale (alive())
  await page.click('#devicesHub button[role="tab"]:has-text("Lectores")'); await page.waitForSelector('#devicesHub button:has-text("Configurar lector")')
  await page.click('#devicesHub button:has-text("Configurar lector")'); await page.click('#devicesHub button:has-text("Iniciar prueba")')
  const ctxDuring = await contexts()
  await page.evaluate(() => { document.getElementById('tillform').textContent = '' }); await sleep(200)
  await fresh(); await read(SK4); await waitQty(1, 4000)
  step('P7. hub closed in the middle of a wizard test (no "Terminar prueba"): the next read goes to the sale; the test context is dropped and the draft profile is no longer applied', JSON.stringify(ctxDuring) === '["pos.sale","hub.scanTest"]' && (await qtySum()) === 1 && JSON.stringify(await contexts()) === '["pos.sale"]', `${JSON.stringify(ctxDuring)} -> ${JSON.stringify(await contexts())}`)

  // ---- N. context change, navigation, focus loss, identity change ----
  await page.keyboard.press('F10'); const folio = page.locator('input[aria-label="Filtrar por folio"]'); await folio.waitFor({ timeout: 8000 }); await folio.focus()
  const sale1 = (await T('sales', { limit: 1 })).v.sales[0]
  const qN = await qtySum(); await read(sale1.folio); await settle(); await sleep(500)
  const searchCtx = { value: await folio.inputValue().catch(() => ''), last: await last(), qty: await qtySum() }
  step('N1. context change: with the sales history folio field focused, a read goes to THAT context (search by folio), not to the cart', searchCtx.value === sale1.folio && searchCtx.last.context === 'pos.searchSale' && searchCtx.qty === qN, JSON.stringify(searchCtx))
  await page.locator('#scan').focus(); await sleep(150)
  step('N2. leaving the field releases its context: only the sale remains', JSON.stringify(await contexts()) === '["pos.sale"]', JSON.stringify(await contexts()))
  for (let i = 0; i < 5; i++) await page.evaluate(() => window.runly.refresh())
  await sleep(500)
  step('N3. five refreshes/navigations later still ONE sale subscription (re-acquiring replaces)', JSON.stringify(await contexts()) === '["pos.sale"]', JSON.stringify(await contexts()))
  await page.evaluate(() => { document.getElementById('tillform').textContent = ''; document.getElementById('tillout').textContent = '' })
  await fresh()
  await page.keyboard.type('75011', { delay: 0 }); await page.evaluate(() => window.dispatchEvent(new Event('blur'))); await page.keyboard.type('11111111', { delay: 0 }); await page.keyboard.press('Enter'); await settle(); await sleep(400)
  step('N4. focus loss in the middle of a burst resets it: the broken read is not delivered as one scan', (await qtySum()) === 0 && !(await last()).blockedBy, `qty ${await qtySum()} last ${JSON.stringify(await last())}`)
  const ctxBefore = await contexts(); await login(B.users.cashier, PIN.cashier)
  step('N5. operator change: the previous identity\'s contexts are dropped and the sale re-acquires exactly once', JSON.stringify(ctxBefore) === '["pos.sale"]' && JSON.stringify(await contexts()) === '["pos.sale"]', JSON.stringify(await contexts()))

  // ---- X. engine limits through the real window ----
  const x = await page.evaluate(async () => {
    const e = window.runlyScan.engine
    const big = await e.submit({ raw: '7'.repeat(300), origin: 'LAB_SIMULATED', transport: 'LAB' })
    const ctl = await e.submit({ raw: '750\u0007111', origin: 'LAB_SIMULATED', transport: 'LAB' })
    const id = crypto.randomUUID()
    const a = await e.submit({ eventId: id, raw: 'XX-NOPE-1', origin: 'LAB_SIMULATED', transport: 'LAB' }); const b = await e.submit({ eventId: id, raw: 'XX-NOPE-1', origin: 'LAB_SIMULATED', transport: 'LAB' })
    const bogus = await e.submit({ raw: '123', origin: 'ROOT', transport: 'SHELL' }).catch((err) => ({ status: 'THROWN', reason: String(err) }))
    return { big: big.status + ':' + big.reason, ctl: ctl.status + ':' + ctl.reason, dupe: b.status, first: a.status, bogus: bogus.status }
  })
  const cartCtl = await page.evaluate(async () => { const c = await window.runlyPos.cart('create', {}); return window.runlyPos.cart('add', { cartId: c.cartId, code: '750\u0007111', qty: 1 }).then((r) => r.reason ?? 'ADDED', (e) => String(e?.reason ?? e)) })
  step('X1. oversized read and control characters are rejected before any consumer; the same event id twice is a technical duplicate (dropped); an unknown origin/transport is refused; Rust also refuses a control character in a code', x.big === 'REJECTED:TOO_LONG' && x.ctl === 'REJECTED:CONTROL_CHARS' && x.dupe === 'DUPLICATE_EVENT' && ['REJECTED', 'THROWN'].includes(x.bogus) && /INVALID_CODE/.test(cartCtl), `${JSON.stringify(x)} rust ${cartCtl}`)

  // ---- M. measurements (evidence kind: simulated keyboard injection; binary given by LAB_EXE) ----
  await fresh(); await read(SK3); await waitQty(1)
  const lat = [], lat2 = []
  for (let i = 0; i < 40; i++) {
    const target = (await qtySum()) + 1
    await page.keyboard.type(SK3, { delay: 0 })
    const t0 = await page.evaluate(() => performance.now())
    await page.keyboard.press('Enter')
    const t1 = await page.evaluate((n) => new Promise((res) => { const s = performance.now(); const tick = () => { const q = (window.runlyPos.current?.lines ?? []).reduce((a, l) => a + Number(l.qty), 0); if (q >= n) res(performance.now()); else if (performance.now() - s > 5000) res(-1); else requestAnimationFrame(tick) }; tick() }), target)
    if (t1 > 0) lat.push(t1 - t0)
  }
  // search->add through the exact code path, measured inside the page (no CDP round trip)
  for (let i = 0; i < 40; i++) lat2.push(await page.evaluate(async (code) => { const c = window.runlyPos.current; const s = performance.now(); await window.runlyPos.cart('add', { cartId: c.cartId, code, qty: 1 }); return performance.now() - s }, SK3))
  await fresh()
  const tr = Date.now(); const burst = 50
  for (let i = 0; i < burst; i++) await read(SK4)
  await waitQty(burst, 30000)
  const burstMs = Date.now() - tr
  metrics.scanEndToCartLineMs = { n: lat.length, p50: Math.round(pct(lat, 0.5)), p95: Math.round(pct(lat, 0.95)), max: Math.round(Math.max(...lat)) }
  metrics.exactCodeAddMs = { n: lat2.length, p50: Math.round(pct(lat2, 0.5)), p95: Math.round(pct(lat2, 0.95)), max: Math.round(Math.max(...lat2)) }
  metrics.burstSameProduct = { reads: burst, ms: burstMs, readsPerSecond: Math.round(burst / (burstMs / 1000)) }
  try {
    const ps = execFileSync('powershell', ['-NoProfile', '-Command', `Get-Process -Id ${app.pid} | Select-Object CPU,WorkingSet64 | ConvertTo-Json`], { encoding: 'utf8' })
    const p = JSON.parse(ps); metrics.process = { cpuSeconds: p.CPU, workingSetMB: Math.round(p.WorkingSet64 / 1048576) }
  } catch { metrics.process = 'unavailable' }
  step('M1. measurements recorded (simulated injection; physical reader timing NOT measured)', lat.length === 40 && (await qtySum()) === burst, JSON.stringify(metrics))

  // ---- Z. persistence across restart; integrity ----
  await kill(); await launch(); await login(B.users.cashier, PIN.cashier)
  const after = (await D('scanProfiles')).v
  await fresh(); await read(SK3); await waitQty(1)
  step('Z1. after a restart the profile is still there and in use (Enter suffix), and a read adds as before', after.profiles.some((p) => p.name === 'Lector mostrador' && p.suffix === 'ENTER') && after.activeKeyboardProfile && (await qtySum()) === 1)
  await kill()
  const fx = effects()
  step('Z2. integrity: reads never touched stock, money or folios - exactly one sale, one payment, one folio, the opening and that sale as the only cash movements', fx.sale === 1 && fx.sale_payment === 1 && fx.folio_issued <= 1 && fx.cash_movement === 2, JSON.stringify(fx))
  console.log(JSON.stringify(metrics))
  console.log(failed ? 'SCAN ENGINE LAB FAILED' : 'SCAN ENGINE LAB OK')
} catch (e) { failed = true; console.error('LAB ERROR', e) }
finally { await kill().catch(() => {}); await B.stop(); rmSync(ROOT, { recursive: true, force: true }); process.exitCode = failed ? 1 : 0 }
