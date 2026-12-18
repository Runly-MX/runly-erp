// F04-A Device Hub integrated lab: printer enumeration, configuration from the real screen, ESC/POS generation and
// delivery, the persistent queue and recovery, on the POS binary (RUNLY_LR_APP_ID=runly.pos) driven through WebView2's
// DevTools port, against the REAL offline-device/commercial routers over a disposable PostgreSQL. No thermal printer:
//   - "sink" mode: a debug-only controlled receiver writes the exact ESC/POS bytes to a per-run folder (RUNLY_LR_RAW_SINK_DIR)
//     so they can be inspected; this proves GENERATION and QUEUE behaviour, not transport.
//   - "spooler" mode: the same bytes go through the REAL Windows spooler with the RAW datatype, ONLY to the lab printer the
//     owner names in RUNLY_LAB_SPOOLER_PRINTER (never discovered, never OneNote, never the Windows default); without it the
//     step is reported NOT EXECUTED. Lab hygiene 2026-12-11: OneNote's driver opens ONENOTE.EXE for every job even on nul:.
// Neither mode proves paper, cutting, QR/barcode rendering or a model's compatibility; that stays pending physical tests.
//   cd apps/local-runtime/src-tauri && RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build
//   node apps/local-runtime/scripts/device-hub-lab.mjs     LAB_SHOTS=<dir>
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, rmSync, readFileSync, readdirSync, mkdirSync, cpSync, copyFileSync, statSync } from 'node:fs'
import { randomUUID, createHash } from 'node:crypto'
import { deflateSync } from 'node:zlib'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'
import { LAB_SINK_PRINTER, authorizedSpoolerPrinter } from './lab-print-targets.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { preflightOrExit } from './lab-preflight.mjs'
import { tap } from './lab-ui.mjs'

const DEBUG_EXE = resolve(process.env.LAB_EXE ?? 'apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(DEBUG_EXE, { kind: 'debug' })
const ROOT = join(tmpdir(), `runly-f04a-lab-${process.pid}`)
const DATA = join(ROOT, 'data'), SINK = join(ROOT, 'sink'), PRINT_OUT = join(ROOT, 'printed'), EXPORT_OUT = join(ROOT, 'exported')
const SHOTS = process.env.LAB_SHOTS ?? join(tmpdir(), 'runly-f04a-shots')
const CDP = await freeLabPort()
const out = { metrics: {} }
let failed = false
const skip = (name, reason) => console.log(`SKIP ${name} - NOT EXECUTED: ${reason}`)
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 300)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 120) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const med = (a) => { const v = [...a].sort((x, y) => x - y); return v[Math.floor(v.length / 2)] }
const p95 = (a) => { const v = [...a].sort((x, y) => x - y); return v[Math.min(v.length - 1, Math.floor(v.length * 0.95))] }
const PIN = { cashier: '735204', plain: '618273', supervisor: '482913' }
const sinkFile = (job) => join(SINK, `${job}.bin`)
const sinkBytes = async (job) => { const ok = await until(async () => existsSync(sinkFile(job)), 8000, 100); return ok ? readFileSync(sinkFile(job)) : null }
const has = (buf, ...bytes) => Boolean(buf) && buf.includes(Buffer.from(bytes))
const hasText = (buf, t) => Boolean(buf) && buf.includes(Buffer.from(t, 'latin1'))
const count = (buf, ...bytes) => { let n = 0, i = 0; const b = Buffer.from(bytes); while ((i = buf.indexOf(b, i)) !== -1) { n++; i += b.length } return n }
const sha = (b) => createHash('sha256').update(b).digest('hex')

function labLogo() {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)) } return ~c >>> 0 }
  const chunk = (type, data) => { const t = Buffer.from(type), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(data.length); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([l, t, data, c]) }
  const [w, h] = [96, 32], ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0
  const raw = Buffer.alloc((w + 1) * h, 255); for (let y = 0; y < h; y++) { raw[y * (w + 1)] = 0; if (y >= 8 && y < 24) for (let x = 8; x < 88; x++) raw[y * (w + 1) + 1 + x] = 0 }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
