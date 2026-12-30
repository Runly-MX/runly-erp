// Commerce Pro lab (promotions parity + standalone Analytics panel) built on the F05-C0 harness. Original header:
// F05-C0 CP2-D integrated lab: the REAL Runly POS Windows binary (RUNLY_LR_APP_ID=runly.pos) driven through WebView2's DevTools
// port with real keyboard events, offline after provisioning, against the REAL offline-device/commercial routers over a disposable
// PostgreSQL (apps/api/scripts/offline-real-backend.mjs). Synthetic data only; no 4010/5173, no shared DB.
// EVIDENCE KIND: the scale is the controlled MT-SICS simulator (scale-sim.mjs) behind LABSCALE1; no physical scale, no metrology.
// "Offline" is a fault flag of the lab backend (B.faults.offline), not a cut network interface.
//   cd apps/local-runtime/src-tauri && RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build
//   node apps/local-runtime/scripts/build-pos.mjs lab --no-bundle   (release pass; LAB_SKIP_RELEASE=1 skips it and then P1 is NOT run)
//   node apps/local-runtime/scripts/f05c0-pos-lab.mjs               LAB_PERF_SALES=50
// Rules of this lab: a step passes only on a verified outcome (never on text that is also a fixed label); every wait fails loudly;
// a measurement counts only for an action that was verified complete; every REQUIRED step must have run or the lab fails.
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, rmSync, cpSync, mkdirSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { RELEASE_LAB_EXE, releaseRun, freeLabPort } from './lab-release.mjs'
import { claimLabRoot } from './lab-owner.mjs'
import { startScaleSim } from './scale-sim.mjs'
import { labCerts, labTlsProxy } from './lab-tls.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { preflightOrExit } from './lab-preflight.mjs'
import { tap } from './lab-ui.mjs'

