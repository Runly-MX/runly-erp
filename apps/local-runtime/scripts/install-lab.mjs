// F02-F install / update / uninstall lab with the REAL NSIS installers of the LAB variant (identifier
// mx.runly.pos.lab, never the product one): per-user silent install into a per-run folder, provisioning over HTTPS
// (lab CA, see lab-tls.mjs), offline sales left pending with the till open, an update rc.1 -> rc.2 interrupted once
// and then completed, uninstall that must keep the local store, reinstall that resumes the pending work.
// The app runs on its REAL data directory (%LOCALAPPDATA%\mx.runly.pos.lab), which must not exist before the run
// (or be an empty folder left by an earlier lab run); the run removes only what it created.
//   node scripts/build-pos.mjs lab --version 0.9.0-rc.1 && node scripts/build-pos.mjs lab --version 0.9.0-rc.2
//   node apps/local-runtime/scripts/install-lab.mjs
import { spawn, execFileSync, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { labCerts, labTlsProxy } from './lab-tls.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'

const DIST = resolve('apps/local-runtime/dist')
// RUNLY_LAB_TO_VERSION: upgrade target (F03-A uses a build with the patched SQLite, from an rc.1 store written by SQLite 3.46).
const RC = { rc1: process.env.RUNLY_LAB_FROM_VERSION || '0.9.0-rc.1', rc2: process.env.RUNLY_LAB_TO_VERSION || '0.9.0-rc.2' }
const installer = (v) => join(DIST, `lab-${v}`, `Runly POS LAB_${v}_x64-setup.exe`)
const RUN = `f02f-install-${process.pid}-${randomUUID().slice(0, 8)}`
const ROOT = join(tmpdir(), `runly-${RUN}`)
const INSTALL = join(ROOT, 'install')
const EXE = join(INSTALL, 'runly_local_runtime.exe')
const DATA = join(process.env.LOCALAPPDATA ?? '', 'mx.runly.pos.lab')
const STORE = join(DATA, 'local-identity', 'store.db')
const UNINSTALL_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Runly POS LAB'
const SHORTCUT = join(process.env.APPDATA ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Runly POS LAB.lnk')
const PIN = { cashier: '735204', supervisor: '482913' }
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 300)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 200) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex')
const regVersion = () => { const r = spawnSync('reg', ['query', UNINSTALL_KEY, '/v', 'DisplayVersion'], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.match(/DisplayVersion\s+REG_SZ\s+(\S+)/)?.[1] : null }
// A failing installer reports its exit code and what was still running (diagnosis of the 0.10 -> 0.11 upgrade, 2026-12-19).
const install = (v) => {
  const r = spawnSync(installer(v), ['/S', `/D=${INSTALL}`], { stdio: 'ignore', timeout: 180000 })
  if (r.status !== 0) { const m = `INSTALL_FAILED ${v} exit=${r.status} signal=${r.signal} exe=${existsSync(EXE)} reg=${regVersion()} procs=[${execFileSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8' }).split('\n').filter((l) => /runly|Au_|un_|uninstall/i.test(l)).map((l) => l.split(',').slice(0, 2).join(':')).join(' ')}] files=[${existsSync(INSTALL) ? readdirSync(INSTALL).join(',') : '-'}]`; console.log(m); throw new Error(m) }
}
// The NSIS uninstaller re-launches itself from %TEMP% and returns at once: wait until the program is gone.
// Finding F02-F: after the app was FORCE-killed (crash, Task Manager) the first silent uninstall can abort quietly in
// the Tauri Restart Manager check (program and entry stay; data is never touched); a second run succeeds. After a
// normal close (WM_CLOSE, what kill() does first) one run suffices. So: wait until the file is writable, and retry.
const unlocked = async () => { try { closeSync(openSync(EXE, 'r+')); return true } catch { return false } }
async function uninstall() {
  for (let i = 0; i < 3; i++) {
    await until(unlocked, 30000, 300)
    execFileSync(join(INSTALL, 'uninstall.exe'), ['/S'], { stdio: 'ignore' })
    if (await until(async () => !existsSync(EXE) && regVersion() === null, 45000, 500)) return i + 1
  }
  return 0
}

let app, browser, page, cdp, lastKill = null
async function launch(env) {
  cdp = 9760 + (process.pid % 100) * 2
  app = spawn(EXE, [], { env: { ...process.env, ...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${cdp}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${cdp}/json/version`)).ok, 60000)
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${cdp}`), 30000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyTill && window.runlySetup), null, { timeout: 30000 })
}
async function kill() {
  await browser?.close().catch(() => {}); browser = null
  // Close the window like a cashier would (WM_CLOSE); force only if it does not exit.
  const alive = () => app?.pid && spawnSync('tasklist', ['/FI', `PID eq ${app.pid}`, '/NH'], { encoding: 'utf8' }).stdout.includes(String(app.pid))
  if (alive()) spawnSync('taskkill', ['/PID', String(app.pid)], { stdio: 'ignore' })
  const graceful = await until(async () => !alive(), 10000, 300)
  if (!graceful && alive()) { lastKill = 'forced'; spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } else lastKill = 'graceful'
  await until(async () => { try { await fetch(`http://127.0.0.1:${cdp}/json/version`); return false } catch { return true } }, 20000)
  await sleep(800)
}
const ev = (fn, a) => page.evaluate(fn, a).catch((e) => ({ ok: false, e: `EVAL:${String(e).slice(0, 160)}` }))
const inv = (c, a) => ev(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [c, a])
const T = (a, x) => ev(([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
const cart = (a, x) => ev(([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
const why = (r) => r?.e ?? r?.v?.reason ?? r?.v?.error ?? String(JSON.stringify(r?.v)).slice(0, 160)
async function sell(code) {
  const c = (await cart('create')).v
  const a = await cart('add', { cartId: c.cartId, code, qty: 1 }); if (!a.ok || a.v?.ok === false) return a
  const g = (await cart('get', { cartId: c.cartId })).v
  const p = (await cart('prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })).v
  const attemptId = randomUUID()
  await T('chargeBegin', { attemptId, cartId: p.cartId, hash: p.preparedHash })
  return T('charge', { attemptId, payments: [{ method: 'CASH', tendered: '2000.00' }] })
}
const login = async () => { const r = await inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier }); await ev(() => window.runly.refresh()); return r }
const salesPending = async () => (await inv('commerce_status')).v?.status?.salesPending

const dataExisted = existsSync(DATA)
if (dataExisted && readdirSync(DATA).length > 0) throw new Error(`${DATA} exists and is not empty: not this lab's to use`)
for (const v of Object.values(RC)) if (!existsSync(installer(v))) throw new Error(`Build the lab installer ${v} first (see header)`)
if (regVersion() !== null) throw new Error('Runly POS LAB is already installed for this user: not this lab\'s to replace')

let B, proxy
try {
  mkdirSync(ROOT, { recursive: true })
  writeFileSync(join(ROOT, '.runly-lab-owner'), JSON.stringify({ owner: 'apps/local-runtime/scripts/install-lab.mjs', run: RUN, pid: process.pid }))
  const pki = labCerts(join(ROOT, 'pki'), RUN)
  B = await startRealBackend({ products: 120 })
  const A = B.company.id
  const T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: A, outletId: B.outletA, name: 'Caja 1' } })
  await B.db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
  await fetch(`${B.apiUrl}/pos/commercial/series`, { method: 'POST', headers: auth, body: JSON.stringify({ outletId: B.outletA, terminalId: T1, code: 'LAB-I01', issuer: 'DEVICE' }) })
  proxy = await labTlsProxy(B.apiUrl, pki.good)
  const GOOD = `https://localhost:${proxy.port}`
  const env = { RUNLY_LR_LAB_CA_PEM: pki.ca }
  const codes = (await B.db.catalogProduct.findMany({ where: { id: { in: B.ids.simple.slice(3, 20) } }, select: { sku: true } })).map((p) => p.sku)
  const hashes = Object.fromEntries(Object.values(RC).map((v) => [v, JSON.parse(readFileSync(join(DIST, `lab-${v}`, 'artifacts.json'), 'utf8')).artifacts.find((x) => x.kind === 'installer').sha256 === sha(installer(v))]))
  step('I0. lab installers rc.1 and rc.2 match the SHA-256 in their artifacts.json; unsigned lab candidates', Object.values(hashes).every(Boolean), JSON.stringify(hashes))

  // ---- 1. Install rc.1, per user, silent ----
  install(RC.rc1)
  step('I1. silent per-user install of rc.1: program, uninstaller, HKCU uninstall entry 0.9.0-rc.1, Start Menu shortcut', existsSync(EXE) && existsSync(join(INSTALL, 'uninstall.exe')) && regVersion() === RC.rc1 && existsSync(SHORTCUT), `${regVersion()} shortcut=${existsSync(SHORTCUT)}`)
  await launch(env)
  const info1 = (await inv('app_info')).v
  const wizard = await ev(() => !document.getElementById('setup').hidden)
  const prov = await inv('identity_provision', { input: { apiUrl: GOOD, identifier: 'admin@example.test', password: 'lab-pass', companyId: A, label: 'Caja 1 instalada', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
  const first = await inv('sync_run', { baseUrl: GOOD, real: true })
  step('I2. installed rc.1 opens on the wizard, provisions over HTTPS and downloads; its store is in %LOCALAPPDATA%\\mx.runly.pos.lab\\local-identity', info1?.version === RC.rc1 && wizard === true && prov.ok && first.ok && existsSync(STORE), `${info1?.version} ${why(prov)} ${why(first)}`)

  // ---- 2. Open till, sales left pending (instance unreachable) ----
  await login()
  const opened = await T('open', { opId: randomUUID(), opening: '500.00' })
  B.faults.offline = true
  const s1 = []; for (let i = 0; i < 5; i++) s1.push(await sell(codes[i]))
  const pend1 = await salesPending()
  step('I3. till open and 5 cash sales confirmed offline, 5 pending', opened.ok && s1.every((r) => r.ok) && pend1 === 5, `${why(opened)} ${s1.map(why).join('|')} pending=${pend1}`)
  await kill()
  // Acceptance 2026-12-19: a silent upgrade started within ~2 s of the register closing aborts (exit 2) in the old
  // uninstaller; >= 5 s later it passes. RUNLY_LAB_UPGRADE_SETTLE_MS lets the rest of the lab (I5-I8) be measured; a run
  // that sets it does NOT count as an I4 pass (reported in the I4 line).
  const settle = Number(process.env.RUNLY_LAB_UPGRADE_SETTLE_MS ?? 0); if (settle) { console.log(`NOTE upgrade settle ${settle} ms (I4 not a clean pass)`); await sleep(settle) }

  // ---- 3. Update rc.1 -> rc.2, first interrupted ----
  const broken = spawn(installer(RC.rc2), ['/S', `/D=${INSTALL}`], { stdio: 'ignore' })
  await sleep(700)
  try { execFileSync('taskkill', ['/F', '/T', '/PID', String(broken.pid)], { stdio: 'ignore' }) } catch { /* already done */ }
  await sleep(1500)
  const afterBreak = { exe: existsSync(EXE), store: existsSync(STORE), reg: regVersion() }
  install(RC.rc2)
  await launch(env)
  const info2 = (await inv('app_info')).v
  await login()
  const till = await T('current')
  const pend2 = await salesPending()
  const st = (await inv('identity_status')).v
  step(`I4${settle ? ` (with ${settle} ms settle, not a clean pass)` : ''}. an interrupted update leaves the store intact; the completed update to rc.2 keeps identity, the open till and the 5 pending sales`, info2?.version === RC.rc2 && regVersion() === RC.rc2 && afterBreak.store && st?.provisioned && st?.storage?.ok && till.ok && till.v?.state !== 'NONE' && !!till.v?.sessionId && pend2 === 5, `${JSON.stringify(afterBreak)} ${info2?.version} till=${JSON.stringify(till.v)?.slice(0, 80)} pending=${pend2}`)
  B.faults.offline = false
  await inv('sync_run', { baseUrl: GOOD, real: true })
  const orders1 = await B.db.posOrder.count({ where: { companyId: A } })
  step('I5. after the update the pending sales consolidate once over HTTPS', orders1 === 5 && (await salesPending()) === 0, `orders=${orders1}`)

  // ---- 4. Uninstall keeps the store; reinstall resumes ----
  B.faults.offline = true
  const s2 = [await sell(codes[6]), await sell(codes[7])]
  await kill()
  const procs = () => execFileSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8' }).split('\n').filter((l) => /runly|Au_|un_|uninstall|msedgewebview2/i.test(l)).map((l) => l.split(',')[0]).join(' ')
  const before = procs()
  const gone = await uninstall()
  if (!gone) console.log(`  diag: before=[${before}] after=[${procs()}]`)
  step(`I6. silent uninstall removes the program and its entry, and keeps the local store with 2 pending sales (attempts: ${gone}, app closed: ${lastKill})`, !!gone && existsSync(STORE) && s2.every((r) => r.ok), `exe=${existsSync(EXE)} reg=${regVersion()} store=${existsSync(STORE)}`)
  install(RC.rc2)
  await launch(env)
  await login()
  const pend3 = await salesPending()
  B.faults.offline = false
  await inv('sync_run', { baseUrl: GOOD, real: true })
  const orders2 = await B.db.posOrder.count({ where: { companyId: A } })
  step('I7. reinstall: same identity, the 2 pending sales survive and consolidate (7 orders, none twice)', pend3 === 2 && orders2 === 7 && (await salesPending()) === 0, `pending=${pend3} orders=${orders2}`)
  await kill()

  // ---- 5. F03-A: forced close, then ONE silent uninstall right away (no unlock wait, no retry), three times ----
  const cycles = []
  for (let i = 0; i < 3; i++) {
    if (i > 0) install(RC.rc2)
    await launch(env)
    spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }); lastKill = 'forced'
    try { await browser?.close() } catch { /* the page died with the process */ }
    execFileSync(join(INSTALL, 'uninstall.exe'), ['/S'], { stdio: 'ignore' })
    const t0 = Date.now()
    cycles.push(!!(await until(async () => !existsSync(EXE) && regVersion() === null, 45000, 500)) && existsSync(STORE))
    console.log(`  I8 cycle ${i}: ${cycles.at(-1)} in ${Date.now() - t0} ms exe=${existsSync(EXE)} reg=${regVersion()} store=${existsSync(STORE)} procs=[${procs()}]`)
  }
  step('I8. after a FORCED close a single immediate silent uninstall removes the program (installer hook waits for the dying process to release the executable), store kept, 3 of 3 cycles', cycles.every(Boolean), JSON.stringify(cycles))
} catch (err) {
  step('lab aborted', false, err?.stack ?? err)
} finally {
  await kill().catch(() => {})
  if (existsSync(join(INSTALL, 'uninstall.exe'))) await uninstall().catch(() => {})
  // A failed uninstall must not leave this run's entries behind (only entries pointing into this run's folder).
  const q = spawnSync('reg', ['query', UNINSTALL_KEY, '/v', 'InstallLocation'], { encoding: 'utf8' })
  if (q.status === 0 && q.stdout.includes(ROOT)) { for (const k of [UNINSTALL_KEY, 'HKCU\\Software\\Runly\\Runly POS LAB']) spawnSync('reg', ['delete', k, '/f'], { stdio: 'ignore' }); rmSync(SHORTCUT, { force: true }) }
  proxy?.server.close()
  await B?.stop()
  // Own resources only: this run's marked folder, and the lab data folder that this run created.
  if (existsSync(join(ROOT, '.runly-lab-owner'))) rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 })
  if (existsSync(DATA) && (!dataExisted || readdirSync(DATA).length)) rmSync(DATA, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 })
  console.log(`cleanup: data=${existsSync(DATA)} program=${existsSync(EXE)} entry=${regVersion()} shortcut=${existsSync(SHORTCUT)}`)
  console.log(failed ? 'RESULT: FAIL' : 'RESULT: PASS')
  process.exit(failed ? 1 : 0)
}
