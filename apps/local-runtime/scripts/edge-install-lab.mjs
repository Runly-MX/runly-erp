// F03-E checkpoint 1: the NATIVE Runly Edge as an installed product. The real installer (NSIS, lab identity
// mx.runly.edge.lab, per-user, unsigned) installs into this run's folder; the installed service host creates its own
// PostgreSQL 18 cluster (loopback, generated password in DPAPI), applies the real migration chain, and the setup
// wizard is driven in a real browser. Two REAL Runly POS release-lab registers sell through it; then restart, host
// crash, backup/verify, diagnostics, upgrade rc.1 -> rc.2 (probe migration), an aborted upgrade, a failing migration
// (BLOCKED, no commerce), uninstall keeping data, reinstall + restore through the wizard on a new data directory, and
// uninstall /PURGE. The service host runs as a process of this user (what the Windows service would run); no Windows
// service, account, firewall rule or certificate is created. The Edge binds to loopback in this lab (no firewall prompt).
//
// Run (after building the installers and node scripts/build-pos.mjs lab):
//   node apps/local-runtime/scripts/edge-install-lab.mjs     LAB_KEEP=1 keeps the run dir
import { spawn, spawnSync, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { randomUUID, createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { RELEASE_LAB_EXE, freeLabPort } from './lab-release.mjs'
import { edgeCall, adminLogin } from '../../api/scripts/edge-device-client.mjs'
import { edgeFaultProxy } from '../../api/scripts/edge-fault-proxy.mjs'
import { createKeyStore } from '../../api/src/edge/edge-keystore.js'

const RUN = `f03e-install-${process.pid}-${randomUUID().slice(0, 8)}`
const ROOT = join(tmpdir(), `runly-${RUN}`), EVIDENCE = resolve('.artifacts', RUN)
const DIST = resolve('.artifacts/f03e-dist')
const SETUP = { rc1: join(DIST, 'RunlyEdge-Lab-Setup-0.1.0-rc.1.exe'), rc2: join(DIST, 'RunlyEdge-Lab-Setup-0.1.0-rc.2.exe'), rc3: join(DIST, 'RunlyEdge-Lab-Setup-0.1.0-rc.3-lab-bad.exe') }
const REG = 'HKCU\\Software\\Runly\\EdgeLab', START_MENU = join(process.env.APPDATA ?? '', 'Microsoft/Windows/Start Menu/Programs/Runly Edge Lab')
const ADMIN = ['dueno@sucursal.test', 'contrasena-larga-de-lab'], PIN = { cashier: '735204' }
const INST = join(ROOT, 'inst'), USB = join(ROOT, 'usb'), BACKUPS = join(ROOT, 'backups')
const checks = [], metrics = {}
let failed = false
const step = (name, ok, detail = '') => { checks.push({ name, ok: !!ok, detail: String(detail) }); if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 360)}` : ''}`) }
const info = (n, d) => console.log(`INFO ${n} - ${String(d).slice(0, 600)}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 200) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const why = (r) => r?.e ?? JSON.stringify(r?.v ?? r).slice(0, 240)
const reg = () => spawnSync('reg', ['query', REG], { encoding: 'utf8' })
const regValue = (name) => (reg().stdout.match(new RegExp(`${name}\\s+REG_SZ\\s+(.+)`)) ?? [])[1]?.trim()

for (const f of [...Object.values(SETUP), RELEASE_LAB_EXE]) if (!existsSync(f)) throw new Error(`Missing ${f}: build the installers (apps/edge-dist/build-edge-dist.mjs) and the POS lab first`)
if (reg().status === 0) throw new Error(`${REG} already exists: another Runly Edge Lab install is present on this account; not touching it`)

// ---- installed product helpers ----
const install = (setup, data) => { const t = performance.now(); const r = spawnSync(setup, ['/S', `/DATA=${data}`, `/D=${INST}`], { encoding: 'utf8', timeout: 600000 }); return { code: r.status, ms: Math.round(performance.now() - t) } }
const node = () => join(INST, 'runtime', 'node.exe'), hostJs = () => join(INST, 'app', 'runly-edge.mjs')
const hostCli = (data, args) => { const r = spawnSync(node(), [hostJs(), ...args, '--data', data], { encoding: 'utf8', timeout: 180000, windowsHide: true }); try { return { code: r.status, ...JSON.parse(r.stdout.trim().split('\n').pop()) } } catch { return { code: r.status, ok: false, raw: `${r.stdout}${r.stderr}`.slice(-400) } } }
const status = (data) => { try { return JSON.parse(readFileSync(join(data, 'status.json'), 'utf8')) } catch { return null } }
let host = null
function startHost(data) { const h = spawn(node(), [hostJs(), 'run', '--data', data], { stdio: 'ignore', windowsHide: true }); host = h; h.on('exit', () => { if (host === h) host = null }); return h }
const waitState = (data, states, ms = 180000) => until(async () => { const s = status(data); return s && s.pid === host?.pid && states.includes(s.state) ? s : null }, ms, 300)
async function admin(data, ports) {
  const { url } = hostCli(data, ['open', '--print'])
  const r = await fetch(url, { redirect: 'manual' })
  const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0]
  const call = async (path, opts = {}) => { const x = await fetch(`http://127.0.0.1:${ports.adminPort}${path}`, { ...opts, headers: { cookie, 'content-type': 'application/json', ...(opts.headers ?? {}) } }); const t = await x.text(); let body = null; try { body = JSON.parse(t) } catch { body = t } return { status: x.status, body, text: t } }
  return { url, cookie, call }
}
const portOpen = async (port) => { try { await fetch(`https://127.0.0.1:${port}/`); return true } catch (e) { return !/ECONNREFUSED/.test(String(e.cause?.code ?? e.cause ?? e)) } }