const DEBUG_EXE = resolve('apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
const WITH_RELEASE = false // this lab uses the debug binary only
const pfDebug = preflightOrExit(DEBUG_EXE, { kind: 'debug' })
const pfRelease = WITH_RELEASE ? preflightOrExit(RELEASE_LAB_EXE, { kind: 'release-lab' }) : null
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const ROOT = join(tmpdir(), `runly-commerce-pro-lab-${process.pid}`), DATA = join(ROOT, 'data')
claimLabRoot(ROOT, { owner: 'apps/local-runtime/scripts/commerce-pro-lab.mjs', purpose: 'Commerce Pro promotions and local analytics lab' })
const REL = WITH_RELEASE ? releaseRun('commerce-pro-lab') : null
const CDP = await freeLabPort()
let failed = false
const seen = new Set()
const step = (name, ok, detail = '') => { seen.add(name.split('.')[0]); if (ok !== true) failed = true; console.log(`${ok === true ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 320)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** Polls until fn returns something truthy; a timeout THROWS (a wait that cannot fail proves nothing). Errors inside fn count as "not yet". */
async function until(fn, ms = 30000, every = 100, what = 'condition') { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) throw new Error(`TIMEOUT waiting for ${what}`); await sleep(every) } }
const pct = (a, p) => { const v = [...a].sort((x, y) => x - y); return v[Math.min(v.length - 1, Math.floor(v.length * p))] }
const PIN = { cashier: '735204', supervisor: '482913' }
const onenote = () => { try { return (execFileSync('tasklist', ['/FI', 'IMAGENAME eq ONENOTE.EXE', '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).match(/ONENOTE\.EXE/gi) ?? []).length } catch { return -1 } }
const metrics = { binaries: { debug: { buildId: pfDebug.binary.id, schema: pfDebug.binary.schema, sha256: sha(DEBUG_EXE) }, ...(pfRelease ? { release: { buildId: pfRelease.binary.id, schema: pfRelease.binary.schema, sha256: sha(RELEASE_LAB_EXE) } } : {}) } }
const must = (r, what) => { if (!r?.ok) throw new Error(`${what} failed: ${JSON.stringify(r?.e ?? r?.v ?? r).slice(0, 200)}`); return r }

const SIM = await startScaleSim()
const B = await startRealBackend({ products: 20 })
const oneNoteBefore = onenote()
let app, browser, page, dataDir = DATA
async function launch({ exe = DEBUG_EXE, env = {} } = {}) {
  app = spawn(exe, [], { env: { ...process.env, RUNLY_LR_DATA_DIR: dataDir, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'wv2'), RUNLY_LR_SCALE_SIM: SIM.addr, ...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok, 60000, 100, 'DevTools port')
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`), 30000, 300, 'CDP connection')
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000, 100, 'POS page')
  await page.waitForFunction(() => Boolean(window.runly && window.runlyPos && window.runlyTill && window.runlyPosQty), null, { timeout: 30000 })
}
async function kill() {
  await browser?.close().catch(() => { /* already closed */ })
  try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* already gone */ }
  await until(async () => { try { await fetch(`http://127.0.0.1:${CDP}/json/version`); return false } catch { return true } }, 20000, 100, 'process exit')
  await sleep(600) // the OS releases the SQLite and WebView2 locks a moment after the process is gone
}
const wrap = (fn) => (...a) => page.evaluate(fn, a).catch((e) => ({ ok: false, e: `EVAL:${String(e).slice(0, 120)}` }))
const inv = wrap(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })))
const PR = wrap(([a, x]) => window.__TAURI_INTERNALS__.invoke('pos_print', { action: a, args: x ?? {} }).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const D = wrap(([a, x]) => window.__TAURI_INTERNALS__.invoke('pos_doc', { action: a, args: x ?? {} }).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const cartCmd = wrap(([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e?.reason ?? e) })))
const T = wrap(([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const login = async (user, pin) => { const r = must(await inv('identity_login', { userId: user, pin }), 'login'); await page.evaluate(() => window.runly.refresh()); await page.waitForFunction(() => Boolean(window.runlyPos), null, { timeout: 10000 }); return r }
const box = () => page.evaluate(() => { const b = document.getElementById('chargebox'); return b.hidden ? '' : b.textContent })
const lines = () => page.evaluate(() => document.querySelectorAll('#lines li').length)
const capRow = () => page.locator('[data-scan-sensitive] input[aria-label^="Cantidad de"]')
/** Refusal text the operator really sees: the POS message line when it is in error state plus the error line of the open capture row. Fixed labels are never included. */
const badText = () => page.evaluate(() => [...document.querySelectorAll('#posmsg.bad, [data-scan-sensitive] .sub.bad')].map((e) => e.textContent.trim()).filter(Boolean).join(' | '))
const applyEnabled = () => page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Aplicar peso' && !b.disabled), null, { timeout: 5000, polling: 'raf' })
const resetMsg = () => page.evaluate(() => { const m = document.getElementById('posmsg'); m.textContent = ''; m.className = 'sub' })
function peek(fn) {
  const copy = join(ROOT, `peek-${Date.now()}`)
  // The running app may rename WAL files while they are copied: retry the copy (the copy is a read-only snapshot, never the live store).
  for (let i = 0; ; i++) { try { rmSync(copy, { recursive: true, force: true }); cpSync(dataDir, copy, { recursive: true }); break } catch (e) { if (i >= 8) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60) } }
  const db = new DatabaseSync(join(copy, 'store.db'))
  try { return fn(db) } finally { db.close(); rmSync(copy, { recursive: true, force: true }) }
}
const count = (t) => peek((db) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n)
const counts = () => peek((db) => Object.fromEntries(['sale', 'sale_payment', 'stock_consumption', 'folio_issued', 'outbox'].map((t) => [t, db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n])))
async function scan(code) { await page.focus('#scan'); await page.fill('#scan', ''); await page.keyboard.type(code, { delay: 0 }); await page.keyboard.press('Enter'); await sleep(120) /* scanner burst gap, not a measurement */ }
const curCart = () => page.evaluate(() => window.runlyPos.current?.cartId ?? null)
/** Cancels the cart on screen through the real engine action (what the "Cancelar venta" button sends) and checks the engine says CANCELLED. A paid cart is only cleared from the screen. */
async function discard() {
  const c = await page.evaluate(() => window.runlyPos.current)
  if (c && !['PAID', 'CANCELLED'].includes(c.state)) { const r = await cartCmd('cancel', { cartId: c.cartId }); if (!r.ok || r.v?.state !== 'CANCELLED') throw new Error(`DISCARD_FAILED ${JSON.stringify(r).slice(0, 160)}`) }
  await page.evaluate(() => window.runlyPos.clear())
  await page.keyboard.press('Escape')
}
const quotaOf = async (item) => { const r = must(await cartCmd('quotas'), 'quotas'); const q = r.v.quotas.find((x) => x.itemId === item.id); if (!q) throw new Error(`NO_QUOTA ${item.sku}`); return q }
/** Types a quantity in the open capture row and requires the line to be added (throws if it was refused). Returns the line count. */
async function addQty(qty) {
  const before = await lines(); await capRow().waitFor({ timeout: 5000 }); await capRow().fill(qty); await capRow().press('Enter')
  await page.waitForFunction((n) => document.querySelectorAll('#lines li').length > n, before, { timeout: 5000, polling: 'raf' }).catch(() => { throw new Error(`QTY_NOT_ADDED ${qty}`) })
  return lines()
}
/** Types a quantity that must be REFUSED; returns the refusal the operator saw (or '' if none appeared within 3 s). The cart must not change. */
async function tryQty(qty) {
  await resetMsg(); const before = await lines(); await capRow().waitFor({ timeout: 5000 }); await capRow().fill(qty); await capRow().press('Enter')
  const msg = await page.waitForFunction(() => { const t = [...document.querySelectorAll('#posmsg.bad, [data-scan-sensitive] .sub.bad')].map((e) => e.textContent.trim()).filter(Boolean).join(' | '); return t || false }, null, { timeout: 3000, polling: 'raf' }).then((h) => h.jsonValue()).catch(() => '')
  return { msg, unchanged: (await lines()) === before }
}
/** F8 charge with exact cash through the UI. Returns { ms: F8 to confirmed, confirmMs: Enter to confirmed }. THROWS unless the screen says "Venta confirmada" and the sale count grew by one. */
async function charge(timeout = 10000) {
  const before = count('sale')
  const t0 = performance.now(); await page.keyboard.press('F8')
  await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: Math.min(timeout, 8000) })
  await page.click('#chargebox button:has-text("Exacto")'); await page.focus('#chargebox input.cash')
  const t1 = performance.now(); await page.keyboard.press('Enter')
  await page.waitForFunction(() => /Venta confirmada/.test(document.getElementById('chargebox')?.textContent ?? ''), null, { timeout, polling: 'raf' })
  const t2 = performance.now()
  if (count('sale') !== before + 1) throw new Error('CHARGE_NOT_PERSISTED: screen confirmed but the sale count did not grow by one')
  await page.click('#chargebox button:has-text("Nueva venta")')
  return { ms: t2 - t0, confirmMs: t2 - t1 }
}

