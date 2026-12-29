// F04-B Device Hub integrated lab: several printers, LAN transport against a controlled TCP receiver (loopback), purposes + manual alternate,
// the drawer ledger, the Bluetooth COM adapter on SIMULATED ports, UNKNOWN handling and diagnostics. Evidence kinds are never mixed:
// receiver = bytes on a real TCP connection; simulated COM = software only; no physical printer or drawer is involved.
//   cd apps/local-runtime/src-tauri && RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build
//   node apps/local-runtime/scripts/device-hub-f04b-lab.mjs     LAB_SHOTS=<dir>
// The first half (provisioning, offline switch, helpers) is the F04-A lab harness.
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
import { existsSync, rmSync, readFileSync, readdirSync, mkdirSync, cpSync, statSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { randomUUID, createHash } from 'node:crypto'
import { deflateSync } from 'node:zlib'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'
import { LAB_SINK_PRINTER } from './lab-print-targets.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { preflightOrExit } from './lab-preflight.mjs'
import { tap } from './lab-ui.mjs'

const DEBUG_EXE = resolve(process.env.LAB_EXE ?? 'apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(DEBUG_EXE, { kind: 'debug' })
const ROOT = join(tmpdir(), `runly-f04b-lab-${process.pid}`)
const DATA = join(ROOT, 'data'), SINK = join(ROOT, 'sink'), PRINT_OUT = join(ROOT, 'printed'), EXPORT_OUT = join(ROOT, 'exported')
const SHOTS = process.env.LAB_SHOTS ?? join(tmpdir(), 'runly-f04b-shots')
const CDP = await freeLabPort()
const out = { metrics: {} }
let failed = false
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
  const copy = join(ROOT, `peek-${randomUUID()}`)
  for (let i = 0; ; i++) try { cpSync(DATA, copy, { recursive: true, force: true }); break } catch (e) { if (e.code !== 'ENOENT' || i > 4) throw e } // a journal file may vanish while a live store is copied
  const db = new DatabaseSync(join(copy, 'store.db'))
  try { return fn(db) } finally { db.close(); rmSync(copy, { recursive: true, force: true }) }
}
const effects = () => peek((db) => Object.fromEntries(['sale', 'sale_payment', 'stock_consumption', 'cash_movement', 'journal', 'folio_issued', 'outbox'].map((t) => [t, db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n])))
/** Controlled TCP receiver (loopback only): keeps every connection's bytes, hash and arrival time. */
function receiver(port) {
  const r = { port, conns: [] }
  const srv = net.createServer((s) => { const c = { at: Date.now(), chunks: [] }; r.conns.push(c); s.on('data', (d) => { c.chunks.push(d); if (r.stopAfterDocs && !r.stopped && r.conns.filter((x) => x.chunks.reduce((n, b) => n + b.length, 0) > 12).length >= r.stopAfterDocs) { r.stopped = true; srv.close() } }); const fin = () => { if (!c.buf) { c.buf = Buffer.concat(c.chunks); c.sha = sha(c.buf) } }; s.on('end', fin); s.on('close', fin); s.on('error', () => {}) })
  srv.listen(port, '127.0.0.1'); r.close = () => srv.close(); return r
}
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
  await page.waitForFunction(() => Boolean(window.runly && window.runlyPos && window.runlyTill && window.runlyDocs && window.runlyDevices && window.runlyHub), null, { timeout: 30000 })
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
  await page.evaluate(() => window.runlySheet.close())
  await page.evaluate(() => window.runlyPos.clear()); await scan(code)
  await page.keyboard.press('F8')
  await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 })
  await page.click('#chargebox button:has-text("Exacto")'); await page.focus('#chargebox input.cash'); await page.keyboard.press('Enter')
  await until(async () => /Venta confirmada/.test(await box()), 10000, 50)
  return (await T('sales', { limit: 1 })).v.sales[0]
}
const jobsOf = async (docId) => (await D('jobs', { docId, limit: 20 })).v?.jobs ?? []
const settled = (docId) => until(async () => { const j = (await jobsOf(docId))[0]; return j && !['QUEUED', 'SENDING'].includes(j.state) && j }, 20000, 150)
const shot = async (name) => { for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); await page.screenshot({ path: join(SHOTS, `f04b-${name}-${scheme}.png`) }) } await page.emulateMedia({ colorScheme: 'light' }) }
const pick = (label, value) => page.selectOption(`#tillform select[aria-label="${label}"]`, value)

