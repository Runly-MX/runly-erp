// D1 lab: the instance address and the display preferences survive a normal close, a forced kill and the loss of all
// WebView2 storage, on the REAL Windows POS binary against the REAL offline-device and commercial routers over a disposable
// PostgreSQL. Pending sales made offline before the kill reach the instance afterwards through the product's own button,
// and the register refuses another instance address. Synthetic data only; never 4010/5173.
//   sh apps/local-runtime/scripts/airflow-rebuild.sh
//   node apps/local-runtime/scripts/instance-lab.mjs     LAB_SHOTS=<dir>
import { createServer } from 'node:http'
import { spawn, execFileSync } from 'node:child_process'
import { rmSync, mkdirSync, existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { preflightOrExit } from './lab-preflight.mjs'
import { closeMainWindow } from './lab-window.mjs'
import { tap } from './lab-ui.mjs'

const DEBUG_EXE = resolve(process.env.LAB_EXE ?? 'apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(DEBUG_EXE, { kind: 'debug' })
const ROOT = join(tmpdir(), `runly-instance-lab-${process.pid}`)
const WV2 = join(ROOT, 'wv2')
const SHOTS = process.env.LAB_SHOTS ?? join(tmpdir(), 'runly-instance-shots')
const CDP = await freeLabPort()
const PIN = { cashier: '735204', supervisor: '482913' }
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 300)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 150) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }

mkdirSync(SHOTS, { recursive: true })
const B = await startRealBackend({ products: 20 })
const A = B.company.id

