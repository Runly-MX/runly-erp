// F04-E CP3 integrated Device Hub lab: every implemented peripheral living together inside Runly POS, on the real Windows
// binaries (debug for provisioning and setup, then the release-lab binary for the walkthrough, coexistence and timings),
// offline after provisioning against the REAL offline-device/commercial routers over a disposable PostgreSQL.
// EVIDENCE KIND: SIMULATED / CONTROLLED. Receipt printer and drawer = loopback TCP receiver of this lab; label printer = the
// lab RAW sink; scale = the MT-SICS simulator (LABSCALE1); customer monitor = the lab-only LAB-MONITOR-2; reader = keyboard
// bursts typed into the POS window. Nothing here is a physical device and nothing here certifies one. No Windows printer,
// no OneNote, no owner monitor, no foreign window, no keystroke outside the lab's own POS window.
//   node apps/local-runtime/scripts/device-hub-integrated-lab.mjs        (needs the debug and release-lab binaries; preflight)
import { spawn, execFileSync } from 'node:child_process'
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import net from 'node:net'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { chromium } from 'playwright'
import { freeLabPort, releaseRun, RELEASE_LAB_EXE } from './lab-release.mjs'
import { claimLabRoot, releaseLabRoot } from './lab-owner.mjs'
import { preflightOrExit } from './lab-preflight.mjs'
import { LAB_SINK_PRINTER } from './lab-print-targets.mjs'
import { startScaleSim } from './scale-sim.mjs'
import { closeMainWindow, exited, windowsOf } from './lab-window.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'

