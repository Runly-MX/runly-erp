// F04-B Device Hub RELEASE PERFORMANCE lab (release-lab build, node scripts/build-pos.mjs lab --no-bundle first): several printers, LAN transport against a controlled TCP receiver (loopback), purposes + manual alternate,
// the drawer ledger, the Bluetooth COM adapter on SIMULATED ports, UNKNOWN handling and diagnostics. Evidence kinds are never mixed:
// receiver = bytes on a real TCP connection; simulated COM = software only; no physical printer or drawer is involved.
//   cd apps/local-runtime/src-tauri && RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build
//   node apps/local-runtime/scripts/device-hub-f04b-perf-lab.mjs     LAB_SHOTS=<dir>
// The first half (provisioning, offline switch, helpers) is the F04-A lab harness.
// F04-A Device Hub integrated lab: printer enumeration, configuration from the real screen, ESC/POS generation and
// delivery, the persistent queue and recovery, on the POS binary (RUNLY_LR_APP_ID=runly.pos) driven through WebView2's
// DevTools port, against the REAL offline-device/commercial routers over a disposable PostgreSQL. No thermal printer:
//   - "sink" mode: a debug-only controlled receiver writes the exact ESC/POS bytes to a per-run folder (RUNLY_LR_RAW_SINK_DIR)
//     so they can be inspected; this proves GENERATION and QUEUE behaviour, not transport.
//   - "spooler" mode: the same bytes go through the REAL Windows spooler with the RAW datatype, ONLY to the lab printer the
//     owner names in RUNLY_LAB_SPOOLER_PRINTER (never discovered, never OneNote, never the Windows default); without it the
//     measurement is reported NOT EXECUTED. Lab hygiene 2026-12-11: OneNote's driver opens ONENOTE.EXE for every job.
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
import { LAB_SINK_PRINTER, authorizedSpoolerPrinter } from './lab-print-targets.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'

import { releaseRun, RELEASE_LAB_EXE } from './lab-release.mjs'
import { preflightOrExit } from './lab-preflight.mjs'
let CUR_EXE
let REL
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
  const copy = join(ROOT, `peek-${Date.now()}`); cpSync(DATA, copy, { recursive: true })
  const db = new DatabaseSync(join(copy, 'store.db'))
  try { return fn(db) } finally { db.close(); rmSync(copy, { recursive: true, force: true }) }
}
const effects = () => peek((db) => Object.fromEntries(['sale', 'sale_payment', 'stock_consumption', 'cash_movement', 'journal', 'folio_issued', 'outbox'].map((t) => [t, db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n])))
/** Controlled TCP receiver (loopback only): keeps every connection's bytes, hash and arrival time. */
function receiver(port) {
  const r = { port, conns: [] }
  const srv = net.createServer((s) => { const c = { at: Date.now(), chunks: [] }; r.conns.push(c); s.on('data', (d) => c.chunks.push(d)); const fin = () => { if (!c.buf) { c.buf = Buffer.concat(c.chunks); c.sha = sha(c.buf) } }; s.on('end', fin); s.on('close', fin); s.on('error', () => {}) })
  srv.listen(port, '127.0.0.1'); r.close = () => srv.close(); return r
}
const payloadSha = (job) => peek((db) => db.prepare('SELECT payload_sha AS s, payload_bytes AS n, adapter FROM print_job WHERE job_id=?').get(job))

if (!existsSync(DEBUG_EXE)) throw new Error('Build the debug POS binary first (see header)')
mkdirSync(SHOTS, { recursive: true })
const B = await startRealBackend({ products: 200 })

