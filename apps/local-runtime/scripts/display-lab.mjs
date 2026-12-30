// F04-D CP2 customer display lab on the real POS binary (RUNLY_LR_APP_ID=runly.pos), driven through WebView2's DevTools port,
// offline after provisioning against the REAL offline-device/commercial routers over a disposable PostgreSQL.
// EVIDENCE KIND: the second window is the real native Tauri window, on this machine's monitors. A second PHYSICAL monitor is
// NOT available here: "LAB-MONITOR-2" is a lab-only simulated monitor (RUNLY_LR_DISPLAY_SIM_FILE) placed over the primary one,
// and unplugging it is simulated by editing that file. Nothing here proves behaviour on a real second monitor.
//   cd apps/local-runtime/src-tauri && RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build
//   node apps/local-runtime/scripts/display-lab.mjs     LAB_SHOTS=<dir>
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'
import { claimLabRoot, releaseLabRoot } from './lab-owner.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { preflightOrExit } from './lab-preflight.mjs'
import { shown, tap } from './lab-ui.mjs'

const EXE = resolve('apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(EXE, { kind: 'debug' })
const ROOT = join(tmpdir(), `runly-f04d-display-lab-${process.pid}`), DATA = join(ROOT, 'data'), MONS = join(ROOT, 'monitors.json')
const SHOTS = process.env.LAB_SHOTS ?? join(tmpdir(), 'runly-f04d-shots')
const CDP = await freeLabPort()
let failed = false
const metrics = {}
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 300)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 15000, every = 50) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const pct = (a, p) => { const v = [...a].sort((x, y) => x - y); return v[Math.min(v.length - 1, Math.floor(v.length * p))] }
const PIN = { cashier: '735204', supervisor: '482913' }
const onenote = () => { try { return (execFileSync('tasklist', ['/FI', 'IMAGENAME eq ONENOTE.EXE', '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).match(/ONENOTE\.EXE/gi) ?? []).length } catch { return -1 } }

if (!existsSync(EXE)) throw new Error('Build the POS binary first (see header)')
mkdirSync(SHOTS, { recursive: true })
claimLabRoot(ROOT, { owner: 'apps/local-runtime/scripts/display-lab.mjs', purpose: 'F04-D customer display lab' })
writeFileSync(MONS, JSON.stringify(['LAB-MONITOR-2']))
const B = await startRealBackend({ products: 20 })
const oneNoteBefore = onenote()
let app, browser, page
async function launch() {
  app = spawn(EXE, [], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'wv2'), RUNLY_LR_DATA_DIR: DATA, RUNLY_LR_DISPLAY_SIM_FILE: MONS, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok, 60000)
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`), 30000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost') && !p.url().includes('customer.html')), 30000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyPos && window.runlyTill && window.runlyHubDisplay), null, { timeout: 30000 })
}
async function kill() {
  await browser?.close().catch(() => {})
  try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
  await until(async () => { try { await fetch(`http://127.0.0.1:${CDP}/json/version`); return false } catch { return true } }, 20000)
  await sleep(600)
}
/** Customer windows seen by DevTools (a fresh CDP target list each time, so a closed window disappears). */
const customers = async () => (await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json()).filter((t) => t.type === 'page' && t.url.includes('customer.html'))
const customerPage = () => until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('customer.html') && !p.isClosed()), 8000)
const wrap = (fn) => (...a) => page.evaluate(fn, a).catch((e) => ({ ok: false, e: `EVAL:${String(e).slice(0, 120)}` }))
const inv = wrap(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })))
const PR = wrap(([a, x]) => window.__TAURI_INTERNALS__.invoke('pos_print', { action: a, args: x ?? {} }).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const cartCmd = wrap(([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const T = wrap(([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const login = async (user, pin) => { const r = await inv('identity_login', { userId: user, pin }); await page.evaluate(() => window.runly.refresh()); await sleep(400); return r }
const view = async (cp) => cp.evaluate(() => ({ phase: document.getElementById('screen').dataset.phase, text: document.body.innerText })).catch(() => ({}))
const waitPhase = async (cp, phase, ms = 6000) => until(async () => (await view(cp)).phase === phase && view(cp), ms, 30)
const shot = async (cp, name) => { for (const scheme of ['light', 'dark']) { await cp.emulateMedia({ colorScheme: scheme }); await cp.screenshot({ path: join(SHOTS, `f04d-display-${name}-${scheme}.png`) }) } await cp.emulateMedia({ colorScheme: 'light' }) }
const OPTS = { mode: 'WINDOW', welcomeTitle: 'Bienvenido a Tienda Lab', welcomeMessage: 'Gracias por su visita', returnAfterMs: 3000 }

try {
  const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
  const T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: B.company.id, outletId: B.outletA, name: 'Caja 1' } })
  const s1 = await fetch(B.apiUrl + '/pos/commercial/series', { method: 'POST', headers: auth, body: JSON.stringify({ outletId: B.outletA, terminalId: T1, code: 'LAB-S01', issuer: 'DEVICE' }) })
  const prod = await B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[3] } })
  await launch()
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: B.company.id, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
  const first = await inv('sync_run', { baseUrl: B.apiUrl, real: true })
  step('S1. provisioning + first sync (the last network access of this lab)', s1.status === 200 && prov.ok && first.ok, JSON.stringify(first.e ?? prov.e ?? '').slice(0, 160))
  await kill(); B.faults.offline = true
  await launch()
  await login(B.users.supervisor, PIN.supervisor)
  step('S2. no display configured: nothing opens after login', (await customers()).length === 0)

  // ---- C. configuration from the Device Hub ----
  await tap(page, '#tillPrinter'); await page.waitForSelector('#devicesHub button[role="tab"]', { timeout: 10000 })
  await page.click('#devicesHub button[role="tab"]:has-text("Pantalla del cliente")'); await page.waitForSelector('#devicesHub button:has-text("Guardar pantalla")')
  const mons = (await PR('displayMonitors')).v.monitors
  const bad = await Promise.all([PR('peripheralSave', { kind: 'DISPLAY', name: 'x', target: 'NO-SUCH-MONITOR', options: OPTS }), PR('peripheralSave', { kind: 'DISPLAY', name: 'x', target: 'LAB-MONITOR-2', options: { ...OPTS, mode: 'KIOSK' } }), PR('peripheralSave', { kind: 'DISPLAY', name: 'x', target: 'LAB-MONITOR-2', options: { ...OPTS, welcomeTitle: 'a\nb' } }), PR('peripheralSave', { kind: 'DISPLAY', name: 'x', target: 'LAB-MONITOR-2', options: { ...OPTS, returnAfterMs: 100 } })])
  step('C1. monitors listed (real ones plus the simulated lab monitor, labelled); an unknown monitor, an unknown mode, a control character and an out-of-range return time are refused', mons.some((m) => m.primary && !m.simulated) && mons.some((m) => m.name === 'LAB-MONITOR-2' && m.simulated) && bad.every((r) => !r.ok), JSON.stringify([mons.map((m) => [m.name, m.primary, m.simulated]), bad.map((r) => r.e ?? r.v?.reason)]))
  metrics.realMonitors = mons.filter((m) => !m.simulated).length
  await page.selectOption('#devicesHub select[aria-label="Monitor"]', 'LAB-MONITOR-2')
  await page.fill('#devicesHub input[aria-label="Título de bienvenida"]', OPTS.welcomeTitle)
  await page.fill('#devicesHub input[aria-label="Mensaje"]', OPTS.welcomeMessage)
  await page.fill('#devicesHub input[aria-label="Volver a bienvenida tras la venta (s)"]', '3')
  await page.click('#devicesHub button:has-text("Guardar pantalla")')
  const dev = await until(async () => (await PR('peripherals')).v.devices.find((d) => d.kind === 'DISPLAY'), 6000)
  step('C2. saved from the hub: NATIVE_WINDOW on LAB-MONITOR-2, window mode, welcome policy 3 s', dev?.transport === 'NATIVE_WINDOW' && dev.target === 'LAB-MONITOR-2' && dev.options.mode === 'WINDOW' && dev.options.returnAfterMs === 3000, JSON.stringify(dev))
  await page.locator('#devicesHub').screenshot({ path: join(SHOTS, 'f04d-display-hub.png') })

  // ---- O. open, no duplicates, isolation ----
  await page.click('#devicesHub button:has-text("Abrir")')
  let cp = await customerPage()
  const w0 = cp && await until(async () => { const w = await waitPhase(cp, 'WELCOME'); return /Tienda Lab/.test(w?.text ?? '') && w }, 6000)
  const again = (await PR('displayOpen')).v
  await sleep(300)
  step('O1. "Abrir" opens ONE customer window showing the welcome view; opening again reuses it (still one window)', w0 && /Bienvenido a Tienda Lab/.test(w0.text) && /Gracias por su visita/.test(w0.text) && again.reused === true && (await customers()).length === 1, JSON.stringify([w0, again, (await customers()).length]))
  await shot(cp, 'welcome')
  const iso = await cp.evaluate(async () => {
    const t = window.__TAURI_INTERNALS__
    const tryCall = (c, a) => (t ? t.invoke(c, a).then(() => 'ALLOWED', (e) => `DENIED:${String(e).slice(0, 60)}`) : Promise.resolve('NO_IPC'))
    return { print: await tryCall('pos_print', { action: 'peripherals', args: {} }), cart: await tryCall('pos_cart', { action: 'list', args: {} }), status: await tryCall('identity_status', {}), plugin: await tryCall('plugin:window|close', {}) }
  })
  await cp.evaluate(() => { location.href = 'https://example.com/' }).catch(() => {})
  await sleep(800)
  const stillLocal = (await customers()).every((t) => t.url.includes('customer.html') && !t.url.includes('example.com'))
  step('O2. the customer window can call nothing (runtime commands and window plugin refused) and cannot navigate to remote content', Object.values(iso).every((v) => v !== 'ALLOWED') && stillLocal, JSON.stringify(iso))

  // ---- F. the sale flow mirrored from Rust ----
  await T('open', { opId: randomUUID(), opening: '100.00' })
  const c = (await cartCmd('create')).v
  const lat = []
  for (let i = 0; i < 10; i++) {
    const t0 = Date.now(); await cartCmd('add', { cartId: c.cartId, code: prod.sku, qty: 1 })
    await until(async () => (await view(cp)).text?.includes(`${i + 1} x`), 3000, 5); lat.push(Date.now() - t0)
  }
  metrics.cartToCustomerScreenMs = { n: lat.length, p50: pct(lat, 0.5), p95: pct(lat, 0.95), note: 'cart add invoke + Rust push + render, measured from the lab over CDP' }
  const v1 = await view(cp)
  const g = (await cartCmd('get', { cartId: c.cartId })).v
  step('F1. cart in preparation: product, quantity, unit price and total appear ("Su compra"), with subtotal, taxes and total from Rust', v1.phase === 'CART' && /Su compra/.test(v1.text) && v1.text.includes(prod.name) && v1.text.includes('10 x') && v1.text.includes(g.totals.totalAmount) && v1.text.includes(g.totals.taxAmount), JSON.stringify(v1).slice(0, 300))
  const leaks = [prod.sku, B.users.supervisor, B.users.cashier, PIN.supervisor, PIN.cashier, 'cost', 'Costo', 'margen', 'operatorId'].filter((x) => x && v1.text.includes(x))
  step('F2. privacy: no SKU, operator id, PIN, cost or margin on the customer screen', leaks.length === 0, JSON.stringify(leaks))
  await shot(cp, 'cart')
  const prep = (await cartCmd('prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })).v
  const v2 = await waitPhase(cp, 'REVIEW')
  const att = randomUUID()
  await T('chargeBegin', { attemptId: att, cartId: c.cartId, hash: prep.preparedHash })
  const v3 = await waitPhase(cp, 'PENDING')
  step('F3. prepared -> "Revise su compra"; charge started -> "Esperando el pago"; neither shows success', v2 && v3 && /Revise su compra/.test(v2.text) && /Esperando el pago/.test(v3.text) && !/Gracias por su compra/.test(v2.text + v3.text))
  const split = await T('charge', { attemptId: att, payments: [{ method: 'CASH', tendered: '1.00' }, { method: 'CASH', tendered: '1.00' }] })
  const v4 = await waitPhase(cp, 'CART')
  step('F4. a refused charge (split payment not enabled) never shows success: the customer sees the cart again with "El pago no se completo"', !split.ok && v4 && /El pago no se completo/.test(v4.text) && !/Gracias/.test(v4.text), JSON.stringify([split.e, v4?.text?.slice(0, 120)]))
  await shot(cp, 'rejected')
  const tendered = '5000.00'
  const sale = await T('charge', { attemptId: att, payments: [{ method: 'CASH', tendered }] })
  const v5 = await waitPhase(cp, 'CONFIRMED')
  step('F5. confirmed sale: "Gracias por su compra", total, cash received and change exactly as Rust computed them', sale.ok && v5 && /Gracias por su compra/.test(v5.text) && v5.text.includes(shown(sale.v.total)) && v5.text.includes(shown(sale.v.tendered)) && v5.text.includes(shown(sale.v.change)), JSON.stringify([sale.v?.state, sale.v?.total, sale.v?.change, v5?.text?.slice(0, 160)]))
  await shot(cp, 'confirmed')
  const t5 = Date.now(); const v6 = await waitPhase(cp, 'WELCOME', 6000)
  step('F6. welcome policy: back to the welcome view about 3 s after the confirmed sale', v6 && Date.now() - t5 < 4500, `${Date.now() - t5} ms`)
  // abandon + cancel
  const c2 = (await cartCmd('create')).v; await cartCmd('add', { cartId: c2.cartId, code: prod.sku, qty: 2 })
  const g2 = (await cartCmd('get', { cartId: c2.cartId })).v
  const p2 = (await cartCmd('prepare', { cartId: c2.cartId, expectedTotal: g2.totals.totalAmount })).v
  const a2 = randomUUID(); await T('chargeBegin', { attemptId: a2, cartId: c2.cartId, hash: p2.preparedHash }); await waitPhase(cp, 'PENDING')
  await T('chargeAbandon', { attemptId: a2, reason: 'cliente se retira' })
  const v7 = await waitPhase(cp, 'CART')
  const c3 = (await cartCmd('create')).v; await cartCmd('add', { cartId: c3.cartId, code: prod.sku, qty: 1 }); await waitPhase(cp, 'CART')
  await cartCmd('cancel', { cartId: c3.cartId })
  const v8 = await waitPhase(cp, 'WELCOME')
  step('F7. an abandoned charge returns to the cart with "Pago cancelado"; a cancelled cart returns to the welcome view', v7 && /Pago cancelado/.test(v7.text) && v8, JSON.stringify(v7?.text?.slice(0, 100)))

  // ---- L. lifecycle ----
  const c4 = (await cartCmd('create')).v; await cartCmd('add', { cartId: c4.cartId, code: prod.sku, qty: 3 }); await waitPhase(cp, 'CART')
  await inv('identity_logout'); await page.evaluate(() => window.runly.refresh())
  const v9 = await waitPhase(cp, 'WELCOME')
  step('L1. operator logout/change: the customer screen drops the cart and shows the welcome view', Boolean(v9))
  await login(B.users.cashier, PIN.cashier)
  const cash = { monitors: await PR('displayMonitors'), test: await PR('displayTest'), status: await PR('displayStatus') }
  step('L2. permissions: a cashier can see the status but not list monitors or send the test projection', cash.status.ok && !cash.monitors.ok && !cash.test.ok, JSON.stringify(Object.fromEntries(Object.entries(cash).map(([k, v]) => [k, v.ok ? 'ok' : (v.e ?? v.v?.reason)]))))
  await PR('displayClose')
  await until(async () => (await customers()).length === 0, 5000)
  await page.evaluate(() => window.runly.refresh()); await sleep(800)
  const stayClosed = (await customers()).length === 0
  const reopened = (await PR('displayOpen')).v
  cp = await customerPage()
  step('L3. closed by the operator: the automatic reopen after a refresh respects it; "Abrir" brings back one window', stayClosed && reopened.ok && reopened.reused === false && (await customers()).length === 1, JSON.stringify(reopened))
  const c5 = (await cartCmd('create')).v; await cartCmd('add', { cartId: c5.cartId, code: prod.sku, qty: 1 }); await waitPhase(cp, 'CART')
  await PR('displayClose'); await until(async () => (await customers()).length === 0, 5000)
  await cartCmd('add', { cartId: c5.cartId, code: prod.sku, qty: 1 })
  await PR('displayOpen'); cp = await customerPage()
  const v10 = await until(async () => { const v = await view(cp); return v.phase === 'CART' && v.text.includes('2 x') && v }, 6000)
  step('L4. reconnect: a window reopened mid-sale shows the CURRENT cart (2 units), not a stale one', Boolean(v10), JSON.stringify((await view(cp)).text?.slice(0, 100)))
  // monitor loss
  writeFileSync(MONS, JSON.stringify([]))
  await cartCmd('add', { cartId: c5.cartId, code: prod.sku, qty: 1 })
  const gone = await until(async () => (await customers()).length === 0, 5000)
  const st = (await PR('displayStatus')).v
  const reopenMissing = (await PR('displayOpen')).v
  await sleep(500)
  step('L5. monitor unplugged (simulated): the window closes instead of jumping onto the operator screen; status MONITOR_MISSING; reopening is refused while it is missing', gone && st.status.status === 'MONITOR_MISSING' && st.monitorPresent === false && reopenMissing.reason === 'DISPLAY_MONITOR_MISSING' && (await customers()).length === 0, JSON.stringify([st, reopenMissing]))
  writeFileSync(MONS, JSON.stringify(['LAB-MONITOR-2']))
  const back = (await PR('displayOpen')).v; cp = await customerPage()
  step('L6. monitor back: the window opens again on it with the current cart', back.ok && (await until(async () => (await view(cp)).text?.includes('3 x'), 5000)), JSON.stringify(back))
  // fullscreen mode, briefly (the simulated monitor overlaps the primary one)
  await login(B.users.supervisor, PIN.supervisor)
  await PR('peripheralSave', { kind: 'DISPLAY', name: 'Pantalla del cliente', target: 'LAB-MONITOR-2', deviceId: dev.deviceId, version: (await PR('peripherals')).v.devices.find((d) => d.kind === 'DISPLAY').version, options: { ...OPTS, mode: 'FULLSCREEN' } })
  const fs = (await PR('displayOpen')).v
  await sleep(700)
  const geo = await cp.evaluate(() => ({ w: window.innerWidth, sw: screen.width, h: window.innerHeight, sh: screen.height }))
  const fsCount = (await customers()).length
  await PR('peripheralSave', { kind: 'DISPLAY', name: 'Pantalla del cliente', target: 'LAB-MONITOR-2', deviceId: dev.deviceId, version: (await PR('peripherals')).v.devices.find((d) => d.kind === 'DISPLAY').version, options: OPTS })
  await PR('displayOpen'); await sleep(400)
  const winGeo = await cp.evaluate(() => ({ w: window.innerWidth, sw: screen.width }))
  step('L7. full screen mode fills the monitor and window mode returns to a window, on the same single customer window', fs.reused && fsCount === 1 && geo.w >= geo.sw - 2 && geo.h >= geo.sh - 2 && winGeo.w < winGeo.sw, JSON.stringify([geo, winGeo]))
  // POS restart
  await kill(); await launch()
  step('L8. POS restart: no customer window before an operator logs in', (await customers()).length === 0)
  await login(B.users.cashier, PIN.cashier)
  cp = await customerPage()
  const v11 = cp && await waitPhase(cp, 'WELCOME')
  step('L9. after restart and login the display reopens on its own (once) with the welcome view, nothing from before the restart', Boolean(v11) && (await customers()).length === 1 && !v11.text.includes('x $'), JSON.stringify(v11?.text?.slice(0, 80)))
  // company change: provisioning closes it first
  const reprov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'wrong', companyId: B.company.id, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }] } })
  const closedOnProv = await until(async () => (await customers()).length === 0, 5000)
  step('L10. a (re)provisioning attempt for another company/terminal closes the customer window before anything else', Boolean(closedOnProv), JSON.stringify(reprov.e ?? reprov.v?.reason ?? '').slice(0, 80))

  // ---- Z. integrity, audit, OneNote ----
  await kill()
  const audit = readFileSync(join(DATA, 'audit.log'), 'utf8')
  step('Z1. display configuration and test are audited (peripheral-save, display-manage)', /peripheral-save/.test(audit) && /display-manage/.test(audit))
  const oneNoteAfter = onenote()
  step('Z2. no OneNote process was started by this lab', oneNoteAfter <= oneNoteBefore, `${oneNoteBefore} -> ${oneNoteAfter}`)
  console.log('SKIP Z3. NOT EXECUTED: a second physical monitor, Edge contingency sales on the display, closing the POS window by the user (covered in code: the customer window is destroyed with the main window)')
  console.log(JSON.stringify(metrics))
  console.log(failed ? 'DISPLAY LAB FAILED' : 'DISPLAY LAB OK')
} catch (e) { failed = true; console.error('LAB ERROR', e) }
finally { await kill().catch(() => {}); await B.stop(); releaseLabRoot(ROOT, { owner: 'apps/local-runtime/scripts/display-lab.mjs' }); process.exitCode = failed ? 1 : 0 }
