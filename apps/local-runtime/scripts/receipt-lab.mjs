// F02-D integrated lab: receipts, local printing, print jobs, history, cut documents and recovery on the POS binary
// (RUNLY_LR_APP_ID=runly.pos), driven through WebView2's DevTools port with real keyboard/mouse events, against the
// REAL offline-device/commercial routers over a disposable PostgreSQL (apps/api/scripts/offline-real-backend.mjs).
// No printer hardware: jobs go to the Windows virtual printer "Microsoft Print to PDF", whose output file the debug
// build takes from RUNLY_LR_PRINT_OUTPUT_DIR (never a dialog). Synthetic data only; no 4010/5173, no real DB.
//   cd apps/local-runtime/src-tauri
//   RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build
//   node apps/local-runtime/scripts/build-pos.mjs lab   (release-lab build; release pass in a marked per-run folder, scripts/lab-release.mjs)
//   node apps/local-runtime/scripts/receipt-lab.mjs     LAB_SHOTS=<dir>  LAB_PRODUCTS=1000|10000  LAB_PERF_SALES=30
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, rmSync, readFileSync, readdirSync, statSync, mkdirSync, cpSync } from 'node:fs'
import { randomUUID, createHash } from 'node:crypto'
import { deflateSync } from 'node:zlib'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { RELEASE_LAB_EXE, releaseRun, freeLabPort } from './lab-release.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { preflightOrExit } from './lab-preflight.mjs'
import { tap } from './lab-ui.mjs'

const DEBUG_EXE = resolve(process.env.LAB_EXE ?? 'apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(DEBUG_EXE, { kind: 'debug' })
// Release pass: the release-lab build in its own marked per-run folder (scripts/lab-release.mjs, F02-F).
const RELEASE_EXE = RELEASE_LAB_EXE
const REL = releaseRun('receipt-lab')
const RELEASE_DIR = REL.data
const ROOT = join(tmpdir(), `runly-f02d-lab-${process.pid}`)
const DATA = join(ROOT, 'data'), PRINT_OUT = join(ROOT, 'printed'), EXPORT_OUT = join(ROOT, 'exported')
const SHOTS = process.env.LAB_SHOTS ?? join(tmpdir(), 'runly-f02d-shots')
const PRODUCTS = Number(process.env.LAB_PRODUCTS ?? 1000)
const CDP = await freeLabPort()
const PDF_PRINTER = 'Microsoft Print to PDF'
const out = { metrics: { products: PRODUCTS } }
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 260)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 120) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const med = (a) => { const v = [...a].sort((x, y) => x - y); return v[Math.floor(v.length / 2)] }
const p95 = (a) => { const v = [...a].sort((x, y) => x - y); return v[Math.min(v.length - 1, Math.floor(v.length * 0.95))] }
const PIN = { cashier: '735204', plain: '618273', supervisor: '482913' }
const pdfs = () => (existsSync(PRINT_OUT) ? readdirSync(PRINT_OUT).filter((f) => f.endsWith('.pdf')) : [])
const pdfOk = (job) => until(async () => { const f = join(PRINT_OUT, `${job}.pdf`); return existsSync(f) && statSync(f).size > 800 && readFileSync(f).subarray(0, 5).toString() === '%PDF-' }, 15000, 250)

/** 96x32 grayscale PNG (black bar on white): a valid logo under the instance and device rules. */
function labLogo(wide = 96) {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)) } return ~c >>> 0 }
  const chunk = (type, data) => { const t = Buffer.from(type), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(data.length); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([l, t, data, c]) }
  const [w, h] = [wide, 32], ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0
  const raw = Buffer.alloc((w + 1) * h, 255); for (let y = 0; y < h; y++) { raw[y * (w + 1)] = 0; if (y >= 8 && y < 24) for (let x = 8; x < w - 8; x++) raw[y * (w + 1) + 1 + x] = 0 }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
/** Row counts of the commercial tables, read from a COPY of the store after the process is gone. */
function effects() {
  const copy = join(ROOT, `peek-${Date.now()}`); cpSync(DATA, copy, { recursive: true })
  const db = new DatabaseSync(join(copy, 'store.db'))
  try { return Object.fromEntries(['sale', 'sale_payment', 'stock_consumption', 'cash_movement', 'journal', 'folio_issued', 'outbox'].map((t) => [t, db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n])) } finally { db.close(); rmSync(copy, { recursive: true, force: true }) }
}

if (!existsSync(DEBUG_EXE)) throw new Error('Build the debug POS binary first (see header)')
// LAB_SKIP_RELEASE=1 runs every functional step without the release pass and never touches RELEASE_DIR.
const WITH_RELEASE = !process.env.LAB_SKIP_RELEASE
mkdirSync(SHOTS, { recursive: true })
const B = await startRealBackend({ products: PRODUCTS })