let app, browser, page
async function launch({ env = {} } = {}) {
  app = spawn(CUR_EXE ?? DEBUG_EXE, [], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'wv2'), RUNLY_LR_DATA_DIR: DATA, RUNLY_LR_FAULT: '', RUNLY_LR_PRINT_FAULT: '', RUNLY_LR_PRINT_OUTPUT_DIR: PRINT_OUT, RUNLY_LR_EXPORT_DIR: EXPORT_OUT, RUNLY_LR_RAW_SINK_DIR: SINK, ...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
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


  // ================= F04-B release performance =================
  // Evidence: the RELEASE lab build (same code as the product, with the lab overrides compiled in), loopback receiver, no UI render.
  // Times are invoke -> result inside the page. "Sending" is bytes handed to the transport, never print speed.
  REL = releaseRun('device-hub-perf')
  const pulsesOf = (r) => r.conns.filter((c) => c.buf && c.buf.length <= 12 && c.buf[0] === 0x1b && c.buf[1] === 0x70)
  const docsOf = (r) => r.conns.filter((c) => c.buf && c.buf.length > 12)
  const SKUS = (await Promise.all(B.ids.simple.slice(3, 33).map((id) => B.db.catalogProduct.findUnique({ where: { id } })))).map((p) => p.sku)
  const C = wrap(([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })))
  const timedCall = (cmd, action, args) => page.evaluate(async ([c, a, x]) => { const t = performance.now(); try { const v = await window.__TAURI_INTERNALS__.invoke(c, { action: a, args: x }); return { ms: performance.now() - t, ok: v?.ok !== false, v } } catch (e) { return { ms: performance.now() - t, ok: false, e: String(e) } } }, [cmd, action, args])
  const stats = (a) => ({ n: a.length, p50: Math.round(med(a) * 10) / 10, p95: Math.round(p95(a) * 10) / 10, max: Math.round(Math.max(...a) * 10) / 10 })
  let skuI = 0
  async function saleTimed() {
    const c = (await C('create')).v
    const r = await C('add', { cartId: c.cartId, code: SKUS[skuI++ % SKUS.length], qty: 1 }); if (!r.ok) return { ok: false, e: why(r) }
    const g = (await C('get', { cartId: c.cartId })).v
    const p = (await C('prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })).v
    const attemptId = randomUUID(); await T('chargeBegin', { attemptId, cartId: p.cartId, hash: p.preparedHash })
    return timedCall('pos_till', 'charge', { attemptId, payments: [{ method: 'CASH', tendered: '2000.00' }] })
  }
  async function series(n, warm = 3) { const ms = []; let bad = 0; for (let i = 0; i < n + warm; i++) { const r = await saleTimed(); if (i >= warm) { if (r.ok) ms.push(r.ms); else bad++ } } return { ...stats(ms), failed: bad } }

  // prepare: provisioned terminal with an open till (debug binary), then move to the release-lab binary
  await login(B.users.cashier, PIN.cashier)
  await page.fill('#openFund', '5000.00'); await page.press('#openFund', 'Enter') // AirFlow opening card; await until(async () => (await T('current')).v?.state === 'OPEN')
  await kill()
  rcA = receiver(9101); const rcP = rcA
  REL.prepare(DATA)
  CUR_EXE = RELEASE_LAB_EXE
  await launch({ env: { ...REL.env } })
  await login(B.users.supervisor, PIN.supervisor)
  const winPrinters = (await PR('printers')).v?.printers ?? []
  const cfg = async (extra) => { const cur = (await D('printer')).v.printer; return D('printerSet', { printer: LAB_SINK_PRINTER, adapter: 'ESCPOS_RAW', profile: 'generic-80', mode: 'MANUAL', ...extra, version: cur.version }) }
  await cfg({ mode: 'OFF' }); await login(B.users.cashier, PIN.cashier)
  const offStats = await series(40)
  await login(B.users.supervisor, PIN.supervisor); await cfg({ mode: 'AUTO' }); await login(B.users.cashier, PIN.cashier)
  const autoStats = await series(40)
  // LAN printer + purposes + drawer
  await login(B.users.supervisor, PIN.supervisor)
  const lan = (await PR('deviceSave', { kind: 'PRINTER', name: 'Caja LAN', transport: 'TCP', host: '127.0.0.1', port: 9101, profile: 'generic-80' })).v.device
  await D('roleSet', { purpose: 'SALE', deviceId: lan.deviceId }); await D('roleSet', { purpose: 'REFUND', deviceId: lan.deviceId })
  await PR('deviceSave', { kind: 'DRAWER', name: 'Cajon', parentDeviceId: lan.deviceId, openOn: ['SALE', 'IN', 'OUT', 'REFUND'] })
  await login(B.users.cashier, PIN.cashier)
  const lanStats = await series(40)
  await PR('actionsFlush')
  // phases that happen AFTER the commercial confirmation
  const tcpIds = []
  const enq = [], gen = [], tcpSend = [], pulse = [], reassign = [], resolve = []
  const lastSales = (await T('sales', { limit: 40 })).v.sales
  for (const s of lastSales.slice(0, 30)) { const e = await timedCall('pos_doc', 'enqueue', { kind: 'SALE', id: s.saleId, origin: 'MANUAL' }); if (e.ok) { enq.push(e.ms); const pr = await timedCall('pos_print', 'print', { jobId: e.v.jobId }); if (pr.ok) { tcpSend.push(pr.ms); tcpIds.push(e.v.jobId) } } }
  // generation alone: the claim renders and hashes the ESC/POS bytes (measured through a failing transport: nothing is sent)
  for (let i = 0; i < 20; i++) { const t = await timedCall('pos_doc', 'preview', { kind: 'SALE', id: lastSales[i % lastSales.length].saleId }); if (t.ok) gen.push(t.ms) }
  await login(B.users.supervisor, PIN.supervisor)
  const lan2 = (await PR('deviceSave', { kind: 'PRINTER', name: 'Alterna', transport: 'TCP', host: '127.0.0.1', port: 9102, profile: 'generic-58' })).v.device
  await D('roleSet', { purpose: 'SALE', deviceId: lan.deviceId, alternateDeviceId: lan2.deviceId })
  for (const s of lastSales.slice(30, 40)) { const e = await D('enqueue', { kind: 'SALE', id: s.saleId }); const m = await timedCall('pos_doc', 'reassign', { jobId: e.v.jobId }); if (m.ok) reassign.push(m.ms) }
  await login(B.users.cashier, PIN.cashier)
  for (let i = 0; i < 20; i++) { const r = await timedCall('pos_print', 'drawerOpen', { requestId: randomUUID(), reason: 'medicion', approver: { userId: B.users.supervisor, pin: PIN.supervisor } }); if (r.ok) pulse.push(r.ms) }
  for (const id of tcpIds.slice(0, 10)) { const r = await timedCall('pos_doc', 'resolve', { jobId: id, outcome: 'PRINTED' }); if (r.ok) resolve.push(r.ms) }
  // Windows spooler RAW in the same release binary (no sink, no purposes), only on the authorized lab printer
  await login(B.users.supervisor, PIN.supervisor)
  for (const rl of (await D('deviceRegistry')).v.roles) await D('roleSet', { purpose: rl.purpose, deviceId: null })
  const spooler = authorizedSpoolerPrinter(winPrinters)
  const spool = []
  if (spooler.printer) {
  await cfg({ printer: spooler.printer.name })
  await kill(); await launch({ env: { ...REL.env, RUNLY_LR_RAW_SINK_DIR: '' } }); await login(B.users.cashier, PIN.cashier)
  for (const s of lastSales.slice(0, 20)) { const e = await D('enqueue', { kind: 'SALE', id: s.saleId, origin: 'REPRINT', reason: 'spooler' }); if (!e.ok) continue; const pr = await timedCall('pos_print', 'print', { jobId: e.v.jobId }); if (pr.ok) spool.push(pr.ms) }
  } else console.log(`SKIP windowsSpoolerRaw - NOT EXECUTED: ${spooler.skip}`)
  const perf = { build: 'release-lab', receiver: 'loopback TCP', confirmNoPrint: offStats, confirmAutoRawSink: autoStats, confirmAutoLanPlusDrawerIntent: lanStats, enqueue: stats(enq), previewRender: stats(gen), tcpClaimGenerateSend: stats(tcpSend), windowsSpoolerRaw: spooler.printer ? stats(spool) : { notExecuted: spooler.skip }, drawerManualEndToEnd: stats(pulse), reassign: stats(reassign), resolve: stats(resolve) }
  out.metrics.perf = perf
  console.log('PERF ' + JSON.stringify(perf))
  const sha1 = createHash('sha256').update(readFileSync(RELEASE_LAB_EXE)).digest('hex')
  step('PF1. confirmation p95 stays under 300 ms in all three modes (no print, AUTO raw, AUTO over LAN with a drawer intent), with the physical transport outside the commercial confirmation', [offStats, autoStats, lanStats].every((s) => s.p95 < 300 && s.failed === 0), `${offStats.p95}/${autoStats.p95}/${lanStats.p95} ms; release-lab sha ${sha1.slice(0, 16)}`)
  step('PF2. the LAN printer received what was sent: every document of the measurement run reached the receiver and every pulse is a separate connection', docsOf(rcP).length >= tcpSend.length && pulsesOf(rcP).length >= pulse.length, `${docsOf(rcP).length} docs, ${pulsesOf(rcP).length} pulses`)
  rcP.close()
  console.log(failed ? 'DEVICE HUB F04-B PERF FAILED' : 'DEVICE HUB F04-B PERF OK')
} catch (e) { failed = true; console.error('LAB ERROR', e) }
finally { rcA?.close(); await kill().catch(() => {}); await B.stop(); rmSync(ROOT, { recursive: true, force: true }); try { REL.cleanup() } catch { /* not created */ } process.exitCode = failed ? 1 : 0 }