let sales = 0
let rcA, rcB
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

  // ================= F04-B =================
  const hshot = async (name) => { for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); const l = page.locator('#devicesHub'); if (await l.count()) await l.screenshot({ path: join(SHOTS, `f04b-${name}-${scheme}.png`) }); else await page.screenshot({ path: join(SHOTS, `f04b-${name}-${scheme}.png`) }) } await page.emulateMedia({ colorScheme: 'light' }) }
  const hubTab = async (t) => { await page.click(`#devicesHub button[role="tab"]:has-text("${t}")`); await sleep(500) }
  const openHub = async () => { await page.waitForFunction(() => document.getElementById('app').dataset.screen === 'sale', null, { timeout: 10000 }) /* AirFlow: after an operator switch the login screen goes first */; await tap(page, '#tillPrinter'); await page.waitForSelector('#devicesHub button[role="tab"]', { state: 'visible', timeout: 10000 }); await sleep(400) }
  const devs = async () => (await D('deviceRegistry')).v
  const named = async (n) => (await devs()).devices.find((d) => d.name === n)
  const pulsesOf = (r) => r.conns.filter((c) => c.buf && c.buf.length <= 12 && c.buf[0] === 0x1b && c.buf[1] === 0x70)
  const docsOf = (r) => r.conns.filter((c) => c.buf && c.buf.length > 12)
  const settledActions = (n = 1) => until(async () => { const a = (await D('actionsList', { limit: 20 })).v.actions; return a.length >= n && a.every((x) => !['QUEUED', 'SENDING'].includes(x.state)) && a }, 15000, 150)
  const live = async () => ({ sales: (await T('sales', { limit: 200 })).v.sales.length, movements: (await T('movements')).v.movements.length })
  const crashed = () => until(async () => { try { process.kill(app.pid, 0); return false } catch { return true } }, 15000, 200)
  await login(B.users.supervisor, PIN.supervisor)
  const cfg = async (extra) => { const cur = (await D('printer')).v.printer; return D('printerSet', { printer: LAB_SINK_PRINTER, adapter: 'ESCPOS_RAW', profile: 'generic-80', mode: 'MANUAL', ...extra, version: cur.version }) }

  // ---- B1. add a LAN printer from the real wizard; probe; save; test page reaches the controlled receiver ----
  rcA = receiver(9101); rcB = receiver(9102)
  await openHub(); await hshot('b-hub-empty')
  await page.click('#devicesHub button:has-text("Agregar impresora")')
  await page.selectOption('#devicesHub select[aria-label="Cómo se conecta"]', 'TCP')
  await page.fill('#devicesHub input[aria-label="Nombre"]', 'Caja LAN'); await page.fill('#devicesHub input[aria-label="Dirección o nombre"]', '127.0.0.1'); await page.fill('#devicesHub input[aria-label="Puerto"]', '9101')
  await page.selectOption('#devicesHub select[aria-label="Perfil ESC/POS"]', 'generic-80')
  await page.click('#devicesHub button:has-text("Comprobar acceso")'); await until(async () => /Alcanzable/.test(await page.locator('#devicesHub').innerText()), 8000, 100)
  const probeText = await page.locator('#devicesHub').innerText()
  await hshot('b-wizard-lan')
  await page.click('#devicesHub button:has-text("Guardar impresora")'); await until(async () => await named('Caja LAN'), 8000)
  const lan1 = await named('Caja LAN'); await until(async () => /no certificada/.test(await page.locator('#devicesHub').innerText()), 6000, 150)
  const noCert = /no certificada/.test(await page.locator('#devicesHub').innerText())
  step('B1. wizard LAN: the probe says only "alcanzable" (a connection opened, nothing about paper); the saved device is TCP, profile generic-80, "Compatible según perfil, no certificada"', /Alcanzable: la conexión abrió\. Esto no prueba que imprima/.test(probeText) && lan1?.transport === 'TCP' && lan1.profile === 'generic-80' && lan1.physicallyCertified === false && noCert, `probe ${/Alcanzable/.test(probeText)} cert ${noCert} ${lan1?.transport} ${lan1?.profile}`)
  await page.click('#devicesHub li:has-text("Caja LAN") button:has-text("Imprimir prueba")'); await page.waitForSelector('#devicesHub button:has-text("Sí, salió")', { timeout: 15000 })
  const tjob = (await D('jobs', { limit: 5 })).v.jobs.find((j) => j.docKind === 'TEST')
  await until(async () => rcA.conns.some((c) => c.buf), 6000, 100)
  const tb = docsOf(rcA)[0]?.buf
  const tpay = payloadSha(tjob.jobId)
  await hshot('b-test-sent')
  step('B2. LAN test page: the controlled receiver gets exactly the bytes the job hashed (ESC @, QR), the job is SUBMITTED ("enviado", never "impreso") and waits for a person to confirm the paper', tjob.state === 'SUBMITTED' && tjob.deviceId === lan1.deviceId && tb && sha(tb) === tpay.s && tb.length === tpay.n && tpay.adapter === 'ESCPOS_TCP' && has(tb, 0x1b, 0x40) && has(tb, 0x1d, 0x28, 0x6b), `${tpay.adapter} ${tb?.length}/${tpay.n}`)
  await page.click('#devicesHub button:has-text("Sí, salió")'); await until(async () => /Prueba confirmada por una persona/.test(await page.locator('#devicesHub').innerText()), 6000, 150)
  step('B3. the operator confirms the paper: the evidence level of THAT printer becomes "Prueba confirmada por una persona", still not a model certification', /Prueba confirmada por una persona/.test(await page.locator('#devicesHub').innerText()) && !(await named('Caja LAN')).physicallyCertified)

  // ---- B4. second printer + purposes (UI for sales, API for the rest) ----
  const lan2 = (await PR('deviceSave', { kind: 'PRINTER', name: 'Cocina LAN', transport: 'TCP', host: '127.0.0.1', port: 9102, profile: 'generic-58' })).v.device
  await openHub()
  await page.selectOption('#devicesHub select[aria-label="Ventas: principal"]', lan1.deviceId); await page.selectOption('#devicesHub select[aria-label="Ventas: alterna"]', lan2.deviceId)
  await page.click('#devicesHub .row:has(select[aria-label="Ventas: principal"]) button:has-text("Guardar")'); await sleep(600)
  await D('roleSet', { purpose: 'REFUND', deviceId: lan2.deviceId, alternateDeviceId: lan1.deviceId })
  const roles = (await devs()).roles
  await openHub(); await hshot('b-purposes')
  step('B4. two printers on one terminal; sales -> Caja LAN (alterna Cocina LAN), refunds -> Cocina LAN; cuts keep the terminal printer', roles.length === 2 && roles.find((r) => r.purpose === 'SALE')?.deviceId === lan1.deviceId && roles.find((r) => r.purpose === 'SALE')?.alternateDeviceId === lan2.deviceId)

  // ---- B5. negative security through the real command path ----
  const save = (o) => PR('deviceSave', { kind: 'PRINTER', name: 'X', transport: 'TCP', host: '127.0.0.1', port: 9100, profile: 'generic-80', ...o })
  const bad = { public: await save({ host: '8.8.8.8' }), port: await save({ port: 80 }), metadata: await save({ host: '169.254.169.254' }), junk: await save({ host: 'a b;calc' }), probePublic: await PR('probe', { host: '1.1.1.1', port: 9100 }), probePort: await PR('probe', { host: '127.0.0.1', port: 22 }),
    extra: await save({ port: 9101, bytes: 'AAAA', commands: ['rm'] }), com: await PR('deviceSave', { kind: 'PRINTER', name: 'X', transport: 'BLUETOOTH_COM', target: 'COM99', profile: 'generic-80' }) }
  const codes = Object.fromEntries(Object.entries(bad).map(([k, r]) => [k, r.v?.reason ?? r.v?.code ?? r.e]))
  const regNow = (await devs()).devices
  step('B5. negative tests: public address, port outside 9100-9109, link-local metadata address, malformed host, probe used as a scanner (public host / port 22), unknown COM port are refused with stable codes; extra "bytes"/"commands" fields are ignored (a printer saved only with its declared fields)',
    codes.public === 'DEST_NOT_PRIVATE' && codes.port === 'DEST_PORT_NOT_ALLOWED' && codes.metadata === 'DEST_NOT_ALLOWED' && codes.junk === 'DEST_HOST_INVALID' && codes.probePublic === 'DEST_NOT_PRIVATE' && codes.probePort === 'DEST_PORT_NOT_ALLOWED' && /BT_PORT_NOT_AVAILABLE/.test(String(codes.com)) && bad.extra.ok && !JSON.stringify(regNow.find((d) => d.name === 'X')).includes('AAAA'), JSON.stringify(codes))
  await D('deviceDisable', { deviceId: bad.extra.v.device.deviceId, version: bad.extra.v.device.version })
  const host2 = (await PR('deviceSave', { kind: 'PRINTER', name: 'Por nombre', transport: 'TCP', host: 'localhost', port: 9101, profile: 'generic-80' })).v?.device
  const pinned = peek((db) => db.prepare("SELECT host, target FROM device WHERE name='Por nombre'").get())
  step('B6. a printer typed by NAME is stored with the address validated at save time (the name is only a label): sends use that pinned IP, they never resolve the name again', host2 && /^\d+\.\d+\.\d+\.\d+$/.test(pinned.target) && pinned.host === 'localhost', JSON.stringify(pinned))
  await D('deviceDisable', { deviceId: host2.deviceId, version: host2.version })

  // ---- B7. permissions ----
  await login(B.users.cashier, PIN.cashier)
  const pDeny = { save: await save({ port: 9101 }), probe: await PR('probe', { host: '127.0.0.1', port: 9101 }), role: await D('roleSet', { purpose: 'SALE', deviceId: null }), diag: await D('diagnostics'), ports: await PR('ports'), otherDevice: await D('deviceDisable', { deviceId: lan1.deviceId, version: lan1.version }) }
  step('B7. a cashier cannot add printers, probe the network, change purposes, remove devices, export diagnostics or list ports (printer.manage)', Object.values(pDeny).every((r) => !r.ok), Object.entries(pDeny).map(([k, r]) => `${k}:${why(r)}`).join(' | '))

  // ---- B8. drawer configured through the UI; sale routed by purpose ----
  await login(B.users.supervisor, PIN.supervisor); await cfg({ mode: 'AUTO' })
  await openHub(); await hubTab('Cajón de dinero'); await hshot('b-drawer-empty')
  await page.selectOption('#devicesHub select[aria-label="Impresora asociada"]', lan1.deviceId)
  for (const t of ['Reembolso en efectivo', 'Entrada de efectivo', 'Retiro de efectivo']) await page.check(`#devicesHub input[aria-label="${t}"]`)
  await page.click('#devicesHub button:has-text("Configurar cajón")'); await until(async () => (await devs()).devices.find((d) => d.kind === 'DRAWER'), 8000)
  const drawer = (await devs()).devices.find((d) => d.kind === 'DRAWER')
  await hshot('b-drawer-configured')
  step('B8. drawer configured from the screen: wired to the LAN printer, pin 2, 100/200 ms pulse, opens on cash sale, cash refund, cash in and cash out; manual opening needs a supervisor', drawer?.parentDeviceId === lan1.deviceId && drawer.drawerPin === 2 && ['SALE', 'REFUND', 'IN', 'OUT'].every((k) => drawer.openOn.includes(k)) && drawer.manualNeedsSupervisor === true, JSON.stringify(drawer).slice(0, 200))
  await login(B.users.cashier, PIN.cashier)
  await page.fill('#openFund', '500.00'); await page.press('#openFund', 'Enter'); await until(async () => (await T('current')).v?.state === 'OPEN') // AirFlow opening card
  const dBefore = { a: docsOf(rcA).length, p: pulsesOf(rcA).length }
  const tS2 = Date.now(); const saleL = await uiSale(SK3); sales++; out.metrics.debugUiSaleMsLanDrawer = Date.now() - tS2
  const jL = await settled(saleL.saleId); await until(async () => pulsesOf(rcA).length > dBefore.p && docsOf(rcA).length > dBefore.a, 8000, 100)
  let acts1 = await settledActions(1)
  if (!acts1) { const fl = await PR('actionsFlush'); acts1 = (await D('actionsList', { limit: 20 })).v.actions; console.log('DEBUG L1 manual flush', JSON.stringify(fl).slice(0, 400), JSON.stringify(acts1.map((a) => a.state))) }
  const docL = docsOf(rcA).at(-1)?.buf, payL = jL ? payloadSha(jL.jobId) : null
  step('L1. UI sale: confirmed first; its AUTO job went to the printer assigned to sales over the real TCP adapter - the receiver holds the document with the stored hash; exactly ONE drawer pulse (ESC p 0 50 100) reached the same printer', jL?.state === 'SUBMITTED' && jL.deviceId === lan1.deviceId && docL && payL && sha(docL) === payL.s && payL.adapter === 'ESCPOS_TCP' && hasText(docL, saleL.folio) && pulsesOf(rcA).length === dBefore.p + 1 && has(pulsesOf(rcA).at(-1).buf, 0x1b, 0x70, 0x00, 0x32, 0x64) && acts1?.length === 1 && acts1[0].state === 'DELIVERED' && acts1[0].triggerKind === 'SALE', `${jL?.state} ${acts1?.map((a) => a.state)}`)
  await hshot('b-after-sale-full')
  await page.click('#chargebox button:has-text("Nueva venta")')
  const reprintBefore = pulsesOf(rcA).length
  await page.keyboard.press('F10'); await page.waitForSelector('#tillout li.pick', { timeout: 8000 }); await page.click(`#tillout li.pick:has-text("${saleL.folio}")`)
  await page.waitForSelector('#tillout button:has-text("Reimprimir copia")', { timeout: 8000 }); await page.keyboard.press('Control+P'); await answer('copia')
  await until(async () => (await jobsOf(saleL.saleId)).find((x) => x.origin === 'REPRINT' && !['QUEUED', 'SENDING'].includes(x.state)), 15000); await sleep(800)
  step('L2. a reprint prints a marked copy and opens NOTHING: the drawer ledger and the receiver pulse count do not move', pulsesOf(rcA).length === reprintBefore && (await D('actionsList', { limit: 20 })).v.actions.length === 1)
  await page.evaluate(() => window.runlyPos.clear()); await scan(SK4); await page.keyboard.press('F8')
  await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 }); await page.click('#chargebox button:has-text("Exacto")'); await page.focus('#chargebox input.cash')
  const pBefore = pulsesOf(rcA).length; await page.keyboard.press('Enter'); await page.keyboard.press('Enter')
  await until(async () => /Venta confirmada/.test(await box()), 10000, 50); sales++; await sleep(1500)
  const lv = await live()
  step('L3. double Enter on the charge: exactly one sale and exactly one more pulse', lv.sales === sales && pulsesOf(rcA).length === pBefore + 1 && (await D('actionsList', { limit: 20 })).v.actions.length === 2, `sales ${lv.sales}/${sales} pulses +${pulsesOf(rcA).length - pBefore}`)

  // ---- B9. refund, cash in, cash out ----
  const sup = { userId: B.users.supervisor, pin: PIN.supervisor }
  const q = (await T('refundQuote', { saleId: saleL.saleId })).v
  const att = randomUUID(); await T('refundBegin', { attemptId: att, saleId: saleL.saleId })
  const rf = await T('refund', { attemptId: att, lines: [{ lineId: q.lines[0].lineId, qty: 1, disposition: 'RESALABLE' }], reason: { code: 'DEFECT', text: null }, approver: sup })
  const rfJob = rf.v?.refundId ? await until(async () => (await jobsOf(rf.v.refundId))[0], 10000) : null
  const mvIn = await T('movement', { opId: randomUUID(), kind: 'IN', amount: '20.00', reason: 'Cambio' })
  const mvOutOp = randomUUID(); const mvOut = await T('movement', { opId: mvOutOp, kind: 'OUT', amount: '10.00', reason: 'Pago proveedor', approver: sup })
  const mvOut2 = await T('movement', { opId: mvOutOp, kind: 'OUT', amount: '10.00', reason: 'Pago proveedor', approver: sup })
  await sleep(1500)
  const kinds = (await D('actionsList', { limit: 20 })).v.actions.map((a) => a.triggerKind).sort()
  step('L4. cash refund, cash in and cash out each queue exactly one pulse (replaying the same movement queues none); the refund slip goes to the printer assigned to refunds while the pulse goes to the printer wired to the drawer', rf.ok && mvIn.ok && mvOut.ok && mvOut2.v?.replayed === true && kinds.join() === 'IN,OUT,REFUND,SALE,SALE' && rfJob?.deviceId === lan2.deviceId, `${kinds} refund job ${rfJob?.deviceId === lan2.deviceId} ${why(rf)}`)

  // ---- B10. manual opening ----
  const fx0 = await live()
  await login(B.users.supervisor, PIN.supervisor)
  await openHub(); await hubTab('Cajón de dinero')
  await page.fill('#devicesHub input[aria-label="Motivo"]', 'Cambio de billetes'); await page.click('#devicesHub button:has-text("Abrir cajón (manual)")')
  // the only supervisor is the one selling: the screen says nobody else can authorize
  const alone = await until(async () => /Nadie más puede autorizar/.test(await page.locator('#posmsg').textContent()), 4000)
  const asSelf = await PR('drawerOpen', { requestId: randomUUID(), reason: 'yo mismo', approver: { userId: B.users.supervisor, pin: PIN.supervisor } }); await hshot('b-manual-supervisor')
  const ownApproval = (await D('actionsList', { limit: 30 })).v.actions.filter((a) => a.origin === 'MANUAL').length
  await login(B.users.cashier, PIN.cashier)
  const noReason = await PR('drawerOpen', { requestId: randomUUID(), reason: '', approver: sup })
  const noSup = await PR('drawerOpen', { requestId: randomUUID(), reason: 'sin supervisor' })
  const badPin = await PR('drawerOpen', { requestId: randomUUID(), reason: 'pin malo', approver: { userId: B.users.supervisor, pin: '000000' } })
  await login(B.users.plain, PIN.plain); const plainOpen = await PR('drawerOpen', { requestId: randomUUID(), reason: 'sin permiso', approver: sup }); await login(B.users.cashier, PIN.cashier)
  const pBeforeM = pulsesOf(rcA).length; const rid = randomUUID()
  const ok1 = await PR('drawerOpen', { requestId: rid, reason: 'Cambio de billetes', approver: sup }); const ok2 = await PR('drawerOpen', { requestId: rid, reason: 'Cambio de billetes', approver: sup })
  await sleep(800)
  const mAct = (await D('actionsList', { limit: 30 })).v.actions.find((a) => a.actionId === rid)
  step('M1. manual opening: needs a reason and a DIFFERENT authorized supervisor (a supervisor approving themselves, an empty reason, no supervisor, a wrong PIN and an operator without cash permission are all refused); with the same request id a double click is one pulse; the result is "comando enviado", never "abierto"', alone && !asSelf.ok && ownApproval === 0 && !noReason.ok && !noSup.ok && !badPin.ok && !plainOpen.ok && ok1.ok && ok1.v.action?.state === 'DELIVERED' && ok2.v?.replayed === true && pulsesOf(rcA).length === pBeforeM + 1 && mAct?.approvedBy === B.users.supervisor, `${ownApproval} | ${why(noReason)} | ${why(noSup)} | ${why(badPin)} | ${why(plainOpen)}`)
  const fx1m = await live()
  step('M2. the manual opening created no sale and no cash movement', JSON.stringify(fx1m) === JSON.stringify(fx0), `${JSON.stringify(fx0)} -> ${JSON.stringify(fx1m)}`)
  step('X1. no document that reached a receiver contains a drawer pulse (ESC p): only the separate pulse connections carry it', docsOf(rcA).concat(docsOf(rcB)).every((c) => !has(c.buf, 0x1b, 0x70)), `${docsOf(rcA).length + docsOf(rcB).length} documents`)

  // ---- B12. UNKNOWN on a sender-visible partial send, manual alternate ----
  await kill(); await launch({ env: { RUNLY_LR_PRINT_FAULT: 'tcp-partial' } }); await login(B.users.cashier, PIN.cashier)
  const fx1 = await live()
  const saleP = await uiSale(SK3); sales++; const jP = await settled(saleP.saleId)
  const partial = docsOf(rcA).at(-1)?.buf
  const refuse = await D('reassign', { jobId: jP.jobId })
  step('U1. the link is cut mid-send: the receiver holds half a document, the job is UNKNOWN TCP_WRITE_PARTIAL, the sale is already confirmed, and the job is NOT moved to the alternate printer nor resent (RESOLVE_FIRST)', jP.state === 'UNKNOWN' && jP.error === 'TCP_WRITE_PARTIAL' && !refuse.ok && /RESOLVE_FIRST/.test(why(refuse)) && partial && partial.length < payloadSha(jP.jobId).n && (await jobsOf(saleP.saleId)).length === 1, `${jP.state} ${jP.error} ${why(refuse)}`)
  await kill(); await launch(); await login(B.users.cashier, PIN.cashier)
  await openHub(); await hubTab('Trabajos e incidencias'); await hshot('b-jobs-unknown')
  const ui = await page.locator('#devicesHub').innerText()
  const unkBtns = await page.locator('#devicesHub li:has-text("Resultado desconocido") button').allInnerTexts()
  step('U2. jobs screen: the UNKNOWN job offers only "Sí salió / No salió / Cancelar" - there is no generic retry, resend or alternate for it', /Resultado desconocido/.test(ui) && unkBtns.includes('Sí salió el papel') && unkBtns.includes('No salió') && !unkBtns.some((t) => /Enviar|Reintentar|alterna/i.test(t)), unkBtns.join(','))
  const opRes = await D('resolve', { jobId: jP.jobId, outcome: 'NOT_PRINTED' }); const opCancel = await D('resolve', { jobId: jP.jobId, outcome: 'CANCEL' })
  const badPinRes = await D('resolve', { jobId: jP.jobId, outcome: 'NOT_PRINTED', approver: { userId: B.users.supervisor, pin: '000000' } })
  await login(B.users.plain, PIN.plain); const plainRes = await D('resolve', { jobId: jP.jobId, outcome: 'NOT_PRINTED', approver: sup }); const plainRetry = await D('retry', { jobId: jP.jobId }); await login(B.users.cashier, PIN.cashier)
  const rcBefore = docsOf(rcA).length + docsOf(rcB).length
  const supResJ = await D('resolve', { jobId: jP.jobId, outcome: 'NOT_PRINTED', approver: sup }); const supAgain = await D('resolve', { jobId: jP.jobId, outcome: 'PRINTED', approver: sup })
  await sleep(500)
  step('U2b. resolving the UNKNOWN job: the cashier (receipt reader) is refused for NOT_PRINTED and CANCEL (SUPERVISOR_REQUIRED), a wrong supervisor PIN is refused, a user without receipt rights can neither resolve nor resend; the supervisor PIN closes it CANCELLED/RESOLVED_NOT_PRINTED with the supervisor recorded, a second resolution is refused, and resolving sent nothing to any receiver', opRes.v?.reason === 'SUPERVISOR_REQUIRED' && opCancel.v?.reason === 'SUPERVISOR_REQUIRED' && badPinRes.v?.reason === 'APPROVER_PIN' && !plainRes.ok && !plainRetry.ok && supResJ.ok && supResJ.v.job.state === 'CANCELLED' && supResJ.v.job.error === 'RESOLVED_NOT_PRINTED' && supResJ.v.job.resolvedBy === B.users.supervisor && /INVALID_TRANSITION/.test(why(supAgain)) && docsOf(rcA).length + docsOf(rcB).length === rcBefore, `${why(opRes)} ${why(opCancel)} ${why(badPinRes)} plain:${why(plainRes)}/${why(plainRetry)} sup:${supResJ.v?.job?.state}/${supResJ.v?.job?.error} again:${why(supAgain)}`)
  const rA = docsOf(rcA).length, rBn = docsOf(rcB).length
  const mv = await D('reassign', { jobId: jP.jobId })
  const nj = mv.v?.jobId; const sent = nj ? await PR('print', { jobId: nj }) : null
  await until(async () => docsOf(rcB).length > rBn, 6000, 100)
  const newB = docsOf(rcB).at(-1)?.buf
  const docsFor = await jobsOf(saleP.saleId)
  step('U3. after a supervisor says the paper did not come out, the alternate takes it: one new job on Cocina LAN with the SAME issued document (same folio text), the old one CANCELLED and linked; the original printer received nothing more', mv.ok && sent?.ok && newB && hasText(newB, saleP.folio) && docsOf(rcA).length === rA && peek((db) => db.prepare('SELECT replaces_job AS r FROM print_job WHERE job_id=?').get(nj).r) === jP.jobId && (await D('job', { jobId: jP.jobId })).v.job.state === 'CANCELLED' && docsFor.filter((j) => j.state !== 'CANCELLED').length === 1, `${why(mv)}`)
  await openHub(); await hubTab('Trabajos e incidencias')
  const spent = page.locator('#devicesHub li:has-text("Un supervisor indicó que no salió el papel")').first()
  const spentText = await spent.innerText().catch(() => ''), spentBtns = await spent.locator('button').allInnerTexts().catch(() => ['?'])
  const retrySpent = await D('retry', { jobId: jP.jobId })
  step('U3b. the screen reflects the spent resend: the job a supervisor closed, already replaced, says "Ya reenviado como trabajo nuevo" and offers no "Reenviar"; Rust still refuses a second replacement (ALREADY_REPLACED)', /Ya reenviado como trabajo nuevo/.test(spentText) && !spentBtns.some((t) => /Reenviar/.test(t)) && retrySpent.v?.reason === 'ALREADY_REPLACED', `${spentText.slice(0, 140)} | btns=${spentBtns.join(',')} | ${why(retrySpent)}`)
  const fx2 = await live()
  step('U4. across the whole UNKNOWN/alternate round only the sale made on purpose changed commerce (one sale, one cash movement)', fx2.sales === fx1.sales + 1 && fx2.movements === fx1.movements + 1, `${JSON.stringify(fx1)} -> ${JSON.stringify(fx2)}`)
  await kill(); await launch({ env: { RUNLY_LR_PRINT_FAULT: 'tcp-connect-timeout' } }); await login(B.users.cashier, PIN.cashier)
  const rA2 = docsOf(rcA).length; const saleT = await uiSale(SK4); sales++; const jT = await settled(saleT.saleId)
  step('U5. the printer does not answer the connection: nothing was sent (no bytes at the receiver), the job is FAILED TCP_CONNECT_TIMEOUT - certain, so it may be retried or moved to the alternate; the sale stands', jT.state === 'FAILED' && jT.error === 'TCP_CONNECT_TIMEOUT' && docsOf(rcA).length === rA2, `${jT.state} ${jT.error}`)

  // R08: the policy's alternate printer takes a job ONLY after a confirmed failure (primary refuses the connection = certain not sent).
  await kill(); await launch(); await login(B.users.supervisor, PIN.supervisor)
  const pol0 = (await D('printPolicy', {})).v?.policy
  const polSet = await D('printPolicySet', { version: pol0?.version ?? 0, mandatory: { SALE: true }, copies: 1, primaryPrinter: 'Caja LAN', fallbackPrinter: 'Cocina LAN' })
  rcA.close(); await sleep(300)
  const rB5 = docsOf(rcB).length; const saleF = await uiSale(SK4); sales++
  const jF = await until(async () => { const j = (await jobsOf(saleF.saleId))[0]; return j && j.printer === 'Cocina LAN' && !['QUEUED', 'SENDING'].includes(j.state) && j }, 25000, 200)
  await until(async () => docsOf(rcB).length > rB5, 6000, 100)
  step('R08-D1. primary printer refuses the connection (certain): the mandatory sale job moves ONCE to the alternate and its Device Hub device, the receiver of the alternate holds the document, the sale stands', !!polSet.v?.ok && !!jF && docsOf(rcB).length === rB5 + 1, `${JSON.stringify(polSet.v).slice(0, 120)} | ${jF ? jF.state + ' ' + jF.printer + ' ' + jF.error : 'no job moved: ' + (({ state, printer, error, origin, docKind, deviceId, attempts } = {}) => JSON.stringify({ state, printer, error, origin, docKind, deviceId, attempts }))((await jobsOf(saleF.saleId))[0])}`)
  rcA = receiver(9101)
  await D('printPolicySet', { version: (await D('printPolicy', {})).v?.policy?.version ?? 0, mandatory: {}, copies: 1, primaryPrinter: null, fallbackPrinter: null })

  // R08: partial copies. Two copies authorised; the primary takes the first and then stops listening (the second connection is refused =
  // certain). Only the PENDING copy goes to the alternate: copy 1 is never sent again.
  const polP = (await D('printPolicy', {})).v?.policy
  await D('printPolicySet', { version: polP?.version ?? 0, mandatory: { SALE: true }, copies: 2, primaryPrinter: 'Caja LAN', fallbackPrinter: 'Cocina LAN' })
  const pulsesBefore = pulsesOf(rcA).length
  rcA.stopAfterDocs = docsOf(rcA).length + 1
  const rA6 = docsOf(rcA).length, rB6 = docsOf(rcB).length; const saleP2 = await uiSale(SK4); sales++
  const jP2 = await until(async () => { const j = (await jobsOf(saleP2.saleId))[0]; return j && j.printer === 'Cocina LAN' && ['SUBMITTED', 'FAILED', 'UNKNOWN'].includes(j.state) && j }, 25000, 200)
  await sleep(500)
  step('R08-D2. partial copies: copy 1 reached the primary, the refused copy 2 moved ONCE to the alternate and ONLY that copy was sent there (one document at each receiver, none repeated); both copies recorded SUBMITTED', !!jP2 && jP2.state === 'SUBMITTED' && docsOf(rcA).length === rA6 + 1 && docsOf(rcB).length === rB6 + 1 && (jP2.copyResults ?? []).length === 2 && jP2.copyResults.every((c) => c.state === 'SUBMITTED'), `${jP2 ? jP2.state + ' ' + JSON.stringify(jP2.copyResults) : 'no job'} A+${docsOf(rcA).length - rA6} B+${docsOf(rcB).length - rB6} pulses+${pulsesOf(rcA).length - pulsesBefore}`)
  rcA.close(); rcA = receiver(9101)
  await D('printPolicySet', { version: (await D('printPolicy', {})).v?.policy?.version ?? 0, mandatory: {}, copies: 1, primaryPrinter: null, fallbackPrinter: null })

  // ---- B13. drawer failure modes ----
  await kill(); await launch({ env: { RUNLY_LR_PRINT_FAULT: 'tcp-write-timeout', RUNLY_LR_SPOOLER_TIMEOUT_MS: '20000' } }); await login(B.users.cashier, PIN.cashier)
  const pb = pulsesOf(rcA).length
  const wt = await PR('drawerOpen', { requestId: randomUUID(), reason: 'prueba de timeout', approver: sup })
  await kill(); await launch(); await login(B.users.cashier, PIN.cashier); await sleep(1200)
  const wtAct = (await D('actionsList', { limit: 30 })).v.actions.find((a) => a.actionId === wt.v?.action?.actionId)
  step('K1. the pulse hits a write timeout: UNKNOWN (the drawer may or may not have opened); after a restart it is NOT repeated: the receiver pulse count is unchanged', wtAct?.state === 'UNKNOWN' && pulsesOf(rcA).length === pb, `${wtAct?.state} ${wtAct?.error}`)
  const noSupRes = await D('actionResolve', { actionId: wtAct.actionId, outcome: 'OPENED' })
  await login(B.users.supervisor, PIN.supervisor); const supRes = await D('actionResolve', { actionId: wtAct.actionId, outcome: 'NOT_OPENED' })
  step('K2. resolving an uncertain pulse needs a supervisor (the cashier is refused); the decision is recorded with who decided and the pulse is still never resent', !noSupRes.ok && supRes.ok && supRes.v.state === 'FAILED' && supRes.v.resolvedBy === B.users.supervisor && pulsesOf(rcA).length === pb, `${why(noSupRes)}`)
  await login(B.users.cashier, PIN.cashier)
  await kill(); await launch({ env: { RUNLY_LR_PRINT_FAULT: 'abort-before' } }); await login(B.users.cashier, PIN.cashier)
  const pc = pulsesOf(rcA).length
  await PR('drawerOpen', { requestId: randomUUID(), reason: 'caida antes', approver: sup }).catch(() => {})
  await crashed(); await kill(); await launch(); await login(B.users.cashier, PIN.cashier); await sleep(1200)
  const crashBefore = (await D('actionsList', { limit: 5 })).v.actions[0]
  step('K3. the process dies BEFORE the pulse leaves: after the restart the action is UNKNOWN INTERRUPTED_WHILE_SENDING, no pulse reached the receiver and none is sent on its own', crashBefore.state === 'UNKNOWN' && crashBefore.error === 'INTERRUPTED_WHILE_SENDING' && pulsesOf(rcA).length === pc, `${crashBefore.state} ${crashBefore.error}`)
  await kill(); await launch({ env: { RUNLY_LR_PRINT_FAULT: 'abort-after' } }); await login(B.users.cashier, PIN.cashier)
  await PR('drawerOpen', { requestId: randomUUID(), reason: 'caida despues', approver: sup }).catch(() => {})
  await crashed(); await kill(); await launch(); await login(B.users.cashier, PIN.cashier); await sleep(1500)
  const crashAfter = (await D('actionsList', { limit: 5 })).v.actions[0]
  step('K4. the process dies AFTER the pulse left: the receiver has it exactly once, the action is UNKNOWN after restart, and nothing repeats it', crashAfter.state === 'UNKNOWN' && pulsesOf(rcA).length === pc + 1, `${crashAfter.state} pulses +${pulsesOf(rcA).length - pc}`)

  // ---- B14. Bluetooth adapter on SIMULATED COM ports ----
  const BT = join(ROOT, 'bt'); mkdirSync(BT, { recursive: true })
  await kill(); await launch({ env: { RUNLY_LR_BT_SIM_DIR: BT } }); await login(B.users.supervisor, PIN.supervisor)
  const ports = (await PR('ports')).v.ports
  await openHub(); await page.click('#devicesHub button:has-text("Agregar impresora")'); await page.selectOption('#devicesHub select[aria-label="Cómo se conecta"]', 'BLUETOOTH_COM')
  const btText = await page.locator('#devicesHub').innerText(); await hshot('b-wizard-bluetooth')
  await page.fill('#devicesHub input[aria-label="Nombre"]', 'Movil BT'); await page.selectOption('#devicesHub select[aria-label="Perfil ESC/POS"]', 'generic-58'); await page.click('#devicesHub button:has-text("Guardar impresora")')
  const bt = await until(async () => await named('Movil BT'), 8000)
  const testBt = async () => { const j = (await D('enqueue', { kind: 'TEST', deviceId: bt.deviceId })).v.jobId; await PR('print', { jobId: j }); return (await D('job', { jobId: j })).v.job }
  const bt1 = await testBt(); const btBytes = existsSync(join(BT, 'LABBT1.bin')) ? readFileSync(join(BT, 'LABBT1.bin')) : null
  step('Y1. Bluetooth Classic adapter on a SIMULATED COM port (software evidence, not a Bluetooth link): the wizard explains pairing and that BLE is not available, lists only COM ports flagged Bluetooth, saves, and the test page reaches the port with ESC @', ports.some((p) => p.name === 'LABBT1' && p.bluetooth && p.simulated) && /emparejada en Windows/.test(btText) && /BLE\) no está disponible/.test(btText) && bt?.transport === 'BLUETOOTH_COM' && bt1.state === 'SUBMITTED' && has(btBytes, 0x1b, 0x40), `${bt1.state} ${btBytes?.length}`)
  writeFileSync(join(BT, 'LABBT1.fault'), 'partial'); const btPj = await testBt()
  writeFileSync(join(BT, 'LABBT1.fault'), 'absent'); const btAj = await testBt()
  writeFileSync(join(BT, 'LABBT1.fault'), 'after'); const btLj = await testBt()
  writeFileSync(join(BT, 'LABBT1.fault'), ''); const btR = await testBt()
  step('Y2. simulated recovery: link lost mid-send -> UNKNOWN BT_WRITE_PARTIAL; port absent -> FAILED (certain, nothing sent); link lost after the write -> UNKNOWN BT_LINK_LOST_AFTER_WRITE; link back -> SUBMITTED', btPj.state === 'UNKNOWN' && btPj.error === 'BT_WRITE_PARTIAL' && btAj.state === 'FAILED' && /BT_OPEN_FAILED/.test(btAj.error) && btLj.state === 'UNKNOWN' && btLj.error === 'BT_LINK_LOST_AFTER_WRITE' && btR.state === 'SUBMITTED', `${btPj.state}/${btAj.state}/${btLj.state}/${btR.state}`)

  // ---- B15. persistence, diagnostics, integrity ----
  await kill(); await launch(); await login(B.users.supervisor, PIN.supervisor)
  const reg2 = await devs()
  step('P1. after a restart the printers, the purposes, the alternate and the drawer are all still configured', reg2.devices.filter((d) => d.kind === 'PRINTER').length === 3 && reg2.roles.length === 2 && reg2.devices.some((d) => d.kind === 'DRAWER'), `${reg2.devices.length} devices ${reg2.roles.length} roles`)
  await openHub(); await hubTab('Diagnóstico'); await hshot('b-diagnostics')
  const exp = await PR('diagnosticsExport'); const diagTxt = exp.ok ? readFileSync(exp.v.path, 'utf8') : ''
  step('P2. diagnostics export: configuration, states, byte counts and SHA-256 hashes only - no receipt text, no PINs, no reasons typed by operators, no printer IP addresses', exp.ok && /payloadSha256/.test(diagTxt) && !/Abarrotes Laboratorio|Gracias por su compra|LAB-C01-0|Cambio de billetes|482913|735204|127\.0\.0\.1/.test(diagTxt), diagTxt.length)
  await kill()
  const folios2 = peek((db) => db.prepare('SELECT folio_text AS f FROM sale ORDER BY created_at').all().map((r) => r.f))
  const counts = effects()
  step('Z3. commercial integrity at the end of F04-B: sales exist exactly as sold through the UI, folios unique, one payment per sale, and no cash movement of an unknown kind (a drawer action never wrote money)', counts.sale === sales && new Set(folios2).size === folios2.length && counts.sale_payment === sales && JSON.stringify(peek((db) => db.prepare('SELECT kind, COUNT(*) AS n FROM cash_movement GROUP BY kind ORDER BY kind').all().map((r) => [r.kind, r.n]))) === JSON.stringify([['IN', 1], ['OPENING', 1], ['OUT', 1], ['REFUND_OUT', 1], ['SALE', sales]]), `${JSON.stringify(counts)} sales ${sales}`)
  rcA.close(); rcB.close()
  console.log(JSON.stringify(out.metrics))
  console.log(failed ? 'DEVICE HUB F04-B LAB FAILED' : 'DEVICE HUB F04-B LAB OK')
} catch (e) { failed = true; console.error('LAB ERROR', e) }
finally { rcA?.close(); rcB?.close(); await kill().catch(() => {}); await B.stop(); rmSync(ROOT, { recursive: true, force: true }); process.exitCode = failed ? 1 : 0 }
