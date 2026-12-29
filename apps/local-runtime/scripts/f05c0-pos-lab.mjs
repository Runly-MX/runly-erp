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

const DEBUG_EXE = resolve('apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
const WITH_RELEASE = !process.env.LAB_SKIP_RELEASE
const pfDebug = preflightOrExit(DEBUG_EXE, { kind: 'debug' })
const pfRelease = WITH_RELEASE ? preflightOrExit(RELEASE_LAB_EXE, { kind: 'release-lab' }) : null
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const ROOT = join(tmpdir(), `runly-f05c0-pos-lab-${process.pid}`), DATA = join(ROOT, 'data')
claimLabRoot(ROOT, { owner: 'apps/local-runtime/scripts/f05c0-pos-lab.mjs', purpose: 'F05-C0 CP2-D lab' })
const REL = WITH_RELEASE ? releaseRun('f05c0-pos-lab') : null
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
const OPTS = { protocol: 'MT_SICS', baud: 9600, dataBits: 8, parity: 'N', stopBits: 1, timeoutMs: 800, unit: 'kg', readTare: true }
// Independent oracle: integer thousandths x price in cents, half-up to the cent per line (never the engine's helpers).
const lineCents = (milli, priceCents) => (BigInt(milli) * BigInt(priceCents) + 500n) / 1000n
const money = (c) => `${c / 100n}.${String(c % 100n).padStart(2, '0')}`
const REQUIRED = ['S0', 'N1', 'N2', 'N3', 'H1', 'H2', 'H3', 'H4', 'RS1', 'RS2', 'RS3', 'RS4', 'RS5', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'G1', 'E1', 'E2', 'E3', 'E4', 'R1', 'R2', 'X1', 'X2', 'X3', 'X4', 'Z1', ...(WITH_RELEASE ? ['P1', 'P2'] : ['P0'])]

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
  const bal = async (p) => (await B.db.catalogStockBalance.findFirst({ where: { productId: p.id, outletId: B.outletA } })).quantity.toString()
  const centralQuota = (p) => B.db.posTerminalStockQuota.findFirst({ where: { terminalId: T1, productId: p.id } })
  const sync = async () => must(await inv('sync_run', { baseUrl: B.apiUrl, real: true }), 'sync_run')

  // ---- provisioning, catalog download, then offline ----
  await launch()
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: B.company.id, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
  const first = await inv('sync_run', { baseUrl: B.apiUrl, real: true })
  await kill(); B.faults.offline = true
  await launch()
  await login(B.users.supervisor, PIN.supervisor)
  const dev = await PR('peripheralSave', { kind: 'SCALE', name: 'Báscula mostrador', target: 'LABSCALE1', options: OPTS })
  step('N2. a supervisor registers the simulated scale', dev.ok, JSON.stringify(dev.v ?? dev.e).slice(0, 160))
  await login(B.users.cashier, PIN.cashier)
  must(await T('open', { opId: crypto.randomUUID(), opening: '500.00' }), 'till open')
  // The catalog search is a name-prefix search for plain words: a lookup by exact SKU is the reliable way to fetch one item.
  const item = async (s) => (await inv('local_catalog_search', { query: s.sku, limit: 5 })).v?.items?.find((i) => i.sku === s.sku)
  const got = { KG: await item(KG), LT: await item(LT), MT: await item(MT), PZ: await item(PZ) }
  const unitsOk = got.KG?.quantityUnit === 'KG' && got.LT?.quantityUnit === 'L' && got.MT?.quantityUnit === 'M' && got.PZ?.quantityUnit === 'PIECE'
  step('N1. provisioned and offline; the exact-capable terminal downloads the measured catalog with units KG, L, M and PIECE', prov.ok && first.ok && unitsOk, JSON.stringify([prov.ok, first.ok, Object.values(got).map((g) => g?.quantityUnit ?? null), (first.e ?? '').slice(0, 80)]))
  const q0 = (await cartCmd('quotas')).v?.quotas ?? []
  step('N3. the four quotas arrived exactly: 5 kg, 10 L, 20 m and 10 pieces', [[got.KG, 5000], [got.LT, 10000], [got.MT, 20000], [got.PZ, 10000]].every(([g, m]) => g && q0.find((q) => q.itemId === g.id)?.availableMilli === m), JSON.stringify(q0.map((q) => q.availableMilli)))

  // ---- H. the lab proves it can fail ----
  await resetMsg()
  const emptyCharge = await charge(1500).then(() => 'CONFIRMED', (e) => String(e).slice(0, 60))
  step('H1. negative control: F8 on an empty cart does NOT confirm; charge() throws instead of returning a time', emptyCharge !== 'CONFIRMED', emptyCharge)
  await page.keyboard.press('Escape')
  const timeoutThrows = await until(async () => false, 300, 50, 'never').then(() => false, () => true)
  step('H2. negative control: a wait that never becomes true throws (it can no longer pass silently)', timeoutThrows === true)
  step('H3. negative control: the oracle comparison rejects a wrong amount (76.43) and accepts the exact one (76.42)', money(lineCents(850, 8990)) === '76.42' && money(lineCents(850, 8990)) !== '76.43')
  await resetMsg()
  step('H4. negative control: with nothing refused the operator-visible refusal text is empty (a fixed label cannot satisfy a refusal check)', (await badText()) === '')
  const kgQuota0 = await quotaOf(got.KG)

  // ---- RS. cart reservation lifecycle (policy: a DRAFT or SUSPENDED cart holds its units; cancel releases; a confirmed sale consumes) ----
  await scan(got.KG.sku)
  await addQty('0.850')
  const heldKg = await quotaOf(got.KG)
  step('RS1. a kilogram line in an active cart reserves its quantity: available 5.000 -> 4.150 and nothing is consumed or sold', heldKg.availableMilli === 4150 && (await counts()).sale === 0, `${kgQuota0.availableMilli} -> ${heldKg.availableMilli}`)
  const cOut0 = await counts()
  await page.click('#cancelCart'); await page.getByRole('button', { name: 'Seguir vendiendo' }).click(); if (!await page.evaluate(() => window.runlyPos.current)) throw new Error('the sale was cancelled without confirming'); await page.click('#cancelCart'); await page.getByRole('button', { name: 'Sí, cancelar' }).click(); await page.waitForFunction(() => !window.runlyPos.current, null, { timeout: 5000 })
  const afterCancel = await quotaOf(got.KG), cOut1 = await counts()
  step('RS2. the operator\'s "Cancelar venta" releases the reservation locally (4.150 -> 5.000) without creating any sale, consumption, folio or outbox operation', afterCancel.availableMilli === 5000 && JSON.stringify(cOut0) === JSON.stringify(cOut1), `${heldKg.availableMilli} -> ${afterCancel.availableMilli}; ${JSON.stringify(cOut1)}`)
  await scan(got.PZ.sku); await scan(got.PZ.sku); await scan(got.PZ.sku)
  const heldPz = await quotaOf(got.PZ); await discard(); const freePz = await quotaOf(got.PZ)
  step('RS3. piece parity: three scans reserve 3 of 10 and cancelling releases them (10 -> 7 -> 10)', heldPz.availableMilli === 7000 && freePz.availableMilli === 10000, `${heldPz.availableMilli} -> ${freePz.availableMilli}`)
  const rc = must(await cartCmd('create'), 'create').v.cartId
  must(await cartCmd('add', { cartId: rc, itemId: got.KG.id, qty: '0.500' }), 'add 0.500')
  must(await cartCmd('suspend', { cartId: rc }), 'suspend'); const susp = await quotaOf(got.KG)
  const resumed = must(await cartCmd('resume', { cartId: rc }), 'resume'); const afterResume = await quotaOf(got.KG)
  must(await cartCmd('cancel', { cartId: rc }), 'cancel'); const afterCancel2 = await quotaOf(got.KG)
  step('RS4. a suspended cart keeps its hold (4.500), resuming returns it to DRAFT still holding, cancelling frees it (5.000)', susp.availableMilli === 4500 && resumed.v.state === 'DRAFT' && afterResume.availableMilli === 4500 && afterCancel2.availableMilli === 5000, `${susp.availableMilli}/${resumed.v.state}/${afterResume.availableMilli}/${afterCancel2.availableMilli}`)
  const abandoned = must(await cartCmd('create'), 'create').v.cartId
  must(await cartCmd('add', { cartId: abandoned, itemId: got.KG.id, qty: '0.850' }), 'add 0.850')
  await page.evaluate(() => window.runlyPos.clear()) // only the screen forgets it: the engine keeps the DRAFT cart
  const leaked = await quotaOf(got.KG)
  must(await cartCmd('cancel', { cartId: abandoned }), 'cancel abandoned'); const recovered = await quotaOf(got.KG)
  step('RS5. an abandoned (forgotten on screen) DRAFT cart legitimately keeps holding 0.850 kg until it is cancelled - this was the 2.100 vs 2.950 observation of the audit - and cancelling recovers it', leaked.availableMilli === 4150 && recovered.availableMilli === 5000, `${leaked.availableMilli} -> ${recovered.availableMilli}`)

  // ---- C. quantity capture through the UI ----
  await discard()
  await scan(got.PZ.sku); await scan(got.PZ.sku)
  step('C1. a piece item keeps the fast scan: two scans make two units on one line, no prompt', (await lines()) === 1 && (await capRow().count()) === 0, `${await lines()} lines`)
  await scan(got.KG.sku)
  const askedKg = (await capRow().count()) === 1
  step('C2. scanning a kilogram item adds NOTHING and asks for the quantity (no automatic 1 kg)', askedKg && (await lines()) === 1 && (await badText()) === '')
  const r3 = await tryQty('0.855')
  step('C3. an increment-incompatible quantity (0.855, step 0.010) is refused with the multiple-of-step message and nothing is added', r3.unchanged && /multiplo del incremento/i.test(r3.msg), r3.msg)
  const r4 = await tryQty('0.04')
  step('C4. below the minimum (0.04 < 0.050) is refused with the minimum message and nothing is added', r4.unchanged && /menor que el mínimo/i.test(r4.msg), r4.msg)
  await capRow().fill('0.850'); await page.waitForFunction(() => /Importe: \$76\.42/.test(document.querySelector('[data-scan-sensitive]')?.innerText ?? ''), null, { timeout: 5000, polling: 'raf' })
  const shown = await page.locator('[data-scan-sensitive]').innerText()
  step('C5. the capture row shows unit, price per unit, availability, increment and amount before adding', /kg/.test(shown) && /89\.9/.test(shown) && /Disponible en esta caja: 5 kg/.test(shown) && /incremento 0\.010/.test(shown) && /Importe: \$76\.42/.test(shown), shown.replace(/\s+/g, ' ').slice(0, 200))
  await capRow().press('Enter'); await page.waitForFunction(() => document.querySelectorAll('#lines li').length === 2, null, { timeout: 5000 })
  step('C6. Enter in the capture row adds the line and does NOT open or confirm a charge', (await lines()) === 2 && !(await box()), `${await lines()} lines`)
  await discard()

  // ---- D. the mandatory scenario: 0.850 kg on the scale, offline ----
  await scan(got.KG.sku)
  SIM.set('LABSCALE1', { mode: 'DYNAMIC', value: '0.850', unit: 'kg' })
  await page.click('button:has-text("Leer báscula")')
  await page.waitForFunction(() => /no estable|movimiento/i.test(document.querySelector('[data-scan-sensitive] .sub.bad')?.textContent ?? ''), null, { timeout: 5000, polling: 'raf' })
  step('D1. an unstable reading cannot be applied (button disabled, refusal shown, no line added)', (await page.locator('button:has-text("Aplicar peso")').isDisabled()) && (await lines()) === 0, await badText())
  SIM.set('LABSCALE1', { mode: 'STABLE', value: '0.850', unit: 'kg' })
  await page.click('button:has-text("Leer báscula")'); await applyEnabled() // the button re-enables only when the NEW reading is stable (the old text also says SIMULADA)
  const okRead = await page.locator('[data-scan-sensitive]').innerText()
  step('D2. a stable reading shows its origin as SIMULATED and stays pending until the operator applies it', /0\.85/.test(okRead) && /SIMULADA/.test(okRead) && !/no se puede aplicar/.test(okRead) && (await lines()) === 0 && !(await page.locator('button:has-text("Aplicar peso")').isDisabled()), okRead.replace(/\s+/g, ' ').slice(-170))
  await sleep(3500) // the product's own 3 s validity window must elapse; this is the thing under test, not a response time
  await resetMsg(); await page.click('button:has-text("Aplicar peso")')
  // Only the POS message line: the capture row keeps the (older) unstable-reading text of D1, which would satisfy the check by itself.
  const staleMsg = await page.waitForFunction(() => { const m = document.getElementById('posmsg'); return m.classList.contains('bad') && m.textContent.trim() ? m.textContent.trim() : false }, null, { timeout: 3000, polling: 'raf' }).then((h) => h.jsonValue()).catch(() => '')
  step('D3. a reading older than its 3 s validity is refused even though it was stable (refusal shown, no line)', (await lines()) === 0 && /caduc/i.test(staleMsg), staleMsg)
  await page.click('button:has-text("Leer báscula")'); await applyEnabled()
  await page.click('button:has-text("Aplicar peso")'); await page.waitForFunction(() => document.querySelectorAll('#lines li').length === 1, null, { timeout: 5000 })
  const kgCart = await curCart()
  const after = must(await cartCmd('get', { cartId: kgCart }), 'cart get').v
  const kgLine = after?.lines?.[0]
  step('D4. the confirmed 0.850 kg reading becomes the quantity (850 thousandths) with origin SCALE/SIMULATED and amount 76.42, and no charge starts', kgLine?.qtyMilli === 850 && kgLine?.qtySource?.kind === 'SCALE' && kgLine?.qtySource?.simulated === true && String(after?.totals?.totalAmount) === money(lineCents(850, 8990)) && !(await box()), JSON.stringify([kgLine?.qtyMilli, kgLine?.qtySource?.kind, after?.totals?.totalAmount]))
  const before = await counts()
  await charge()
  const post = await counts(); const kgSaleId = peek((db) => db.prepare('SELECT sale_id FROM sale ORDER BY created_at LIMIT 1').get().sale_id)
  const qd = await quotaOf(got.KG)
  step('D5. offline sale of 0.850 kg: exactly one sale, one payment, one folio, one consumption, one pending operation; quota 5 -> 4.150', post.sale - before.sale === 1 && post.sale_payment - before.sale_payment === 1 && post.folio_issued - before.folio_issued === 1 && post.stock_consumption - before.stock_consumption === 1 && post.outbox - before.outbox >= 1 && qd.availableMilli === 4150, `${JSON.stringify(post)} avail ${qd.availableText}`)
  const paidCancel = await cartCmd('cancel', { cartId: kgCart }); const qd2 = await quotaOf(got.KG)
  step('D6. a confirmed sale is never released by cancelling its cart: CART_PAID and the quota stays 4.150', !paidCancel.ok && /CART_PAID/.test(String(paidCancel.e)) && qd2.availableMilli === 4150, `${paidCancel.e} ${qd2.availableMilli}`)
  await page.evaluate(() => window.runlyPos.clear())

  // ---- F. documents of the fractional sale, financial scenario and idempotent consolidation ----
  const pv = (await D('preview', { kind: 'SALE', id: kgSaleId, paper: 80 })).v
  const rcpt = pv?.lines ? pv.lines.filter((l) => !l.logo).map((l) => l.t).join('\n') : ''
  step('F1. the receipt of the fractional sale shows the exact quantity with its three decimals (0.850 kg x 89.90), its unit and the amount 76.42 before any sync', /0\.850 kg x 89\.90\s+76\.42/.test(rcpt), rcpt.split('\n').filter((l) => /Frijol|kg|76\.4|TOTAL/i.test(l)).join(' | '))
  await login(B.users.supervisor, PIN.supervisor)
  const rq = await T('refundQuote', { saleId: kgSaleId }); const rqText = JSON.stringify(rq.v ?? rq.e)
  const rl0 = rq.v?.lines?.[0]
  step('F2. offline refund of the fractional sale is available since CP4: the quote shows the measured line as returnable with exact quantities (0.850 kg, 76.42)', rl0?.returnable === true && rl0?.availableQty === '0.850' && rl0?.availableAmount === '76.42' && !/FRACTIONAL_REFUND_NOT_AVAILABLE/.test(rqText), rqText.slice(0, 200))
  await login(B.users.cashier, PIN.cashier)
  B.faults.offline = false
  await sync(); const s2 = await sync()
  const o1 = await B.db.posOrder.findMany({ where: { companyId: B.company.id }, include: { lines: true, payments: true } })
  const kgBal1 = await bal(KG), cq1 = await centralQuota(KG)
  const free1 = Number(kgBal1) - (Number(cq1.assigned) - Number(cq1.consumed))
  step('F3. consolidation of the financial scenario: one order, one payment at 76.42, one line of 0.85 kg; commercial stock 25 -> 24.150; quota granted 5, consumed 0.850', o1.length === 1 && o1[0].payments.length === 1 && o1[0].lines.length === 1 && o1[0].totalAmount.toFixed(2) === '76.42' && o1[0].lines[0].quantity.toString() === '0.85' && kgBal1 === '24.15' && cq1.assigned.toString() === '5' && cq1.consumed.toString() === '0.85', `orders ${o1.length}, stock ${kgBal1}, quota ${cq1.consumed}/${cq1.assigned}`)
  step('F4. the repeated sync adds no effect: still one order, one payment, stock 24.150, consumed 0.850', o1.length === 1 && (await B.db.posOrder.count({ where: { companyId: B.company.id } })) === 1 && (await B.db.posPayment.count({ where: { order: { companyId: B.company.id } } })) === 1 && (await bal(KG)) === '24.15' && (await centralQuota(KG)).consumed.toString() === '0.85' && s2.ok, `second sync ${JSON.stringify(s2.v?.summary?.commercial ?? null).slice(0, 120)}`)
  const termQ = await quotaOf(got.KG)
  step('F5. stock concepts after consolidation: total existence 24.150, quota remaining 4.150 (granted 5 - consumed 0.850), free central inventory 20.000 (existence - remaining quota), cart reservation 0 (terminal shows 4.150 available)', free1 === 20 && termQ.availableMilli === 4150 && (await counts()).sale === 1, `total ${kgBal1}; remaining ${Number(cq1.assigned) - Number(cq1.consumed)}; free ${free1}; terminal ${termQ.availableText}`)
  B.faults.offline = true
  const rcpt2 = (await D('preview', { kind: 'SALE', id: kgSaleId, paper: 80 })).v?.lines?.filter((l) => !l.logo).map((l) => l.t).join('\n') ?? ''
  step('F6. the receipt is identical after the sale was consolidated (documents are not rewritten by sync)', rcpt2 === rcpt && rcpt.length > 0)
  const g1 = await T('refundBegin', { attemptId: crypto.randomUUID(), saleId: kgSaleId }); const g1r = g1.ok ? await T('refund', { attemptId: g1.v.attemptId, lines: [{ lineId: rl0.lineId, qty: '0.851', disposition: 'RESALABLE' }], reason: { code: 'DEFECT', text: null }, approver: { userId: B.users.supervisor, pin: PIN.supervisor } }) : g1
  step('G1. an excess refund (0.851 of 0.850 kg) is refused by the runtime with nothing recorded (contingency and Edge refund gates are covered by tests/fractional_refund.rs and the Edge verifiers)', g1r.ok === false && /REFUND_EXCEEDS_QUANTITY/.test(JSON.stringify(g1r)), JSON.stringify(g1r).slice(0, 160))

  // ---- E. litre, metre, mixed cart; refusal and exact exhaustion ----
  await scan(got.PZ.sku); await scan(got.LT.sku); await addQty('2.5'); await scan(got.MT.sku); await addQty('3.75'); await scan(got.KG.sku); await addQty('1.200')
  const mixed = must(await cartCmd('get', { cartId: await curCart() }), 'cart get').v
  const oracleC = lineCents(1000, 1500) + lineCents(2500, 4000) + lineCents(3750, 1250) + lineCents(1200, 8990)
  step('E1. a mixed cart (piece, 2.5 L, 3.75 m, 1.200 kg) totals the independent oracle', mixed?.lines?.length === 4 && String(mixed?.totals?.totalAmount) === money(oracleC), `${mixed?.totals?.totalAmount} vs ${money(oracleC)}`)
  await charge()
  await scan(got.KG.sku)
  const kgBefore = await quotaOf(got.KG)
  const over = await tryQty('3.000'); const kgAfterOver = await quotaOf(got.KG)
  const cartNow = must(await cartCmd('get', { cartId: await curCart() }), 'cart get').v
  step('E2. a quantity above the remaining quota (3.000 > 2.950) is refused with the quota message, the cart stays empty and the quota is unchanged', over.unchanged && /cupo/i.test(over.msg) && (cartNow.lines?.length ?? 0) === 0 && kgBefore.availableMilli === 2950 && kgAfterOver.availableMilli === 2950, `${over.msg} | avail ${kgBefore.availableMilli} -> ${kgAfterOver.availableMilli}`)
  await addQty('2.950'); await charge()
  const qEnd = await quotaOf(got.KG)
  step('E3. exact exhaustion: the last 2.950 kg leaves the quota at exactly 0', qEnd.availableMilli === 0, JSON.stringify([qEnd.availableMilli, qEnd.availableText]))
  await scan(got.KG.sku); const minRefused = await tryQty('0.050')
  step('E4. with the quota at 0 even the minimum is refused with the quota message and nothing is added', minRefused.unchanged && /cupo/i.test(minRefused.msg) && (await lines()) === 0, minRefused.msg)
  await discard()

  // ---- R. restart with pending operations, then final consolidation ----
  const preRestart = await counts()
  await kill(); await launch(); await login(B.users.cashier, PIN.cashier)
  const sv = await inv('storage_verify'); const postRestart = await counts()
  const rcpt3 = (await D('preview', { kind: 'SALE', id: kgSaleId, paper: 80 })).v?.lines?.filter((l) => !l.logo).map((l) => l.t).join('\n') ?? ''
  step('R1. after a restart with pending operations, sales, payments, consumption, folios and outbox are intact and storage verifies', JSON.stringify(postRestart) === JSON.stringify(preRestart) && preRestart.sale === 3 && preRestart.outbox >= 2 && sv.v?.ok === true, JSON.stringify(preRestart))
  step('R2. the fractional receipt survives the restart byte for byte, and the quota is still 0.000 (no resurrected units)', rcpt3 === rcpt && (await quotaOf(got.KG)).availableMilli === 0)
  B.faults.offline = false
  const s1r = await sync(); const s2r = await sync()
  const orders = await B.db.posOrder.findMany({ where: { companyId: B.company.id }, include: { lines: true, payments: true } })
  step('X1. consolidation: three sales are three orders with one payment each, the 0.850 kg one still at 76.42', orders.length === 3 && orders.every((o) => o.payments.length === 1) && orders.some((o) => o.lines.some((l) => l.productId === KG.id && l.quantity.toString() === '0.85' && o.totalAmount.toFixed(2) === '76.42')), `${orders.length} orders ${JSON.stringify(s1r.v?.summary?.commercial ?? null).slice(0, 120)}`)
  step('X2. the repeated sync adds nothing: three orders, kilogram stock 25 - 0.850 - 1.200 - 2.950 = 20, piece stock 39', (await B.db.posOrder.count({ where: { companyId: B.company.id } })) === 3 && (await bal(KG)) === '20' && (await bal(PZ)) === '39' && s2r.ok, `kg ${await bal(KG)} pz ${await bal(PZ)}`)
  const qc = await centralQuota(KG)
  step('X3. the central quota reads consumed 5 of 5 (0.850 + 1.200 + 2.950)', qc.consumed.toString() === '5' && qc.assigned.toString() === '5', `${qc.consumed}/${qc.assigned}`)
  step('X4. litre and metre balances dropped by exactly what was sold', (await bal(LT)) === '47.5' && (await bal(MT)) === '96.25', `${await bal(LT)} / ${await bal(MT)}`)

  // ---- P. performance (offline, same data copy, release when built); only verified, completed actions are counted ----
  const n = Number(process.env.LAB_PERF_SALES ?? 50)
  const quotaTopUp = async () => {
    B.faults.offline = false
    for (const [p, q] of [[LT, '30'], [KG, '15']]) { const r = await admin('POST', '/pos/commercial/quotas', { outletId: B.outletA, terminalId: T1, productId: p.id, quantity: q, requestId: await B.uuid() }); if (r.status !== 200) throw new Error(`QUOTA_TOPUP ${p.sku} ${r.status}`) }
    await sync(); B.faults.offline = true
  }
  async function perfPass(label) {
    const m = { catalogLookup: [], preview: [], capture: [], cartUpdate: [], confirmF8: [], confirmEnter: [], weightRead: [], weightApply: [] }
    const c0 = await counts()
    let t = performance.now(); const found = await item(LT); if (!found) throw new Error('CATALOG_LOOKUP_EMPTY'); m.catalogLookup.push(performance.now() - t)
    for (let i = 0; i < n; i++) {
      await scan(got.LT.sku)
      await capRow().waitFor({ timeout: 5000 })
      t = performance.now(); await capRow().fill('0.100')
      await page.waitForFunction(() => /Importe: \$4\.00/.test(document.querySelector('[data-scan-sensitive]')?.innerText ?? ''), null, { timeout: 5000, polling: 'raf' }); m.preview.push(performance.now() - t) // includes the 120 ms input debounce of the UI
      t = performance.now(); await capRow().press('Enter')
      await page.waitForFunction(() => document.querySelectorAll('#lines li').length === 1, null, { timeout: 5000, polling: 'raf' }); m.capture.push(performance.now() - t)
      const cart = await page.evaluate(() => window.runlyPos.current)
      const upd = await page.evaluate(async (a) => { const s = performance.now(); const r = await window.runlyPos.cart('setQty', a); const ms = performance.now() - s; window.runlyPos.render(r); return { ms, total: r?.totals?.totalAmount } }, { cartId: cart.cartId, lineId: (await cartCmd('get', { cartId: cart.cartId })).v.lines[0].lineId, qty: '0.150' })
      if (upd.total !== '6.00') throw new Error(`CART_UPDATE_WRONG_TOTAL ${upd.total}`)
      m.cartUpdate.push(upd.ms)
      const r = await charge(); m.confirmF8.push(r.ms); m.confirmEnter.push(r.confirmMs)
    }
    const c1 = await counts()
    if (c1.sale - c0.sale !== n || c1.stock_consumption - c0.stock_consumption !== n || c1.sale_payment - c0.sale_payment !== n) throw new Error(`PERF_PASS_INCOMPLETE ${label}: ${JSON.stringify(c0)} -> ${JSON.stringify(c1)}`)
    SIM.set('LABSCALE1', { mode: 'STABLE', value: '0.100', unit: 'kg' })
    const nw = Math.min(n, 30)
    for (let i = 0; i < nw; i++) {
      await scan(got.KG.sku); await capRow().waitFor({ timeout: 5000 })
      t = performance.now(); await page.click('button:has-text("Leer báscula")'); await applyEnabled(); m.weightRead.push(performance.now() - t)
      t = performance.now(); await page.click('button:has-text("Aplicar peso")')
      await page.waitForFunction(() => document.querySelectorAll('#lines li').length === 1, null, { timeout: 5000, polling: 'raf' }); m.weightApply.push(performance.now() - t)
      const line = (await cartCmd('get', { cartId: await curCart() })).v.lines[0]
      if (line.qtyMilli !== 100 || line.qtySource?.kind !== 'SCALE') throw new Error(`WEIGHT_NOT_APPLIED ${JSON.stringify([line.qtyMilli, line.qtySource?.kind])}`)
      await discard()
    }
    const s = (a) => ({ n: a.length, p50: Number(pct(a, 0.5).toFixed(1)), p95: Number(pct(a, 0.95).toFixed(1)), max: Number(Math.max(...a).toFixed(1)) })
    return { label, salesVerified: n, ...Object.fromEntries(Object.entries(m).map(([k, v]) => [k, s(v)])) }
  }
  await quotaTopUp()
  await login(B.users.cashier, PIN.cashier)
  await discard()
  metrics.debug = await perfPass('debug')
  // Consolidation of the n debug sales (online, timed): every one must arrive exactly once.
  B.faults.offline = false
  const ordersBefore = await B.db.posOrder.count({ where: { companyId: B.company.id } })
  const tc = performance.now(); await sync(); const consolMs = performance.now() - tc
  const ordersAfter = await B.db.posOrder.count({ where: { companyId: B.company.id } })
  metrics.consolidation = { sales: n, ms: Number(consolMs.toFixed(0)), ordersDelta: ordersAfter - ordersBefore }
  if (ordersAfter - ordersBefore !== n) throw new Error(`CONSOLIDATION_INCOMPLETE ${ordersAfter - ordersBefore} of ${n}`)
  B.faults.offline = true
  if (WITH_RELEASE) {
    if (!existsSync(RELEASE_LAB_EXE)) throw new Error('RELEASE_LAB_MISSING')
    await kill(); REL.prepare(dataDir); dataDir = REL.data
    const pki = labCerts(join(REL.root, 'pki'), 'f05c0'), tlsProxy = await labTlsProxy(B.apiUrl, pki.good) // the release build only syncs over HTTPS: a TLS terminator in front of the lab central
    try {
      await launch({ exe: RELEASE_LAB_EXE, env: { ...REL.env, RUNLY_LR_LAB_CA_PEM: pki.ca } }); await login(B.users.cashier, PIN.cashier); await discard()
      metrics.release = await perfPass('release')
      const rl = metrics.release
      step('P1. release build, offline, 50+ verified sales: F8 to "Venta confirmada" p95 under 300 ms', rl.salesVerified >= 50 && rl.confirmF8.p95 < 300, JSON.stringify({ n: rl.confirmF8.n, p50: rl.confirmF8.p50, p95: rl.confirmF8.p95, enterToConfirmP95: rl.confirmEnter.p95 }))
      // CP3-D: the same consolidation, measured with the release build (the n release sales reach the central exactly once)
      B.faults.offline = false
      const rob = await B.db.posOrder.count({ where: { companyId: B.company.id } })
      // The HTTPS front is a new address of the same instance: a supervisor approves it (D1 refuses silent changes).
      const rt = performance.now(); must(await inv('sync_run', { baseUrl: `https://localhost:${tlsProxy.port}`, real: true, approver: { userId: B.users.supervisor, pin: PIN.supervisor } }), 'sync_run'); const rms = performance.now() - rt
      const roa = await B.db.posOrder.count({ where: { companyId: B.company.id } })
      metrics.consolidationRelease = { sales: n, ms: Number(rms.toFixed(0)), ordersDelta: roa - rob }
      step('P2. release build: the 50 verified offline sales consolidate at the central exactly once (one order each)', roa - rob === n, JSON.stringify(metrics.consolidationRelease))
      B.faults.offline = true
    } finally { await kill().catch(() => { /* gone */ }); tlsProxy?.server?.close(); REL.cleanup(); dataDir = DATA }
  } else step('P0. release pass skipped on request (LAB_SKIP_RELEASE): no release performance evidence', false, 'run without LAB_SKIP_RELEASE for the closing evidence')
  console.log('PERF', JSON.stringify(metrics))
} catch (e) { failed = true; console.log('LAB ERROR', e?.stack ?? e) } finally {
  await kill().catch(() => { /* gone */ }); await SIM.stop().catch(() => { /* stopped */ }); await B.stop().catch(() => { /* stopped */ })
  const oneNoteAfter = onenote()
  step('Z1. no OneNote process was started by this lab', oneNoteAfter <= oneNoteBefore, `${oneNoteBefore} -> ${oneNoteAfter}`)
  const missing = REQUIRED.filter((id) => !seen.has(id))
  if (missing.length) { failed = true; console.log(`FAIL required steps never ran: ${missing.join(', ')}`) }
  rmSync(ROOT, { recursive: true, force: true, maxRetries: 3 })
  console.log(failed ? 'F05C0 POS LAB FAILED' : 'F05C0 POS LAB OK')
  process.exit(failed ? 1 : 0)
}
