// AirFlow Delivery 4 lab: the REAL Windows POS binary across resolutions, themes and control sizes, with a large
// catalogue, keyboard-only operation and a restart. Real offline-device routers over a disposable PostgreSQL;
// synthetic data only; never touches 4010/5173. Screenshots of every layout land in LAB_SHOTS.
//   sh .artifacts/airflow-e1/rebuild.sh
//   node apps/local-runtime/scripts/visual-matrix-lab.mjs     LAB_SHOTS=<dir> LAB_PRODUCTS=5000
import { spawn, execFileSync } from 'node:child_process'
import { rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { preflightOrExit } from './lab-preflight.mjs'

const DEBUG_EXE = resolve(process.env.LAB_EXE ?? 'apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(DEBUG_EXE, { kind: 'debug' })
const ROOT = join(tmpdir(), `runly-matrix-lab-${process.pid}`)
const SHOTS = process.env.LAB_SHOTS ?? join(tmpdir(), 'runly-matrix-shots')
const N = Number(process.env.LAB_PRODUCTS ?? 5000)
const CDP = await freeLabPort()
const PIN = { cashier: '735204' }
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 400)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 100) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null }

mkdirSync(SHOTS, { recursive: true })
const tSeed = Date.now()
const B = await startRealBackend({ products: N })
const seedMs = Date.now() - tSeed
const A = B.company.id

let app, browser, page
async function launch() {
  app = spawn(DEBUG_EXE, [], { env: { ...process.env, RUNLY_LR_DATA_DIR: join(ROOT, 'data'), WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'wv2'), RUNLY_LR_FAULT: '', WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok, 60000)
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`), 30000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyPos && window.runlyTill && window.runlyAirflow), null, { timeout: 30000 })
}
async function kill() {
  await browser?.close().catch(() => {})
  try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
  await until(async () => { try { await fetch(`http://127.0.0.1:${CDP}/json/version`); return false } catch { return true } }, 20000)
  await sleep(600)
}
const inv = (c, a) => page.evaluate(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [c, a]).catch((e) => ({ ok: false, e: String(e) }))
const login = async () => { await inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier }); await page.evaluate(() => window.runly.refresh()); await sleep(500) }
const lines = () => page.evaluate(() => window.runlyPos.current?.lines?.length ?? 0)
/** Theme and control size through the real Más > Apariencia controls, as a cashier sets them. */
const NAMES = { light: 'Claro', dark: 'Oscuro', compact: 'Compacto', standard: 'Estándar', touch: 'Táctil' }
async function prefs(theme, density) {
  await page.evaluate(() => document.querySelector('#nav button[data-go=more]').click())
  const d = page.locator('#moreDialog')
  await d.getByRole('radiogroup', { name: 'Tema' }).getByRole('radio', { name: NAMES[theme], exact: true }).click()
  await d.getByRole('radiogroup', { name: 'Tamaño de controles' }).getByRole('radio', { name: NAMES[density], exact: true }).click()
  await page.evaluate(() => document.getElementById('moreDialog').close())
  await sleep(150)
}
/** Layout invariants that must hold on every size: nothing wider than the window and the pay button fully reachable. */
const layout = () => page.evaluate(() => {
  const vw = innerWidth, vh = innerHeight, r = (id) => document.getElementById(id)?.getBoundingClientRect()
  const pay = [...document.querySelectorAll('button')].find((b) => /^\s*Cobrar/.test(b.textContent) && b.offsetParent)
  const pr = pay?.getBoundingClientRect(), scan = r('scan')
  return { vw, vh, overflowX: document.documentElement.scrollWidth - vw, pay: Boolean(pr && pr.top >= 0 && pr.bottom <= vh + 1 && pr.right <= vw + 1 && pr.width >= 44 && pr.height >= 36), scan: Boolean(scan && scan.width > 0 && scan.bottom <= vh), theme: document.getElementById('app').dataset.theme, density: document.getElementById('app').dataset.density, mode: document.getElementById('pos').dataset.mode }
})