let app, browser, page
async function launch() {
  app = spawn(DEBUG_EXE, [], { env: { ...process.env, RUNLY_LR_DATA_DIR: join(ROOT, 'data'), WEBVIEW2_USER_DATA_FOLDER: WV2, RUNLY_LR_FAULT: '', WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok, 60000)
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`), 30000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyPos && window.runlyTill && window.runlyAirflow), null, { timeout: 30000 })
}
const gone = () => until(async () => { try { await fetch(`http://127.0.0.1:${CDP}/json/version`); return false } catch { return true } }, 20000)
async function kill() {
  await browser?.close().catch(() => {})
  try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
  await gone(); await sleep(600)
}
/** The title bar's X (WM_CLOSE): the POS runs its real close path. */
async function closeNormally() {
  await browser?.close().catch(() => {})
  closeMainWindow(app.pid)
  const exited = await until(async () => app.exitCode !== null || null, 20000)
  await gone(); await sleep(600)
  return Boolean(exited)
}
const wrap = (fn) => (...a) => page.evaluate(fn, a).catch((e) => ({ ok: false, e: `EVAL:${String(e).slice(0, 120)}` }))
const inv = wrap(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })))
const cartCmd = wrap(([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })))
const T = wrap(([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const login = async () => { await inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier }); await page.evaluate(() => window.runly.refresh()); await sleep(500) }
const shot = (name) => page.screenshot({ path: join(SHOTS, `instance-${name}.png`) })
/** What the screen shows: theme and density on #app, sale mode on #pos, and the Conexión address. */
const display = () => page.evaluate(() => ({ theme: document.getElementById('app').dataset.theme, density: document.getElementById('app').dataset.density, mode: document.getElementById('pos').dataset.mode }))
const kept = async () => (await until(async () => { const d = await display(); return d.theme === 'dark' && d.density === 'touch' && d.mode === 'counter' && d }, 8000)) ?? await display()
const pendingSales = async () => (await inv('commerce_status')).v?.status?.salesPending ?? null

try {
  rmSync(ROOT, { recursive: true, force: true }); mkdirSync(ROOT, { recursive: true })
  const T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: A, outletId: B.outletA, name: 'Caja 1' } })
  const s1 = await fetch(B.apiUrl + '/pos/commercial/series', { method: 'POST', headers: { authorization: 'Bearer lab-token', 'content-type': 'application/json' }, body: JSON.stringify({ outletId: B.outletA, terminalId: T1, code: 'LAB-C01', issuer: 'DEVICE' }) })
  await B.db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const P3 = await B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[3] } })
  step('S0. lab: a register with a device folio series and a cash method', s1.status === 200 && Boolean(P3))

  // ---- I1. Linking keeps the address in the runtime; Conexión shows it read-only ----
  await launch()
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: A, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
  const first = await inv('sync_run', { baseUrl: '', real: true }) // empty: the runtime uses the address it kept
  await login()
  const st1 = (await inv('identity_status')).v
  await tap(page, '#statusBtn')
  const field = await page.evaluate(() => ({ value: document.getElementById('instanceUrl').value, readOnly: document.getElementById('instanceUrl').readOnly }))
  step('I1. linked: identity_status names the instance, a sync with an empty address uses it, Conexión shows it read-only', prov.ok && st1?.instanceUrl === B.apiUrl && first.ok && !first.v?.summary?.pull?.error && field.value === B.apiUrl && field.readOnly, JSON.stringify({ url: st1?.instanceUrl, field, pull: first.v?.summary?.pull?.error ?? first.e }))
  await page.click('#nav button[data-go="sale"]')

  // ---- I2. The cashier picks dark theme, touch controls and counter mode on screen; a normal close keeps them ----
  await page.click('#nav button[data-go="more"]')
  for (const t of ['Oscuro', 'Grande']) await page.click(`dialog[open] button[role="radio"]:has-text("${t}")`)
  await page.click('dialog[open] button[aria-label="Cerrar"]')
  await page.click('#modeSeg button[data-mode="counter"]')
  const chosen = await display()
  const closed = await closeNormally()
  await launch()
  const afterClose = await kept()
  step('I2. dark, touch and counter chosen on screen survive a normal close (title bar X)', chosen.theme === 'dark' && chosen.density === 'touch' && chosen.mode === 'counter' && closed && afterClose.mode === 'counter' && afterClose.theme === 'dark' && afterClose.density === 'touch', JSON.stringify({ chosen, closed, afterClose }))

  // ---- I3. Offline sale, then a forced kill: the sale stays pending, address and preferences stay ----
  await login()
  B.faults.offline = true
  await page.fill('#openFund', '500.00'); await page.press('#openFund', 'Enter')
  await until(async () => (await T('current')).v?.state === 'OPEN', 8000)
  // Typed like a scanner once the sale view owns the field (a fill before the opening card hands over was lost twice).
  await page.waitForSelector('#scan:visible:not([disabled])', { timeout: 8000 })
  await page.focus('#scan'); await page.keyboard.type(P3.sku, { delay: 0 }); await page.keyboard.press('Enter')
  const added = await until(async () => (await page.evaluate(() => window.runlyPos.current?.lines?.length)) === 1, 8000)
  if (!added) throw new Error(`I3 scan added no line: ${await page.locator('#msg').textContent().catch(() => '')}`)
  const c = await page.evaluate(() => window.runlyPos.current)
  const p = (await cartCmd('prepare', { cartId: c.cartId, expectedTotal: c.totals.totalAmount })).v
  const att = randomUUID()
  await T('chargeBegin', { attemptId: att, cartId: p.cartId, hash: p.preparedHash })
  const sale = await T('charge', { attemptId: att, payments: [{ method: 'CASH', tendered: p.totals.totalAmount }] })
  const pend1 = await pendingSales()
  await kill()
  await launch()
  const afterKill = await kept()
  const st3 = (await inv('identity_status')).v
  step('I3. an offline sale is pending; after a forced kill (taskkill /F) it is still pending and address and preferences are kept', sale.ok && pend1 >= 1 && (await pendingSales()) === pend1 && st3?.instanceUrl === B.apiUrl && afterKill.theme === 'dark' && afterKill.density === 'touch' && afterKill.mode === 'counter', JSON.stringify({ pend1, url: st3?.instanceUrl, afterKill }))

  // ---- I4. All WebView2 storage is lost (folder deleted while the POS is down): the runtime restores what matters ----
  await kill()
  rmSync(WV2, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
  const wiped = !existsSync(WV2)
  await launch()
  const fresh = await page.evaluate(() => Object.keys(localStorage).length)
  const afterWipe = await kept()
  await login()
  const st4 = (await inv('identity_status')).v
  const pill = await page.locator('#statusBtn').innerText()
  await tap(page, '#statusBtn')
  const field4 = await page.evaluate(() => ({ value: document.getElementById('instanceUrl').value, readOnly: document.getElementById('instanceUrl').readOnly }))
  // No silent intervention: the link wizard never opened and no second device was enrolled (same company, same device).
  const wizard4 = await page.evaluate(() => !document.getElementById('setup')?.hidden)
  const devices4 = await B.db.offlineDevice.findMany({ where: { companyId: A }, select: { id: true, status: true } })
  await shot('after-wipe')
  step('I4. WebView2 storage deleted: theme, controls and mode come back from the runtime; Conexión shows the kept address; the status never says "Sin destino"; no link wizard, same single device of the same company', wiped && afterWipe.theme === 'dark' && afterWipe.density === 'touch' && afterWipe.mode === 'counter' && st4?.instanceUrl === B.apiUrl && field4.value === B.apiUrl && field4.readOnly && !/Sin destino/.test(pill) && !wizard4 && devices4.length === 1 && devices4[0].status !== 'REVOKED', JSON.stringify({ wiped, keysAtStart: fresh, afterWipe, field4, pill, wizard4, devices4 }))

  // ---- I5. Back online: the product's own Sincronizar button delivers the pending sale; nothing is duplicated ----
  B.faults.offline = false
  await tap(page, '#commerceSync')
  const order = await until(() => B.db.posOrder.findUnique({ where: { id: sale.v.saleId } }), 30000)
  const pend5 = (await until(async () => (await pendingSales()) === 0, 30000)) ? 0 : await pendingSales()
  const orders = await B.db.posOrder.count({ where: { companyId: A } })
  step('I5. online again: "Sincronizar" on the Conexión screen delivers the sale made before the kill to the same company; one order, nothing pending', Boolean(order) && order.companyId === A && pend5 === 0 && orders === 1, JSON.stringify({ order: order?.id, pending: await pendingSales(), orders }))

  // ---- I6. No silent change of instance ----
  const other = await inv('sync_run', { baseUrl: 'https://otra-instancia.example', real: true })
  const rec = await inv('commerce_recovery', { token: 'x', mode: 'network', baseUrl: 'https://otra-instancia.example' })
  step('I6. another instance address is refused before any request (INSTANCE_MISMATCH); the kept one is unchanged', !other.ok && /INSTANCE_MISMATCH/.test(other.e) && (await inv('identity_status')).v?.instanceUrl === B.apiUrl, `${other.e} | recovery: ${JSON.stringify(rec.v ?? rec.e).slice(0, 120)}`)

  // ---- I7. The instance moved: a supervisor changes the address on the Conexión screen; it is kept only if it accepts this register ----
  const refuser = createServer((_q, r) => { r.statusCode = 401; r.end('{}') }); await new Promise((r) => refuser.listen(0, '127.0.0.1', r))
  const moved = B.apiUrl.replace('127.0.0.1', 'localhost')
  const changeTo = async (url, who, pin) => {
    await page.fill('#instanceUrl', url)
    if (!(await page.locator('#urlChange').isVisible().catch(() => false))) { await tap(page, '#commerceSync'); await page.waitForSelector('#urlChange', { timeout: 15000 }) }
    await page.fill('#urlChangeUser', who); await page.fill('#urlChangePin', pin); await page.click('#urlChangeGo')
    return until(async () => { if (!(await page.locator('#urlChange').isVisible().catch(() => false))) return 'closed'; return (await page.locator('#urlChange [role=status]').textContent()) || null }, 20000)
  }
  await tap(page, '#instanceUrlEdit')
  const editable = await page.evaluate(() => !document.getElementById('instanceUrl').readOnly)
  const refused = await changeTo(`http://127.0.0.1:${refuser.address().port}`, B.users.supervisor, PIN.supervisor)
  step('I7a. "Cambiar direccion" unlocks the field; an address that does not accept this register is refused after the supervisor approves, and the kept one stays', editable && /no reconocen/.test(refused ?? '') && (await inv('identity_status')).v?.instanceUrl === B.apiUrl, refused)
  const self = await changeTo(moved, B.users.cashier, PIN.cashier)
  step('I7b. the operator cannot approve their own change', /otra persona/.test(self ?? '') && (await inv('identity_status')).v?.instanceUrl === B.apiUrl, self)
  const done = await changeTo(moved, B.users.supervisor, PIN.supervisor)
  const st7 = (await inv('identity_status')).v
  const field7 = await page.evaluate(() => ({ value: document.getElementById('instanceUrl').value, readOnly: document.getElementById('instanceUrl').readOnly, msg: document.getElementById('commerceMsg').textContent }))
  await shot('address-changed')
  step('I7c. a supervisor moves the register to another address of its own instance: kept by the runtime, shown read-only, the sync runs there', done === 'closed' && st7?.instanceUrl === moved && field7.value === moved && field7.readOnly && /actualizada/.test(field7.msg), JSON.stringify({ done, url: st7?.instanceUrl, field7 }))
  refuser.close()
} catch (e) { failed = true; console.log('FAIL unexpected', e?.stack ?? e) }
finally { await kill().catch(() => {}); await B.stop(); try { rmSync(ROOT, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }) } catch (e) { console.log(`cleanup: ${ROOT} still locked (${e.code})`) } console.log(failed ? 'INSTANCE LAB FAILED' : 'INSTANCE LAB OK'); process.exitCode = failed ? 1 : 0 }
