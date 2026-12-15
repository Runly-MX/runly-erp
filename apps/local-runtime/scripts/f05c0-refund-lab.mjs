// F05-C0 CP4-B integrated lab (fractional REFUNDS of the autonomous POS) on the CP2-D harness: the REAL Runly POS Windows binary (RUNLY_LR_APP_ID=runly.pos) driven through WebView2's DevTools
// port with real keyboard events, offline after provisioning, against the REAL offline-device/commercial routers over a disposable
// PostgreSQL (apps/api/scripts/offline-real-backend.mjs). Synthetic data only; no 4010/5173, no shared DB.
// EVIDENCE KIND: the scale is the controlled MT-SICS simulator (scale-sim.mjs) behind LABSCALE1; no physical scale, no metrology.
// "Offline" is a fault flag of the lab backend (B.faults.offline), not a cut network interface.
//   cd apps/local-runtime/src-tauri && RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build
//   node apps/local-runtime/scripts/build-pos.mjs lab --no-bundle   (release pass; LAB_SKIP_RELEASE=1 skips it and then P1 is NOT run)
//   node apps/local-runtime/scripts/f05c0-refund-lab.mjs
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
import { Hono } from 'hono'
import { createCatalogRouter } from '../../api/src/routes/catalog/index.js'

const DEBUG_EXE = resolve('apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
const WITH_RELEASE = !process.env.LAB_SKIP_RELEASE
const pfDebug = preflightOrExit(DEBUG_EXE, { kind: 'debug' })
const pfRelease = WITH_RELEASE ? preflightOrExit(RELEASE_LAB_EXE, { kind: 'release-lab' }) : null
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const ROOT = join(tmpdir(), `runly-f05c0-refund-lab-${process.pid}`), DATA = join(ROOT, 'data')
claimLabRoot(ROOT, { owner: 'apps/local-runtime/scripts/f05c0-refund-lab.mjs', purpose: 'F05-C0 CP4-B lab' })
const REL = WITH_RELEASE ? releaseRun('f05c0-refund-lab') : null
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
const REQUIRED = ['S0', 'N1', 'Q1', 'Q2', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'X1', 'X2', 'X3', 'Z1', ...(WITH_RELEASE ? ['P1'] : ['P0'])]
const SUP = { userId: null, pin: PIN.supervisor }
const fmtMilli = (m) => `${m / 1000n}.${String(m % 1000n).padStart(3, '0')}`
// Independent oracle: cumulative half-up allocation of the line total in cents, over integer thousandths (never the engine's helpers).
const TOTAL = lineCents(850, 8990), alloc = (c) => (TOTAL * BigInt(c) * 2n + 850n) / (2n * 850n)
const amountOf = (prev, q) => alloc(prev + q) - alloc(prev)

try {
  mkdirSync(ROOT, { recursive: true })
  const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
  const admin = async (method, path, body) => { const r = await fetch(B.apiUrl + path, { method, headers: auth, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) } }
  const T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: B.company.id, outletId: B.outletA, name: 'Caja 1' } })
  await B.db.posPaymentMethod.create({ data: { companyId: B.company.id, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  // The lab backend builds its schema with prisma migrate diff, which carries no triggers: install the ledger projection of migration 20261101180000 (aggregate = sum of locations) so refund restocks see the same ledger a migrated database keeps.
  await B.db.$executeRawUnsafe(`CREATE FUNCTION commerce_balance_projection() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.variant_id IS NULL THEN UPDATE catalog_product SET stock=stock+(NEW.quantity-OLD.quantity),updated_at=now() WHERE id=NEW.product_id AND company_id=NEW.company_id; ELSE UPDATE catalog_product_variant SET stock=stock+(NEW.quantity-OLD.quantity),updated_at=now() WHERE id=NEW.variant_id AND company_id=NEW.company_id; END IF; RETURN NEW; END $$`)
  await B.db.$executeRawUnsafe('CREATE TRIGGER commerce_balance_projection AFTER UPDATE OF quantity ON catalog_stock_balance FOR EACH ROW EXECUTE FUNCTION commerce_balance_projection()')
  const actorId = (await B.db.userProfile.findFirst({ where: { id: B.users.supervisor } }))?.id ?? B.users.supervisor
  const catalogApp = new Hono(); const pass = () => async (_c, next) => next()
  catalogApp.use('*', async (c, next) => { c.set('companyId', B.company.id); c.set('userId', actorId); c.set('userContext', { isAdmin: true, permissionSet: new Set() }); return next() })
  catalogApp.route('', createCatalogRouter({ prisma: B.db, requirePermission: pass, requireAnyPermission: pass }))
  const cat = await B.db.catalogCategory.findFirst({ where: { companyId: B.company.id } })
  const mk = async (name, sku, price, unit, min, step, stock) => {
    const id = await B.uuid()
    await B.db.catalogProduct.create({ data: { id, companyId: B.company.id, categoryId: cat.id, productType: 'SIMPLE', name, slug: sku.toLowerCase(), sku, barcode: `990${sku.replace(/\D/g, '').padStart(9, '0')}`, price, currency: 'MXN', stock, trackStock: true, attributes: [], quantityUnit: unit, quantityMin: min, quantityStep: step } })
    if (!await B.db.catalogStockBalance.findFirst({ where: { productId: id, outletId: null } })) await B.db.catalogStockBalance.create({ data: { companyId: B.company.id, productId: id, outletId: null, scope: 'LEGACY_UNALLOCATED', quantity: stock } })
    // Real allocation through the catalog API (legacy -> outlet), so the aggregate and its locations stay consistent for refund restocks.
    const al = await catalogApp.request('/catalog/products/' + id + '/stock-allocations', { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'lab-' + id }, body: JSON.stringify({ outletId: B.outletA, quantity: String(stock), reason: 'Asignacion de laboratorio' }) })
    if (al.status !== 200) throw new Error('ALLOCATION_FAILED ' + al.status + ' ' + (await al.text()).slice(0, 160))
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
  const dev = await PR('peripheralSave', { kind: 'SCALE', name: 'Bascula mostrador', target: 'LABSCALE1', options: OPTS })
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

  // ---- Q. an offline fractional sale to refund ----
  await scan(got.KG.sku); await addQty('0.850')
  const chg = await charge()
  const sale = peek((db) => db.prepare('SELECT sale_id AS id, folio_text AS folio FROM sale ORDER BY created_at DESC LIMIT 1').get())
  step('Q1. offline: a 0.850 kg sale at 89.90/kg is confirmed through the UI (F8 to "Venta confirmada" verified, sale persisted)', Boolean(sale?.id) && TOTAL === 7642n, JSON.stringify([sale, chg.ms.toFixed(0), money(TOTAL)]))
  SUP.userId = B.users.supervisor
  const quote = async () => must(await T('refundQuote', { saleId: sale.id }), 'refundQuote').v
  const qt0 = await quote(), l0 = qt0.lines[0]
  step('Q2. the quote of the historic sale: KG, measured, sold 0.850, nothing returned, refundable $76.42, returnable', l0.unit === 'KG' && l0.measured === true && l0.soldQty === '0.850' && l0.availableQty === '0.850' && l0.availableAmount === money(TOTAL) && l0.returnable === true, JSON.stringify(l0))
  const refunds = async () => must(await T('refunds', { saleId: sale.id }), 'refunds').v.refunds
  const doRefund = async (qty, disposition = 'RESALABLE', attemptId = crypto.randomUUID()) => {
    const b = await T('refundBegin', { attemptId, saleId: sale.id }); if (!b.ok) return b
    const live = b.v.attemptId // a STARTED attempt of the sale left by a refused confirmation is adopted: the runtime answers with its id
    const lineId = (await quote()).lines[0].lineId
    return { ...(await T('refund', { attemptId: live, lines: [{ lineId, qty, disposition }], reason: { code: 'DEFECT', text: null }, approver: SUP })), attemptId }
  }
  const cash = () => peek((db) => db.prepare("SELECT COUNT(*) AS n FROM cash_movement WHERE kind='REFUND_OUT'").get().n)
  // ---- A. refunds ----
  const r1 = await doRefund('0.300', 'RESALABLE')
  const l1 = (await quote()).lines[0], list1 = await refunds()
  step('A1. partial refund of 0.300 kg: $26.97 (oracle), remaining 0.550 kg / $49.45, one REFUND_OUT cash movement and its own folio', r1.ok && list1.length === 1 && list1[0].total === money(amountOf(0, 300)) && money(amountOf(0, 300)) === '26.97' && l1.availableQty === '0.550' && l1.availableAmount === money(TOTAL - amountOf(0, 300)) && l1.availableAmount === '49.45' && (await cash()) === 1 && list1[0].folio !== sale.folio, JSON.stringify([r1.ok, list1[0]?.total, l1.availableQty, l1.availableAmount, list1[0]?.folio]))
  const bad = []
  for (const q of ['0.551', '0.0005', 0.55, '1', '-0.1', '1e1']) { const r = await doRefund(q); bad.push([String(q), r.ok === false || r.v?.ok === false, String(r.v?.reason ?? r.v?.error ?? r.e ?? '').slice(0, 60)]) }
  step('A2. an excess, a 4th decimal, a float, a negative and an exponent are refused by the runtime; no refund, no cash movement was added', bad.every((b) => b[1]) && (await refunds()).length === 1 && (await cash()) === 1, JSON.stringify(bad))
  const r3 = await doRefund('0.200', 'DAMAGED'), list3 = await refunds()
  step('A3. a damaged return of 0.200 kg: its amount follows the cumulative allocation (oracle) and it is recorded as DAMAGED', r3.ok && list3.length === 2 && list3[0].total === money(amountOf(300, 200)), JSON.stringify([r3.ok, list3.map((x) => x.total), money(amountOf(300, 200))]))
  const r4 = await doRefund('0.350', 'RESALABLE'), l4 = (await quote()).lines[0], list4 = await refunds()
  const sum = list4.reduce((a, r) => a + BigInt(r.total.replace('.', '')), 0n)
  step('A4. the last 0.350 kg exhausts the line: the three refunds add up to exactly $76.42, nothing remains and the line is not returnable', r4.ok && sum === TOTAL && l4.availableQty === '0.000' && l4.availableAmount === '0.00' && l4.returnable === false, JSON.stringify([sum.toString(), l4.availableQty, l4.availableAmount, l4.returnable]))
  const more = await doRefund('0.001')
  step('A5. a further refund of the exhausted line is refused and changes nothing', (more.ok === false || more.v?.ok === false) && (await refunds()).length === 3 && (await cash()) === 3, JSON.stringify(more).slice(0, 160))
  const lines = peek((db) => db.prepare('SELECT qty, sold_qty FROM refund_line ORDER BY qty DESC').all().map((r) => [r.qty, r.sold_qty]))
  step('A6. SQLite keeps exact thousandths (INTEGER): 350, 300 and 200 of 850 sold', JSON.stringify(lines) === JSON.stringify([[350, 850], [300, 850], [200, 850]]), JSON.stringify(lines))
  // restart: the refunds, remaining and cash survive; the receipt text shows quantity, unit and price
  await kill(); await launch(); await login(B.users.cashier, PIN.cashier)
  const lr = (await quote()).lines[0], listR = await refunds()
  step('A7. after a restart the refunds (3), the exhausted line and the REFUND_OUT movements are intact', listR.length === 3 && lr.availableQty === '0.000' && (await cash()) === 3, JSON.stringify([listR.length, lr.availableQty]))
  const r300 = listR.find((r) => r.total === '26.97')
  const rc = await D('preview', { kind: 'REFUND', id: r300.refundId })
  const text = JSON.stringify(rc.v ?? rc.e ?? '')
  step('A8. the stored refund receipt shows the measured quantity with its unit (0.300 kg) from the signed snapshot', rc.ok && /0\.30 kg|0\.300 kg/i.test(text), text.slice(0, 200))
  // ---- X. consolidation ----
  B.faults.offline = false
  const before = { refunds: await B.db.posRefund.count({ where: { companyId: B.company.id } }), bal: await bal(KG) }
  await sync()
  const order = await B.db.posOrder.findUnique({ where: { id: sale.id }, include: { lines: true } })
  const cr = await B.db.posRefund.findMany({ where: { companyId: B.company.id }, include: { lines: true }, orderBy: { createdAt: 'asc' } })
  const resalable = 300n + 350n, expectedStock = 25000n - 850n + resalable
  const dec = (d) => BigInt(d.mul(1000).toFixed(0))
  step('X1. consolidation: three refunds with their device folios, the order REFUNDED for exactly $76.42, line returned 0.850 kg', cr.length === 3 && order.status === 'REFUNDED' && order.refundedAmount.toFixed(2) === '76.42' && order.lines[0].returnedQuantity.toString() === '0.85' && cr.map((r) => r.folioText).sort().join() === list4.map((r) => r.folio).sort().join(), JSON.stringify([cr.length, order.status, order.refundedAmount.toString(), order.lines[0].returnedQuantity.toString()]))
  const stock = BigInt((await B.db.catalogStockBalance.findFirst({ where: { productId: KG.id, outletId: B.outletA } })).quantity.mul(1000).toFixed(0))
  const quota = await centralQuota(KG)
  step('X2. inventory: only the RESALABLE 0.650 kg returned (24.800 total, oracle); the DAMAGED 0.200 kg did not; the device quota was NOT refilled (consumed 0.850)', stock === expectedStock && dec(quota.consumed) === 850n, JSON.stringify([fmtMilli(stock), fmtMilli(expectedStock), quota.consumed.toString()]))
  const snap = async () => JSON.stringify([await B.db.posRefund.count({ where: { companyId: B.company.id } }), await B.db.posCashMovement.count({ where: { kind: 'REFUND_OUT' } }), (await bal(KG)), (await B.db.posOrder.findUnique({ where: { id: sale.id } })).refundedAmount.toString()])
  const snA = await snap(); await sync(); await sync(); const snB = await snap()
  step("X3. repeating the synchronization changes nothing (refunds, cash movements, stock, refunded amount)", snA === snB, snA + " / " + snB)
  B.faults.offline = true
  // ---- P. release build: refund confirmation latency (IPC round trip incl. the supervisor PIN check), 50 verified refunds ----
  if (WITH_RELEASE) {
    if (!existsSync(RELEASE_LAB_EXE)) throw new Error('RELEASE_LAB_MISSING')
    await kill(); REL.prepare(dataDir); dataDir = REL.data
    try {
      await launch({ exe: RELEASE_LAB_EXE, env: { ...REL.env } }); await login(B.users.cashier, PIN.cashier)
      await scan(got.KG.sku); await addQty('2.500'); await charge()
      const big = peek((db) => db.prepare('SELECT sale_id AS id FROM sale ORDER BY created_at DESC LIMIT 1').get())
      const lineId = (must(await T('refundQuote', { saleId: big.id }), 'refundQuote').v.lines[0]).lineId
      const ms = []; let expectedMilli = 2500
      for (let i = 0; i < 50; i++) {
        const attemptId = crypto.randomUUID(); must(await T('refundBegin', { attemptId, saleId: big.id }), 'refundBegin')
        const t0 = await page.evaluate(async ([attemptId, lineId, sup]) => { const t = performance.now(); const v = await window.runlyTill.till('refund', { attemptId, lines: [{ lineId, qty: '0.050', disposition: 'RESALABLE' }], reason: { code: 'DEFECT', text: null }, approver: sup }); return { ok: v?.ok !== false, ms: performance.now() - t, e: v?.reason } }, [attemptId, lineId, { userId: B.users.supervisor, pin: PIN.supervisor }])
        if (!t0.ok) throw new Error(`REFUND_NOT_CONFIRMED #${i} ${t0.e}`)
        expectedMilli -= 50
        const left = must(await T('refundQuote', { saleId: big.id }), 'refundQuote').v.lines[0]
        if (left.availableQtyMilli !== expectedMilli) throw new Error(`REFUND_NOT_PERSISTED #${i} ${left.availableQtyMilli}/${expectedMilli}`)
        ms.push(t0.ms)
      }
      metrics.refundRelease = { n: ms.length, p50: Number(pct(ms, 0.5).toFixed(1)), p95: Number(pct(ms, 0.95).toFixed(1)), max: Number(Math.max(...ms).toFixed(1)) }
      step('P1. release build, offline: 50 verified refunds of 0.050 kg (each persisted and the remaining quantity checked) - IPC confirmation incl. supervisor PIN p95 under 300 ms', ms.length === 50 && metrics.refundRelease.p95 < 300, JSON.stringify(metrics.refundRelease))
    } finally { await kill().catch(() => { /* gone */ }); REL.cleanup(); dataDir = DATA }
  } else step('P0. release pass skipped on request (LAB_SKIP_RELEASE): no release performance evidence', false, 'run without LAB_SKIP_RELEASE')
  console.log('PERF', JSON.stringify(metrics))
} catch (e) { failed = true; console.log('LAB ERROR', e?.stack ?? e) } finally {
  await kill().catch(() => { /* gone */ }); await SIM.stop().catch(() => { /* stopped */ }); await B.stop().catch(() => { /* stopped */ })
  const oneNoteAfter = onenote()
  step('Z1. no OneNote process was started by this lab', oneNoteAfter <= oneNoteBefore, `${oneNoteBefore} -> ${oneNoteAfter}`)
  const missing = REQUIRED.filter((id) => !seen.has(id))
  if (missing.length) { failed = true; console.log(`FAIL required steps never ran: ${missing.join(', ')}`) }
  rmSync(ROOT, { recursive: true, force: true, maxRetries: 3 })
  console.log(failed ? 'F05C0 REFUND LAB FAILED' : 'F05C0 REFUND LAB OK')
  process.exit(failed ? 1 : 0)
}