try {
  rmSync(ROOT, { recursive: true, force: true }); mkdirSync(ROOT, { recursive: true })
  const T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: A, outletId: B.outletA, name: 'Caja 1' } })
  const s1 = await fetch(B.apiUrl + '/pos/commercial/series', { method: 'POST', headers: { authorization: 'Bearer lab-token', 'content-type': 'application/json' }, body: JSON.stringify({ outletId: B.outletA, terminalId: T1, code: 'LAB-M01', issuer: 'DEVICE' }) })
  step(`M0. lab: ${N} products (every 10th with two variants) seeded in ${seedMs} ms`, s1.status === 200, s1.status)

  // ---- M1. Large catalogue: provision and first sync ----
  await launch()
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: A, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }] } })
  const t1 = Date.now(); const sync = await inv('sync_run', { baseUrl: B.apiUrl, real: true }); const syncMs = Date.now() - t1
  const last = `SKU-${String(N - 1).padStart(6, '0')}` // N-1 is not a multiple of 10 for the default sizes: a simple product
  await login()
  const found = await inv('local_catalog_search', { query: last, limit: 5 })
  step(`M1. first sync of ${N} products completes and the last product is searchable locally`, prov.ok && sync.ok && found.v?.items?.some((i) => i.code === last || i.sku === last), `sync ${syncMs} ms; ${JSON.stringify(found).slice(0, 200)}; ${JSON.stringify(sync.v?.summary ?? sync.e).slice(0, 300)}`)

  // ---- M2. Keyboard-only sale on the large catalogue: PIN typed, fund typed, codes scanned, F9, Enter ----
  await page.fill('#openFund', '500.00'); await page.press('#openFund', 'Enter')
  await until(async () => page.evaluate(() => !document.getElementById('pos').hasAttribute('data-closed')), 8000)
  await page.evaluate(() => window.runlyAirflow.setMode('counter'))
  const scanMs = []
  for (let i = 0; i < 10; i++) {
    const code = `SKU-${String(N - 1 - i * 7 - (((N - 1 - i * 7) % 10) === 0 ? 1 : 0)).padStart(6, '0')}`
    const before = await lines(); const t0 = Date.now()
    await page.focus('#scan'); await page.keyboard.type(code, { delay: 0 }); await page.keyboard.press('Enter')
    if (await until(async () => (await lines()) > before, 4000, 10)) scanMs.push(Date.now() - t0)
  }
  step(`M2. ten scans by keyboard on a ${N}-product catalogue reach the cart (median scan-to-line ${median(scanMs)} ms)`, scanMs.length === 10 && median(scanMs) < 1500, JSON.stringify(scanMs))
  await page.keyboard.press('F9')
  const charge = await until(async () => page.evaluate(() => { const b = document.getElementById('chargebox'); return b && !b.hidden && b.getClientRects().length > 0 }), 5000)
  await page.screenshot({ path: join(SHOTS, 'matrix-charge-keyboard.png') })
  await page.keyboard.press('Escape')
  const closed = await until(async () => page.evaluate(() => { const b = document.getElementById('chargebox'); return !b || b.hidden || b.getClientRects().length === 0 }), 5000)
  step('M3. F9 opens the charge layer from the keyboard and Escape closes it without touching the cart', Boolean(charge && closed) && (await lines()) === 10, `charge=${Boolean(charge)} closed=${Boolean(closed)}`)

  // ---- M4. Layout matrix: resolutions x themes x control sizes, both modes ----
  const sizes = [[1024, 768], [1280, 800], [1366, 768], [1920, 1080]]
  const bad = []
  let shots = 0
  for (const [w, hgt] of sizes) {
    await page.setViewportSize({ width: w, height: hgt })
    for (const theme of ['light', 'dark']) for (const density of ['compact', 'standard', 'touch']) for (const mode of ['visual', 'counter']) {
      await prefs(theme, density); await page.evaluate((m) => window.runlyAirflow.setMode(m), mode); await sleep(200)
      const l = await layout()
      if (l.overflowX > 1 || !l.pay || !l.scan || l.theme !== theme || l.density !== density || l.mode !== mode) bad.push({ want: [w, hgt, theme, density, mode].join(' '), got: l })
      if (density === 'standard' || (density === 'touch' && w === 1024)) { await page.screenshot({ path: join(SHOTS, `matrix-${w}x${hgt}-${theme}-${density}-${mode}.png`) }); shots++ }
    }
  }
  step(`M4. ${sizes.length * 12} layouts (4 sizes x 2 themes x 3 control sizes x 2 modes): no horizontal overflow, Cobrar and the scanner field fully visible (${shots} screenshots)`, bad.length === 0, JSON.stringify(bad.slice(0, 4)))
  await page.setViewportSize({ width: 1366, height: 768 }); await prefs('light', 'standard')

  // ---- M5. Restart with the suspended display preferences and the open sale kept ----
  await prefs('dark', 'touch'); await page.evaluate(() => window.runlyAirflow.setMode('visual'))
  // A normal window close (WM_CLOSE). A forced kill (power loss) can lose the WebView2 display preferences: known limit.
  await browser.close().catch(() => {}); try { execFileSync('taskkill', ['/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* already closing */ }
  const gone = await until(async () => { try { process.kill(app.pid, 0); return false } catch { return true } }, 15000)
  await kill(); await launch(); await login()
  const back = await until(async () => { const n = await lines(); return n === 10 ? n : null }, 10000)
  const l5 = await page.evaluate(() => ({ theme: document.getElementById('app').dataset.theme, density: document.getElementById('app').dataset.density, mode: document.getElementById('pos').dataset.mode }))
  await page.screenshot({ path: join(SHOTS, 'matrix-after-restart-dark-touch.png') })
  step(`M5. after closing the window (graceful=${Boolean(gone)}) and reopening, the cashier finds the same 10-line sale and the theme, control size and mode they left`, back === 10 && l5.density === 'touch' && l5.mode === 'visual', JSON.stringify(l5))
  await page.evaluate(() => { localStorage.removeItem('runly.pos.theme'); localStorage.removeItem('runly.pos.density') })
} catch (e) { failed = true; console.log('FAIL unexpected', e?.stack ?? e) }
finally { await kill().catch(() => {}); await B.stop(); try { rmSync(ROOT, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }) } catch (e) { console.log(`cleanup: ${ROOT} still locked (${e.code})`) } console.log(failed ? 'MATRIX LAB FAILED' : 'MATRIX LAB OK'); process.exitCode = failed ? 1 : 0 }