const DEBUG_EXE = resolve('apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(DEBUG_EXE, { kind: 'debug' })
const OWNER = 'apps/local-runtime/scripts/device-hub-integrated-lab.mjs'
const ROOT = join(tmpdir(), `runly-f04e-integrated-${process.pid}`), DATA = join(ROOT, 'data'), SINK = join(ROOT, 'sink'), MONS = join(ROOT, 'monitors.json'), EXPORT = join(ROOT, 'export')
const REL = releaseRun('device-hub-integrated-lab')
const CDP = await freeLabPort()
const RX_PORT = 9106
let failed = false
const metrics = {}, checks = []
const step = (name, ok, detail = '') => { checks.push({ name, ok }); if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 320)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 15000, every = 50) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const pct = (a, p) => { const v = [...a].sort((x, y) => x - y); return v[Math.min(v.length - 1, Math.floor(v.length * p))] }
const stat = (a, note) => ({ n: a.length, p50: pct(a, 0.5), p95: pct(a, 0.95), max: Math.max(...a), note })
const PIN = { cashier: '735204', supervisor: '482913' }
const ZPL = { language: 'ZPL', dpi: 203, widthMm: 50, heightMm: 30, gapMm: 2, marginMm: 1, orientation: 'NORMAL' }
const SCALE = { protocol: 'MT_SICS', baud: 9600, dataBits: 8, parity: 'N', stopBits: 1, timeoutMs: 800, unit: 'kg', readTare: false }
const onenote = () => { try { return (execFileSync('tasklist', ['/FI', 'IMAGENAME eq ONENOTE.EXE', '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).match(/ONENOTE\.EXE/gi) ?? []).length } catch { return -1 } }
const proc = (pid) => { try { const [cpu, ws] = execFileSync('powershell', ['-NoProfile', '-Command', `$p=Get-Process -Id ${pid}; '{0}|{1}' -f $p.TotalProcessorTime.TotalMilliseconds,$p.WorkingSet64`], { encoding: 'utf8' }).trim().split('|').map(Number); return { cpuMs: Math.round(cpu), workingSetMb: Math.round(ws / 1048576) } } catch { return null } }

// ---- controlled receipt/drawer receiver (loopback) ----
const rx = { conns: [] }
const rxSrv = net.createServer((so) => { const c = { chunks: [] }; rx.conns.push(c); so.on('data', (d) => c.chunks.push(d)); const fin = () => { c.buf ??= Buffer.concat(c.chunks) }; so.on('end', fin); so.on('close', fin); so.on('error', () => {}) })
await new Promise((r) => rxSrv.listen(RX_PORT, '127.0.0.1', r))
const pulses = () => rx.conns.filter((c) => c.buf && c.buf.length <= 12 && c.buf[0] === 0x1b && c.buf[1] === 0x70).length
const docsWith = (txt) => rx.conns.filter((c) => c.buf && c.buf.length > 12 && c.buf.toString('latin1').includes(txt)).length
// A connection that carried no byte (a write that never happened) is not a document.
const carried = () => rx.conns.filter((c) => (c.buf ?? Buffer.concat(c.chunks)).length > 0).length
const sinkFiles = () => (existsSync(SINK) ? readdirSync(SINK).filter((f) => f.endsWith('.bin')) : [])

let app, browser, page, DIR = DATA
const SIM = await startScaleSim()
async function launch(exe, env = {}) {
  app = spawn(exe, [], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'wv2'), RUNLY_LR_DATA_DIR: DIR, RUNLY_LR_RAW_SINK_DIR: SINK, RUNLY_LR_SCALE_SIM: SIM.addr, RUNLY_LR_DISPLAY_SIM_FILE: MONS, RUNLY_LR_EXPORT_DIR: EXPORT, RUNLY_LR_PRINT_FAULT: '', ...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok, 60000)
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`), 30000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost') && !p.url().includes('customer.html')), 30000)
  page.setDefaultTimeout(20000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyPos && window.runlyTill && window.runlyHub && window.runlyScan), null, { timeout: 30000 })
}
async function kill() {
  await browser?.close().catch(() => {})
  if (app && !exited(app.pid)) { try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ } }
  await until(async () => { try { await fetch(`http://127.0.0.1:${CDP}/json/version`); return false } catch { return true } }, 20000)
  await sleep(600)
}
/** The person closes the POS window (WM_CLOSE to this lab's own process); returns whether the process ended on its own. */
async function closeLikeAPerson() { await browser?.close().catch(() => {}); closeMainWindow(app.pid); return Boolean(await until(async () => exited(app.pid), 20000, 200)) }
function peek(fn) {
  const copy = join(ROOT, `peek-${Date.now()}`); cpSync(DIR, copy, { recursive: true })
  const db = new DatabaseSync(join(copy, 'store.db'))
  try { return fn(db) } finally { db.close(); rmSync(copy, { recursive: true, force: true }) }
}
const effects = () => peek((db) => Object.fromEntries(['sale', 'sale_payment', 'folio_issued', 'cash_movement', 'print_job', 'device_action', 'label_request'].map((t) => [t, db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n])))
const customers = async () => (await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json()).filter((t) => t.type === 'page' && t.url.includes('customer.html')).length
const customer = async () => { const p = browser.contexts().flatMap((c) => c.pages()).find((x) => x.url().includes('customer.html') && !x.isClosed()); return p ? p.evaluate(() => ({ phase: document.getElementById('screen').dataset.phase, text: document.body.innerText })).catch(() => ({})) : {} }
const waitPhase = (phase, ms = 8000) => until(async () => { const v = await customer(); return v.phase === phase && v }, ms, 20)
const wrap = (fn) => (...a) => page.evaluate(fn, a).catch((e) => ({ ok: false, e: `EVAL:${String(e).slice(0, 120)}` }))
const inv = wrap(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })))
const PR = wrap(([a, x]) => window.__TAURI_INTERNALS__.invoke('pos_print', { action: a, args: x ?? {} }).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const D = wrap(([a, x]) => window.__TAURI_INTERNALS__.invoke('pos_doc', { action: a, args: x ?? {} }).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const cartCmd = wrap(([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const T = wrap(([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const login = async (user, pin) => { const r = await inv('identity_login', { userId: user, pin }); await page.evaluate(() => window.runly.refresh()); await sleep(400); return r }
const lines = () => page.evaluate(() => (window.runlyPos.current?.lines ?? []).map((l) => ({ name: l.name, qty: Number(l.qty), sku: l.sku })))
const qtySum = async () => (await lines()).reduce((s, l) => s + l.qty, 0)
const fresh = async () => { await page.evaluate(() => window.runlyPos.clear()); await page.waitForFunction(() => !window.runlyScan.sensitive(), null, { timeout: 8000 }).catch(() => {}); await page.focus('#scan'); await page.fill('#scan', '') }
const read = async (code) => { await page.keyboard.type(code, { delay: 0 }); await page.keyboard.press('Enter') }
const salesN = async () => (await T('sales', { limit: 200 })).v?.sales ?? []
const jobsOf = async (docId) => (await D('jobs', { docId, limit: 20 })).v?.jobs ?? []
/** One cash sale through the screen (F8, Exacto, double Enter); returns the new sale and the ms from the first Enter. */
async function sellOnScreen() {
  const before = (await salesN()).length
  await page.keyboard.press('F8'); await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 })
  await page.click('#chargebox button:has-text("Exacto")'); await page.focus('#chargebox input.cash')
  const t0 = performance.now(); await page.keyboard.press('Enter'); await page.keyboard.press('Enter')
  const sale = await until(async () => { const l = await salesN(); return l.length > before && l[0] }, 15000, 10)
  const why = sale ? null : await page.evaluate(() => [document.getElementById('posmsg')?.textContent, document.getElementById('chargebox')?.innerText].join(' | ').slice(0, 240))
  return { sale, ms: Math.round(performance.now() - t0), added: (await salesN()).length - before, why }
}

if (!existsSync(RELEASE_LAB_EXE)) throw new Error('release-lab binary missing (preflight)')
claimLabRoot(ROOT, { owner: OWNER, purpose: 'F04-E integrated Device Hub lab' })
mkdirSync(SINK, { recursive: true }); mkdirSync(EXPORT, { recursive: true })
writeFileSync(MONS, JSON.stringify(['LAB-MONITOR-2']))
const B = await startRealBackend({ products: 20 })
const oneNoteBefore = onenote()
try {
  const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
  const T1 = await B.uuid(), T2 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: B.company.id, outletId: B.outletA, name: 'Caja 1' } })
  await B.db.posTerminal.create({ data: { id: T2, companyId: B.company.id, outletId: B.outletA, name: 'Caja 2' } })
  for (const [t, code] of [[T1, 'LAB-I01'], [T2, 'LAB-I02']]) await fetch(B.apiUrl + '/pos/commercial/series', { method: 'POST', headers: auth, body: JSON.stringify({ outletId: B.outletA, terminalId: t, code, issuer: 'DEVICE' }) })
  const [pA, pB] = await Promise.all([B.ids.simple[3], B.ids.simple[4]].map((id) => B.db.catalogProduct.findUnique({ where: { id } })))
  const provision = (terminalId, label) => inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: B.company.id, label, validity: '30d', branchId: B.outletA, terminalId, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })

  // ================= Phase P (debug binary): terminal change, setup through the Hub contract, diagnostic export =================
  await launch(DEBUG_EXE)
  const p2 = await provision(T2, 'Caja 2'); await inv('sync_run', { baseUrl: B.apiUrl, real: true })
  await login(B.users.supervisor, PIN.supervisor)
  await PR('deviceSave', { kind: 'PRINTER', name: 'Caja 2 LAN', transport: 'TCP', host: '127.0.0.1', port: RX_PORT, profile: 'generic-80' })
  await PR('peripheralSave', { kind: 'DISPLAY', name: 'Pantalla del cliente', target: 'LAB-MONITOR-2', options: { mode: 'WINDOW', welcomeTitle: 'Caja 2', welcomeMessage: '', returnAfterMs: 60000 } })
  await PR('displayOpen'); const t2Open = await until(async () => (await customers()) === 1, 6000)
  // The real move: the administrator retires the Caja 2 registration, the register learns it, then it is provisioned as Caja 1
  // (a still-active key is refused with KEY_IN_USE).
  const rv = await fetch(`${B.apiUrl}/offline-devices/${p2.v?.deviceId}/revoke`, { method: 'POST', headers: auth, body: JSON.stringify({ reason: 'Cambio de caja', kind: 'ADMINISTRATIVE' }) })
  await inv('sync_run', { baseUrl: B.apiUrl, real: true })
  const p1 = await provision(T1, 'Caja 1')
  const closedOnProv = await until(async () => (await customers()) === 0, 6000)
  const s1sync = await inv('sync_run', { baseUrl: B.apiUrl, real: true })
  await login(B.users.supervisor, PIN.supervisor)
  const catalogHit = await inv('local_catalog_search', { query: pA.sku })
  const carriedList = (await D('deviceRegistry')).v?.devices ?? [], carriedDevices = carriedList.length
  step('S1. terminal change: a register configured as Caja 2 (LAN printer, customer display open), retired by the administrator and provisioned as Caja 1, closes the customer window, carries NO device to the new terminal and rebuilds its catalog',
    rv.status === 200 && p2.ok && p1.ok && !!t2Open && !!closedOnProv && carriedDevices === 0 && catalogHit.ok && JSON.stringify(catalogHit.v).includes(pA.sku), `catalog=${catalogHit.ok ? "ok" : catalogHit.e} sync=${JSON.stringify(s1sync.v?.summary?.pull?.verdict ?? s1sync.e).slice(0, 160)} revoke=${rv.status} prov=${p2.ok}/${p1.ok} p1=${p1.e ?? 'ok'} open=${!!t2Open} closed=${!!closedOnProv} carried=${JSON.stringify(carriedList.map((d) => [d.kind, d.name]))}`)
  B.faults.offline = true

  // ---- 1-6: setup (same commands the Hub screens send) ----
  const cur = (await D('printer')).v?.printer
  const term = cur ? await D('printerSet', { printer: LAB_SINK_PRINTER, adapter: 'ESCPOS_RAW', profile: 'generic-80', mode: 'AUTO', version: cur.version }) : { ok: false }
  const lan = (await PR('deviceSave', { kind: 'PRINTER', name: 'Caja LAN', transport: 'TCP', host: '127.0.0.1', port: RX_PORT, profile: 'generic-80', writeTimeoutMs: 4000 })).v?.device
  const role = lan ? await D('roleSet', { purpose: 'SALE', deviceId: lan.deviceId }) : { ok: false }
  const drawer = lan ? (await PR('deviceSave', { kind: 'DRAWER', name: 'Cajon', parentDeviceId: lan.deviceId, drawerPin: 2, pulseOnMs: 100, pulseOffMs: 200, openOn: ['SALE'], manualOpen: false, manualNeedsSupervisor: true })).v?.device : null
  const prof = await D('scanProfileSave', { name: 'Lector mostrador', source: 'KEYBOARD', suffix: 'ENTER', prefix: '', minLength: 3, maxLength: 64, maxGapMs: 35, symbologies: [], normalize: {} })
  const scale = (await PR('peripheralSave', { kind: 'SCALE', name: 'Bascula mostrador', target: 'LABSCALE1', options: SCALE })).v?.device
  const disp = (await PR('peripheralSave', { kind: 'DISPLAY', name: 'Pantalla del cliente', target: 'LAB-MONITOR-2', options: { mode: 'WINDOW', welcomeTitle: 'Bienvenido', welcomeMessage: 'Caja 1', returnAfterMs: 60000 } })).v?.device
  const labelDev = (await PR('peripheralSave', { kind: 'LABEL_PRINTER', name: 'Etiquetas', transport: 'WINDOWS_RAW', target: LAB_SINK_PRINTER, options: ZPL })).v?.device
  step('I1. steps 1-6 configured through the Device Hub contract by a supervisor: receipt printer (terminal printer on the lab sink, AUTO; LAN printer for sales), drawer on the LAN printer, keyboard reader profile, simulated MT-SICS scale, customer display on the lab monitor, ZPL label printer on the lab sink',
    term.ok && !!lan && role.ok && !!drawer && prof.ok && !!scale && !!disp && !!labelDev, JSON.stringify({ term: term.ok, lan: !!lan, role: role.ok, drawer: !!drawer, prof: prof.ok || prof.e || prof.v?.reason, scale: !!scale, disp: !!disp, label: !!labelDev }))

  const diag = (await PR('diagnostics')).v
  const ev = (id) => diag?.devices?.find((d) => d.deviceId === id)?.evidence ?? {}
  const levels = diag?.devices?.map((d) => d.evidence) ?? []
  step('I2. evidence per device, not one green light: the LAN printer and drawer cannot be detected without a probe (loopback receiver marked simulated), the scale port and the customer monitor are detected AND simulated, the label printer is the lab sink (simulated); nothing is sent yet and nothing is physically certified',
    diag?.contract === 'runly.device-hub-diagnostics/v1' && diag.devices.length === 5 && ev(lan?.deviceId).detected === null && ev(lan?.deviceId).simulated === true && ev(drawer?.deviceId).detected === null
      && ev(scale?.deviceId).detected === true && ev(scale?.deviceId).simulated === true && ev(disp?.deviceId).simulated === true && ev(labelDev?.deviceId).simulated === true && levels.every((e) => e.physicallyCertified === false && e.sent === false),
    JSON.stringify(diag?.devices?.map((d) => [d.kind, d.evidence.level, d.evidence.detected, d.evidence.simulated])))
  const exp = await PR('diagnosticsExport'); const expTxt = exp.ok ? readFileSync(exp.v.path, 'utf8') : ''
  const leaks = ['127.0.0.1', String(RX_PORT) + ',', 'LABSCALE1', 'LAB-MONITOR-2', LAB_SINK_PRINTER, PIN.cashier, PIN.supervisor, 'Caja 1"', pA.sku].filter((x) => expTxt.includes(x))
  await login(B.users.cashier, PIN.cashier)
  const cashierDiag = await PR('diagnostics')
  step('I3. the unified diagnostic exports version, OS, adapters, devices, evidence, queue and capabilities with NO address, port, port name, monitor name, printer name, PIN, welcome text or product code; a cashier cannot read it (printer.manage)',
    exp.ok && /"adapters"/.test(expTxt) && /"evidence"/.test(expTxt) && leaks.length === 0 && !cashierDiag.ok, `leaks=${JSON.stringify(leaks)} cashier=${cashierDiag.e ?? cashierDiag.v?.reason}`)
  await kill()

  // ================= Phase R (release-lab binary): walkthrough =================
  REL.prepare(DATA); DIR = REL.data
  await launch(RELEASE_LAB_EXE, REL.env)
  await login(B.users.cashier, PIN.cashier)
  const w1 = await waitPhase('WELCOME')
  const amt = page.locator('#openFund'); // AirFlow opening card
  await amt.waitFor({ timeout: 5000 }); await amt.fill('500.00'); await amt.press('Enter')
  await until(async () => (await T('current')).v?.state === 'OPEN')
  step('W1. release-lab binary on the copied store: the configuration survived the change of binary; after the cashier logs in the customer display opens once with the welcome view; till open',
    !!w1 && (await customers()) === 1 && (await T('current')).v?.state === 'OPEN', JSON.stringify(w1 || await customer()).slice(0, 120))

  // 7-9 scan, cart, customer
  await fresh()
  let scanned = true
  for (const [i, code] of [pA.sku, pA.sku, pB.sku].entries()) { await read(code); scanned = scanned && !!(await until(async () => (await qtySum()) === i + 1, 8000, 20)) }
  const l1 = await lines()
  const cv = await until(async () => { const v = await customer(); return v.phase === 'CART' && v.text.includes(pA.name) && v.text.includes(pB.name) && v.text.includes('2 x') && v }, 6000, 20)
  step('W2. steps 7-9: three keyboard-burst reads add two lines (A x2, B x1) and the customer sees both products with quantities, never the SKU',
    !!scanned && l1.length === 2 && !!cv && !cv.text.includes(pA.sku), `${JSON.stringify(l1)} last=${JSON.stringify(await page.evaluate(() => [window.runlyScan.last, window.runlyScan.sensitiveReason()]))} ${JSON.stringify(cv || await customer()).slice(0, 120)}`)
  // 10 weight during an integer sale
  SIM.set('LABSCALE1', { mode: 'STABLE', value: '1.250', unit: 'kg' })
  const wr = (await PR('scaleRead', { deviceId: scale.deviceId, context: 'SALE' })).v
  const l2 = await lines()
  step('W3. step 10: a valid stable weight (1.25 kg) is read in PREVIEW context (SALE is refused as a context), marked not saleable (fractional quantities blocked) and leaves the integer cart untouched',
    wr?.event?.status === 'OK' && wr.event.net === '1.25' && wr.event.context === 'PREVIEW' && wr.event.saleable === false && JSON.stringify(l2) === JSON.stringify(l1) && l2.every((l) => Number.isInteger(l.qty)), JSON.stringify(wr?.event ?? wr).slice(0, 200))
  // 11-14 sale, receipt, one drawer action, confirmation and change
  const fx0 = effects()
  const s1 = await sellOnScreen()
  await until(async () => pulses() >= 1 && docsWith(s1.sale?.folio ?? '-') >= 1, 10000, 50); await sleep(800)
  const j1 = s1.sale ? await jobsOf(s1.sale.saleId) : []
  const acts1 = (await D('actionsList', { limit: 20 })).v?.actions ?? []
  const cv2 = await waitPhase('CONFIRMED')
  step('W4. steps 11-14: one cash sale through the screen (double Enter): one sale CONFIRMED_LOCAL, its receipt reached the receiver once (job SUBMITTED, never "printed"), exactly ONE drawer pulse, and the customer sees the confirmation with total and change',
    s1.added === 1 && s1.sale?.state === 'CONFIRMED_LOCAL' && docsWith(s1.sale.folio) === 1 && j1.length === 1 && j1[0].state === 'SUBMITTED' && pulses() === 1 && acts1.length === 1 && acts1[0].state === 'DELIVERED' && !!cv2 && cv2.text.includes(s1.sale.total),
    `sale=${s1.sale?.folio}/${s1.sale?.state} why=${s1.why} docs=${docsWith(s1.sale?.folio ?? '-')} jobs=${j1.map((j) => j.state)} pulses=${pulses()} acts=${acts1.map((a) => a.state)} cust=${JSON.stringify(cv2 || await customer()).slice(0, 80)}`)
  // 15 label
  const lp = (await PR('labelPrint', { deviceId: labelDev.deviceId, templateId: 'PRODUCT_PRICE', itemCode: pA.sku, quantity: 2 })).v
  const lprint = lp?.jobId ? (await PR('print', { jobId: lp.jobId })).v : null
  const zpl = lp?.jobId && existsSync(join(SINK, `${lp.jobId}.bin`)) ? readFileSync(join(SINK, `${lp.jobId}.bin`), 'latin1') : ''
  step('W5. step 15: two product labels from the catalog go to the label printer as ONE ZPL batch (^PQ2) on the lab sink; job SUBMITTED',
    !!lp?.jobId && lprint?.job?.state === 'SUBMITTED' && (zpl.match(/\^XA/g) ?? []).length === 1 && /\^PQ2/.test(zpl), JSON.stringify(lprint?.job?.state ?? lp).slice(0, 160))
  // 16-17 jobs and authorized resolution
  const jobs = (await D('jobs', { limit: 20 })).v?.jobs ?? []
  const denied = await D('resolve', { jobId: lp.jobId, outcome: 'NOT_PRINTED' })
  const okPrinted = await D('resolve', { jobId: lp.jobId, outcome: 'PRINTED' })
  await login(B.users.supervisor, PIN.supervisor) /* R08: reprinting needs pos.receipts.reprint, which the lab cashier role does not hold */
  const rpj = (await D('enqueue', { kind: 'SALE', id: s1.sale.saleId, origin: 'REPRINT', reason: 'Copia para el cliente' })).v?.jobId
  if (rpj) await PR('print', { jobId: rpj }); await sleep(800)
  await login(B.users.cashier, PIN.cashier)
  step('W6. steps 16-17: the queue lists the receipt and the label (SUBMITTED); a cashier may confirm the label came out but may NOT declare it not printed (supervisor); a reprint makes a marked copy and opens nothing (still ONE pulse)',
    jobs.some((j) => j.jobId === lp.jobId) && j1.length === 1 && !denied.ok && okPrinted.ok && !!rpj && docsWith(s1.sale.folio) === 2 && pulses() === 1,
    `denied=${denied.e ?? denied.v?.reason} printed=${okPrinted.ok} reprint=${!!rpj} docs=${docsWith(s1.sale.folio)} pulses=${pulses()}`)
  // 18-20 restart, configuration back, no duplicated effect
  const winsBefore = windowsOf(app.pid)
  const closed = await closeLikeAPerson()
  step('W7. step 18: the person closes the POS window: the customer display goes with it and the process ends (no orphan window)',
    closed && winsBefore.some((w) => w.title === 'Pantalla del cliente') && windowsOf(app.pid).length === 0, JSON.stringify(winsBefore.map((w) => w.title)))
  // Relaunched with a slow, uncertain LAN link for the coexistence block (every TCP write waits 4 s, then UNKNOWN).
  await launch(RELEASE_LAB_EXE, { ...REL.env, RUNLY_LR_PRINT_FAULT: 'tcp-write-timeout' })
  await login(B.users.supervisor, PIN.supervisor)
  await page.evaluate(() => window.runlyHub.flush()); await sleep(1500)
  const diag2 = (await PR('diagnostics')).v
  const profs = (await D('scanProfiles')).v?.profiles ?? []
  await login(B.users.cashier, PIN.cashier)
  const back = await waitPhase('WELCOME')
  step('W8. step 19: after the restart every device, the sales role, the reader profile and the label printer\'s person-confirmed evidence are back; the customer display reopens once with the welcome view',
    diag2?.devices?.length === 5 && diag2.devices.find((d) => d.deviceId === lan.deviceId)?.purposes?.[0]?.purpose === 'SALE' && profs.some((p) => p.name === 'Lector mostrador') && diag2.devices.find((d) => d.deviceId === labelDev.deviceId)?.evidence?.level === 'CONFIRMED_BY_PERSON' && !!back && (await customers()) === 1,
    JSON.stringify(diag2?.devices?.map((d) => [d.kind, d.evidence.level])))
  const fx1 = effects()
  step('W9. step 20: no effect repeated by the restart or by flushing the queue: one sale, one payment, ONE pulse, the receipt and its copy only, one label batch',
    fx1.sale === fx0.sale + 1 && fx1.sale_payment === fx0.sale_payment + 1 && pulses() === 1 && docsWith(s1.sale.folio) === 2 && sinkFiles().filter((f) => f.startsWith(lp.jobId)).length === 1, `${JSON.stringify(fx0)} -> ${JSON.stringify(fx1)} pulses=${pulses()}`)

  // ================= Coexistence (slow / uncertain LAN printer active) =================
  const cpu0 = proc(app.pid)
  await fresh(); await read(pA.sku); await until(async () => (await qtySum()) === 1, 6000, 20)
  const rx0 = carried()
  const s2 = await sellOnScreen()
  const tHang = performance.now()
  // While the receipt (and the drawer pulse behind it) hang on the LAN link: keep scanning, read the scale, update the customer, print a label.
  await fresh()
  const capLat = []
  for (let i = 0; i < 10; i++) { const t0 = performance.now(); await read(i % 2 ? pB.sku : pA.sku); if (await until(async () => (await qtySum()) === i + 1, 3000, 5)) capLat.push(Math.round(performance.now() - t0)) }
  const custDuring = await until(async () => { const v = await customer(); return v.phase === 'CART' && v.text.includes('5 x') && v }, 3000, 10)
  const wDuring = (await PR('scaleRead', { deviceId: scale.deviceId })).v
  const lp2 = (await PR('labelPrint', { deviceId: labelDev.deviceId, templateId: 'INVENTORY_SKU', itemCode: pB.sku, quantity: 1 })).v
  const lp2r = lp2?.jobId ? (await PR('print', { jobId: lp2.jobId })).v : null
  const duringMs = Math.round(performance.now() - tHang)
  metrics.captureToCartUnderLoadMs = stat(capLat, 'release-lab, keyboard burst to cart line while a receipt and a drawer pulse hang 4 s on the LAN link')
  const unknownJob = await until(async () => { const j = (await jobsOf(s2.sale?.saleId)).find((x) => x.state === 'UNKNOWN'); return j }, 15000, 100)
  const unknownAct = await until(async () => ((await D('actionsList', { limit: 20 })).v?.actions ?? []).find((a) => a.state === 'UNKNOWN'), 15000, 100)
  step('C1. slow printer: while the sale\'s receipt and its drawer pulse wait on a slow LAN link (4 s, then UNKNOWN), ten reads still reach the cart (p95 under 300 ms), the customer screen follows, the scale answers and a label prints on another device - all before the link gives up',
    s2.added === 1 && capLat.length === 10 && pct(capLat, 0.95) < 300 && !!custDuring && wDuring?.event?.status === 'OK' && lp2r?.job?.state === 'SUBMITTED' && duringMs < 4000,
    `${JSON.stringify(metrics.captureToCartUnderLoadMs)} during=${duringMs}ms label=${lp2r?.job?.state} scale=${wDuring?.event?.status}`)
  step('C2. an uncertain result stays uncertain and blocks nothing else: the receipt job and the pulse end UNKNOWN (TCP_WRITE_TIMEOUT), nothing reached the receiver, and the label job on the other device was SUBMITTED meanwhile',
    unknownJob?.error === 'TCP_WRITE_TIMEOUT' && !!unknownAct && carried() === rx0, `job=${unknownJob?.state}/${unknownJob?.error} act=${unknownAct?.state} rx=${carried() - rx0}`)
  // scale disconnected while selling
  SIM.set('LABSCALE1', { mode: 'SILENT' })
  const side = (await cartCmd('create')).v
  const [silent, addMs] = await Promise.all([PR('scaleRead', { deviceId: scale.deviceId }), (async () => { const t0 = performance.now(); await cartCmd('add', { cartId: side.cartId, code: pA.sku, qty: 1 }); return Math.round(performance.now() - t0) })()])
  await cartCmd('cancel', { cartId: side.cartId })
  step('C3. scale disconnected: the reading ends TIMEOUT within its limit and carries no weight, while a cart change made at the same time completes at once',
    silent.v?.event?.status === 'TIMEOUT' && silent.v.event.net === null && addMs < 300, `scale=${silent.v?.event?.status} add=${addMs}ms`)
  SIM.set('LABSCALE1', { mode: 'STABLE' })
  // customer display closed: the charge still works
  await PR('displayClose'); await until(async () => (await customers()) === 0, 5000)
  await page.evaluate(() => window.runly.refresh()); await sleep(300)
  await page.focus('#scan')
  const s3 = await sellOnScreen()
  step('C4. customer display closed by the operator: the charge goes through (one sale) and no customer window comes back by itself', s3.added === 1 && (await customers()) === 0, `sale=${s3.sale?.state}`)
  await PR('displayOpen'); await until(async () => (await customers()) === 1, 5000)
  const ctx = await page.evaluate(() => window.runlyScan.engine.contexts())
  const wins = windowsOf(app.pid).filter((w) => w.title)
  const cpu1 = proc(app.pid)
  metrics.coexistenceProcess = { before: cpu0, after: cpu1, cpuMsDuringBlock: cpu1 && cpu0 ? cpu1.cpuMs - cpu0.cpuMs : null, note: 'POS process only (WebView2 runs in its own processes)' }
  step('C5. one sale subscription (no duplicated listener), only this POS\'s own windows (main + customer), no OneNote process', JSON.stringify(ctx) === '["pos.sale"]' && wins.length === 2 && wins.every((w) => /Runly POS|Pantalla del cliente/.test(w.title)) && onenote() <= oneNoteBefore,
    `${JSON.stringify(ctx)} ${JSON.stringify(wins.map((w) => w.title))} onenote=${onenote()}`)

  // ================= Integrity after a restart without the fault =================
  await kill(); await launch(RELEASE_LAB_EXE, REL.env)
  await login(B.users.cashier, PIN.cashier); await page.evaluate(() => window.runlyHub.flush()); await sleep(2000)
  const fx2 = effects()
  const still = (await jobsOf(s2.sale.saleId)).map((j) => j.state)
  const folios = peek((db) => db.prepare('SELECT folio_text AS f FROM sale').all().map((r) => r.f))
  step('Z1. integrity: three sales, three payments, unique folios; the UNKNOWN receipt and pulse are NOT resent after a restart (receiver unchanged: one pulse, the first receipt and its copy); two label batches',
    fx2.sale === fx0.sale + 3 && fx2.sale_payment === fx0.sale_payment + 3 && new Set(folios).size === folios.length && still.join() === 'UNKNOWN' && pulses() === 1 && carried() === rx0 && fx2.label_request === 2,
    `${JSON.stringify(fx2)} still=${still} pulses=${pulses()} rx=${carried()}/${rx0}`)

  // ================= Release timings =================
  const capIdle = []
  await fresh()
  for (let i = 0; i < 20; i++) { const t0 = performance.now(); await read(i % 2 ? pB.sku : pA.sku); if (await until(async () => (await qtySum()) === i + 1, 3000, 5)) capIdle.push(Math.round(performance.now() - t0)) }
  metrics.captureToCartMs = stat(capIdle, 'release-lab, keyboard burst typed into the POS window to cart line (simulated reader)')
  await page.evaluate(() => window.runlyPos.clear())
  const internal = [], full = [], render = [], enq = [], tx = [], wts = [], disp2 = [], lgen = [], lsend = []
  for (let i = 0; i < 15; i++) {
    const c = (await cartCmd('create')).v; await cartCmd('add', { cartId: c.cartId, code: pA.sku, qty: 1 })
    const g = (await cartCmd('get', { cartId: c.cartId })).v; const p = (await cartCmd('prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })).v
    const att = randomUUID(); await T('chargeBegin', { attemptId: att, cartId: c.cartId, hash: p.preparedHash })
    const t0 = performance.now(); const r = await T('charge', { attemptId: att, payments: [{ method: 'CASH', tendered: g.totals.totalAmount }] }); if (r.ok) internal.push(Math.round(performance.now() - t0))
  }
  metrics.commercialConfirmInvokeMs = stat(internal, 'release-lab, pos_till charge invoke round trip (Rust confirmation + IPC), no UI')
  for (let i = 0; i < 10; i++) { await fresh(); await read(pA.sku); await until(async () => (await qtySum()) === 1, 3000, 5); const s = await sellOnScreen(); if (s.added === 1) full.push(s.ms) }
  metrics.commercialConfirmFromUiMs = stat(full, 'release-lab, Enter on the charge dialog to the sale listed by the till (UI path, includes AUTO receipt scheduling)')
  for (let i = 0; i < 10; i++) { const t0 = performance.now(); await D('preview', { kind: 'SALE', id: s1.sale.saleId }); render.push(Math.round(performance.now() - t0)) }
  await login(B.users.supervisor, PIN.supervisor) /* R08: reprint enqueue needs pos.receipts.reprint */
  for (let i = 0; i < 10; i++) {
    let t0 = performance.now(); const j = (await D('enqueue', { kind: 'SALE', id: s1.sale.saleId, origin: 'REPRINT', reason: 'Medicion' })).v?.jobId; enq.push(Math.round(performance.now() - t0))
    t0 = performance.now(); await PR('print', { jobId: j }); tx.push(Math.round(performance.now() - t0))
  }
  for (let i = 0; i < 20; i++) { const t0 = performance.now(); const r = await PR('scaleRead', { deviceId: scale.deviceId }); if (r.v?.event?.status === 'OK') wts.push(Math.round(performance.now() - t0)) }
  const dc = (await cartCmd('create')).v, first = await cartCmd('add', { cartId: dc.cartId, code: pA.sku, qty: 1 }), lineId = first.v?.lines?.[0]?.lineId
  for (let i = 0; i < 20; i++) { const q = i % 2 ? 1 : 2; const t0 = performance.now(); await cartCmd('setQty', { cartId: dc.cartId, lineId, qty: q }); if (await until(async () => { const v = await customer(); return v.phase === 'CART' && v.text.includes(`${q} x`) }, 3000, 5)) disp2.push(Math.round(performance.now() - t0)) }
  await cartCmd('cancel', { cartId: dc.cartId })
  for (let i = 0; i < 20; i++) { const t0 = performance.now(); await PR('labelPreview', { deviceId: labelDev.deviceId, templateId: 'INVENTORY_SKU', itemCode: pA.sku, quantity: 1 }); lgen.push(Math.round(performance.now() - t0)) }
  for (let i = 0; i < 5; i++) { const t0 = performance.now(); const j = (await PR('labelPrint', { deviceId: labelDev.deviceId, templateId: 'INVENTORY_SKU', itemCode: pA.sku, quantity: 1 })).v?.jobId; await PR('print', { jobId: j }); lsend.push(Math.round(performance.now() - t0)) }
  Object.assign(metrics, {
    receiptRenderMs: stat(render, 'pos_doc preview of a stored sale (document generation)'), enqueueMs: stat(enq, 'reprint enqueue invoke'), transmitTcpMs: stat(tx, 'claim + ESC/POS generation + send to the loopback receiver'),
    weightReadMs: stat(wts, 'MT-SICS SI against the simulator over loopback (no serial timing)'), customerDisplayUpdateMs: stat(disp2, 'setQty to customer screen render'),
    labelGenerateMs: stat(lgen, 'labelPreview: catalog lookup + ZPL generation'), labelSendMs: stat(lsend, 'labelPrint + print to the lab sink'), processAfterTimings: proc(app.pid),
  })
  step('M1. release timings recorded with sample sizes (simulated devices; no physical timing): full commercial confirmation from the UI p95 under 300 ms', full.length === 10 && pct(full, 0.95) < 300 && internal.length === 15, JSON.stringify({ ui: metrics.commercialConfirmFromUiMs, invoke: metrics.commercialConfirmInvokeMs }))

  const closed2 = await closeLikeAPerson()
  step('Z2. final close like a person: process ended, no window left; no OneNote process started', closed2 && windowsOf(app.pid).length === 0 && onenote() <= oneNoteBefore, `${oneNoteBefore} -> ${onenote()}`)
  console.log('SKIP NOT EXECUTED: real Windows spooler (no owner-authorized RUNLY_LR_SPOOLER_PRINTER), any physical printer, drawer, reader, scale, second monitor or label printer')
  console.log(`METRICS ${JSON.stringify(metrics)}`)
} catch (e) { failed = true; console.error('LAB ERROR', e) }
finally {
  await kill().catch(() => {}); rxSrv.close(); await SIM.stop(); await B.stop().catch(() => { failed = true })
  REL.cleanup(); releaseLabRoot(ROOT, { owner: OWNER })
  const residue = existsSync(ROOT) || existsSync(REL.root)
  if (residue && !process.env.LAB_KEEP) { failed = true; console.log('FAIL Z3. lab folders left behind') } else console.log('OK   Z3. no lab folder left behind (own marked folders removed)')
  console.log(failed ? 'INTEGRATED LAB FAILED' : 'INTEGRATED LAB OK'); process.exitCode = failed ? 1 : 0
}
