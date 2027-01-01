// F06/F07 Windows shell lab: the REAL POS executable (debug build, lab data dir) driven over WebView2's DevTools port against
// the real offline-device backend on a disposable PostgreSQL. Covers: resume of an interrupted setup (readiness step),
// kiosk authorization / persistence / close lock, reversible start with Windows (lab-only registry value) and the update contract.
//   cd apps/local-runtime/src-tauri && RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build
//   node apps/local-runtime/scripts/shell-lab.mjs
import { spawn, execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { preflightOrExit } from './lab-preflight.mjs'
import { closeMainWindow, exited, minimize } from './lab-window.mjs'

const EXE = resolve(process.env.LAB_EXE ?? 'apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(EXE, { kind: 'debug' })
const DATA = join(tmpdir(), `runly-shell-lab-${process.pid}`)
const CDP = await freeLabPort()
const PIN = { cashier: '735204', supervisor: '482913' }
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 240)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 150) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const regHas = () => { try { execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'RunlyPOS-Lab'], { stdio: 'ignore' }); return true } catch { return false } }
const B = await startRealBackend({ products: 20 })
let app, browser, page
// What runly.mx would publish; the register asks here instead (lab builds only).
const feed = { body: '{}', hits: 0 }
const feedServer = createServer((_, res) => { feed.hits++; res.end(feed.body) }); await new Promise((r) => feedServer.listen(0, '127.0.0.1', r))