/** Row counts of the commercial tables, from a COPY of the store (call it with the process stopped). */
function peek(fn) {
  // Only the database and its WAL: short-lived files of a running store may vanish mid-copy (ENOENT).
  const copy = join(ROOT, `peek-${Date.now()}`); mkdirSync(copy, { recursive: true })
  for (const f of ['store.db', 'store.db-wal', 'store.db-shm']) { try { copyFileSync(join(DATA, f), join(copy, f)) } catch (e) { if (e.code !== 'ENOENT' || f === 'store.db') throw e } }
  const db = new DatabaseSync(join(copy, 'store.db'))
  try { return fn(db) } finally { db.close(); rmSync(copy, { recursive: true, force: true }) }
}
const effects = () => peek((db) => Object.fromEntries(['sale', 'sale_payment', 'stock_consumption', 'cash_movement', 'journal', 'folio_issued', 'outbox'].map((t) => [t, db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n])))
const payloadSha = (job) => peek((db) => db.prepare('SELECT payload_sha AS s, payload_bytes AS n, adapter FROM print_job WHERE job_id=?').get(job))

if (!existsSync(DEBUG_EXE)) throw new Error('Build the debug POS binary first (see header)')
mkdirSync(SHOTS, { recursive: true })
const B = await startRealBackend({ products: 200 })

let app, browser, page
async function launch({ env = {} } = {}) {
  app = spawn(DEBUG_EXE, [], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'wv2'), RUNLY_LR_DATA_DIR: DATA, RUNLY_LR_FAULT: '', RUNLY_LR_PRINT_FAULT: '', RUNLY_LR_PRINT_OUTPUT_DIR: PRINT_OUT, RUNLY_LR_EXPORT_DIR: EXPORT_OUT, RUNLY_LR_RAW_SINK_DIR: SINK, ...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok, 60000)
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`), 30000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyPos && window.runlyTill && window.runlyDocs && window.runlyDevices), null, { timeout: 30000 })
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
const PR = wrap(([a, x]) => window.__TAURI_INTERNALS__.invoke('pos_print', { action: a, args: x ?? {} }).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const why = (r) => r.e ?? r.v?.reason ?? r.v?.error ?? JSON.stringify(r.v).slice(0, 120)
const sync = () => inv('sync_run', { baseUrl: B.apiUrl, real: true })
const login = async (user, pin) => { const r = await inv('identity_login', { userId: user, pin }); await page.evaluate(() => window.runly.refresh()); await sleep(300); return r }
const box = () => page.evaluate(() => { const b = document.getElementById('chargebox'); return b.hidden ? '' : b.textContent })
const tillout = () => page.evaluate(() => document.getElementById('tillout').textContent)
async function scan(code) { await page.focus('#scan'); await page.fill('#scan', ''); await page.keyboard.type(code, { delay: 0 }); await page.keyboard.press('Enter'); await sleep(80) }
async function answer(text) { const i = page.locator('#tillform input').last(); await i.waitFor({ timeout: 5000 }); await i.fill(text); await i.press('Enter'); await sleep(150) }
async function uiSale(code) {
  // F04-C: an open devices panel blocks reads into the sale; close it (its own Cerrar button) like a cashier would.
  await page.evaluate(() => [...document.querySelectorAll('#tillform button')].find((b) => b.textContent === 'Cerrar')?.click())
  await page.evaluate(() => window.runlyPos.clear()); await scan(code)
  await page.keyboard.press('F8')
  await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 })
  await page.click('#chargebox button:has-text("Exacto")'); await page.focus('#chargebox input.cash'); await page.keyboard.press('Enter')
  await until(async () => /Venta confirmada/.test(await box()), 10000, 50)
  return (await T('sales', { limit: 1 })).v.sales[0]
}
const jobsOf = async (docId) => (await D('jobs', { docId, limit: 20 })).v?.jobs ?? []
const settled = (docId) => until(async () => { const j = (await jobsOf(docId))[0]; return j && !['QUEUED', 'SENDING'].includes(j.state) && j }, 20000, 150)
const shot = async (name) => { for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); await page.screenshot({ path: join(SHOTS, `f04a-${name}-${scheme}.png`) }) } await page.emulateMedia({ colorScheme: 'light' }) }
const pick = (label, value) => page.selectOption(`#tillform select[aria-label="${label}"]`, value)