// ---- POS register (same CDP driver as edge-permanent-lab.mjs) ----
let transport
function pos(name, cdp) {
  const t = { name, cdp, data: join(ROOT, name) }
  t.launch = async () => {
    t.app = spawn(RELEASE_LAB_EXE, [], { env: { ...process.env, ...transport.env, RUNLY_LR_DATA_DIR: t.data, RUNLY_LR_LAB_CA_PEM: '', RUNLY_LR_PRINT_OUTPUT_DIR: EVIDENCE, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, `wv2-${name}`), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: [`--remote-debugging-port=${cdp}`, ...(transport.browserArgs ?? [])].join(' ') }, stdio: 'ignore' })
    await until(async () => (await fetch(`http://127.0.0.1:${cdp}/json/version`)).ok, 60000)
    t.browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${cdp}`), 30000, 300)
    t.page = await until(async () => t.browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
    t.page.setDefaultTimeout(20000)
    await t.page.waitForFunction(() => Boolean(window.runly && window.runlySetup), null, { timeout: 30000 })
  }
  t.kill = async () => { await t.browser?.close().catch(() => {}); try { execFileSync('taskkill', ['/F', '/T', '/PID', String(t.app.pid)], { stdio: 'ignore' }) } catch { /* gone */ } await sleep(600) }
  t.ev = (fn, a) => t.page.evaluate(fn, a).catch((e) => ({ ok: false, e: `EVAL:${String(e).slice(0, 160)}` }))
  t.inv = (c, a) => t.ev(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [c, a])
  t.sync = (base) => t.inv('sync_run', { baseUrl: base, real: true })
  return t
}
const cart = (t, a, x) => t.ev(([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
const till = (t, a, x) => t.ev(([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
async function sell(t, sku, qty = 1) {
  const c = (await cart(t, 'create')).v
  const add = await cart(t, 'add', { cartId: c.cartId, code: sku, qty }); if (!add.ok) return { prepared: add }
  const g = (await cart(t, 'get', { cartId: c.cartId })).v
  const p = await cart(t, 'prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount }); if (!p.ok) return { prepared: p }
  const attemptId = randomUUID()
  await till(t, 'chargeBegin', { attemptId, cartId: p.v.cartId, hash: p.v.preparedHash })
  const charge = await till(t, 'charge', { attemptId, payments: [{ method: 'CASH', tendered: '9000.00' }] })
  if (!charge.ok) return { prepared: p, charge }
  const tc = performance.now(), commit = await t.inv('edge_sale_commit', { saleId: charge.v.saleId })
  return { charge, commit: commit.v, commitRaw: commit, commitMs: Math.round(performance.now() - tc), saleId: charge.v.saleId }
}

const ports = { edgePort: await freeLabPort(), adminPort: await freeLabPort(), pgPort: await freeLabPort() }
const DATA = join(ROOT, 'data'), DATA2 = join(ROOT, 'data-replacement')
const seedConfig = (data) => { mkdirSync(data, { recursive: true }); writeFileSync(join(data, 'config.json'), JSON.stringify({ v: 1, ...ports, host: '127.0.0.1', keystore: 'dpapi', backup: null })) }
const T1 = pos('t1', await freeLabPort()), T2 = pos('t2', await freeLabPort())
const LAB_APP_DIR = join(process.env.LOCALAPPDATA ?? '', 'mx.runly.pos.lab'), labAppDirExisted = existsSync(LAB_APP_DIR)
let browser
try {
  mkdirSync(ROOT, { recursive: true }); mkdirSync(EVIDENCE, { recursive: true }); mkdirSync(USB, { recursive: true })
  process.env.RUNLY_LAB_SESSION = RUN
  writeFileSync(join(ROOT, '.runly-lab-owner'), JSON.stringify({ owner: 'apps/local-runtime/scripts/edge-install-lab.mjs', run: RUN, pid: process.pid, project: 'runly', purpose: 'F03-E native install', createdAt: new Date().toISOString(), expires: new Date(Date.now() + 3600000).toISOString() }))
  const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex')
  metrics.installers = Object.fromEntries(Object.entries(SETUP).map(([k, f]) => [k, { bytes: statSync(f).size, sha256: sha(f) }]))

  // ---- I1. silent install of rc.1 ----
  seedConfig(DATA)
  const i1 = install(SETUP.rc1, DATA); metrics.installMs = i1.ms
  const manifest = JSON.parse(readFileSync(join(INST, 'manifest.json'), 'utf8'))
  const bad = manifest.entries.filter((e) => !existsSync(join(INST, e.path)) || statSync(join(INST, e.path)).size !== e.bytes)
  const sample = manifest.entries.filter((e, i) => i % 97 === 0 || /\.(mjs|exe)$/.test(e.path) && !e.path.startsWith('pgsql')).filter((e) => sha(join(INST, e.path)) !== e.sha256)
  step('I1. the real installer (silent, per-user, lab identity) installs rc.1: every manifest file present with its size, hashes match (sample + all executables/bundles), registry and Start menu entries created, config kept',
    i1.code === 0 && manifest.version === '0.1.0-rc.1' && !bad.length && !sample.length && regValue('Version') === '0.1.0-rc.1' && existsSync(join(START_MENU, 'Iniciar Runly Edge.lnk')) && JSON.parse(readFileSync(join(DATA, 'config.json'), 'utf8')).edgePort === ports.edgePort,
    `exit=${i1.code} ${i1.ms}ms files=${manifest.files} missing=${bad.length} hashMismatch=${sample.length} reg=${regValue('Version')}`)
  const pre = hostCli(DATA, ['preflight'])
  info('preflight', JSON.stringify(pre))

  // ---- I2. first start: own PostgreSQL, loopback only, password in DPAPI, setup mode ----
  let t = performance.now(); startHost(DATA)
  const s1 = await waitState(DATA, ['SETUP', 'BLOCKED'])
  metrics.firstStartMs = Math.round(performance.now() - t)
  const conf = readFileSync(join(DATA, 'pg', 'postgresql.conf'), 'utf8'), hba = readFileSync(join(DATA, 'pg', 'pg_hba.conf'), 'utf8')
  const pwFile = readFileSync(join(DATA, 'edge', 'secrets', 'db.password'), 'latin1')
  const netstat = execFileSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8' }).split('\n').filter((l) => l.includes(`:${ports.pgPort} `) && /LISTENING/.test(l))
  step('I2. first start of the installed host: initdb of its own PostgreSQL 18 cluster, listening only on 127.0.0.1 with scram password auth (no trust line), generated owner password stored DPAPI-protected, fresh database NOT migrated before setup, state SETUP',
    s1?.state === 'SETUP' && /PostgreSQL\) 18/.test(s1.pg?.version ?? '') && conf.includes("listen_addresses = '127.0.0.1'") && !/\btrust\b/.test(hba.replace(/^#.*$/gm, '')) && pwFile.startsWith('RUNLY-DPAPI/1') && netstat.length >= 1 && netstat.every((l) => /127\.0\.0\.1:/.test(l)),
    `${s1?.state} ${s1?.pg?.version} start=${metrics.firstStartMs}ms listen=${netstat.map((l) => l.trim().split(/\s+/)[1])} blocked=${JSON.stringify(s1?.blocked ?? null)}`)

  // ---- I3. setup wizard in a real browser (permanent) ----
  const A = await admin(DATA, ports)
  const unauth = await fetch(`http://127.0.0.1:${ports.adminPort}/api/service/status`), forged = await fetch(`http://127.0.0.1:${ports.adminPort}/?token=${'x'.repeat(32)}`, { redirect: 'manual' })
  browser = await chromium.launch()
  const page = await (await browser.newContext()).newPage(); page.setDefaultTimeout(30000)
  await page.goto(A.url)
  const next = async (expectErr = false) => {
    const before = await page.locator('#stepLabel').textContent()
    await page.click('#next')
    await page.waitForFunction(([b, e]) => (e ? document.querySelector('#msg.err') : document.querySelector('#stepLabel').textContent !== b) || document.querySelector('#msg.err'), [before, expectErr], { timeout: 240000 })
    return (await page.locator('#msg.err').count()) ? await page.locator('#msg').textContent() : null
  }
  await next(); await next()
  await page.fill('#custodyPath', join(DATA, 'custodia.json')); const insideErr = await next(true)
  await page.fill('#custodyPath', join(USB, 'custodia-raiz.json')); const e3 = await next()
  await page.fill('#rkPath', join(USB, 'clave-recuperacion.json')); const e4 = await next()
  for (const [id, v] of [['companyName', 'Abarrotes La Esquina'], ['outletName', 'Sucursal Esquina'], ['adminName', 'Dueno'], ['adminEmail', ADMIN[0]], ['identifier', ADMIN[0]], ['password', ADMIN[1]]]) await page.fill(`#${id}`, v)
  t = performance.now(); const e5 = await next(); metrics.setupIdentityMs = Math.round(performance.now() - t)
  await page.fill('#backupDir', BACKUPS); await page.fill('#everyHours', '1'); await page.fill('#keep', '3'); const e6 = await next()
  const warn = await page.locator('#msg.warn').count()
  await page.screenshot({ path: join(EVIDENCE, 'wizard-network.png') }); const e7 = await next()
  t = performance.now(); await page.click('#next'); await page.waitForURL(/\/edge\/admin/, { timeout: 120000 })
  const running = await waitState(DATA, ['RUNNING'], 120000); metrics.edgeStartAfterSetupMs = Math.round(performance.now() - t)
  await page.screenshot({ path: join(EVIDENCE, 'edge-admin-after-setup.png') })
  step('I3. setup wizard in a real browser via the loopback admin (token link -> HttpOnly cookie; no cookie 401, forged token 403): a custody path inside the data directory is refused; custody and recovery key written OUTSIDE; establishment created (real migrations + bootstrap); backups configured (same-disk warning shown); the Edge starts and the browser lands on the Edge administration',
    unauth.status === 401 && forged.status === 403 && /no puede quedar dentro/.test(insideErr ?? '') && !e3 && !e4 && !e5 && !e6 && !e7 && warn === 1 && existsSync(join(USB, 'custodia-raiz.json')) && existsSync(join(USB, 'clave-recuperacion.json')) && !existsSync(join(DATA, 'edge', 'custody.json')) && running?.edge?.mode === 'PERMANENT',
    `unauth=${unauth.status} forged=${forged.status} inside=${insideErr?.slice(0, 60)} errs=${[e3, e4, e5, e6, e7].filter(Boolean)} identity=${metrics.setupIdentityMs}ms edge=${running?.state}/${running?.edge?.mode} ${metrics.edgeStartAfterSetupMs}ms`)
  const schema = (await A.call('/api/service/diagnostics')).body?.schema
  info('schema after setup', JSON.stringify(schema))

  // ---- I4. local administration + two real registers ----
  const edgeUrl = `https://127.0.0.1:${ports.edgePort}`
  const ca = JSON.parse(readFileSync(join(DATA, 'edge', 'edge.json'), 'utf8')).caCertPem
  const keys = createKeyStore(join(DATA, 'edge'), 'dpapi')
  const signingProtected = readFileSync(join(DATA, 'edge', 'secrets', 'signing.key'), 'latin1').startsWith('RUNLY-DPAPI/1') && readFileSync(join(DATA, 'edge', 'secrets', 'ca.key'), 'latin1').startsWith('RUNLY-DPAPI/1')
  transport = await edgeFaultProxy({ targetUrl: edgeUrl, caCertPem: ca, caKeyPem: keys.read('secrets/ca.key').toString('utf8'), edgeId: running.edge.edgeId })
  const URL_ = transport.url
  let token = await adminLogin(edgeUrl, ca, ...ADMIN)
  const identity = (await edgeCall(`${edgeUrl}/edge/identity`, { ca })).body?.data
  const companyId = identity?.companyId
  const call = (method, path, body) => edgeCall(`${edgeUrl}${path}`, { method, ca, body, headers: { authorization: `Bearer ${token}`, 'x-runly-company-id': companyId } })
  const viaAdmin = await A.call('/edge/identity')
  const cashier = (await call('POST', '/edge/admin/operators', { name: 'Cajero', role: 'cashier' })).body?.data
  const terminals = {}
  for (const [k, n] of [['t1', 'Caja 1'], ['t2', 'Caja 2']]) terminals[k] = (await call('POST', '/edge/admin/terminals', { name: n })).body?.data?.id
  const P = (await call('POST', '/edge/admin/products', { name: 'Refresco 600', sku: 'REF600', barcode: `750${Date.now().toString().slice(-9)}6`, price: '25.00', taxRate: 16 })).body?.data
  await call('POST', `/edge/admin/products/${P?.id}/stock`, { quantityDelta: 200, reason: 'Inventario inicial', requestId: randomUUID() })
  for (const [k, code] of [['t1', 'EA'], ['t2', 'EB']]) await call('POST', `/edge/terminals/${terminals[k]}/series`, { code })
  const fpDisplay = running.edge.fingerprint.toUpperCase().match(/.{1,4}/g).join('-')
  await T1.launch(); await T2.launch()
  async function wizard(tm) {
    const box = tm.page.locator('#setupBody'), inputs = box.locator('input')
    await inputs.nth(0).fill(URL_); await inputs.nth(1).fill(fpDisplay); await inputs.nth(2).fill(ADMIN[0]); await inputs.nth(3).fill(ADMIN[1])
    await box.getByRole('button', { name: 'Conectar' }).click()
    if (!await until(async () => (await box.getByRole('button', { name: 'Continuar' }).count()) > 0, 20000)) return { ok: false, e: await tm.page.locator('#setupMsg').textContent() }
    await tm.ev((id) => { const s = document.querySelectorAll('#setupBody select')[1]; s.value = id; s.dispatchEvent(new Event('change')) }, terminals[tm.name])
    await box.getByRole('button', { name: 'Continuar' }).click()
    await until(async () => (await box.locator('.setup-users li').count()) > 0, 10000)
    await tm.ev(([pin]) => { for (const li of document.querySelectorAll('#setupBody .setup-users li')) { if (!li.querySelector('label span').textContent.startsWith('Cajero')) continue; li.querySelector('input[type=checkbox]').click(); const [x, y] = li.querySelectorAll('input[type=password]'); x.value = pin; y.value = pin } }, [PIN.cashier])
    await box.getByRole('button', { name: 'Vincular esta caja' }).click()
    return { ok: !!await until(async () => (await box.locator('.setup-check').count()) > 0, 60000), e: await tm.page.locator('#setupMsg').textContent() }
  }
  const w1 = await wizard(T1), w2 = await wizard(T2)
  for (const tm of [T1, T2]) { await tm.inv('identity_login', { userId: cashier?.id, pin: PIN.cashier }); await tm.sync(URL_) }
  const openTill = async (tm, amount) => { await tm.page.evaluate(() => window.runly.refresh()); await tm.page.locator('#tillOpen').click(); const input = tm.page.getByLabel('Fondo inicial (ej. 500.00)', { exact: true }); await input.fill(amount); await input.press('Enter'); return until(async () => { const r = await till(tm, 'current'); return r.v?.state === 'OPEN' ? r : null }) }
  await openTill(T1, '500.00'); await openTill(T2, '300.00')
  const a1 = await sell(T1, 'REF600', 2), a2 = await sell(T2, 'REF600', 1)
  step('I4. the installed Edge serves: Edge keys DPAPI-protected, the admin proxy reaches the Edge over its pinned CA, local administration creates operator/terminals/product/stock/series, two real release-lab registers are provisioned through the real wizard (pinned fingerprint) and both sales are CONFIRMED_EDGE',
    signingProtected && viaAdmin.body?.data?.edgeId === running.edge.edgeId && cashier?.id && terminals.t1 && terminals.t2 && P?.id && w1.ok && w2.ok && a1.commit?.state === 'CONFIRMED_EDGE' && a2.commit?.state === 'CONFIRMED_EDGE',
    `protected=${signingProtected} proxy=${viaAdmin.status} w=${w1.ok}/${w2.ok} ${w1.e ?? ''} sales=${a1.commit?.state}/${a2.commit?.state} ${why(a1.commitRaw ?? a1.charge ?? a1.prepared ?? {})} commit=${a1.commitMs}/${a2.commitMs}ms`)
  metrics.saleCommitMs = [a1.commitMs, a2.commitMs]

  // ---- I5. orderly stop/start and host crash ----
  t = performance.now(); const stop = hostCli(DATA, ['stop']); metrics.stopMs = Math.round(performance.now() - t)
  const stopped = status(DATA)
  const pgDown = spawnSync(join(INST, 'pgsql/bin/pg_ctl.exe'), ['status', '-D', join(DATA, 'pg')]).status !== 0
  const edgeDown = !(await portOpen(ports.edgePort))
  t = performance.now(); startHost(DATA); const again = await waitState(DATA, ['RUNNING']); metrics.restartMs = Math.round(performance.now() - t)
  token = await adminLogin(edgeUrl, ca, ...ADMIN)
  const b1 = await sell(T1, 'REF600', 1)
  const edgePidBefore = again?.edge?.pid
  execFileSync('taskkill', ['/F', '/PID', String(host.pid)], { stdio: 'ignore' }); await sleep(800)
  t = performance.now(); startHost(DATA); const afterCrash = await waitState(DATA, ['RUNNING']); metrics.crashRecoveryMs = Math.round(performance.now() - t)
  const b2 = await sell(T2, 'REF600', 1)
  step('I5. orderly stop (control file): Edge and PostgreSQL stopped, state STOPPED; restart serves again; a killed host (PostgreSQL and the Edge child left behind) restarts cleanly: the stale Edge process is ended, PostgreSQL reused, sales CONFIRMED_EDGE after each',
    stop.ok && stopped?.state === 'STOPPED' && pgDown && edgeDown && again?.state === 'RUNNING' && b1.commit?.state === 'CONFIRMED_EDGE' && afterCrash?.state === 'RUNNING' && afterCrash.edge?.pid !== edgePidBefore && b2.commit?.state === 'CONFIRMED_EDGE',
    `stop=${metrics.stopMs}ms pgDown=${pgDown} edgeDown=${edgeDown} restart=${metrics.restartMs}ms crash->running=${metrics.crashRecoveryMs}ms sales=${b1.commit?.state}/${b2.commit?.state} ${why(b2.commitRaw ?? b2.charge ?? b2.prepared ?? {})}`)

  // ---- I6. backups as a feature: on demand, verified, listed; diagnostics sanitized ----
  const A2 = await admin(DATA, ports)
  t = performance.now(); const bnow = await A2.call('/api/service/backup-now', { method: 'POST' }); metrics.backupMs = Math.round(performance.now() - t)
  const list = await A2.call('/api/service/backups')
  const ver = await A2.call('/api/service/backups/verify', { method: 'POST', body: JSON.stringify({ name: list.body?.files?.[0]?.name }) })
  const traversal = await A2.call('/api/service/backups/verify', { method: 'POST', body: JSON.stringify({ name: '..\\..\\edge\\edge.json' }) })
  const diag = await A2.call('/api/service/diagnostics')
  const dbPassword = keys.read('secrets/db.password').toString('utf8'), adminToken = readFileSync(join(DATA, 'admin.token'), 'utf8').trim()
  const leaks = [['db password', dbPassword], ['admin password', ADMIN[1]], ['admin token', adminToken], ['private key', 'PRIVATE KEY'], ['pkcs8', 'MC4CAQAw'], ['bearer', token]].filter(([, v]) => v && diag.text.includes(v)).map(([k]) => k)
  writeFileSync(join(EVIDENCE, 'diagnostics.json'), diag.text)
  step('I6. backups: on demand from the admin center (encrypted to the recovery key, verified before retention), listed, verified again on request (a path outside the backup folder is not reachable); diagnostics export carries versions/states/schema/logs and NO secret (db password, admin password, token, private keys)',
    bnow.body?.ok && bnow.body.verified && list.body?.files?.length >= 1 && ver.body?.ok && !traversal.body?.ok && diag.status === 200 && diag.body?.schema?.compatible === true && !leaks.length,
    `backup=${bnow.body?.bytes}B ${metrics.backupMs}ms files=${list.body?.files?.length} verify=${ver.body?.ok} traversal=${traversal.body?.code ?? traversal.body?.ok} schema=${JSON.stringify(diag.body?.schema)} leaks=${leaks}`)
  metrics.backupBytes = bnow.body?.bytes

  // ---- U1. upgrade rc.1 -> rc.2 (probe migration) over a running install ----
  const ordersBefore = Number(execFileSync(join(INST, 'pgsql/bin/psql.exe'), ['-h', '127.0.0.1', '-p', String(ports.pgPort), '-U', 'runly_edge', '-d', 'runly_edge', '-At', '-c', 'SELECT count(*) FROM pos_order'], { env: { ...process.env, PGPASSWORD: dbPassword }, encoding: 'utf8' }).trim())
  const runningPid = host.pid
  const u1 = install(SETUP.rc2, DATA); metrics.upgradeInstallMs = u1.ms
  const prevStopped = !(await until(async () => host?.pid === runningPid ? null : true, 30000)) ? false : true
  const preBackups = existsSync(join(DATA, 'upgrade', 'backups')) ? readdirSync(join(DATA, 'upgrade', 'backups')) : []
  t = performance.now(); startHost(DATA); const up = await waitState(DATA, ['RUNNING', 'BLOCKED']); metrics.upgradeStartMs = Math.round(performance.now() - t)
  const psqlNow = (sql) => execFileSync(join(INST, 'pgsql/bin/psql.exe'), ['-h', '127.0.0.1', '-p', String(ports.pgPort), '-U', 'runly_edge', '-d', 'runly_edge', '-At', '-c', sql], { env: { ...process.env, PGPASSWORD: dbPassword }, encoding: 'utf8' }).trim()
  const probe = up?.state === 'RUNNING' ? psqlNow('SELECT note FROM edge_lab_upgrade_probe') : null
  const ordersAfter = up?.state === 'RUNNING' ? Number(psqlNow('SELECT count(*) FROM pos_order')) : -1
  const preVerify = preBackups[0] ? hostCli(DATA, ['status']) && spawnSync(node(), [join(INST, 'app', 'edge.mjs'), 'verify-backup', '--data', join(DATA, 'edge'), '--backup', join(DATA, 'upgrade', 'backups', preBackups[0])], { encoding: 'utf8' }) : null
  token = await adminLogin(edgeUrl, ca, ...ADMIN)
  const c1 = await sell(T1, 'REF600', 1)
  step('U1. upgrade rc.1 -> rc.2 with the real installer over a RUNNING install: the old host is stopped and a verified pre-upgrade backup written BEFORE files are replaced; rc.2 applies its new migration on start (marker present), data preserved (orders), version rc.2, registers keep selling',
    u1.code === 0 && prevStopped && preBackups.length === 1 && /"ok":true/.test(preVerify?.stdout ?? '') && up?.state === 'RUNNING' && up.version === '0.1.0-rc.2' && probe === 'rc.2' && ordersAfter === ordersBefore && !existsSync(join(DATA, 'upgrade', 'pending.json')) && c1.commit?.state === 'CONFIRMED_EDGE',
    `exit=${u1.code} install=${u1.ms}ms start=${metrics.upgradeStartMs}ms pre=${preBackups} state=${up?.state} ${JSON.stringify(up?.blocked ?? '')} v=${up?.version} probe=${probe} orders=${ordersBefore}->${ordersAfter} sale=${c1.commit?.state}`)

  // ---- U2. aborted upgrade: the pre-upgrade backup cannot be written -> installer aborts, old version intact ----
  rmSync(join(DATA, 'upgrade', 'backups'), { recursive: true, force: true }); writeFileSync(join(DATA, 'upgrade', 'backups'), 'not a directory')
  const u2 = install(SETUP.rc3, DATA)
  const keptVersion = JSON.parse(readFileSync(join(INST, 'manifest.json'), 'utf8')).version
  rmSync(join(DATA, 'upgrade', 'backups'), { force: true })
  startHost(DATA); const afterAbort = await waitState(DATA, ['RUNNING', 'BLOCKED'])
  token = await adminLogin(edgeUrl, ca, ...ADMIN)
  const c2 = await sell(T2, 'REF600', 1)
  step('U2. interrupted upgrade: when the verified pre-upgrade backup cannot be written the installer aborts with an error BEFORE touching program files; rc.2 stays installed, starts and sells',
    u2.code !== 0 && keptVersion === '0.1.0-rc.2' && regValue('Version') === '0.1.0-rc.2' && afterAbort?.state === 'RUNNING' && afterAbort.version === '0.1.0-rc.2' && c2.commit?.state === 'CONFIRMED_EDGE',
    `exit=${u2.code} kept=${keptVersion} state=${afterAbort?.state} sale=${c2.commit?.state}`)

  // ---- U3. failing migration: BLOCKED, no commerce ----
  const u3 = install(SETUP.rc3, DATA)
  startHost(DATA); const blocked = await waitState(DATA, ['RUNNING', 'BLOCKED'])
  const edgeClosed = !(await portOpen(ports.edgePort))
  const A3 = await admin(DATA, ports)
  const adminStatus = await A3.call('/api/service/status'), proxied = await A3.call('/edge/identity')
  const d1 = await sell(T1, 'REF600', 1)
  step('U3. an upgrade whose migration fails halfway: the host reports BLOCKED (MIGRATION_FAILED), the Edge is NOT started (port closed, admin proxy 503), the register cannot get an Edge confirmation; the admin status explains the block',
    u3.code === 0 && blocked?.state === 'BLOCKED' && blocked.blocked?.code === 'MIGRATION_FAILED' && edgeClosed && adminStatus.body?.state === 'BLOCKED' && proxied.status === 503 && d1.commit?.state !== 'CONFIRMED_EDGE',
    `state=${blocked?.state} code=${blocked?.blocked?.code} edgeClosed=${edgeClosed} proxy=${proxied.status} sale=${d1.commit?.state ?? why(d1.commitRaw ?? d1.charge ?? d1.prepared ?? {})}`)
  const lastGood = readdirSync(join(DATA, 'upgrade', 'backups')).sort().pop()
  hostCli(DATA, ['stop'])

  // ---- R1. uninstall keeping data, reinstall rc.2, restore through the wizard on a new data directory ----
  const un1 = spawnSync(join(INST, 'Uninstall.exe'), ['/S'], { encoding: 'utf8' })
  const uninstalled = await until(async () => (!existsSync(join(INST, 'app')) && reg().status !== 0 ? true : null), 60000, 500)
  const dataKept = existsSync(join(DATA, 'pg', 'PG_VERSION')) && existsSync(join(DATA, 'edge', 'edge.json'))
  seedConfig(DATA2)
  const r1 = install(SETUP.rc2, DATA2)
  startHost(DATA2); const setup2 = await waitState(DATA2, ['SETUP'])
  const B = await admin(DATA2, ports)
  await page.goto(B.url)
  await next(); await page.check('input[name=mode][value=restore]'); await next()
  await page.fill('#rkPath', join(USB, 'clave-recuperacion-2.json')); const f1 = await next()
  await page.fill('#backupPath', join(DATA, 'upgrade', 'backups', lastGood)); await page.fill('#recoveryPath', join(USB, 'clave-recuperacion.json')); await page.fill('#restoreCustody', join(USB, 'custodia-raiz.json'))
  t = performance.now(); const f2 = await next(); metrics.restoreWizardMs = Math.round(performance.now() - t)
  if (f1 || f2) { info('restore wizard', `${f1} | ${f2}`); await page.screenshot({ path: join(EVIDENCE, 'restore-error.png') }); throw new Error(`restore wizard: ${f1 ?? ''} ${f2 ?? ''}`) }
  await page.fill('#backupDir', BACKUPS); const f3 = await next(); const f4 = await next()
  t = performance.now(); await page.click('#next'); await page.waitForURL(/\/edge\/admin/, { timeout: 120000 })
  const restored = await waitState(DATA2, ['RUNNING'], 120000); metrics.restoreToServiceMs = Math.round(performance.now() - t) + metrics.restoreWizardMs
  const id2 = (await edgeCall(`${edgeUrl}/edge/identity`, { ca })).body?.data
  token = await adminLogin(edgeUrl, ca, ...ADMIN)
  for (const tm of [T1, T2]) { await tm.inv('identity_renew', { apiUrl: URL_, identifier: ADMIN[0], password: ADMIN[1] }); await tm.sync(URL_) }
  const view = await until(async () => { for (const tm of [T1, T2]) await tm.sync(URL_); const v = (await call('GET', '/edge/admin/recovery')).body?.data; return v?.registers?.filter((r) => r.reported).length === 2 ? v : null }, 120000, 3000)
  const done = await call('POST', '/edge/admin/recovery/complete')
  const e1 = await sell(T2, 'REF600', 1)
  step('R1. uninstall keeps the data and removes program files and registry; reinstall rc.2 on a NEW data directory; the wizard restores the pre-upgrade backup (recovery key + custody from the external drive): same identity and CA (registers keep their pin), new generation, RECOVERY_REQUIRED; both registers report, the administrator completes the recovery and sales resume',
    un1.status === 0 && uninstalled && dataKept && r1.code === 0 && setup2?.state === 'SETUP' && !f1 && !f2 && !f3 && !f4 && restored?.state === 'RUNNING' && id2?.edgeId === running.edge.edgeId && id2?.restore?.restoreId && view && done.status === 200 && done.body?.data?.state === 'RECOVERED' && e1.commit?.state === 'CONFIRMED_EDGE',
    `uninstalled=${!!uninstalled} kept=${dataKept} errs=${[f1, f2, f3, f4].filter(Boolean)} restore=${metrics.restoreWizardMs}ms toService=${metrics.restoreToServiceMs}ms gen=${id2?.generation} done=${done.status}/${done.body?.data?.state ?? done.body?.code} sale=${e1.commit?.state} ${why(e1.commitRaw ?? e1.charge ?? e1.prepared ?? {})}`)

  // ---- R2. uninstall /PURGE ----
  hostCli(DATA2, ['stop'])
  spawnSync(join(INST, 'Uninstall.exe'), ['/S', '/PURGE'], { encoding: 'utf8' })
  const purged = await until(async () => (!existsSync(DATA2) && !existsSync(join(INST, 'app')) && reg().status !== 0 && !existsSync(START_MENU) ? true : null), 90000, 500)
  step('R2. uninstall /PURGE removes program files, Start menu, registry AND the data directory (the old data directory of the first install, kept on purpose, is removed by the lab)', !!purged, `inst=${existsSync(INST) ? readdirSync(INST) : 'gone'} data=${existsSync(DATA2)} reg=${reg().status}`)

  console.log(`METRICS ${JSON.stringify(metrics)}`)
  writeFileSync(join(EVIDENCE, 'result.json'), JSON.stringify({ sha: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), posBinarySha256: sha(RELEASE_LAB_EXE), metrics, checks }, null, 2))
} catch (err) {
  step('lab aborted', false, err?.stack ?? err)
} finally {
  if (existsSync(EVIDENCE)) writeFileSync(join(EVIDENCE, 'checks.json'), JSON.stringify(checks, null, 2))
  await browser?.close().catch(() => {})
  await T1.kill().catch(() => {}); await T2.kill().catch(() => {})
  await transport?.stop().catch(() => {})
  for (const d of [DATA, DATA2]) if (existsSync(join(INST, 'app', 'runly-edge.mjs'))) hostCli(d, ['stop'])
  if (host) try { execFileSync('taskkill', ['/F', '/T', '/PID', String(host.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
  const pgCtl = existsSync(join(INST, 'pgsql/bin/pg_ctl.exe')) ? join(INST, 'pgsql/bin/pg_ctl.exe') : resolve('.artifacts/f03e-vendor/pgsql-18.6/pgsql/bin/pg_ctl.exe')
  for (const d of [DATA, DATA2]) if (existsSync(join(d, 'pg', 'PG_VERSION'))) spawnSync(pgCtl, ['stop', '-D', join(d, 'pg'), '-m', 'fast', '-w'], { stdio: 'ignore' })
  if (reg().status === 0 && regValue('InstallDir') === INST && existsSync(join(INST, 'Uninstall.exe'))) { spawnSync(join(INST, 'Uninstall.exe'), ['/S', '/PURGE']); await until(async () => (reg().status !== 0 ? true : null), 60000, 500) }
  if (regValue('InstallDir') === INST) spawnSync('reg', ['delete', REG, '/f'])
  await sleep(800)
  if (existsSync(join(ROOT, '.runly-lab-owner')) && !process.env.LAB_KEEP) rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 })
  if (!labAppDirExisted && existsSync(LAB_APP_DIR) && readdirSync(LAB_APP_DIR).length === 0) rmSync(LAB_APP_DIR, { recursive: true })
  console.log(failed ? 'RESULT: FAIL' : 'RESULT: PASS')
  process.exit(failed ? 1 : 0)
}