async function launch(extra = {}) {
  app = spawn(EXE, [], { env: { ...process.env, ...extra, RUNLY_LR_DATA_DIR: DATA, WEBVIEW2_USER_DATA_FOLDER: join(DATA, 'wv2'), RUNLY_LR_FAULT: '', RUNLY_LR_UPDATE_PUBKEY: UPDATE_KEYS.pub, RUNLY_LR_UPDATE_FEED: `http://127.0.0.1:${feedServer.address().port}/`, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok, 60000)
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`), 30000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlySetup), null, { timeout: 30000 })
}
// Throwaway Ed25519 key for the update checks: never a commercial key, it only exists in this process.
const UPDATE_KEYS = (() => { const k = generateKeyPairSync('ed25519'); return { priv: k.privateKey, pub: k.publicKey.export({ format: 'jwk' }).x } })()
async function kill() {
  await browser?.close().catch(() => {})
  try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
  await until(async () => { try { await fetch(`http://127.0.0.1:${CDP}/json/version`); return false } catch { return true } }, 20000)
  await sleep(600)
}
const inv = (c, a) => page.evaluate(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [c, a])
const login = async (u, pin) => { const r = await inv('identity_login', { userId: u, pin }); await page.evaluate(() => window.runly.refresh()); await sleep(300); return r }
const setupVisible = () => page.evaluate(() => !document.getElementById('setup').hidden)

try {
  rmSync(DATA, { recursive: true, force: true })
  const T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: B.company.id, outletId: B.outletA, name: 'Caja 1' } })
  await launch()
  await until(setupVisible, 8000)
  step('W1. an unlinked terminal opens on the setup wizard (connect step)', await setupVisible() && /Dirección de tu Runly/.test(await page.textContent('#setupBody')))
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: B.company.id, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
  await kill(); await launch()
  const resumed = await until(async () => (await setupVisible()) && /Productos y precios/.test(await page.textContent('#setupBody')) && (await page.textContent('#setupBody')))
  step('W2. provisioned but interrupted before the download: restart resumes on the readiness step and explains what blocks selling', prov.ok && !!resumed && /Falta un paso para poder vender/.test(resumed) && /Reintentar descarga/.test(resumed), (resumed ?? prov.e ?? '').slice(0, 200))
  await page.evaluate((u) => localStorage.setItem('runly.instanceUrl', u), B.apiUrl)
  await page.evaluate(() => window.runlySetup.firstDownload())
  const done = await until(async () => { const t = await page.textContent('#setupBody'); return /La caja está lista|Falta un paso/.test(t) && !/Descargando/.test(await page.textContent('#setupMsg')) ? t : null }, 40000)
  const catalogOk = await page.evaluate(() => [...document.querySelectorAll('#setupBody li')].find((l) => l.textContent.startsWith('Productos y precios'))?.querySelector('.pill')?.className)
  step('W3. retrying the download completes the catalog and the readiness check reports it', /ok/.test(catalogOk ?? ''), `${catalogOk} | ${(done ?? '').slice(0, 160)}`)
  await page.click('#setupBody button:has-text("Ir a la caja")')
  step('W4. "Ir a la caja" closes the wizard', await until(async () => !(await setupVisible()), 5000) === true)

  const blocked = await inv('shell_set_kiosk', { enabled: true })
  step('K1. kiosk cannot be changed with nobody signed in', !blocked.ok && /NOT_AUTHORIZED/.test(blocked.e), blocked.e)
  await login(B.users.cashier, PIN.cashier)
  const cashierTry = await inv('shell_set_kiosk', { enabled: true })
  const cashierAuto = await inv('shell_set_autostart', { enabled: true })
  step('K2. a cashier cannot enable kiosk or start with Windows', !cashierTry.ok && !cashierAuto.ok && !regHas(), `${cashierTry.e} | ${cashierAuto.e}`)
  await inv('identity_logout'); await login(B.users.supervisor, PIN.supervisor)
  const on = await inv('shell_set_kiosk', { enabled: true })
  const full = await until(() => page.evaluate(() => innerWidth === screen.width && innerHeight >= screen.height - 2), 6000)
  step('K3. a supervisor enables kiosk and the window goes fullscreen', on.ok && on.v.kiosk === true && !!full, JSON.stringify(on.v ?? on.e))
  const closed = closeMainWindow(app.pid); await sleep(1500)
  step('K4. kiosk ignores the close request (the process stays alive)', closed.length > 0 && !exited(app.pid))
  await kill(); await launch()
  const st = await inv('shell_status')
  const full2 = await until(() => page.evaluate(() => innerWidth === screen.width), 6000)
  step('K5. after a restart the register comes back in kiosk', st.ok && st.v.kiosk === true && !!full2, JSON.stringify(st.v))
  await login(B.users.supervisor, PIN.supervisor)
  const off = await inv('shell_set_kiosk', { enabled: false })
  closeMainWindow(app.pid)
  step('K6. the supervisor leaves kiosk and the window closes normally', off.ok && off.v.kiosk === false && !!(await until(async () => exited(app.pid), 8000)))
  // rc.9 on a real PC after a night of sleep: the window closed and the process stayed, holding the database.
  await kill(); await launch({ RUNLY_LR_LAB_STUCK_EXIT: '1' })
  closeMainWindow(app.pid); await sleep(1500); const stuck = !exited(app.pid)
  step('K7. a close whose main thread never returns still ends the process', stuck && !!(await until(async () => exited(app.pid), 9000)), `stuck at first: ${stuck}`)
  await kill(); await launch(); step('K8. the register opens again right after it', (await inv('identity_status')).ok); await login(B.users.supervisor, PIN.supervisor)
  await kill(); await launch({ RUNLY_LR_LAB_STUCK_EXIT: '2' })
  closeMainWindow(app.pid); await sleep(1500); const unheard = !exited(app.pid)
  step('K10. a close that never reaches the application still ends the process', unheard && !!(await until(async () => exited(app.pid), 9000)), `alive at first: ${unheard}`)
  await kill(); await launch(); await login(B.users.supervisor, PIN.supervisor)
  minimize(app.pid); await sleep(3000); closeMainWindow(app.pid)
  step('K9. a minimized register closes too', !!(await until(async () => exited(app.pid), 9000)))
  await kill(); await launch(); await login(B.users.supervisor, PIN.supervisor)
  const a1 = await inv('shell_set_autostart', { enabled: true }); const had = regHas()
  const a0 = await inv('shell_set_autostart', { enabled: false })
  step('A1. start with Windows is set for this user and removed again (lab-only registry value)', a1.ok && a1.v.autostart && had && a0.ok && !a0.v.autostart && !regHas(), `${had} ${regHas()}`)
  const u1 = await inv('shell_update_check'); const u2 = await inv('shell_update_check')
  step('U1. update contract: version, schema and no downgrade; a repeated check reports no upgrade', u1.ok && u2.ok && u2.v.version === u1.v.version && u2.v.upgraded === false && u2.v.downgradeBlocked === false && u2.v.schema >= 1, JSON.stringify(u2.v ?? u2.e))
  const info = (await inv('app_info')).v
  const installerPath = join(DATA, 'update-candidate.exe'); writeFileSync(installerPath, 'not a real installer: bytes only')
  const man = (o) => { const m = JSON.stringify({ product: info.identifier, version: '99.0.0', sha256: createHash('sha256').update('not a real installer: bytes only').digest('hex'), ...o }); return { manifest: m, signature: sign(null, Buffer.from(m), UPDATE_KEYS.priv).toString('base64url') } }
  const code = async (m, p = installerPath) => { const r = await inv('shell_update_verify', { path: p, ...m }); return r.ok ? 'ACCEPTED' : r.e }
  const good = await code(man({}))
  const tampered = man({}); writeFileSync(installerPath, 'tampered installer bytes')
  const tamperedCode = await code(tampered); writeFileSync(installerPath, 'not a real installer: bytes only')
  const forged = man({}); forged.manifest = forged.manifest.replace('99.0.0', '98.0.0')
  const other = generateKeyPairSync('ed25519'); const mo = JSON.stringify({ product: info.identifier, version: '99.0.0', sha256: man({}).manifest.match(/[0-9a-f]{64}/)[0] })
  const wrongKey = { manifest: mo, signature: sign(null, Buffer.from(mo), other.privateKey).toString('base64url') }
  const results = { good, tampered: tamperedCode, forged: await code(forged), wrongKey: await code(wrongKey), product: await code(man({ product: 'mx.runly.other' })), old: await code(man({ version: '0.0.1' })), schema: await code(man({ minSchema: 999 })), missing: await code(man({}), join(DATA, 'nope.exe')) }
  step('U2. an update is authorized only with a valid signature, matching installer, this product, a newer version and a readable schema; tampered, forged, wrong-key, wrong-product, older, newer-schema and missing files are rejected before anything runs', results.good === 'ACCEPTED' && /UPDATE_HASH_MISMATCH/.test(results.tampered) && /UPDATE_SIGNATURE_INVALID/.test(results.forged) && /UPDATE_SIGNATURE_INVALID/.test(results.wrongKey) && /UPDATE_WRONG_PRODUCT/.test(results.product) && /UPDATE_NOT_NEWER/.test(results.old) && /UPDATE_SCHEMA_TOO_NEW/.test(results.schema) && /UPDATE_INSTALLER_UNREADABLE/.test(results.missing), JSON.stringify(results))
  await inv('identity_logout'); await login(B.users.cashier, PIN.cashier)
  step('U3. a cashier cannot verify or apply an update', /NOT_AUTHORIZED/.test(await code(man({}))) && !(await inv('shell_update_apply', { path: installerPath, ...man({}) })).ok)
  // ---- notice of a newer version ----
  const dot = () => page.evaluate(() => document.querySelector('#nav [data-go=more]').hasAttribute('data-update'))
  const note = () => page.evaluate(() => document.getElementById('tillGate').textContent)
  await login(B.users.cashier, PIN.cashier)
  const till = await page.evaluate((opId) => window.runlyTill.till('open', { opId, opening: '100.00' }).then((v) => v?.ok !== false, String), await B.uuid())
  await page.evaluate(() => window.runly.refresh()); await sleep(500)
  const quiet = !(await dot()) && !/versión nueva/.test(await note())
  feed.body = JSON.stringify({ windows: '99.0.0', android: '0.0.1' })
  await page.evaluate(() => window.runlyUpdate.check()); await sleep(300)
  const signedIn = { dot: await dot(), note: await note() }
  await inv('identity_logout'); await page.evaluate(() => window.runly.refresh()); await sleep(300); await login(B.users.supervisor, PIN.supervisor)
  const after = await note()
  if (process.env.LAB_SHOTS) await page.screenshot({ path: join(process.env.LAB_SHOTS, 'update-note.png') })
  await page.evaluate(() => window.runlyUpdate.open())
  const dlg = await until(async () => { const t = await page.textContent('dialog[aria-label=Actualizaciones]'); return /99\.0\.0/.test(t) ? t : null }, 5000)
  await sleep(600); if (process.env.LAB_SHOTS) await page.screenshot({ path: join(process.env.LAB_SHOTS, 'update-dialog.png') })
  await inv('shell_set_kiosk', { enabled: true })
  await page.click('dialog[aria-label=Actualizaciones] >> button:has-text("Descargar")'); await sleep(300)
  const kiosk = await page.textContent('dialog[aria-label=Actualizaciones]')
  await inv('shell_set_kiosk', { enabled: false })
  await page.click('dialog[aria-label=Actualizaciones] >> button:has-text("Más tarde")'); await sleep(300)
  const postponed = { dot: await dot(), note: await note() }
  step('U4. a newer version: dot on Más at once, the note waits until nobody is signed in, dialog with the steps; Más tarde hides the note and keeps the dot; the kiosk lock keeps the browser closed', quiet && till === true && signedIn.dot && !/versión nueva/.test(signedIn.note) && /versión nueva/.test(after) && !!dlg && /modo kiosco está activo/.test(kiosk) && postponed.dot && !/versión nueva/.test(postponed.note), JSON.stringify({ till, quiet, signedIn, after, kiosk: kiosk.slice(-90), postponed }))
  feed.body = '<html>not the file</html>'
  const bad = await inv('shell_update_latest'); feed.body = 'x'.repeat(9000); const big = await inv('shell_update_latest'); feed.body = '{}'
  await page.evaluate(() => window.runlyUpdate.check()); await sleep(200)
  step('U5. an answer that is not the version file, or is too long, tells nothing and breaks nothing', bad.ok && bad.v.latest === null && !big.ok && !(await dot()), JSON.stringify({ bad: bad.v, big: big.e }))
} catch (e) { failed = true; console.log('FAIL lab error', String(e?.stack ?? e).slice(0, 400)) } finally {
  try { await inv('shell_set_autostart', { enabled: false }) } catch { /* app may be gone */ }
  feedServer.close(); await kill().catch(() => {}); await B.stop?.().catch(() => {}); rmSync(DATA, { recursive: true, force: true })
  console.log(failed ? 'SHELL LAB FAILED' : 'SHELL LAB OK')
  process.exit(failed ? 1 : 0)
}