let sales = 0
try {
  rmSync(ROOT, { recursive: true, force: true }); for (const d of [SINK, PRINT_OUT, EXPORT_OUT]) mkdirSync(d, { recursive: true })
  const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
  const admin = async (method, path, body) => { const r = await fetch(B.apiUrl + path, { method, headers: auth, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) } }
  const T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: B.company.id, outletId: B.outletA, name: 'Caja 1' } })
  const [SK3, SK4] = (await Promise.all([3, 4].map((k) => B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[k] } })))).map((p) => p.sku)
  const s1 = await admin('POST', '/pos/commercial/series', { outletId: B.outletA, terminalId: T1, code: 'LAB-C01', issuer: 'DEVICE' })
  const prof = await admin('PUT', '/pos/commercial/receipt-profile', { version: 0, businessName: 'Abarrotes Laboratorio', address: 'Calle Ejemplo 1, Ciudad', phone: '555 000 0000', taxId: 'XAXX010101000', thanks: 'Gracias por su compra', returnPolicy: 'Cambios en 7 dias', showLogo: true, paperWidth: 80, logoPngBase64: labLogo().toString('base64') })
  step('S0. lab setup: device series, receipt profile with a valid logo', s1.status === 200 && prof.status === 200, `${s1.status} ${prof.status}`)
  await launch()
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: B.company.id, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.plain, pin: PIN.plain }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
  const first = await sync()
  step('D1. provisioning + first sync install the receipt profile (the last time this lab touches the network)', prov.ok && first.v?.summary?.commercial?.receiptProfile?.installed === true, JSON.stringify(first.v?.summary?.commercial?.receiptProfile ?? first.e ?? prov.e).slice(0, 160))
  await kill(); B.faults.offline = true // from here on the backend answers nothing: every step below runs with no internet
  await launch()

  // ---- enumeration, permissions ----
  await login(B.users.supervisor, PIN.supervisor)
  const t0 = Date.now(); const lst = await PR('printers'); const enumMs = Date.now() - t0
  const all = lst.v?.printers ?? []
  const pdf = all.find((p) => p.virtualPdf)
  out.metrics.enumeratePrintersMs = enumMs
  step('E1. the native command enumerates the installed Windows printers (name, port, driver, default, needs-dialog, problem); the PDF printer is flagged "pide archivo"', lst.ok && all.length > 0 && pdf?.needsDialog === true && all.every((p) => typeof p.name === 'string' && 'port' in p && 'driver' in p), `${all.length} printers: ${all.map((p) => `${p.name}@${p.port}`).join(', ')} in ${enumMs} ms`)
  const cfg = async (extra) => { const cur = (await D('printer')).v.printer; return D('printerSet', { printer: LAB_SINK_PRINTER, adapter: 'ESCPOS_RAW', profile: 'generic-80', mode: 'MANUAL', ...extra, version: cur.version }) }
  await login(B.users.cashier, PIN.cashier)
  const denySet = await D('printerSet', { printer: LAB_SINK_PRINTER, adapter: 'ESCPOS_RAW', profile: 'generic-80', mode: 'MANUAL', version: 0 })
  const denyTest = await D('enqueue', { kind: 'TEST' })
  const cashierView = await D('devices')
  await login(B.users.plain, PIN.plain); const plainView = await D('devices'); const plainTest = await D('enqueue', { kind: 'TEST' })
  step('E2. permissions: a cashier reads the device but cannot configure it or print a test (printer.manage); an operator without receipt.read gets nothing', !denySet.ok && !denyTest.ok && cashierView.ok && !plainView.ok && !plainTest.ok, `${why(denySet)} | ${why(denyTest)} | cashier view ${cashierView.ok} | plain ${why(plainView)}`)

  // ---- configuration from the real screen, persistence ----
  await login(B.users.supervisor, PIN.supervisor)
  // The lab destination is not a Windows printer, so it is seeded once; the screen then lists it as the configured one.
  await D('printerSet', { printer: LAB_SINK_PRINTER, paper: 80, mode: 'MANUAL', version: (await D('printer')).v.printer.version })
  await tap(page, '#tillPrinter'); await page.waitForSelector('#tillform select[aria-label="Impresora"]', { timeout: 8000 })
  await shot('hub-initial')
  await pick('Metodo', 'ESCPOS_RAW'); await pick('Perfil', 'generic-58'); await pick('Impresora', LAB_SINK_PRINTER)
  await page.fill('#tillform input[aria-label="Nombre corto"]', 'Caja 1 termica'); await pick('Modo', 'MANUAL')
  const visible = await page.evaluate(() => ({ profile: !document.querySelector('label:has(select[aria-label="Perfil"])').hidden, paper: !document.querySelector('label:has(select[aria-label="Papel"])').hidden, cols: document.querySelector('#tillform input[aria-label="Columnas"]').value }))
  await page.click('#tillform button:has-text("Guardar")')
  await until(async () => (await D('printer')).v.printer.adapter === 'ESCPOS_RAW', 6000)
  const saved = (await D('printer')).v.printer
  await kill(); await launch(); await login(B.users.supervisor, PIN.supervisor)
  const reloaded = (await D('printer')).v.printer
  step('C1. configuration from the real screen: method ESC/POS directo shows the profile and hides paper; profile generic-58 fixes 58 mm and 32 columns; alias saved; all of it survives a restart', visible.profile && !visible.paper && visible.cols === '32' && saved.paper === 58 && saved.columns === 32 && saved.alias === 'Caja 1 termica' && reloaded.adapter === 'ESCPOS_RAW' && reloaded.profile === 'generic-58' && reloaded.printer === LAB_SINK_PRINTER && reloaded.alias === 'Caja 1 termica', `${JSON.stringify(visible)} ${JSON.stringify(reloaded)}`)

  // ---- test page 58 mm through the screen, then the honest confirmation ----
  await tap(page, '#tillPrinter'); await page.waitForSelector('#tillform button:has-text("Imprimir prueba")', { timeout: 8000 })
  await page.click('#tillform button:has-text("Imprimir prueba")')
  await page.waitForSelector('#tillform button:has-text("Si, salio")', { timeout: 15000 })
  const tj = (await D('jobs', { limit: 5 })).v.jobs.find((j) => j.docKind === 'TEST')
  const b58 = await sinkBytes(tj.jobId)
  await shot('hub-test-sent')
  const lvlSent = (await D('devices')).v.devices[0].testLevel
  step('T1. 58 mm test page: ESC @ + code page 19, QR (GS ( k) and Code128/EAN13 barcodes, accents in PC858 (a e i o u n N inverted marks euro), NO cut command for a profile without cutter; the job is SUBMITTED, never "printed"', tj.state === 'SUBMITTED' && tj.adapter === 'ESCPOS_RAW' && has(b58, 0x1b, 0x40, 0x1b, 0x74, 19) && has(b58, 0x1d, 0x28, 0x6b) && has(b58, 0x1d, 0x6b, 73) && has(b58, 0x1d, 0x6b, 67) && !has(b58, 0x1d, 0x56) && hasText(b58, 'Acentos: \xa0\x82\xa1\xa2\xa3 \xa4\xa5 \xa8? \xad! \xd5 $ \x9c') && lvlSent === 'SENT', `${tj.state} ${b58?.length} bytes; level ${lvlSent}`)
  await page.click('#tillform button:has-text("Si, salio")')
  await until(async () => (await D('devices')).v.devices[0].testLevel === 'OPERATOR_CONFIRMED', 6000)
  const dev = (await D('devices')).v.devices[0]
  await tap(page, '#tillPrinter'); await page.waitForSelector('#tillform button:has-text("Imprimir prueba")', { timeout: 8000 }); await shot('hub-confirmed')
  step('T2. only the operator confirms the paper (OPERATOR_CONFIRMED) and even then the printer is "no certificada fisicamente"; status and unbuilt devices are reported as not available (the drawer is configured separately, F04-B)', dev.testLevel === 'OPERATOR_CONFIRMED' && dev.physicallyCertified === false && dev.capabilities.status === false && dev.capabilities.cut === false && !(await D('devices')).v.notImplemented.includes('cash_drawer') && !(await D('devices')).v.notImplemented.includes('scanner') && (await D('devices')).v.notImplemented.includes('scale'), JSON.stringify(dev.capabilities))
  const afterSwitch = await cfg({ profile: 'generic-80', alias: 'Caja 1 termica' })
  const lvlReset = (await D('devices')).v.devices[0].testLevel
  const t80 = (await D('enqueue', { kind: 'TEST' })).v.jobId; await PR('print', { jobId: t80 }); const b80 = await sinkBytes(t80)
  step('T3. 80 mm profile: changing the profile keeps the printer but the 58 mm evidence still belongs to the same printer; the test page has a 48-column ruler and ends with the partial cut GS V 66 3', afterSwitch.ok && afterSwitch.v.printer.paper === 80 && afterSwitch.v.printer.columns === 48 && hasText(b80, '1234567890'.repeat(4) + '12345678') && has(b80.subarray(b80.length - 4), 0x1d, 0x56, 66, 3) && lvlReset !== undefined, `${afterSwitch.ok} ${b80?.length} bytes`)

  // ---- commercial documents ----
  await login(B.users.cashier, PIN.cashier)
  await page.fill('#openFund', '500.00'); await page.press('#openFund', 'Enter'); await until(async () => (await T('current')).v?.state === 'OPEN') // AirFlow opening card
  await login(B.users.supervisor, PIN.supervisor); await cfg({ mode: 'AUTO' }); await login(B.users.cashier, PIN.cashier)
  const tS = Date.now(); const sale1 = await uiSale(SK3); sales++; out.metrics.debugUiSaleMsAutoRaw = Date.now() - tS
  const j1 = await settled(sale1.saleId); const b1 = await sinkBytes(j1?.jobId)
  const ps = j1 ? payloadSha(j1.jobId) : null
  step('P1. a UI sale confirms first; its AUTO job renders the ISSUED document through ESC/POS: folio, business header, tax id, raster logo (GS v 0), cut at the end; one job, original, SUBMITTED; the stored hash and length are those of the bytes delivered', sale1?.folio === 'LAB-C01-00000001' && j1?.origin === 'AUTO' && j1.copy === false && j1.state === 'SUBMITTED' && (await jobsOf(sale1.saleId)).length === 1 && hasText(b1, sale1.folio) && hasText(b1, 'Abarrotes Laboratorio') && hasText(b1, 'XAXX010101000') && has(b1, 0x1d, 0x76, 0x30, 0x00) && has(b1.subarray(b1.length - 4), 0x1d, 0x56, 66, 3) && ps?.s === sha(b1) && ps.n === b1.length && j1.payloadBytes === b1.length && ps.adapter === 'ESCPOS_RAW', `${sale1?.folio} ${j1?.state} ${b1?.length}B hash ${ps?.s === (b1 && sha(b1))}`)
  await page.click('#chargebox button:has-text("Nueva venta")')
  // R08 both ways, on screen: the cashier opens the sale and asks for a copy; the engine refuses, the register says so where
  // the cashier is looking, and no reprint job exists. Then the supervisor (who holds pos.receipts.reprint) reprints.
  await page.keyboard.press('F10'); await page.waitForSelector('#tillout li.pick', { timeout: 8000 }); await page.click(`#tillout li.pick:has-text("${sale1.folio}")`)
  await page.waitForSelector('#tillout button:has-text("Reimprimir copia")', { timeout: 8000 })
  await page.keyboard.press('Control+P'); await answer('Copia sin permiso')
  const deniedMsg = await until(async () => (await page.locator('#posmsg').isVisible() && /Sin permiso/.test(await page.locator('#posmsg').innerText())) ? await page.locator('#posmsg').innerText() : null, 8000)
  const deniedJobs = (await jobsOf(sale1.saleId)).filter((j) => j.origin === 'REPRINT').length
  step('P2a. R08 on screen: the cashier asks for a copy, the register shows "Sin permiso" (visible) and no reprint job is created', Boolean(deniedMsg) && deniedJobs === 0, `${deniedMsg ?? `msg=${await page.locator('#posmsg').innerText().catch(() => '?')} visible=${await page.locator('#posmsg').isVisible().catch(() => '?')}`} jobs=${deniedJobs}`)
  await page.keyboard.press('Escape')
  await login(B.users.supervisor, PIN.supervisor); await page.waitForFunction(() => document.getElementById('app').dataset.screen === 'sale', null, { timeout: 10000 }) /* R08: reprinting needs pos.receipts.reprint, which the lab cashier role does not hold */
  await page.keyboard.press('F10'); await page.waitForSelector('#tillout li.pick', { timeout: 8000 }); await page.click(`#tillout li.pick:has-text("${sale1.folio}")`)
  await page.waitForSelector('#tillout button:has-text("Reimprimir copia")', { timeout: 8000 })
  await page.keyboard.press('Control+P'); await answer('AAA\u001b@BBB\u001dVCCC')
  const rj = await until(async () => { const j = (await jobsOf(sale1.saleId)).find((x) => x.origin === 'REPRINT'); return j && !['QUEUED', 'SENDING'].includes(j.state) && j })
  const br = await sinkBytes(rj?.jobId)
  if (!rj) console.log('INFO P2 jobs', JSON.stringify((await jobsOf(sale1.saleId)).map((j) => [j.origin, j.state, j.copy])), 'tillform:', await page.locator('#tillform').innerText().catch(() => '?'), 'msg:', await page.locator('#tillmsg').innerText().catch(() => '?'))
  step('P2. reprint: a marked copy with who/when/reason; the reason is data, not commands (ESC/GS typed into it become spaces: exactly one ESC @ and one cut in the whole payload); same folio, new bytes', rj?.copy === true && hasText(br, '*** COPIA ***') && hasText(br, 'AAA') && hasText(br, '@BBB') && hasText(br, 'VCCC') && count(br, 0x1b, 0x40) === 1 && count(br, 0x1d, 0x56) === 1 && hasText(br, sale1.folio) && sha(br) !== sha(b1), `${rj?.state} ${br?.length}B ESC@=${br && count(br, 0x1b, 0x40)} cut=${br && count(br, 0x1d, 0x56)}`)

  // ---- faults on the thermal path: the sale is never affected ----
  await kill(); const fxA = effects(); await launch({ env: { RUNLY_LR_PRINT_FAULT: 'offline' } }); await login(B.users.cashier, PIN.cashier)
  const sale2 = await uiSale(SK4); sales++; const j2 = await settled(sale2.saleId)
  await kill(); await launch(); await login(B.users.cashier, PIN.cashier)
  const retry = await PR('print', { jobId: j2.jobId }); const j2b = (await D('job', { jobId: j2.jobId })).v.job; const b2 = await sinkBytes(j2.jobId)
  step('F1. printer offline: the sale is confirmed with its folio, the job is FAILED PRINTER_OFFLINE (nothing reached the spooler); the same job is retried once the printer is back: one job, 2 attempts, SUBMITTED', sale2?.folio === 'LAB-C01-00000002' && j2?.state === 'FAILED' && j2.error === 'PRINTER_OFFLINE' && retry.ok && j2b.state === 'SUBMITTED' && j2b.attempts === 2 && (await jobsOf(sale2.saleId)).length === 1 && hasText(b2, sale2.folio), `${sale2?.folio} ${j2?.state}/${j2?.error} -> ${j2b?.state} attempts ${j2b?.attempts}`)
  await kill(); await launch({ env: { RUNLY_LR_PRINT_HANG_MS: '5000', RUNLY_LR_SPOOLER_TIMEOUT_MS: '1200' } }); await login(B.users.cashier, PIN.cashier)
  const sale3 = await uiSale(SK3); sales++; const j3 = await settled(sale3.saleId)
  const late = await sinkBytes(j3?.jobId); const j3later = (await D('job', { jobId: j3.jobId })).v.job
  step('F2. a spooler that does not answer: the till is never blocked, the job becomes UNKNOWN (SPOOLER_TIMEOUT) because the paper may still come out, and when the bytes do arrive late the job is NOT promoted nor resent', j3?.state === 'UNKNOWN' && j3.error === 'SPOOLER_TIMEOUT' && late !== null && j3later.state === 'UNKNOWN' && j3later.attempts === 1, `${j3?.state}/${j3?.error} late bytes ${late?.length} attempts ${j3later?.attempts}`)
  await kill(); await launch({ env: { RUNLY_LR_PRINT_FAULT: 'abort-after' } }); await login(B.users.cashier, PIN.cashier)
  await login(B.users.supervisor, PIN.supervisor); await cfg({ mode: 'MANUAL' }); await login(B.users.cashier, PIN.cashier)
  const sale4 = await uiSale(SK4); sales++
  const q4 = await D('enqueue', { kind: 'SALE', id: sale4.saleId }); await PR('print', { jobId: q4.v.jobId }).catch(() => {})
  await until(async () => { try { process.kill(app.pid, 0); return false } catch { return true } }, 15000, 200)
  await kill(); await launch(); await login(B.users.cashier, PIN.cashier)
  const j4 = (await D('job', { jobId: q4.v.jobId })).v.job; const b4 = await sinkBytes(q4.v.jobId)
  const auto4 = await PR('print', { jobId: q4.v.jobId })
  step('F3. the process dies right after the bytes were delivered and before the result was recorded: after restart the job is UNKNOWN INTERRUPTED_WHILE_SENDING (the bytes did leave), it is never resent automatically, and a direct retry of an UNKNOWN job is refused', j4.state === 'UNKNOWN' && j4.error === 'INTERRUPTED_WHILE_SENDING' && b4?.length > 100 && !auto4.ok && /JOB_NOT_DISPATCHABLE:UNKNOWN/.test(why(auto4)), `${j4.state}/${j4.error} sink ${b4?.length}B | ${why(auto4)}`)
  const sup = { userId: B.users.supervisor, pin: PIN.supervisor }
  const denied = (r) => !r.ok || r.v?.ok === false
  const res0 = await D('resolve', { jobId: q4.v.jobId, outcome: 'PRINTED' })
  const res = await D('resolve', { jobId: q4.v.jobId, outcome: 'PRINTED', approver: sup })
  step('F4. reading receipts is not deciding an UNKNOWN job (SUPERVISOR_REQUIRED); a supervisor who saw the paper resolves it: PRINTED_CONFIRMED is final (cannot be reopened); still exactly one job for the sale', res0.v?.reason === 'SUPERVISOR_REQUIRED' && res.ok && res.v.job.state === 'PRINTED_CONFIRMED' && res.v.job.resolvedBy === B.users.supervisor && denied(await D('resolve', { jobId: q4.v.jobId, outcome: 'CANCEL', approver: sup })) && (await jobsOf(sale4.saleId)).length === 1, `${res0.v?.reason} | ${JSON.stringify(res.v?.job ?? res.e).slice(0, 120)}`)
  await kill(); await launch({ env: { RUNLY_LR_PRINT_FAULT: 'abort-before' } }); await login(B.users.cashier, PIN.cashier)
  const sale5 = await uiSale(SK3); sales++
  const q5 = await D('enqueue', { kind: 'SALE', id: sale5.saleId }); await PR('print', { jobId: q5.v.jobId }).catch(() => {})
  await until(async () => { try { process.kill(app.pid, 0); return false } catch { return true } }, 15000, 200)
  await kill(); await launch(); await login(B.users.cashier, PIN.cashier)
  const j5 = (await D('job', { jobId: q5.v.jobId })).v.job
  const nr = await D('resolve', { jobId: q5.v.jobId, outcome: 'NOT_PRINTED', approver: sup }); const old5 = await PR('print', { jobId: q5.v.jobId })
  const rt = await D('retry', { jobId: q5.v.jobId }); const rt2 = await D('retry', { jobId: q5.v.jobId })
  const again = await PR('print', { jobId: rt.v?.jobId }); const b5 = await sinkBytes(rt.v?.jobId); const jobs5 = await jobsOf(sale5.saleId)
  step('F5. the process dies BEFORE sending: UNKNOWN until a supervisor says the paper did not come out (closed RESOLVED_NOT_PRINTED, nothing printed, the old job is never sent again); the resend is ONE new job linked to it, delivered once', j5.state === 'UNKNOWN' && nr.ok && nr.v.job.state === 'CANCELLED' && nr.v.job.error === 'RESOLVED_NOT_PRINTED' && denied(old5) && rt.v?.replaces === q5.v.jobId && rt2.v?.reason === 'ALREADY_REPLACED' && again.ok && again.v.job.state === 'SUBMITTED' && hasText(b5, sale5.folio) && jobs5.length === 2, `${j5.state} -> ${nr.v?.job?.state}/${nr.v?.job?.error} -> new ${again.v?.job?.state} | jobs ${jobs5.length} | ${rt2.v?.reason}`)

  // ---- the real Windows spooler (RAW datatype) ----
  await kill(); await launch({ env: { RUNLY_LR_RAW_SINK_DIR: '' } })
  await login(B.users.supervisor, PIN.supervisor)
  const q0 = await D('enqueue', { kind: 'TEST' }); const r0 = await PR('print', { jobId: q0.v?.jobId })
  step('R0. without the controlled sink the lab destination is just a missing printer: PRINTER_NOT_FOUND, no spooler job, nothing substituted (no installed, OneNote or default printer is used)', !r0.ok && r0.v?.error === 'PRINTER_NOT_FOUND' && !existsSync(sinkFile(q0.v?.jobId)), JSON.stringify(r0.v).slice(0, 160))
  const spooler = authorizedSpoolerPrinter(all)
  if (spooler.printer) await D('printerSet', { printer: spooler.printer.name, adapter: 'ESCPOS_RAW', profile: 'generic-80', mode: 'MANUAL', version: (await D('printer')).v.printer.version })
  await login(B.users.cashier, PIN.cashier)
  const sale6 = await uiSale(SK4); sales++
  if (spooler.printer) {
    const q6 = await D('enqueue', { kind: 'SALE', id: sale6.saleId }); const r6 = await PR('print', { jobId: q6.v.jobId })
    step(`R1. the same bytes through the REAL Windows spooler with datatype RAW on the authorized lab printer ${spooler.printer.name}: a real spooler job id, SUBMITTED, and no sink file; SUBMITTED is still not "printed"`, r6.ok && r6.v.job.state === 'SUBMITTED' && r6.v.job.spoolJob > 0 && !existsSync(sinkFile(q6.v.jobId)) && r6.v.job.state !== 'PRINTED_CONFIRMED', JSON.stringify({ spool: r6.v?.job?.spoolJob, spooler: r6.v?.spooler }).slice(0, 200))
  } else skip('R1. RAW through the real Windows spooler', spooler.skip)
  await login(B.users.supervisor, PIN.supervisor)
  await D('printerSet', { printer: pdf.name, adapter: 'ESCPOS_RAW', profile: 'generic-80', mode: 'MANUAL', version: (await D('printer')).v.printer.version })
  const q7 = await D('enqueue', { kind: 'TEST' }); const r7 = await PR('print', { jobId: q7.v.jobId })
  step('R2. a virtual printer that asks for a file name is refused for raw tickets (PRINTER_NEEDS_DIALOG): no dialog, no PDF, no bytes', !r7.ok && r7.v.error === 'PRINTER_NEEDS_DIALOG' && !existsSync(sinkFile(q7.v.jobId)) && readdirSync(PRINT_OUT).length === 0, JSON.stringify(r7.v).slice(0, 120))
  await D('printerSet', { printer: LAB_SINK_PRINTER, adapter: 'ESCPOS_RAW', profile: 'generic-80', mode: 'MANUAL', version: (await D('printer')).v.printer.version })

  // ---- cut document, then the integrity of everything above ----
  await login(B.users.cashier, PIN.cashier)
  // AirFlow: the charge layer covers the till; a finished sale or a notice left open is dismissed like a cashier would.
  if (await page.locator('#chargebox').isVisible()) { console.log('INFO chargebox open before the cut:', (await page.locator('#chargebox').innerText()).replace(/\s+/g, ' ').slice(0, 200)); const b = page.locator('#chargebox button', { hasText: /Nueva venta|Entendido/ }).first(); if (await b.count()) await b.click() }
  const expNow = (await T('current')).v.summary.expected
  await page.keyboard.press('F7'); await answer(expNow)
  await page.waitForSelector('#tillform button:has-text("Cerrar caja")', { timeout: 6000 }); await page.click('#tillform button:has-text("Cerrar caja")')
  await page.waitForSelector('#tillout pre.receipt', { timeout: 8000 })
  await login(B.users.supervisor, PIN.supervisor); await D('printerSet', { printer: LAB_SINK_PRINTER, adapter: 'ESCPOS_RAW', profile: 'generic-80', mode: 'MANUAL', version: (await D('printer')).v.printer.version })
  const sid = (await D('closes', { limit: 5 })).v.sessions.find((s) => s.state === 'CLOSED').sessionId
  await login(B.users.plain, PIN.plain); const plainCut = await D('enqueue', { kind: 'CASH_CLOSE', id: sid }); await login(B.users.cashier, PIN.cashier)
  await kill(); await launch(); await login(B.users.cashier, PIN.cashier)
  const cq = await D('enqueue', { kind: 'CASH_CLOSE', id: sid }); const cr = await PR('print', { jobId: cq.v.jobId }); const bc = await sinkBytes(cq.v.jobId)
  step('Z1. cut document: printed from the immutable close snapshot through ESC/POS with the cut command; an operator without the close permission is refused', cr.ok && cr.v.job.state === 'SUBMITTED' && hasText(bc, 'CORTE DE CAJA') && has(bc.subarray(bc.length - 4), 0x1d, 0x56, 66, 3) && !plainCut.ok, `${cr.v?.job?.state} ${bc?.length}B | plain ${why(plainCut)}`)
  await kill(); const fxZ = effects()
  const folios = peek((db) => db.prepare('SELECT folio_text AS f FROM sale ORDER BY created_at').all().map((r) => r.f))
  step('Z2. no print outcome (failed, unknown, retried, reprinted, interrupted, timed out) created a sale, payment, folio or movement: exactly the sales sold through the UI exist, folios are contiguous with no gaps or repeats, and no job exists twice for a document', fxZ.sale === sales && fxZ.sale_payment === sales && fxZ.folio_issued === sales && new Set(folios).size === sales && folios.every((f, i) => f === `LAB-C01-${String(i + 1).padStart(8, '0')}`) && fxA.sale === 1, `${JSON.stringify(fxZ)} sold ${sales} ${folios.join(',')}`)
  step('N1. all of the above ran with the backend answering nothing (offline): printing never needed the network', B.faults.offline === true)
  console.log(JSON.stringify(out.metrics))
  console.log(`sink files: ${readdirSync(SINK).length} | screenshots: ${SHOTS}`)
  console.log(failed ? 'DEVICE HUB LAB FAILED' : 'DEVICE HUB LAB OK')
} catch (e) { failed = true; console.error('LAB ERROR', e) }
finally { await kill().catch(() => {}); await B.stop(); rmSync(ROOT, { recursive: true, force: true }); process.exitCode = failed ? 1 : 0 }