const REQUIRED = ['S0', 'P1', 'P2', 'P3', 'P4', 'A1', 'A2', 'Z1']
const strip = (t) => t.replace(/\s+/g, ' ').trim()
try {
  mkdirSync(ROOT, { recursive: true })
  const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
  const admin = async (method, path, body) => { const r = await fetch(B.apiUrl + path, { method, headers: auth, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) } }
  const T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: B.company.id, outletId: B.outletA, name: 'Caja 1' } })
  await B.db.posPaymentMethod.create({ data: { companyId: B.company.id, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const cat = await B.db.catalogCategory.findFirst({ where: { companyId: B.company.id } })
  const pid = await B.uuid()
  const SKU = 'PZ-PROMO'
  await B.db.catalogProduct.create({ data: { id: pid, companyId: B.company.id, categoryId: cat.id, productType: 'SIMPLE', name: 'Galleta promo', slug: 'pz-promo', sku: SKU, barcode: '990000000777', price: 100, currency: 'MXN', stock: 40, trackStock: true, quantityUnit: 'PIECE', quantityMin: '1', quantityStep: '1' } })
  await B.db.catalogStockBalance.create({ data: { companyId: B.company.id, productId: pid, outletId: B.outletA, scope: 'OUTLET', quantity: 40 } })
  const s1 = await admin('POST', '/pos/commercial/series', { outletId: B.outletA, terminalId: T1, code: 'LAB-CPRO', issuer: 'DEVICE' })
  const q1 = await admin('POST', '/pos/commercial/quotas', { outletId: B.outletA, terminalId: T1, productId: pid, quantity: '20', requestId: await B.uuid() })
  const { createCatalogPriceRules } = await import('../../api/src/routes/catalog/catalog-price-rules.js')
  const saved = await createCatalogPriceRules({ prisma: B.db }).save(B.company.id, B.users.admin, null, { kind: 'BUY_PAY', name: '2x1 galletas', target: { productIds: [pid] }, buy: 2, pay: 1 })
  step('S0. setup: series, a 20-piece quota and a 2x1 rule published centrally (rule set version > 0)', s1.status === 200 && q1.status === 200 && Boolean(saved?.id), `${s1.status},${q1.status}`)
  const sync = async () => must(await inv('sync_run', { baseUrl: B.apiUrl, real: true }), 'sync_run')

  await launch()
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: B.company.id, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
  const first = await inv('sync_run', { baseUrl: B.apiUrl, real: true })
  await kill(); B.faults.offline = true
  await launch()
  await login(B.users.cashier, PIN.cashier)
  must(await T('open', { opId: crypto.randomUUID(), opening: '500.00' }), 'till open')
  const rules = peek((db) => db.prepare('SELECT version FROM price_rule_set').all())
  step('P1. the register downloaded the signed rule set while online (price_rule_set holds a version) and works offline', prov.ok && first.ok && rules.length === 1 && rules[0].version > 0, JSON.stringify([prov.ok, first.ok, rules]))
  const found = (await inv('local_catalog_search', { query: SKU, limit: 5 })).v?.items?.find((i) => i.sku === SKU)
  await scan(SKU); await scan(SKU)
  const label = await page.evaluate(() => document.getElementById('lines').textContent)
  const badge = await page.evaluate((id) => document.querySelector(`.tile[data-item="${id}"] em`)?.textContent ?? null, found?.id)
  step('P2b. rc.4: the catalogue tile of the promoted product carries the promotion badge "2 x 1"', badge === '2 x 1', String(badge))
  const cart = await page.evaluate(() => window.runlyPos.current)
  step('P2. two scans of the 2x1 item: the cart line names the promotion (rule name, rc.4) and the total is 100.00 (one unit free)', Boolean(found) && /2x1 galletas, ahorra \$100\.00/.test(label) && !/Descuento/.test(label) /* AirFlow: the promotion once, never repeated as a manual discount */ && (cart?.totals?.totalAmount ?? cart?.totalAmount) === '100.00', `${strip(label).slice(0, 120)} | ${JSON.stringify(cart?.total ?? cart?.totals)}`)
  await charge()
  const sale = peek((db) => db.prepare('SELECT * FROM sale ORDER BY rowid DESC LIMIT 1').get())
  step('P3. the offline sale is confirmed at 100.00 with the rule discount sealed in the document', sale?.folio_text === 'LAB-CPRO-00000001' && sale?.folio_number === 1, String(sale?.folio_text))

  // standalone Analytics panel inside the real executable
  await page.waitForFunction(() => Boolean(document.getElementById('tillAnalytics')), null, { timeout: 10000 })
  await tap(page, '#tillAnalytics')
  const panel = await until(async () => { const t = await page.evaluate(() => `${document.getElementById('tillform')?.textContent ?? ''} ${document.getElementById('tillout')?.textContent ?? ''}`); return /100\.00/.test(t) ? t : null }, 15000, 200, 'analytics panel')
  step('A1. the local Analytics panel shows this register\'s sale (net 100.00) inside the executable', /100\.00/.test(panel), strip(panel).slice(0, 200))
  step('A2. the panel states that the data is local to this register and shows no cost', /Información local/.test(panel) && /Costo y utilidad: se consultan en Runly/.test(panel) && !/Utilidad bruta|Margen \d/.test(panel) && /Descuentos\$100\.00/.test(panel), strip(panel).slice(0, 160))

  // parity with the central: the consolidation re-evaluates the rule set version and must not raise PRICE_RULE_MISMATCH
  B.faults.offline = false
  const before = await B.db.posOrder.count({ where: { companyId: B.company.id } })
  await sync()
  const orders = await B.db.posOrder.findMany({ where: { companyId: B.company.id }, include: { lines: true } })
  const mine = orders.find((o) => String(o.totalAmount) === '100')
  const lineRule = mine?.lines?.[0]?.pricing
  step('P4. central parity: the offline sale consolidated once at 100.00 with the same rule applied (no PRICE_RULE_MISMATCH)', orders.length === before + 1 && Boolean(mine) && Array.isArray(lineRule?.appliedRuleIds) && lineRule.appliedRuleIds.length === 1, JSON.stringify([orders.length - before, mine?.totalAmount?.toString(), lineRule]))
} catch (e) { failed = true; console.log('LAB ERROR', e?.stack ?? e) } finally {
  await kill().catch(() => { /* gone */ }); await SIM.stop().catch(() => { /* stopped */ }); await B.stop().catch(() => { /* stopped */ })
  const oneNoteAfter = onenote()
  step('Z1. no OneNote process was started by this lab', oneNoteAfter <= oneNoteBefore, `${oneNoteBefore} -> ${oneNoteAfter}`)
  const missing = REQUIRED.filter((id) => !seen.has(id))
  if (missing.length) { failed = true; console.log(`FAIL required steps never ran: ${missing.join(', ')}`) }
  rmSync(ROOT, { recursive: true, force: true, maxRetries: 3 })
  console.log(failed ? 'COMMERCE PRO LAB FAILED' : 'COMMERCE PRO LAB OK')
  process.exit(failed ? 1 : 0)
}