let app, browser, page
async function launch({ env = {}, exe = DEBUG_EXE } = {}) {
  const t0 = Date.now()
  app = spawn(exe, [], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: join(ROOT,'wv2'), RUNLY_LR_DATA_DIR: DATA, RUNLY_LR_FAULT: '', RUNLY_LR_PRINT_FAULT: '', RUNLY_LR_PRINT_OUTPUT_DIR: PRINT_OUT, RUNLY_LR_EXPORT_DIR: EXPORT_OUT, ...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok, 60000)
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`), 30000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyPos && window.runlyTill && window.runlyDocs), null, { timeout: 30000 })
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
const D = wrap(([a, x]) => window.__TAURI_INTERNALS__.invoke('pos_doc', { action: a, args: x ?? {} }).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const PR = wrap(([a, x]) => window.__TAURI_INTERNALS__.invoke('pos_print', { action: a, args: x ?? {} }).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const why = (r) => r.e ?? r.v?.reason ?? r.v?.error ?? JSON.stringify(r.v).slice(0, 120)
const sync = () => inv('sync_run', { baseUrl: B.apiUrl, real: true })
const login = async (user, pin) => { const r = await inv('identity_login', { userId: user, pin }); await page.evaluate(() => window.runly.refresh()); await sleep(300); return r }
const msg = () => page.evaluate(() => document.getElementById('posmsg').textContent)
const box = () => page.evaluate(() => { const b = document.getElementById('chargebox'); return b.hidden ? '' : b.textContent })
const tillout = () => page.evaluate(() => document.getElementById('tillout').textContent)
async function scan(code) { await page.focus('#scan'); await page.fill('#scan', ''); await page.keyboard.type(code, { delay: 0 }); await page.keyboard.press('Enter'); await sleep(80) }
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
/** UI sale (F8, exact cash, Enter). Returns the confirmed sale as the runtime reports it. */
async function uiSale(code) {
  await page.evaluate(() => window.runlyPos.clear()); await scan(code)
  await page.keyboard.press('F8')
  await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 })
  await page.click('#chargebox button:has-text("Exacto")'); await page.focus('#chargebox input.cash'); await page.keyboard.press('Enter')
  await until(async () => /Venta confirmada/.test(await box()), 10000, 50)
  return (await T('sales', { limit: 1 })).v.sales[0]
}
const jobsOf = async (saleId) => (await D('jobs', { docId: saleId, limit: 20 })).v?.jobs ?? []
const settled = (saleId) => until(async () => { const j = (await jobsOf(saleId))[0]; return j && !['QUEUED', 'SENDING'].includes(j.state) && j }, 15000, 150)
const setPrinter = async (cfg) => { const cur = (await D('printer')).v.printer; return D('printerSet', { printer: PDF_PRINTER, paper: 80, columns: 48, marginMm: 0, mode: 'AUTO', ...cfg, version: cur.version }) }
const shot = async (name) => { for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); await page.screenshot({ path: join(SHOTS, `f02d-${name}-${scheme}.png`) }) } await page.emulateMedia({ colorScheme: 'light' }) }

try {
  rmSync(ROOT, { recursive: true, force: true }); mkdirSync(PRINT_OUT, { recursive: true }); mkdirSync(EXPORT_OUT, { recursive: true })
  const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
  const admin = async (method, path, body) => { const go = () => fetch(B.apiUrl + path, { method, headers: auth, body: body ? JSON.stringify(body) : undefined }); const r = await go().catch(() => go()); // an idle keep-alive socket may have been closed by the server: retry once
    return { status: r.status, body: await r.json().catch(() => ({})) } }
  const T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: B.company.id, outletId: B.outletA, name: 'Caja 1' } })
  const [SK3, SK4] = (await Promise.all([3, 4].map((k) => B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[k] } })))).map((p) => p.sku)
  const s1 = await admin('POST', '/pos/commercial/series', { outletId: B.outletA, terminalId: T1, code: 'LAB-C01', issuer: 'DEVICE' })
  const logo = labLogo()
  const prof = await admin('PUT', '/pos/commercial/receipt-profile', { version: 0, businessName: 'Abarrotes Laboratorio', address: 'Calle Ejemplo 1, Ciudad', phone: '555 000 0000', taxId: 'XAXX010101000', thanks: 'Gracias por su compra', returnPolicy: 'Cambios con este comprobante dentro de 7 dias', showLogo: true, paperWidth: 80, logoPngBase64: logo.toString('base64') })
  const badLogo = await admin('PUT', '/pos/commercial/receipt-profile', { version: 1, logoPngBase64: Buffer.concat([logo, Buffer.from('trailing')]).toString('base64') })
  step('S0. lab setup: device series LAB-C01; the admin saves receipt profile v1 with a valid PNG logo; a logo with trailing bytes is refused', s1.status === 200 && prof.status === 200 && prof.body.data?.version === 1 && badLogo.status === 400, `${s1.status} ${prof.status} v${prof.body.data?.version} bad=${badLogo.status}`)

  // ---- 1. Provision + first sync installs the profile and the logo ----
  await launch()
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: B.company.id, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.plain, pin: PIN.plain }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
  const first = await sync()
  const rp = first.v?.summary?.commercial?.receiptProfile
  step('D1. provisioning + first sync install receipt profile v1 with its logo (validated again on the device)', prov.ok && rp?.installed === true && rp.version === 1 && rp.logo === true, JSON.stringify(rp ?? first.e ?? prov.e).slice(0, 160))
  await kill(); B.faults.offline = true
  await launch()

  // ---- 2. Printer manager: only pos.settings.manage; the virtual PDF printer is not offered for tickets ----
  await login(B.users.cashier, PIN.cashier)
  const cashierSet = await setPrinter({})
  await login(B.users.supervisor, PIN.supervisor)
  await tap(page, '#tillPrinter')
  await page.waitForSelector('#tillform select[aria-label="Impresora"]', { timeout: 8000 })
  const pdfOpt = await page.evaluate((n) => { const o = [...document.querySelectorAll('#tillform select[aria-label="Impresora"] option')].find((x) => x.value === n); return o ? { disabled: o.disabled, text: o.textContent } : null }, PDF_PRINTER)
  await shot('printer-manager')
  const autoNoPrinter = await D('printerSet', { printer: null, paper: 80, mode: 'AUTO', version: (await D('printer')).v.printer.version })
  const set1 = await setPrinter({})
  const stale = await D('printerSet', { printer: PDF_PRINTER, paper: 58, mode: 'AUTO', version: 0 })
  step('D2. printer config: a cashier cannot change it; the UI lists the PDF printer disabled ("pide archivo"); AUTO without printer and a stale version are refused; the supervisor sets it', !cashierSet.ok && pdfOpt?.disabled === true && /pide archivo/.test(pdfOpt.text) && /PRINTER_REQUIRED/.test(why(autoNoPrinter)) && set1.ok && set1.v.printer.mode === 'AUTO' && /VERSION_CONFLICT/.test(why(stale)), `${why(cashierSet)} | ${JSON.stringify(pdfOpt)} | ${why(autoNoPrinter)} | ${why(stale)}`)
  const test = await D('enqueue', { kind: 'TEST' }); const testRun = test.ok ? await PR('print', { jobId: test.v.jobId }) : test
  step('D3. "Imprimir prueba" produces a real spool job (Print to PDF, output file of the lab) reported as SUBMITTED, never as printed', testRun.ok && testRun.v.job.state === 'SUBMITTED' && Number.isInteger(testRun.v.job.spoolJob) && await pdfOk(test.v.jobId), JSON.stringify(testRun.v?.job ?? testRun.e).slice(0, 160))

  // ---- 3. Sale with AUTO printing ----
  await page.locator('#tillform button:has-text("Cerrar")').first().click() // F04-C: an open devices panel blocks reads into the sale
  await login(B.users.cashier, PIN.cashier)
  await page.fill('#openFund', '500.00'); await page.press('#openFund', 'Enter') // AirFlow opening card
  await until(async () => (await T('current')).v?.state === 'OPEN')
  const tSale = Date.now(); const sale1 = await uiSale(SK3); out.metrics.debugUiSaleMs = Date.now() - tSale
  const j1 = await settled(sale1.saleId)
  await until(async () => /Enviado a la impresora/.test(await box()), 8000)
  const panel = await box()
  await shot('after-sale')
  step('P1. a UI sale confirms first, then its AUTO job (inserted in the sale transaction) is sent: one job, original (not copy), SUBMITTED, the panel says "Enviado a la impresora (no confirmado)"', sale1?.folio === 'LAB-C01-00000001' && j1?.origin === 'AUTO' && j1.copy === false && j1.state === 'SUBMITTED' && (await jobsOf(sale1.saleId)).length === 1 && /no confirmado/.test(panel) && await pdfOk(j1.jobId), `${sale1?.folio} ${JSON.stringify(j1).slice(0, 120)} | ${panel.slice(0, 120)}`)
  const det = (await D('sale', { saleId: sale1.saleId })).v
  step('P2. the receipt snapshot is v2: header from profile v1 (business, address, tax id, outlet/terminal, logo hash), presentation and the terminal local time; integrity verifies', det.receipt.contract === 'runly.receipt-snapshot/v2' && det.receipt.profileVersion === 1 && det.receipt.header?.businessName === 'Abarrotes Laboratorio' && det.receipt.header.taxId === 'XAXX010101000' && det.receipt.header.terminalName && /^[0-9a-f]{64}$/.test(det.receipt.header.logoSha256 ?? '') && typeof det.receipt.localTime === 'string' && det.receiptIntact === true, JSON.stringify(det.receipt.header).slice(0, 200))
  const pv80 = (await D('preview', { kind: 'SALE', id: sale1.saleId, paper: 80 })).v, pv58 = (await D('preview', { kind: 'SALE', id: sale1.saleId, paper: 58 })).v
  const txt = (p) => p.lines.filter((l) => !l.logo).map((l) => l.t)
  const fits = (p, n) => txt(p).every((t) => [...t].length <= n)
  const body80 = txt(pv80).join('\n')
  step('P3. preview 80 mm (48 col) and 58 mm (32 col): logo first, every line fits, folio primary, business header, no-CFDI notice, return policy; HTML escapes and embeds the logo', pv80.lines[0].logo && fits(pv80, 48) && fits(pv58, 32) && body80.includes('LAB-C01-00000001') && body80.includes('Abarrotes Laboratorio') && /comprobante fiscal|CFDI/i.test(body80) && body80.includes('Cambios con este comprobante') && /data:image\/png;base64,/.test(pv80.html), `${pv80.columns}/${pv58.columns} cols, ${pv80.lines.length} lines`)

  // ---- 4. Operator confirmation, reprint without commercial effects ----
  await page.click('#chargebox button:has-text("Nueva venta")')
  await page.keyboard.press('F10'); await page.waitForSelector('#tillout li.pick', { timeout: 8000 })
  await page.click(`#tillout li.pick:has-text("${sale1.folio}")`)
  await page.waitForSelector('#tillout pre.receipt', { timeout: 8000 })
  await shot('sale-detail')
  await page.click('#tillout button:has-text("Si salio el papel")')
  const confirmed = await until(async () => (await jobsOf(sale1.saleId))[0]?.state === 'PRINTED_CONFIRMED', 6000)
  // R08: a reprint is a supervisor action (pos.receipts.reprint is assigned explicitly; the lab cashier does not hold it)
  await kill(); const fx0 = effects(); await launch(); await login(B.users.supervisor, PIN.supervisor)
  const cur0 = (await T('current')).v, hist0 = (await inv('local_history', { limit: 500 })).v.items.length
  await page.keyboard.press('F10'); await page.waitForSelector('#tillout li.pick', { timeout: 8000 }); await page.click(`#tillout li.pick:has-text("${sale1.folio}")`)
  await page.waitForSelector('#tillout button:has-text("Reimprimir copia")', { timeout: 8000 })
  await page.keyboard.press('Control+P'); await answer('Cliente pidio copia')
  const rj = await until(async () => { const j = (await jobsOf(sale1.saleId)).find((x) => x.origin === 'REPRINT'); return j && j.state !== 'SENDING' && j.state !== 'QUEUED' && j })
  const cur1 = (await T('current')).v, hist1 = (await inv('local_history', { limit: 500 })).v.items
  await kill(); const fx1 = effects(); await launch(); await login(B.users.cashier, PIN.cashier)
  step('R1. "Si salio el papel" -> PRINTED_CONFIRMED (only a person confirms paper); Ctrl+P on a printed sale is a REPRINT copy with the reason on the paper', confirmed && rj?.copy === true && rj.state === 'SUBMITTED' && /Reimpresion .* por .*Cliente pidio copia/.test(rj.note ?? ''), JSON.stringify(rj).slice(0, 200))
  step('R2. the reprint changed nothing commercial: same rows in sale/payment/stock/cash/journal/folio/outbox, same expected cash and sales count, no journal entry', JSON.stringify(fx0) === JSON.stringify(fx1) && cur0.summary.expected === cur1.summary.expected && cur0.salesCount === cur1.salesCount && hist1.length === hist0 && !hist1.some((h) => /reprint/i.test(h.type)), `${JSON.stringify(fx0)} vs ${JSON.stringify(fx1)} | journal ${hist0}->${hist1.length}`)

  // ---- 5. Faults: fail / offline keep the sale and let the operator retry ----
  await kill(); await launch({ env: { RUNLY_LR_PRINT_FAULT: 'fail' } }); await login(B.users.cashier, PIN.cashier)
  const sale2 = await uiSale(SK4); const j2 = await settled(sale2.saleId)
  const m2 = await until(async () => { const t = await msg(); return /No se imprimio/.test(t) && t }, 6000)
  step('F1. a failing printer: the sale is confirmed with its folio, the job is FAILED with a stable code, the operator is told the sale is recorded', sale2?.folio === 'LAB-C01-00000002' && j2?.state === 'FAILED' && j2.error === 'PRINT_FAULT_INJECTED' && /venta esta registrada/.test(m2 || ''), `${sale2?.folio} ${j2?.state} ${j2?.error} | ${m2}`)
  await kill(); await launch({ env: { RUNLY_LR_PRINT_FAULT: 'offline' } }); await login(B.users.cashier, PIN.cashier)
  const off = await PR('print', { jobId: j2.jobId })
  await kill(); await launch(); await login(B.users.cashier, PIN.cashier)
  await page.keyboard.press('F11'); await page.waitForSelector('#tillout li', { timeout: 8000 })
  await page.click('#tillout li:has-text("PRINTER_OFFLINE") button:has-text("Reintentar"), #tillout li:has-text("fuera de linea") button:has-text("Reintentar")')
  const j2b = await until(async () => { const j = (await jobsOf(sale2.saleId))[0]; return j.state === 'SUBMITTED' && j })
  step('F2. offline printer -> FAILED PRINTER_OFFLINE; "Reintentar" from the jobs list (F11) sends the SAME job: still one job, still the original, attempts 3', off.v?.job?.error === 'PRINTER_OFFLINE' && j2b?.jobId === j2.jobId && j2b.copy === false && j2b.attempts === 3 && (await jobsOf(sale2.saleId)).length === 1 && await pdfOk(j2.jobId), `${why(off)} | ${JSON.stringify(j2b).slice(0, 140)}`)

  // ---- 6. Crash right after the spooler accepted the job -> UNKNOWN, never retried automatically ----
  await kill(); await launch({ env: { RUNLY_LR_PRINT_FAULT: 'abort-after' } }); await login(B.users.cashier, PIN.cashier)
  await page.evaluate(() => window.runlyPos.clear()); await scan(SK3); await page.keyboard.press('F8')
  await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 })
  await page.click('#chargebox button:has-text("Exacto")'); await page.focus('#chargebox input.cash'); await page.keyboard.press('Enter')
  await until(async () => { try { await fetch(`http://127.0.0.1:${CDP}/json/version`); return false } catch { return true } }, 15000)
  await kill(); await launch(); await login(B.users.cashier, PIN.cashier)
  const sale3 = (await T('sales', { limit: 1 })).v.sales[0]
  await sleep(1500)
  const j3 = (await jobsOf(sale3.saleId))
  const retryUnknown = await PR('print', { jobId: j3[0]?.jobId })
  await page.keyboard.press('F11'); await page.waitForSelector('#tillout li', { timeout: 8000 })
  await shot('jobs-unknown')
  step('U1. process killed after the spooler accepted the job: after restart the sale exists once (folio 3), its job is UNKNOWN (INTERRUPTED_WHILE_SENDING), not retried; a dispatch of UNKNOWN is refused', sale3?.folio === 'LAB-C01-00000003' && j3.length === 1 && j3[0].state === 'UNKNOWN' && j3[0].attempts === 1 && j3[0].error === 'INTERRUPTED_WHILE_SENDING' && /JOB_NOT_DISPATCHABLE/.test(why(retryUnknown)) && await pdfOk(j3[0].jobId), `${sale3?.folio} ${JSON.stringify(j3[0]).slice(0, 140)} | ${why(retryUnknown)}`)
  await page.click('#tillout li:has-text("Resultado desconocido") button:has-text("Si salio el papel")')
  // F04-B: an UNKNOWN job is a supervisor's decision; the screen asks for one (id + PIN for this call only).
  await page.waitForSelector('#tillform input[placeholder="PIN del supervisor"]', { timeout: 6000 })
  const askedSup = (await jobsOf(sale3.saleId))[0].state === 'UNKNOWN'
  await page.fill('#tillform input[placeholder="ID del supervisor"]', B.users.supervisor); await page.fill('#tillform input[placeholder="PIN del supervisor"]', PIN.supervisor)
  await page.click('#tillform button:has-text("Autorizar")')
  const j3b = await until(async () => { const j = (await jobsOf(sale3.saleId))[0]; return j.state === 'PRINTED_CONFIRMED' && j }, 6000)
  const after3 = await D('enqueue', { kind: 'SALE', id: sale3.saleId, origin: 'MANUAL' })
  const j3c = (await jobsOf(sale3.saleId)).find((j) => j.jobId === after3.v?.jobId)
  step('U2. resolving UNKNOWN asks for a supervisor (nothing changes until one authorizes); with the supervisor PIN it is PRINTED_CONFIRMED by that supervisor; any later print of that sale is a copy (two originals are never printed)', askedSup && j3b && j3b.resolvedBy === B.users.supervisor && j3c?.copy === true, `asked=${askedSup} ${j3b?.state} by=${j3b?.resolvedBy === B.users.supervisor ? 'supervisor' : j3b?.resolvedBy} copy=${j3c?.copy}`)
  await D('resolve', { jobId: after3.v.jobId, outcome: 'CANCEL' })

  // ---- 7. Export ----
  await page.keyboard.press('F10'); await page.waitForSelector('#tillout li.pick', { timeout: 8000 }); await page.click(`#tillout li.pick:has-text("${sale1.folio}")`)
  await page.waitForSelector('#tillout button:has-text("Exportar HTML")', { timeout: 8000 })
  await page.click('#tillout button:has-text("Exportar HTML")'); await sleep(500); await page.keyboard.press('Control+E')
  const exported = await until(async () => { const f = readdirSync(EXPORT_OUT); const pdf = f.find((x) => x.endsWith('.pdf')), html = f.find((x) => x.endsWith('.html')); return pdf && html && statSync(join(EXPORT_OUT, pdf)).size > 800 && { pdf, html } }, 15000, 250)
  const html = exported ? readFileSync(join(EXPORT_OUT, exported.html), 'utf8') : ''
  step('X1. export HTML and PDF (Ctrl+E, silent through the virtual printer) to the export folder; the HTML is the same document with the folio, header and notice and no script', exported && html.includes('LAB-C01-00000001') && html.includes('Abarrotes Laboratorio') && !/<script/i.test(html) && readFileSync(join(EXPORT_OUT, exported.pdf)).subarray(0, 5).toString() === '%PDF-', JSON.stringify(exported))

  // ---- 8. History: keyset pages, filters, permissions ----
  await login(B.users.supervisor, PIN.supervisor); await setPrinter({ mode: 'MANUAL' }); await login(B.users.cashier, PIN.cashier)
  for (let i = 0; i < 28; i++) { const c = (await prepCart([[{ code: SK4 }, 1]])).v; const r = await chargeDirect(c, '1000.00'); if (!r.ok) { step('H0. bulk sales', false, why(r)); break } }
  const queuedAfterManual = (await D('jobs', { state: 'QUEUED', limit: 200 })).v.jobs.length
  await page.keyboard.press('F10'); await page.waitForSelector('#tillout li.pick', { timeout: 8000 })
  const page1 = await page.locator('#tillout li.pick').count()
  await page.click('#tillout button:has-text("Mostrar mas")'); await until(async () => (await page.locator('#tillout li.pick').count()) > page1, 6000)
  const allRows = await page.locator('#tillout li.pick').count()
  await shot('history')
  const h1 = (await D('history', { limit: 25 })).v, h2 = (await D('history', { limit: 25, after: h1.next })).v
  const ids = [...h1.sales, ...h2.sales].map((s) => s.saleId)
  const byFolio = (await D('history', { folio: 'LAB-C01-00000002' })).v.sales
  const failedF = (await D('history', { print: 'NONE', limit: 100 })).v.sales.length
  const minT = (await D('history', { minTotal: '999999.00' })).v.sales.length
  await login(B.users.plain, PIN.plain); const plainHist = await D('history', {}); await login(B.users.cashier, PIN.cashier)
  step('H1. 31 sales: the UI shows 25 then "Mostrar mas" adds the rest; keyset pages have no duplicates; folio/print-state/amount filters work; MANUAL mode creates no job; an operator without pos.orders.read is refused', page1 === 25 && allRows === 31 && new Set(ids).size === ids.length && ids.length === 31 && byFolio.length === 1 && byFolio[0].folio === 'LAB-C01-00000002' && failedF === 28 && minT === 0 && queuedAfterManual === 0 && !plainHist.ok, `ui ${page1}/${allRows} keyset ${ids.length} folio ${byFolio.length} none ${failedF} queued ${queuedAfterManual} plain ${why(plainHist)}`)

  const byOp = (await D('history', { operatorId: B.users.cashier, limit: 100 })).v.sales.length, byOther = (await D('history', { operatorId: B.users.supervisor })).v.sales.length
  const pending = (await D('history', { limit: 100 })).v.sales.every((s) => s.sync === 'PENDING_SYNC')
  const refund = await T('refund', { saleId: sale1.saleId })
  step('H2. operator filter (31 by the cashier, 0 by the supervisor); every sale reads pending sync (none is claimed synced); a refund is refused: not available offline', byOp === 31 && byOther === 0 && pending && !refund.ok, `${byOp}/${byOther} pending=${pending} refund ${why(refund)}`)

  // ---- 9. Close through the UI and print the cut document ----
  const expNow = (await T('current')).v.summary.expected
  await page.keyboard.press('F7'); await answer(expNow)
  await page.waitForSelector('#tillform button:has-text("Cerrar caja")', { timeout: 6000 }); await page.click('#tillform button:has-text("Cerrar caja")')
  await page.waitForSelector('#tillout pre.receipt', { timeout: 8000 })
  const cutText = await tillout()
  await shot('cut-document')
  const sid = (await T('sessions')).v.sessions.find((s) => s.state === 'CLOSED').sessionId
  await login(B.users.plain, PIN.plain); const plainCut = await D('enqueue', { kind: 'CASH_CLOSE', id: sid }); await login(B.users.cashier, PIN.cashier)
  await tap(page, '#tillCloses'); await page.waitForSelector('#tillout li.pick', { timeout: 8000 }); await page.click('#tillout li.pick')
  await page.waitForSelector('#tillout button:has-text("Imprimir corte")', { timeout: 8000 }); await page.keyboard.press('Control+P')
  const cutJob = await until(async () => { const j = (await D('jobs', { docId: sid })).v.jobs[0]; return j && j.state === 'SUBMITTED' && j })
  const c1 = { expected: /Efectivo esperado/.test(cutText), diff: /Diferencia\s+0\.00/.test(cutText), closedBy: /Cerro\s+Cajero/.test(cutText), notice: /No es un comprobante fiscal/.test(cutText.replace(/\s+/g, ' ')) } // the notice wraps at 48 columns
  step('C1. closing from the UI shows the cut document (expected, counted, difference, opened/closed by name, local time, not a fiscal receipt); Ctrl+P prints it; an operator without pos.caja.close cannot', Object.values(c1).every(Boolean) && cutJob?.docKind === 'CASH_CLOSE' && await pdfOk(cutJob.jobId) && !plainCut.ok, `${JSON.stringify(c1)} ${cutText.replace(/\s+/g, ' ').slice(-260)} | ${cutJob?.state} | plain ${why(plainCut)}`)

  // ---- 9b. Price, tax and template change after the sale: issued documents keep what was issued ----
  const lines = async () => (await D('preview', { kind: 'SALE', id: sale1.saleId, paper: 80 })).v.lines.map((l) => l.t ?? 'LOGO').join('\n')
  const before = await lines()
  B.faults.offline = false // the lab backend refuses every request while "offline", the admin's too
  await B.db.catalogProduct.update({ where: { id: B.ids.simple[3] }, data: { price: '99.00', commercialTaxRate: '8.0000', priceVersion: { increment: 1 } } })
  const prof2 = await admin('PUT', '/pos/commercial/receipt-profile', { version: 1, businessName: 'Nombre Nuevo SA', thanks: 'Vuelva pronto' })
  const sy2 = await sync(); B.faults.offline = true
  const rp2 = sy2.v?.summary?.commercial?.receiptProfile, local3 = (await inv('local_catalog_search', { query: SK3, limit: 2 })).v?.items?.[0]
  const after = await lines()
  step('S1. after the sale the server changes price (99.00, checked on the device) and tax (8%), profile v2 ("Nombre Nuevo SA") installs, and the issued receipt renders byte-for-byte the same (old name, price, tax)', prof2.status === 200 && rp2?.version === 2 && local3?.price === '99.00' && after === before && after.includes('Abarrotes Laboratorio') && !after.includes('Nombre Nuevo'), `profile ${prof2.status} v${rp2?.version} price ${local3?.price} same=${after === before}`)

  // ---- 10. Restart keeps documents, jobs and history; storage verifies; nothing leaks at rest ----
  await kill(); await launch(); await login(B.users.cashier, PIN.cashier)
  const all = (await D('jobs', { limit: 200 })).v.jobs, hAfter = (await D('history', { limit: 100 })).v.sales.length, sv = await inv('storage_verify')
  step('Z1. after a restart: 31 sales in history, every job keeps its final state (none SENDING), storage verifies', hAfter === 31 && all.every((j) => j.state !== 'SENDING') && sv.v?.ok === true, `${hAfter} sales, ${all.length} jobs, verify ${sv.v?.ok}`)
  await kill()
  const raw = ['store.db', 'store.db-wal'].map((f) => join(DATA, f)).filter(existsSync).map((f) => readFileSync(f).toString('latin1'))
  step('Z2. sealed at rest: no receipt notice, tendered amounts or cut bodies in store.db/WAL (the profile text and job notes are not sealed, see report)', !raw.some((t) => t.includes('No es un CFDI') || t.includes('"tendered"') || t.includes('"counted"')))

  // ---- 6a. R04/R05: the logo a receipt was issued with survives a logo change AND a restored backup that lost it ----
  {
    const sha = (b) => createHash('sha256').update(b).digest('hex')
    const peek = (sql, ...a) => { const c = join(ROOT, `peek-${Date.now()}`); cpSync(DATA, c, { recursive: true }); const d = new DatabaseSync(join(c, 'store.db')); try { return d.prepare(sql).get(...a) } finally { d.close(); rmSync(c, { recursive: true, force: true }) } }
    B.faults.offline = false // the lab simulated an unreachable central from S1 on; the instance is needed for the logo history
    const profL = await B.db.posReceiptProfile.findUnique({ where: { companyId: B.company.id } }), logoA = profL.logoSha256, logoB = labLogo(64)
    const putB = await admin('PUT', '/pos/commercial/receipt-profile', { version: profL.version, logoPngBase64: logoB.toString('base64') })
    const syB = await sync()
    const centralKept = await B.db.posReceiptLogoAsset.count({ where: { companyId: B.company.id } })
    await kill(); const fxL0 = effects()
    const hadA = peek('SELECT count(*) c FROM brand_asset WHERE sha256=?', logoA).c
    const dbw = new DatabaseSync(join(DATA, 'store.db')); try { dbw.exec('DROP TRIGGER IF EXISTS brand_asset_no_delete'); dbw.prepare('DELETE FROM brand_asset WHERE sha256=?').run(logoA) } finally { dbw.close() } // the restored copy lost the old logo
    await launch(); await login(B.users.supervisor, PIN.supervisor)
    const detail = () => lines()
    const lostText = await detail()
    const syR = await sync()
    await kill(); const fxL1 = effects()
    const after = { a: peek('SELECT count(*) c FROM brand_asset WHERE sha256=?', logoA).c, b: peek('SELECT count(*) c FROM brand_asset WHERE sha256=?', sha(logoB)).c, cur: peek("SELECT logo_sha256 s FROM receipt_profile WHERE company_id=?", B.company.id).s }
    await launch(); await login(B.users.supervisor, PIN.supervisor)
    const backText = await detail()
    B.faults.offline = true // back to the offline section the rest of the lab runs in
    step('L1. R04/R05 historical logo: after the business changes its logo the instance keeps the old one by hash; a restored register that lost it prints "Copia incompleta" (no other logo substituted), asks the instance for exactly that hash, recovers it verified, the current logo stays the new one, and the reprint is faithful again - no commercial effect',
      putB.status === 200 && centralKept >= 2 && hadA === 1 && /Copia incompleta/.test(lostText) && !/LOGO/.test(lostText) && syR.ok && after.a === 1 && after.b === 1 && after.cur === sha(logoB) && !/Copia incompleta/.test(backText) && /LOGO/.test(backText) && JSON.stringify(fxL0) === JSON.stringify(fxL1),
      `put ${putB.status} syB ${syB.ok} syR ${syR.ok} lostLogoLine ${/LOGO/.test(lostText)} backLogoLine ${/LOGO/.test(backText)} curIsB ${after.cur === sha(logoB)} | central assets ${centralKept} | had A ${hadA} | lost notice ${/Copia incompleta/.test(lostText)} | recovered ${JSON.stringify(after)} | notice after ${/Copia incompleta/.test(backText)} | effects same ${JSON.stringify(fxL0) === JSON.stringify(fxL1)}`)
  }

  // ---- 6b. R08 on the autonomous register: MANDATORY policy with 2 copies, an UNKNOWN result without automatic resend after a restart, the authorized local exception and its idempotent consolidation ----
  await kill(); await launch(); await login(B.users.supervisor, PIN.supervisor)
  const pol0 = (await D('printPolicy')).v?.policy
  const polSet = await D('printPolicySet', { version: pol0?.version ?? 0, mandatory: { SALE: true, CANCELLATION: true, REFUND: true }, copies: 2 })
  await login(B.users.cashier, PIN.cashier); await T('open', { opId: randomUUID(), opening: '500.00' }) // the cut of C1 closed the till
  const sale4 = await uiSale(SK4); const j4 = await settled(sale4.saleId)
  const auto4 = (await jobsOf(sale4.saleId)).filter((j) => j.origin === 'AUTO')
  const cancel4 = await D('resolve', { jobId: j4?.jobId, outcome: 'CANCEL' })
  step('R08-W1. mandatory SALE policy with 2 copies on the autonomous Windows register: ONE automatic job with TWO per-copy results sent to the spooler (never "physically printed"); the cashier cannot cancel a mandatory job', polSet.ok && auto4.length === 1 && auto4[0].copies === 2 && auto4[0].copyResults?.length === 2 && auto4[0].copyResults.every((c) => c.state === 'SUBMITTED') && auto4[0].state !== 'PRINTED_CONFIRMED' && !cancel4.ok, `${why(polSet)} jobs=${auto4.length} copies=${auto4[0]?.copies} results=${JSON.stringify(auto4[0]?.copyResults)} cancel=${why(cancel4)}`)
  await kill(); await launch({ env: { RUNLY_LR_PRINT_FAULT: 'abort-after' } }); await login(B.users.cashier, PIN.cashier)
  await page.evaluate(() => window.runlyPos.clear()); await scan(SK3); await page.keyboard.press('F8')
  await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 })
  await page.click('#chargebox button:has-text("Exacto")'); await page.focus('#chargebox input.cash'); await page.keyboard.press('Enter')
  await until(async () => { try { await fetch(`http://127.0.0.1:${CDP}/json/version`); return false } catch { return true } }, 15000)
  await kill(); await launch(); await login(B.users.cashier, PIN.cashier)
  const sale5 = (await T('sales', { limit: 1 })).v.sales[0]
  await sleep(3000)
  const j5 = await jobsOf(sale5.saleId), filesBefore = readdirSync(PRINT_OUT).length
  await kill(); await launch(); await login(B.users.cashier, PIN.cashier); await sleep(3000)
  const j5b = await jobsOf(sale5.saleId)
  step('R08-W2. crash right after the spooler accepted a mandatory 2-copy job: after TWO restarts the sale exists once, the job is UNKNOWN, no automatic resend (same attempts, no new spooler output), no second job', sale5?.saleId !== sale4.saleId && j5.length === 1 && j5[0].state === 'UNKNOWN' && j5b.length === 1 && j5b[0].state === 'UNKNOWN' && j5b[0].attempts === j5[0].attempts && readdirSync(PRINT_OUT).length === filesBefore, `${JSON.stringify(j5.map((j) => [j.state, j.attempts, j.copyResults]))} files ${filesBefore}->${readdirSync(PRINT_OUT).length}`)
  await kill(); await launch({ env: { RUNLY_LR_PRINT_FAULT: 'fail' } }); await login(B.users.cashier, PIN.cashier)
  const sale6 = await uiSale(SK4); const j6 = await settled(sale6.saleId)
  const exCashier = await D('printException', { jobId: j6?.jobId, reason: 'Impresora averiada, se entrega ticket manual' })
  await login(B.users.supervisor, PIN.supervisor)
  const exShort = await D('printException', { jobId: j6?.jobId, reason: 'no' })
  const ex1 = await D('printException', { jobId: j6?.jobId, reason: 'Impresora averiada, se entrega ticket manual' })
  const ex2 = await D('printException', { jobId: j6?.jobId, reason: 'Impresora averiada, se entrega ticket manual' })
  const sRows = await T('sales', { limit: 5 })
  const [rsy1, rsy2] = [await sync(), await sync()] // offline section: central unreachable here by design (and its sales reconcile after the S1 price/tax change), so central consolidation is NOT asserted in this lab
  step('R08-W3. the local exception for a failed mandatory job: refused to a cashier and without a real reason, accepted once for a supervisor (repeat is idempotent), the sale is untouched; central consolidation is NOT asserted here (offline lab, sales reconcile after S1); it is covered by pos-device-cancellation-postgres and pos-print-policy-postgres, not on Windows real', !exCashier.ok && !exShort.ok && ex1.ok && ex2.ok && sRows.ok && rsy1.ok && rsy2.ok, `ex1=${ex1.ok} ex2=${ex2.ok} sync=${rsy1.ok}/${rsy2.ok} cashier=${why(exCashier).slice(0, 30)} short=${why(exShort).slice(0, 30)} job=${ex1.v?.job?.state}`)
  const pol1 = (await D('printPolicy')).v?.policy; await D('printPolicySet', { version: pol1?.version ?? 0, mandatory: { SALE: false, CANCELLATION: false, REFUND: false }, copies: 1 }) // the release pass measures a non-mandatory register
  await kill(); await launch() // clean process (no print fault) for the release pass that follows


  // ---- 11. Release measurement, offline, own lab identifier, on a copy of this device ----
  if (WITH_RELEASE && existsSync(RELEASE_EXE)) {
    await kill() // copy a closed store: copying the live SQLite folder raced its WAL files (ENOENT, rc.6 runs 1 and 2)
    REL.prepare(DATA)
    try {
      // This pass specifically tests a refusing virtual printer, rather than the earlier silent-PDF success path.
      out.metrics.releaseColdStartMs = await launch({ exe: RELEASE_EXE, env: { ...REL.env, RUNLY_LR_PRINT_OUTPUT_DIR: '' } })
      const n = Number(process.env.LAB_PERF_SALES ?? 30)
      const run = async () => { const ui = []; for (let i = 0; i < n; i++) { await page.evaluate(() => window.runlyPos.clear()); await scan(SK3); const t = Date.now(); await page.keyboard.press('F8'); await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 }); await page.click('#chargebox button:has-text("Exacto")'); await page.focus('#chargebox input.cash'); await page.keyboard.press('Enter'); await until(async () => /Venta confirmada/.test(await box()), 10000, 10); ui.push(Date.now() - t); await page.click('#chargebox button:has-text("Nueva venta")') } return ui }
      await login(B.users.cashier, PIN.cashier); await T('open', { opId: randomUUID(), opening: '500.00' })
      const manual = await run() // printer left in MANUAL by section 8: the F02-C path with no print job
      // AUTO in release prints for real: the PDF printer refuses (needs a dialog) and the sale must not wait for it.
      await login(B.users.supervisor, PIN.supervisor); await setPrinter({ mode: 'AUTO' }); await login(B.users.cashier, PIN.cashier)
      const ui = await run()
      await sleep(1500)
      const timed = (fn, a) => page.evaluate(async ([f, x]) => { const t = performance.now(); await window.__TAURI_INTERNALS__.invoke(f, x); return Number((performance.now() - t).toFixed(1)) }, [fn, a])
      const sid1 = (await T('sales', { limit: 1 })).v.sales[0].saleId
      const relSales = (await T('sales', { limit: n })).v.sales.map((s) => s.saleId), relJobs = (await D('jobs', { limit: 200 })).v.jobs.filter((j) => relSales.includes(j.docId))
      Object.assign(out.metrics, {
        releaseSales: n, releaseManualF8ToConfirmedUiMsMedian: med(manual), releaseManualF8ToConfirmedUiMsP95: p95(manual), releaseF8ToConfirmedUiMsMedian: med(ui), releaseF8ToConfirmedUiMsP95: p95(ui), releaseF8ToConfirmedUiMsMax: Math.max(...ui),
        releaseHistoryPageMs: await timed('pos_doc', { action: 'history', args: { limit: 25 } }), releasePreviewMs: await timed('pos_doc', { action: 'preview', args: { kind: 'SALE', id: sid1, paper: 80 } }),
        releaseJobsListMs: await timed('pos_doc', { action: 'jobs', args: { limit: 50 } }), releaseAutoJobStates: [...new Set(relJobs.map((j) => `${j.state}:${j.error}`))],
      })
      step('P4. release, offline, AUTO printing on: F8 to confirmed sale through the UI vs F02-C (74 ms median / 85 ms p95) — must stay under 300 ms median; a refusing printer never blocks a sale', med(ui) < 300 && med(manual) < 300 && relJobs.length === n && relJobs.every((j) => (j.state === 'FAILED' && j.error === 'PRINTER_NEEDS_DIALOG') || j.state === 'SUBMITTED'), `AUTO med ${med(ui)} p95 ${p95(ui)} | MANUAL med ${med(manual)} p95 ${p95(manual)} ms | jobs ${relJobs.length} ${out.metrics.releaseAutoJobStates}`)
    } finally { await kill().catch(() => {}); REL.cleanup() }
  } else console.log('SKIP P4. release binary not built (see header)')
  console.log(JSON.stringify(out.metrics))
  console.log(`printed: ${pdfs().length} PDF jobs | screenshots: ${SHOTS}`)
  console.log(failed ? 'RECEIPT LAB FAILED' : 'RECEIPT LAB OK')
} catch (e) { failed = true; console.error('LAB ERROR', e) }
finally { await kill().catch(() => {}); await B.stop(); if (WITH_RELEASE) REL.cleanup(); process.exitCode = failed ? 1 : 0; try { rmSync(ROOT, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }) /* Windows frees store.db a moment after the process ends */ } catch (e) { console.log(`cleanup: ${ROOT} still locked (${e.code}); remove it later`) }
  setTimeout(() => process.exit(process.exitCode), 3000).unref() /* every process is killed above; a stray handle must not keep the lab alive */ }
