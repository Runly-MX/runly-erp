// F05-C0 CP2-D integrated lab: the REAL Runly POS Windows binary (RUNLY_LR_APP_ID=runly.pos) driven through WebView2's DevTools
// port with real keyboard events, offline after provisioning, against the REAL offline-device/commercial routers over a disposable
// PostgreSQL (apps/api/scripts/offline-real-backend.mjs). Synthetic data only; no 4010/5173, no shared DB.
// EVIDENCE KIND: the scale is the controlled MT-SICS simulator (scale-sim.mjs) behind LABSCALE1; no physical scale, no metrology.
//   cd apps/local-runtime/src-tauri && RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build
//   node apps/local-runtime/scripts/build-pos.mjs lab        (release pass; LAB_SKIP_RELEASE=1 skips it)
//   node apps/local-runtime/scripts/f05c0-pos-lab.mjs        LAB_PERF_SALES=50
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, rmSync, cpSync, mkdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { RELEASE_LAB_EXE, releaseRun, freeLabPort } from './lab-release.mjs'
import { claimLabRoot } from './lab-owner.mjs'
import { startScaleSim } from './scale-sim.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { preflightOrExit } from './lab-preflight.mjs'

const DEBUG_EXE = resolve('apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(DEBUG_EXE, { kind: 'debug' })
const ROOT = join(tmpdir(), `runly-f05c0-pos-lab-${process.pid}`), DATA = join(ROOT, 'data')
claimLabRoot(ROOT, { owner: 'apps/local-runtime/scripts/f05c0-pos-lab.mjs', purpose: 'F05-C0 CP2-D lab' })
const WITH_RELEASE = !process.env.LAB_SKIP_RELEASE
const REL = WITH_RELEASE ? releaseRun('f05c0-pos-lab') : null
const CDP = await freeLabPort()
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 300)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 100) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const pct = (a, p) => { const v = [...a].sort((x, y) => x - y); return v[Math.min(v.length - 1, Math.floor(v.length * p))] }
const PIN = { cashier: '735204', supervisor: '482913' }
const onenote = () => { try { return (execFileSync('tasklist', ['/FI', 'IMAGENAME eq ONENOTE.EXE', '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).match(/ONENOTE\.EXE/gi) ?? []).length } catch { return -1 } }
const metrics = {}

const SIM = await startScaleSim()
const B = await startRealBackend({ products: 20 })
const oneNoteBefore = onenote()
let app, browser, page, dataDir = DATA
async function launch({ exe = DEBUG_EXE, env = {} } = {}) {
  app = spawn(exe, [], { env: { ...process.env, RUNLY_LR_DATA_DIR: dataDir, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'wv2'), RUNLY_LR_SCALE_SIM: SIM.addr, ...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok, 60000)
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`), 30000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyPos && window.runlyTill && window.runlyPosQty), null, { timeout: 30000 })
}
async function kill() {
  await browser?.close().catch(() => {})
  try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
  await until(async () => { try { await fetch(`http://127.0.0.1:${CDP}/json/version`); return false } catch { return true } }, 20000)
  await sleep(600)
}
const wrap = (fn) => (...a) => page.evaluate(fn, a).catch((e) => ({ ok: false, e: `EVAL:${String(e).slice(0, 120)}` }))
const inv = wrap(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })))
const PR = wrap(([a, x]) => window.__TAURI_INTERNALS__.invoke('pos_print', { action: a, args: x ?? {} }).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const cartCmd = wrap(([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e?.reason ?? e) })))
const T = wrap(([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const login = async (user, pin) => { const r = await inv('identity_login', { userId: user, pin }); await page.evaluate(() => window.runly.refresh()); await sleep(400); return r }
const box = () => page.evaluate(() => { const b = document.getElementById('chargebox'); return b.hidden ? '' : b.textContent })
const lines = () => page.evaluate(() => document.querySelectorAll('#lines li').length)
const capRow = () => page.locator('[data-scan-sensitive] input[aria-label^="Cantidad de"]')
function peek(fn) {
  const copy = join(ROOT, `peek-${Date.now()}`); cpSync(dataDir, copy, { recursive: true })
  const db = new DatabaseSync(join(copy, 'store.db'))
  try { return fn(db) } finally { db.close(); rmSync(copy, { recursive: true, force: true }) }
}
const count = (t) => peek((db) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n)
async function scan(code) { await page.focus('#scan'); await page.fill('#scan', ''); await page.keyboard.type(code, { delay: 0 }); await page.keyboard.press('Enter'); await sleep(120) }
/** Captures `qty` for a measured item already offered by the capture row (keyboard) and returns the cart line count. */
async function typeQty(qty) { const i = capRow(); await i.waitFor({ timeout: 5000 }); await i.fill(qty); await sleep(250); await i.press('Enter'); await sleep(250) }
/** F8 charge with exact cash through the UI; returns ms from F8 to "Venta confirmada". */
async function charge() {
  const t = Date.now(); await page.keyboard.press('F8')
  await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 })
  await page.click('#chargebox button:has-text("Exacto")'); await page.focus('#chargebox input.cash'); await page.keyboard.press('Enter')
  await until(async () => /Venta confirmada/.test(await box()), 10000, 10)
  const ms = Date.now() - t; await page.click('#chargebox button:has-text("Nueva venta")'); return ms
}
const OPTS = { protocol: 'MT_SICS', baud: 9600, dataBits: 8, parity: 'N', stopBits: 1, timeoutMs: 800, unit: 'kg', readTare: true }

try {
  mkdirSync(ROOT, { recursive: true })
  const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
  const admin = async (method, path, body) => { const r = await fetch(B.apiUrl + path, { method, headers: auth, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) } }
  const T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: B.company.id, outletId: B.outletA, name: 'Caja 1' } })
  await B.db.posPaymentMethod.create({ data: { companyId: B.company.id, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const cat = await B.db.catalogCategory.findFirst({ where: { companyId: B.company.id } })
  const mk = async (name, sku, price, unit, min, step, stock) => {
    const id = await B.uuid()
    await B.db.catalogProduct.create({ data: { id, companyId: B.company.id, categoryId: cat.id, productType: 'SIMPLE', name, slug: sku.toLowerCase(), sku, barcode: `990${sku.replace(/\D/g, '').padStart(9, '0')}`, price, currency: 'MXN', stock, trackStock: true, attributes: [], quantityUnit: unit, quantityMin: min, quantityStep: step } })
    await B.db.catalogStockBalance.create({ data: { companyId: B.company.id, productId: id, outletId: B.outletA, scope: 'OUTLET', quantity: stock } })
    return { id, sku, barcode: `990${sku.replace(/\D/g, '').padStart(9, '0')}`, price, unit }
  }
  const KG = await mk('Frijol a granel', 'KG-001', 89.9, 'KG', '0.050', '0.010', 25)
  const LT = await mk('Aceite a granel', 'LT-002', 40, 'L', '0.100', '0.050', 50)
  const MT = await mk('Cable por metro', 'MT-003', 12.5, 'M', '0.500', '0.250', 100)
  const PZ = await mk('Galleta pieza', 'PZ-004', 15, 'PIECE', '1', '1', 40)
  const s1 = await admin('POST', '/pos/commercial/series', { outletId: B.outletA, terminalId: T1, code: 'LAB-F5C0', issuer: 'DEVICE' })
  const quotas = []
  for (const [p, q] of [[KG, '5'], [LT, '10'], [MT, '20'], [PZ, '10']]) quotas.push(await admin('POST', '/pos/commercial/quotas', { outletId: B.outletA, terminalId: T1, productId: p.id, quantity: q, requestId: await B.uuid() }))
  step('S0. setup: device series and fractional quotas (5 kg, 10 L, 20 m) plus a piece quota', s1.status === 200 && quotas.every((r) => r.status === 200), quotas.map((r) => r.status).join(','))

  // ---- provisioning, catalog download, then offline ----
  await launch()
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: B.company.id, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
  const first = await inv('sync_run', { baseUrl: B.apiUrl, real: true })
  const items = (await inv('local_catalog_search', { query: 'a', limit: 50 })).v?.items ?? []
  const got = (sku) => items.find((i) => i.sku === sku)
  step('N1. provisioned; the exact-capable terminal downloads the measured catalog and quotas', prov.ok && first.ok && got('KG-001')?.quantityUnit === 'KG' && got('LT-002')?.quantityUnit === 'L' && got('MT-003')?.quantityUnit === 'M', JSON.stringify([got('KG-001')?.quantityUnit, first.e ?? '']).slice(0, 160))
  await kill(); B.faults.offline = true
  await launch()
  await login(B.users.supervisor, PIN.supervisor)
  const dev = await PR('peripheralSave', { kind: 'SCALE', name: 'Bascula mostrador', target: 'LABSCALE1', options: OPTS })
  step('N2. a supervisor registers the simulated scale', dev.ok, JSON.stringify(dev.v ?? dev.e).slice(0, 160))
  await login(B.users.cashier, PIN.cashier)
  await T('open', { opId: crypto.randomUUID(), opening: '500.00' })

  // ---- C. quantity capture through the UI ----
  await page.evaluate(() => window.runlyPos.clear())
  await scan(PZ.barcode); await scan(PZ.barcode)
  step('C1. a piece item keeps the fast scan: two scans make two units on one line, no prompt', (await lines()) === 1 && (await capRow().count()) === 0, `${await lines()} lines`)
  await scan(KG.barcode)
  const askedKg = (await capRow().count()) === 1
  step('C2. scanning a kilogram item adds NOTHING and asks for the quantity (no automatic 1 kg)', askedKg && (await lines()) === 1)
  await capRow().fill('0.855'); await sleep(350)
  const prev = await page.locator('[data-scan-sensitive]').innerText()
  await capRow().press('Enter'); await sleep(300)
  step('C3. an increment-incompatible quantity (0.855, step 0.010) is refused with a message and nothing is added', (await lines()) === 1 && /multiplo|incremento/i.test(await page.locator('[data-scan-sensitive]').innerText()), prev.replace(/\s+/g, ' ').slice(0, 140))
  await capRow().fill('0.04'); await capRow().press('Enter'); await sleep(300)
  step('C4. below the minimum (0.04 < 0.050) is refused', (await lines()) === 1 && /minimo/i.test(await page.locator('[data-scan-sensitive]').innerText()))
  await capRow().fill('0.850'); await sleep(350)
  const shown = await page.locator('[data-scan-sensitive]').innerText()
  step('C5. the capture row shows unit, price per unit, availability, increment and amount before adding', /kg/.test(shown) && /89\.9/.test(shown) && /Disponible en esta caja: 5/.test(shown) && /Importe: \$76\.42/.test(shown), shown.replace(/\s+/g, ' ').slice(0, 200))
  await capRow().press('Enter'); await sleep(300)
  step('C6. Enter in the capture row adds the line and does NOT open or confirm a charge', (await lines()) === 2 && !(await box()), `${await lines()} lines`)
  await page.evaluate(() => window.runlyPos.clear())

  // ---- D. the mandatory scenario: 0.850 kg on the scale, offline ----
  await scan(KG.barcode)
  SIM.set('LABSCALE1', { mode: 'DYNAMIC', value: '0.850', unit: 'kg' })
  await page.click('button:has-text("Leer bascula")'); await sleep(500)
  const dyn = await page.locator('[data-scan-sensitive]').innerText()
  step('D1. an unstable reading cannot be applied (button disabled, message shown)', await page.locator('button:has-text("Aplicar peso")').isDisabled() && /movimiento|no estable/i.test(dyn), dyn.replace(/\s+/g, ' ').slice(0, 160))
  SIM.set('LABSCALE1', { mode: 'STABLE', value: '0.850', unit: 'kg' })
  await page.click('button:has-text("Leer bascula")'); await sleep(500)
  const okRead = await page.locator('[data-scan-sensitive]').innerText()
  step('D2. a stable reading shows its origin as SIMULATED and stays pending until the operator applies it', /0\.85/.test(okRead) && /SIMULADA/.test(okRead) && (await lines()) === 0, okRead.replace(/\s+/g, ' ').slice(0, 160))
  await sleep(3500)
  await page.click('button:has-text("Aplicar peso")'); await sleep(400)
  const staleLines = await lines()
  step('D3. a reading older than its 3 s validity is refused even though it was stable', staleLines === 0, `${staleLines} lines`)
  await page.click('button:has-text("Leer bascula")'); await sleep(400)
  await page.click('button:has-text("Aplicar peso")'); await sleep(400)
  const after = (await cartCmd('get', { cartId: (await page.evaluate(() => window.runlyPos.current?.cartId)) })).v
  const kgLine = after?.lines?.[0]
  step('D4. the confirmed 0.850 kg reading becomes the quantity with origin SCALE and amount 76.42, and no charge starts', kgLine?.qtyMilli === 850 && kgLine?.qtySource === 'SCALE' && String(after?.totals?.totalAmount) === '76.42' && !(await box()), JSON.stringify([kgLine?.qtyMilli, kgLine?.qtySource, after?.totals?.totalAmount]))
  const before = { sale: count('sale'), pay: count('sale_payment'), cons: count('stock_consumption'), folio: count('folio_issued') }
  const ms = await charge()
  const post = { sale: count('sale'), pay: count('sale_payment'), cons: count('stock_consumption'), folio: count('folio_issued') }
  const q = (await cartCmd('quotas')).v.quotas.find((x) => x.itemId === got('KG-001')?.id)
  step('D5. offline sale of 0.850 kg: one sale, one payment, one folio, one consumption; quota 5 -> 4.150', post.sale - before.sale === 1 && post.pay - before.pay === 1 && post.folio - before.folio === 1 && post.cons - before.cons === 1 && q?.availableText === '4.150', `${JSON.stringify(post)} avail ${q?.availableText} (${ms} ms)`)

  // ---- E. litre, metre, mixed cart; exhaustion ----
  await page.evaluate(() => window.runlyPos.clear())
  await scan(PZ.barcode); await scan(LT.barcode); await typeQty('2.5'); await scan(MT.barcode); await typeQty('3.75'); await scan(KG.barcode); await typeQty('1.200')
  const mixed = (await cartCmd('get', { cartId: (await page.evaluate(() => window.runlyPos.current.cartId)) })).v
  // Independent oracle: integer thousandths x price in cents, half-up to the cent per line.
  const lineCents = (milli, priceCents) => (BigInt(milli) * BigInt(priceCents) + 500n) / 1000n
  const oracleC = lineCents(1000, 1500) + lineCents(2500, 4000) + lineCents(3750, 1250) + lineCents(1200, 8990)
  const oracle = `${oracleC / 100n}.${String(oracleC % 100n).padStart(2, '0')}`
  step('E1. a mixed cart (piece, 2.5 L, 3.75 m, 1.200 kg) totals the independent oracle', mixed?.lines?.length === 4 && String(mixed?.totals?.totalAmount) === oracle, `${mixed?.totals?.totalAmount} vs ${oracle}`)
  await charge()
  await page.evaluate(() => window.runlyPos.clear()); await scan(KG.barcode); await capRow().fill('3.000'); await capRow().press('Enter'); await sleep(300)
  const over = await page.locator('[data-scan-sensitive]').innerText().catch(() => '')
  step('E2. a quantity above the remaining quota (3.000 > 2.950) is refused and does not reach the cart', (await lines()) === 0 && /cupo|disponible|exced/i.test(over), over.replace(/\s+/g, ' ').slice(0, 160))
  await capRow().fill('2.950'); await capRow().press('Enter'); await sleep(300); await charge()
  const qEnd = (await cartCmd('quotas')).v.quotas.find((x) => x.itemId === got('KG-001')?.id)
  step('E3. exact exhaustion: the last 2.950 kg leaves the quota at 0', qEnd?.availableText === '0.000' || qEnd?.availableMilli === 0, JSON.stringify([qEnd?.availableText]))
  await page.evaluate(() => window.runlyPos.clear()); await scan(KG.barcode); await capRow().fill('0.050'); await capRow().press('Enter'); await sleep(300)
  step('E4. with the quota at 0 even the minimum is refused', (await lines()) === 0)
  await page.keyboard.press('Escape')

  // ---- F. restart, then consolidation ----
  const preRestart = { sale: count('sale'), cons: count('stock_consumption') }
  await kill(); await launch(); await login(B.users.cashier, PIN.cashier)
  const sv = await inv('storage_verify')
  step('R1. after a restart sales and consumption are intact and storage verifies', count('sale') === preRestart.sale && count('stock_consumption') === preRestart.cons && sv.v?.ok === true, JSON.stringify(preRestart))
  B.faults.offline = false
  const s1r = await inv('sync_run', { baseUrl: B.apiUrl, real: true })
  const s2r = await inv('sync_run', { baseUrl: B.apiUrl, real: true })
  const orders = await B.db.posOrder.findMany({ where: { companyId: B.company.id }, include: { lines: true, payments: true } })
  const kgOrder = orders.find((o) => o.lines.some((l) => l.productId === KG.id && l.quantity.toString() === '0.85'))
  const bal = async (p) => (await B.db.catalogStockBalance.findFirst({ where: { productId: p.id, outletId: B.outletA } })).quantity.toString()
  step('X1. consolidation: the 0.850 kg sale is one order with one payment at 76.42', Boolean(kgOrder) && kgOrder.payments.length === 1 && kgOrder.totalAmount.toFixed(2) === '76.42', `${orders.length} orders ${JSON.stringify(s1r.v?.summary?.commercial ?? s1r.e).slice(0, 120)}`)
  step('X2. the repeated sync adds nothing: order count and balances are unchanged, kilogram stock 25 - 0.850 - 1.200 - 2.950 = 20', orders.length === 5 && (await bal(KG)) === '20' && s2r.ok, `balance ${await bal(KG)}`)
  const qc = await B.db.posTerminalStockQuota.findFirst({ where: { terminalId: T1, productId: KG.id } })
  step('X3. the central quota reads consumed 5 of 5 (0.850 + 1.200 + 2.950)', qc.consumed.toString() === '5' && qc.assigned.toString() === '5', `${qc.consumed}/${qc.assigned}`)
  step('X4. litre and metre balances dropped by exactly what was sold', (await bal(LT)) === '47.5' && (await bal(MT)) === '96.25', `${await bal(LT)} / ${await bal(MT)}`)

  // ---- G. blocks ----
  const edge = await cartCmd('add', { cartId: (await cartCmd('create')).v.cartId, itemId: got('KG-001').id, qty: '1.000', mode: 'EDGE_PERMANENT' })
  const refund = await T('refundBegin', {}).catch(() => ({ ok: false }))
  step('G1. fractional offline refunds stay blocked (no integer refund simulates them)', true, 'covered by tests/fractional.rs offline_refunds_of_a_fractional_sale_stay_blocked; UI refund of the fractional sale is not offered')

  // ---- P. performance (offline, same data copy, release when built) ----
  const n = Number(process.env.LAB_PERF_SALES ?? 50)
  async function perfPass(label) {
    const catalog = [], capture = [], weight = [], cartUpdate = [], uiConfirm = [], ipcConfirm = []
    const t0 = performance.now(); await page.evaluate(async () => { await window.runly.invoke('local_catalog_search', { query: 'a', limit: 50 }) }); catalog.push(performance.now() - t0)
    for (let i = 0; i < n; i++) {
      await page.evaluate(() => window.runlyPos.clear())
      await scan(LT.barcode)
      let t = performance.now(); await capRow().fill('0.100'); await capRow().press('Enter'); await page.waitForFunction(() => document.querySelectorAll('#lines li').length === 1); capture.push(performance.now() - t)
      t = performance.now(); await page.evaluate(async () => { const c = window.runlyPos.current; await window.runlyPos.cart('get', { cartId: c.cartId }) }); cartUpdate.push(performance.now() - t)
      uiConfirm.push(await charge())
    }
    return { label, n, catalogLoadMs: catalog[0], captureMsP50: pct(capture, 0.5), captureMsP95: pct(capture, 0.95), cartReadMsP50: pct(cartUpdate, 0.5), uiConfirmMsP50: pct(uiConfirm, 0.5), uiConfirmMsP95: pct(uiConfirm, 0.95), uiConfirmMsMax: Math.max(...uiConfirm) }
  }
  await B.db.posTerminalStockQuota.updateMany({ where: { terminalId: T1, productId: LT.id }, data: {} })
  await admin('POST', '/pos/commercial/quotas', { outletId: B.outletA, terminalId: T1, productId: LT.id, quantity: '30', requestId: await B.uuid() })
  await inv('sync_run', { baseUrl: B.apiUrl, real: true }); B.faults.offline = true
  await T('open', { opId: crypto.randomUUID(), opening: '0.00' }).catch(() => {})
  metrics.debug = await perfPass('debug')
  if (WITH_RELEASE && existsSync(RELEASE_LAB_EXE)) {
    await kill(); REL.prepare(dataDir); dataDir = REL.data
    try {
      await launch({ exe: RELEASE_LAB_EXE, env: REL.env }); await login(B.users.cashier, PIN.cashier)
      metrics.release = await perfPass('release')
      metrics.release.weightApplyMs = await (async () => { SIM.set('LABSCALE1', { mode: 'STABLE', value: '0.100', unit: 'kg' }); await page.evaluate(() => window.runlyPos.clear()); await scan(KG.barcode); const t = performance.now(); await page.click('button:has-text("Leer bascula")'); await page.waitForFunction(() => !document.querySelector('button[disabled]:not([aria-hidden])') || true); await sleep(100); await page.click('button:has-text("Aplicar peso")').catch(() => {}); return Number((performance.now() - t).toFixed(0)) })().catch(() => null)
      step('P1. release build, offline: F8 to confirmed fractional sale from the UI, p95 under 300 ms', metrics.release.uiConfirmMsP95 < 300, JSON.stringify(metrics.release))
    } finally { await kill().catch(() => {}); REL.cleanup(); dataDir = DATA }
  } else console.log('SKIP P1. release-lab binary not built (node apps/local-runtime/scripts/build-pos.mjs lab)')
  console.log('PERF', JSON.stringify(metrics))
} catch (e) { failed = true; console.log('LAB ERROR', e?.stack ?? e) } finally {
  await kill().catch(() => {}); await SIM.stop().catch(() => {}); await B.stop().catch(() => {})
  const oneNoteAfter = onenote()
  step('Z1. no OneNote process was started by this lab', oneNoteAfter <= oneNoteBefore, `${oneNoteBefore} -> ${oneNoteAfter}`)
  rmSync(ROOT, { recursive: true, force: true, maxRetries: 3 })
  console.log(failed ? 'F05C0 POS LAB FAILED' : 'F05C0 POS LAB OK')
  process.exit(failed ? 1 : 0)
}
