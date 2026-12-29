// F04-D CP1 scale lab on the real POS binary (RUNLY_LR_APP_ID=runly.pos), driven through WebView2's DevTools port, offline after
// provisioning against the REAL offline-device/commercial routers over a disposable PostgreSQL.
// EVIDENCE KIND: every scale here is the controlled MT-SICS simulator (scale-sim.mjs) behind the lab-only ports LABSCALE1/2.
// It exercises the runtime's real protocol parser, validation, event, permissions, UI and audit, but NOT a serial port, a
// USB-serial adapter or scale firmware. Physical scales stay uncertified.
//   cd apps/local-runtime/src-tauri && RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build
//   node apps/local-runtime/scripts/scale-lab.mjs     LAB_SHOTS=<dir>
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, readFileSync, cpSync, rmSync, mkdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'
import { claimLabRoot, releaseLabRoot } from './lab-owner.mjs'
import { startScaleSim } from './scale-sim.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { preflightOrExit } from './lab-preflight.mjs'
import { tap, unfold } from './lab-ui.mjs'

const EXE = resolve('apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(EXE, { kind: 'debug' })
const ROOT = join(tmpdir(), `runly-f04d-scale-lab-${process.pid}`), DATA = join(ROOT, 'data')
const SHOTS = process.env.LAB_SHOTS ?? join(tmpdir(), 'runly-f04d-shots')
const CDP = await freeLabPort()
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 300)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 100) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const PIN = { cashier: '735204', supervisor: '482913' }
const onenote = () => { try { return (execFileSync('tasklist', ['/FI', 'IMAGENAME eq ONENOTE.EXE', '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).match(/ONENOTE\.EXE/gi) ?? []).length } catch { return -1 } }
function peek(fn) {
  const copy = join(ROOT, `peek-${Date.now()}`); cpSync(DATA, copy, { recursive: true })
  const db = new DatabaseSync(join(copy, 'store.db'))
  try { return fn(db) } finally { db.close(); rmSync(copy, { recursive: true, force: true }) }
}
const effects = () => peek((db) => Object.fromEntries(['sale', 'sale_payment', 'stock_consumption', 'cash_movement', 'folio_issued', 'print_job', 'cart_reserve'].map((t) => [t, db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n])))

if (!existsSync(EXE)) throw new Error('Build the POS binary first (see header)')
mkdirSync(SHOTS, { recursive: true })
claimLabRoot(ROOT, { owner: 'apps/local-runtime/scripts/scale-lab.mjs', purpose: 'F04-D scale lab' })
const SIM = await startScaleSim()
const B = await startRealBackend({ products: 20 })
const oneNoteBefore = onenote()
let app, browser, page
async function launch() {
  app = spawn(EXE, [], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'wv2'), RUNLY_LR_DATA_DIR: DATA, RUNLY_LR_SCALE_SIM: SIM.addr, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok, 60000)
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`), 30000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyPos && window.runlyHubScale), null, { timeout: 30000 })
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
const login = async (user, pin) => { const r = await inv('identity_login', { userId: user, pin }); await page.evaluate(() => window.runly.refresh()); await sleep(400); return r }
const hub = () => page.locator('#devicesHub').innerText()
const shot = async (name) => { for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); await page.locator('#devicesHub').screenshot({ path: join(SHOTS, `f04d-${name}-${scheme}.png`) }) } await page.emulateMedia({ colorScheme: 'light' }) }
const OPTS = { protocol: 'MT_SICS', baud: 9600, dataBits: 8, parity: 'N', stopBits: 1, timeoutMs: 800, unit: 'kg', readTare: true }

try {
  const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
  const T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: B.company.id, outletId: B.outletA, name: 'Caja 1' } })
  const s1 = await fetch(B.apiUrl + '/pos/commercial/series', { method: 'POST', headers: auth, body: JSON.stringify({ outletId: B.outletA, terminalId: T1, code: 'LAB-S01', issuer: 'DEVICE' }) })
  await launch()
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: B.company.id, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
  const first = await inv('sync_run', { baseUrl: B.apiUrl, real: true })
  step('S1. provisioning + first sync (the last network access of this lab)', s1.status === 200 && prov.ok && first.ok, JSON.stringify(first.e ?? prov.e ?? '').slice(0, 160))
  await kill(); B.faults.offline = true
  await launch()
  await login(B.users.supervisor, PIN.supervisor)
  const fx0 = effects()

  // ---- H. Device Hub "Basculas": ports, wizard, save ----
  await tap(page, '#tillPrinter'); await page.waitForSelector('#devicesHub button[role="tab"]', { timeout: 10000 })
  await page.click('#devicesHub button[role="tab"]:has-text("Básculas")'); await page.waitForSelector('#devicesHub button:has-text("Agregar báscula")')
  const empty = await hub(); await shot('scales-empty')
  const ports = await PR('scalePorts')
  step('H1. empty Básculas tab; the lab ports are offered and labelled as simulated; only the documented protocol is offered', /compatibles con Mettler Toledo \(MT-SICS\)/.test(empty) && ports.v.ports.filter((p) => p.simulated).map((p) => p.name).join() === 'LABSCALE1,LABSCALE2' && ports.v.protocols.join() === 'MT_SICS', JSON.stringify(ports.v))
  await page.click('#devicesHub button:has-text("Agregar báscula")')
  await page.fill('#devicesHub input[aria-label="Nombre"]', 'Báscula mostrador')
  await page.selectOption('#devicesHub select[aria-label="Puerto serie"]', 'LABSCALE1')
  await unfold(page, '#devicesHub'); await page.fill('#devicesHub input[aria-label="Espera (ms)"]', '800')
  const wiz = await hub(); await shot('scales-wizard')
  await page.click('#devicesHub button:has-text("Guardar báscula")')
  const dev = await until(async () => (await PR('peripherals')).v.devices.find((d) => d.kind === 'SCALE' && d.name === 'Báscula mostrador'), 6000)
  step('H2. wizard saves the scale (SERIAL, LABSCALE1, 9600 8N1, kg, protocol MT_SICS); the wizard says where its connection settings come from', dev?.transport === 'SERIAL' && dev.target === 'LABSCALE1' && dev.options.baud === 9600 && dev.options.parity === 'N' && dev.options.unit === 'kg' && /Vienen en el manual de la báscula/.test(wiz) && dev.physicallyCertified === false, JSON.stringify(dev))
  const id = dev.deviceId

  // ---- V. configuration is validated by Rust, not by the page ----
  const bad = await Promise.all([
    PR('peripheralSave', { kind: 'SCALE', name: 'x', target: 'LABSCALE2', options: { ...OPTS, baud: 12345 } }),
    PR('peripheralSave', { kind: 'SCALE', name: 'x', target: 'LABSCALE2', options: { ...OPTS, protocol: 'RAW_COMMANDS' } }),
    PR('peripheralSave', { kind: 'SCALE', name: 'x', target: 'COM99', options: OPTS }),
    PR('peripheralSave', { kind: 'SCALE', name: 'x', target: 'LABSCALE2', options: { ...OPTS, timeoutMs: 60000 } }),
    PR('peripheralSave', { kind: 'SCALE', name: 'x', target: 'LABSCALE2', options: { ...OPTS, unit: 'ton' } }),
    PR('peripheralSave', { kind: 'SCALE', name: 'x', target: 'LABSCALE2', options: { ...OPTS, parity: 'M' } }),
  ])
  step('V1. invalid baud, an undocumented protocol, a port that does not exist, a timeout out of range, an unknown unit and an unsupported parity are all refused', bad.every((r) => !r.ok), bad.map((r) => r.e ?? r.v?.reason).join(' | '))

  // ---- R. readings through the real runtime (each case driven on the simulator) ----
  const rd = async (patch) => { SIM.reset('LABSCALE1'); SIM.set('LABSCALE1', patch); return (await PR('scaleTest', { deviceId: id })).v }
  SIM.reset('LABSCALE1'); SIM.set('LABSCALE1', { value: '1.250', tare: '0.100' })
  await page.click('#devicesHub button:has-text("Leer peso")')
  await until(async () => /1\.25 kg/.test(await hub()), 5000)
  const uiText = await hub(); await shot('scales-reading')
  let r = await rd({ value: '1.250', tare: '0.100' })
  const e = r.event
  step('R1. stable reading from the UI and the API: net 1.25 kg reported by the scale, tare 0.1 by the scale, gross 1.35 COMPUTED by Runly; stability from hardware; marked SIMULATED; usable but NOT saleable until the operator applies it',
    e.version === 'runly.weight-event/v1' && e.net === '1.25' && e.netSource === 'SCALE' && e.tare === '0.1' && e.tareSource === 'SCALE' && e.gross === '1.35' && e.grossSource === 'RUNLY' && e.stability === 'STABLE' && e.stabilitySource === 'HARDWARE' && e.simulated && e.evidence === 'SIMULATED' && e.usable && !e.saleable && e.saleBlockedReason === 'OPERATOR_CONFIRMATION_REQUIRED' && /SIMULADA/.test(uiText) && /calculado por Runly/.test(uiText) && /Venta por peso no habilitada/.test(uiText),
    JSON.stringify(e))
  step('R2. exact decimals: 0.001 kg and 99999.999 kg keep every digit (no float rounding)', (await rd({ value: '0.001' })).event.net === '0.001' && (await rd({ value: '99999.999' })).event.net === '99999.999')
  r = await rd({ mode: 'DYNAMIC', value: '2.500' })
  step('R3. a moving load (S D) is shown but marked UNSTABLE and is not usable', r.event.stability === 'UNSTABLE' && r.event.net === '2.5' && !r.event.usable, JSON.stringify(r.event))
  const states = {}
  for (const [k, patch] of Object.entries({ ZERO: { value: '0.000' }, NEGATIVE: { value: '-0.350' }, OVERLOAD: { mode: 'OVERLOAD' }, UNDERLOAD: { mode: 'UNDERLOAD' }, BUSY: { mode: 'BUSY' } })) { const v = (await rd(patch)).event; states[k] = [v.status, v.usable, v.net] }
  step('R4. zero, negative, overload, underload and busy are each reported as such and none is usable; overload/underload/busy carry no weight', Object.entries(states).every(([k, [s, u]]) => s === k && u === false) && states.OVERLOAD[2] === null && states.BUSY[2] === null && states.NEGATIVE[2] === '-0.35', JSON.stringify(states))
  r = await rd({ value: '1250', unit: 'g' })
  step('R5. the scale switched to grams while kg is configured: UNIT_MISMATCH, value kept as reported, never converted, not usable', r.event.status === 'UNIT_MISMATCH' && r.event.unit === 'g' && r.event.net === '1250' && !r.event.usable, JSON.stringify(r.event))
  r = await rd({ mode: 'FRAGMENTS', value: '3.333', parts: 4 })
  step('R6. a reply arriving in 4 fragments is reassembled into one valid reading', r.event.status === 'OK' && r.event.net === '3.333', JSON.stringify(r.event))
  const malformed = {}
  for (const raw of ['S S abc kg', 'S S 1,5 kg', 'S S 1.5', 'S S 1.5 ton', 'S S 1e3 kg', 'TA A 1.0 kg', 'S S \x01 1.0 kg', 'S S 12345678901 kg', 'XYZ']) { const v = (await rd({ mode: 'RAW', raw })).event; malformed[raw.replace('\x01', '\\x01')] = [v.status, v.net] }
  step('R7. malformed replies (letters, comma decimal, no unit, unknown unit, exponent, reply to another command, control byte, too many digits, garbage) are NEVER a weight', Object.values(malformed).every(([s, n]) => n === null && ['MALFORMED', 'UNIT_UNKNOWN'].includes(s)), JSON.stringify(malformed))
  const fails = {}
  for (const [k, patch] of Object.entries({ PARTIAL: { mode: 'PARTIAL', value: '1.000' }, SILENT: { mode: 'SILENT' }, DROP: { mode: 'DROP' }, ES: { mode: 'RAW', raw: 'ES' } })) { const t = Date.now(); const v = (await rd(patch)).event; fails[k] = [v.status, v.error, v.net, Date.now() - t] }
  step('R8. a reply without terminator, silence, a dropped link and a scale error end as MALFORMED(SCALE_PARTIAL), TIMEOUT, DISCONNECTED and DEVICE_ERROR within the configured timeout, without a weight',
    fails.PARTIAL[1] === 'SCALE_PARTIAL' && fails.SILENT[0] === 'TIMEOUT' && fails.DROP[0] === 'DISCONNECTED' && fails.ES[0] === 'DEVICE_ERROR' && Object.values(fails).every((f) => f[2] === null && f[3] < 3000), JSON.stringify(fails))

  // ---- T. tare: the documented MT-SICS "T" command only ----
  SIM.reset('LABSCALE1'); SIM.set('LABSCALE1', { value: '0.400' })
  const tare = (await PR('scaleTare', { deviceId: id })).v
  SIM.set('LABSCALE1', { tareMode: 'BUSY' })
  const tareBusy = (await PR('scaleTare', { deviceId: id })).v
  step('T1. tare: the scale tares (T S 0.4 kg) and the next reading shows net 0 with tare 0.4 reported by the scale; a busy scale refuses the tare and it is reported, not assumed',
    tare.tare.status === 'TARED' && tare.tare.value === '0.4' && tare.event.net === '0' && tare.event.tare === '0.4' && tareBusy.tare.status === 'BUSY', JSON.stringify([tare.tare, tare.event.net, tareBusy.tare]))
  const cmds = [...new Set(SIM.log.map((l) => l.cmd))].sort().join()
  step('T2. the only commands that ever reached the scale are SI, T and TA (no arbitrary command path exists)', cmds === 'SI,T,TA', cmds)

  // ---- X. stale reading, simulator down ----
  await rd({ value: '5.000' })
  await sleep(3300)
  const stale = (await PR('peripherals')).v.devices.find((d) => d.deviceId === id).last
  step('X1. a reading older than its 3 s validity is marked stale and unusable', stale.stale === true && stale.usable === false && stale.net === '5', JSON.stringify(stale))
  await page.click('#devicesHub button[role="tab"]:has-text("Básculas")'); await until(async () => /Lectura caducada/.test(await hub()), 4000)
  step('X2. the hub shows the stale reading as "Lectura caducada"', /Lectura caducada/.test(await hub()))
  await SIM.stop()
  r = (await PR('scaleTest', { deviceId: id })).v
  step('X3. with the scale unreachable the reading is DISCONNECTED and carries no weight', r.event.status === 'DISCONNECTED' && r.event.net === null, JSON.stringify(r.event))

  // ---- P. permissions ----
  await login(B.users.cashier, PIN.cashier)
  const cash = { read: await PR('scaleRead', { deviceId: id, context: 'SALE' }), test: await PR('scaleTest', { deviceId: id }), tare: await PR('scaleTare', { deviceId: id }), save: await PR('peripheralSave', { kind: 'SCALE', name: 'x', target: 'LABSCALE2', options: OPTS }), ports: await PR('scalePorts') }
  step('P1. a cashier may read (context forced to PREVIEW, never SALE) but may not test, tare, configure or list ports', cash.read.v?.event?.context === 'PREVIEW' && !cash.test.ok && !cash.tare.ok && !cash.save.ok && !cash.ports.ok, JSON.stringify(Object.fromEntries(Object.entries(cash).map(([k, v]) => [k, v.ok ? (v.v?.event?.context ?? 'ok') : (v.e ?? v.v?.reason)]))))
  const other = await PR('scaleTest', { deviceId: '00000000-0000-4000-8000-000000000999' })
  step('P2. an unknown device id is refused', !other.ok)

  // ---- Z. restart, integrity, audit, OneNote ----
  await kill(); await launch(); await login(B.users.supervisor, PIN.supervisor)
  const after = (await PR('peripherals')).v.devices.filter((d) => d.kind === 'SCALE')
  step('Z1. after a restart the scale configuration is kept and no previous reading is presented as current', after.length === 1 && after[0].last === null, JSON.stringify(after))
  await kill()
  const fx1 = effects()
  step('Z2. integrity: readings and tares touched no sale, payment, stock, cash, folio, print job or cart reservation', JSON.stringify(fx0) === JSON.stringify(fx1), JSON.stringify([fx0, fx1]))
  const audit = readFileSync(join(DATA, 'audit.log'), 'utf8')
  step('Z3. configuration and manage actions are audited (peripheral-save, scale-manage)', /peripheral-save/.test(audit) && /scale-manage/.test(audit))
  const oneNoteAfter = onenote()
  step('Z4. no OneNote process was started by this lab', oneNoteAfter <= oneNoteBefore, `${oneNoteBefore} -> ${oneNoteAfter}`)
  console.log(failed ? 'SCALE LAB FAILED' : 'SCALE LAB OK')
} catch (e) { failed = true; console.error('LAB ERROR', e) }
finally { await kill().catch(() => {}); await B.stop(); await SIM.stop().catch(() => {}); releaseLabRoot(ROOT, { owner: 'apps/local-runtime/scripts/scale-lab.mjs' }); process.exitCode = failed ? 1 : 0 }
