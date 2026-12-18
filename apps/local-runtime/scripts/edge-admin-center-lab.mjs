// F03-E checkpoint 2: the integrated experience on the INSTALLED product, driven in real browsers. The Edge
// administration center (areas Inicio, Establecimiento, Comercio, Terminales, Sincronización, Protección, Sistema)
// served through the loopback administration of the service host: backups as a feature (on demand, verify, schedule),
// machine diagnostics export (sanitized), contingency grant from the admin center; the release-lab Windows register's
// contingency screens clicked for real (prepare, activate with supervisor, sell locally, return); and the recovery
// screen after a restore (closing refused while a register has not reported, then closed). Same isolation rules as
// edge-install-lab.mjs: per-run folders, lab installer identity, Edge on loopback, nothing global.
//
// Run (after building RunlyEdge-Lab-Setup-0.1.0-rc.1.exe and node scripts/build-pos.mjs lab):
//   node apps/local-runtime/scripts/edge-admin-center-lab.mjs     LAB_KEEP=1 keeps the run dir
import { spawnSync, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { RELEASE_LAB_EXE, freeLabPort } from './lab-release.mjs'
import { createInstallKit, until, why } from './edge-install-kit.mjs'
import { edgeCall, adminLogin } from '../../api/scripts/edge-device-client.mjs'
import { edgeFaultProxy } from '../../api/scripts/edge-fault-proxy.mjs'
import { createKeyStore } from '../../api/src/edge/edge-keystore.js'

const RUN = `f03e-admin-${process.pid}-${randomUUID().slice(0, 8)}`
const ROOT = join(tmpdir(), `runly-${RUN}`), EVIDENCE = resolve('.artifacts', RUN)
const SETUP = resolve('.artifacts/f03e-dist/RunlyEdge-Lab-Setup-0.1.0-rc.1.exe')
const REG = 'HKCU\\Software\\Runly\\EdgeLab'
const ADMIN = ['dueno@sucursal.test', 'contrasena-larga-de-lab'], PIN = { cashier: '735204', supervisor: '482913' }
const INST = join(ROOT, 'inst'), USB = join(ROOT, 'usb'), BACKUPS = join(ROOT, 'backups'), DATA = join(ROOT, 'data'), DATA2 = join(ROOT, 'data-replacement')
const checks = []
let failed = false
const step = (name, ok, detail = '') => { checks.push({ name, ok: !!ok, detail: String(detail) }); if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 360)}` : ''}`) }
const reg = () => spawnSync('reg', ['query', REG], { encoding: 'utf8' })
for (const f of [SETUP, RELEASE_LAB_EXE]) if (!existsSync(f)) throw new Error(`Missing ${f}`)
if (reg().status === 0) throw new Error(`${REG} already exists: another Runly Edge Lab install is present on this account; not touching it`)

const kit = createInstallKit({ ROOT, EVIDENCE, INST })
const { install, hostCli, startHost, waitState, admin, pos, sell, wizard, openTill } = kit
const ports = { edgePort: await freeLabPort(), adminPort: await freeLabPort(), pgPort: await freeLabPort() }
const seedConfig = (data) => { mkdirSync(data, { recursive: true }); writeFileSync(join(data, 'config.json'), JSON.stringify({ v: 1, ...ports, host: '127.0.0.1', keystore: 'dpapi', backup: null })) }
const T1 = pos('t1', await freeLabPort()), T2 = pos('t2', await freeLabPort())
const LAB_APP_DIR = join(process.env.LOCALAPPDATA ?? '', 'mx.runly.pos.lab'), labAppDirExisted = existsSync(LAB_APP_DIR)
const text = (page, sel) => page.locator(sel).innerText().catch(() => '')
let browser
try {
  mkdirSync(ROOT, { recursive: true }); mkdirSync(EVIDENCE, { recursive: true }); mkdirSync(USB, { recursive: true })
  process.env.RUNLY_LAB_SESSION = RUN
  writeFileSync(join(ROOT, '.runly-lab-owner'), JSON.stringify({ owner: 'apps/local-runtime/scripts/edge-admin-center-lab.mjs', run: RUN, pid: process.pid, project: 'runly', purpose: 'F03-E admin center', createdAt: new Date().toISOString(), expires: new Date(Date.now() + 3600000).toISOString() }))

  // ---- installed product, configured through the setup API (the wizard itself is covered by edge-install-lab) ----
  seedConfig(DATA); install(SETUP, DATA); startHost(DATA); await waitState(DATA, ['SETUP'])
  const A = await admin(DATA, ports), post = (path, body) => A.call(path, { method: 'POST', body: JSON.stringify(body) })
  await post('/api/setup/custody', { path: join(USB, 'custodia-raiz.json') })
  await post('/api/setup/recovery-key', { privatePath: join(USB, 'clave-recuperacion.json') })
  const boot = await post('/api/setup/permanent', { companyName: 'Abarrotes La Esquina', outletName: 'Sucursal Esquina', adminName: 'Dueno', adminEmail: ADMIN[0], identifier: ADMIN[0], password: ADMIN[1] })
  await post('/api/setup/storage', { dir: BACKUPS, everyHours: 24, keep: 3 })
  await post('/api/setup/finish', {})
  const running = await waitState(DATA, ['RUNNING'])
  const edgeUrl = `https://127.0.0.1:${ports.edgePort}`, ca = JSON.parse(readFileSync(join(DATA, 'edge', 'edge.json'), 'utf8')).caCertPem
  kit.transport = await edgeFaultProxy({ targetUrl: edgeUrl, caCertPem: ca, caKeyPem: createKeyStore(join(DATA, 'edge'), 'dpapi').read('secrets/ca.key').toString('utf8'), edgeId: running.edge.edgeId })
  const URL_ = kit.transport.url
  let token = await adminLogin(edgeUrl, ca, ...ADMIN)
  const companyId = (await edgeCall(`${edgeUrl}/edge/identity`, { ca })).body?.data?.companyId
  const call = (method, path, body) => edgeCall(`${edgeUrl}${path}`, { method, ca, body, headers: { authorization: `Bearer ${token}`, 'x-runly-company-id': companyId } })
  const cashier = (await call('POST', '/edge/admin/operators', { name: 'Cajero', role: 'cashier' })).body?.data
  const supervisor = (await call('POST', '/edge/admin/operators', { name: 'Supervisor', role: 'supervisor' })).body?.data
  const terminals = {}
  for (const [k, n] of [['t1', 'Caja 1'], ['t2', 'Caja 2']]) terminals[k] = (await call('POST', '/edge/admin/terminals', { name: n })).body?.data?.id
  const P = (await call('POST', '/edge/admin/products', { name: 'Refresco 600', sku: 'REF600', barcode: `750${Date.now().toString().slice(-9)}6`, price: '25.00', taxRate: 16 })).body?.data
  await call('POST', `/edge/admin/products/${P?.id}/stock`, { quantityDelta: 100, reason: 'Inventario inicial', requestId: randomUUID() })
  for (const [k, code] of [['t1', 'EA'], ['t2', 'EB']]) await call('POST', `/edge/terminals/${terminals[k]}/series`, { code })
  const fp = running.edge.fingerprint.toUpperCase().match(/.{1,4}/g).join('-')
  await T1.launch(); await T2.launch()
  const pins = { Cajero: PIN.cashier, Supervisor: PIN.supervisor }
  const w = [await wizard(T1, { url: URL_, fingerprint: fp, identifier: ADMIN[0], password: ADMIN[1], terminalId: terminals.t1, pins }), await wizard(T2, { url: URL_, fingerprint: fp, identifier: ADMIN[0], password: ADMIN[1], terminalId: terminals.t2, pins })]
  for (const tm of [T1, T2]) { await tm.inv('identity_login', { userId: cashier?.id, pin: PIN.cashier }); await tm.sync(URL_) }
  await openTill(T1, '500.00'); await openTill(T2, '300.00')
  const s0 = await sell(T1, 'REF600', 1)
  step('A0. installed rc.1 configured through the setup API (permanent), two real registers provisioned and selling through the installed Edge',
    boot.body?.ok && running?.state === 'RUNNING' && w[0].ok && w[1].ok && s0.commit?.state === 'CONFIRMED_EDGE', `${boot.body?.code ?? ''} ${w.map((x) => x.e)} ${s0.commit?.state ?? why(s0.commitRaw ?? s0.charge ?? s0.prepared ?? {})}`)

  // ---- A1. administration center: areas, login, home ----
  browser = await chromium.launch()
  const ctx = await browser.newContext({ acceptDownloads: true }), page = await ctx.newPage(); page.setDefaultTimeout(30000)
  await page.goto(A.url); await page.waitForURL(/\/edge\/admin/)
  await page.fill('#id', ADMIN[0]); await page.fill('#pw', ADMIN[1]); await page.click('#lf button[type=submit]')
  await page.waitForSelector('#areas:not([hidden])')
  const areas = await page.locator('#areas button').allInnerTexts()
  const home0 = await text(page, '#hdl')
  await page.screenshot({ path: join(EVIDENCE, 'a1-inicio.png'), fullPage: true })
  const visibleIn = async (area) => { await page.click(`#areas button[data-area=${area}]`); return page.locator('main section:not([hidden])').evaluateAll((els) => els.map((e) => e.id)) }
  const seen = {}
  for (const a of ['place', 'commerce', 'terminals', 'sync', 'protect', 'system', 'home']) seen[a] = await visibleIn(a)
  step('A1. admin center through the service host: login, seven areas (Inicio, Establecimiento, Comercio, Terminales, Sincronización, Protección, Sistema), each shows only its sections; Inicio summarizes service, mode, active registers and the first backup the host takes right after setup',
    areas.join('|') === 'Inicio|Establecimiento|Comercio|Terminales|Sincronización|Protección|Sistema' && /Cajas activas\s*2/.test(home0) && /Último respaldo\s*hace \d+ min/.test(home0) && seen.place.join() === 'ident' && seen.commerce.join() === 'cat,workspace' && seen.terminals.join() === 'terms,cont' && seen.protect.join() === 'bk' && seen.system.join() === 'svc,host' && seen.home.join() === 'home',
    `areas=${areas.join('|')} seen=${JSON.stringify(seen)} home=${home0.replace(/\s+/g, ' ').slice(0, 200)}`)

  // ---- A2. backups as a feature ----
  await page.click('#areas button[data-area=protect]')
  await page.click('#bnow'); await page.waitForFunction(() => /Respaldo creado|No se cre/.test(document.querySelector('#bm').textContent), null, { timeout: 120000 })
  const bmsg = await text(page, '#bm'), rows = await page.locator('#bb tbody tr').count()
  await page.locator('#bb tbody tr').first().getByRole('button', { name: 'Verificar' }).click()
  await page.waitForFunction(() => /íntegro|No válido/.test(document.querySelector('#bm').textContent), null, { timeout: 60000 })
  const vmsg = await text(page, '#bm')
  await page.fill('#bevery', '12'); await page.fill('#bkeep', '5'); await page.click('#bf button[type=submit]')
  await page.waitForFunction(() => /Programación guardada|mismo disco/.test(document.querySelector('#bm').textContent))
  const conf = JSON.parse(readFileSync(join(DATA, 'config.json'), 'utf8')).backup
  await page.screenshot({ path: join(EVIDENCE, 'a2-proteccion.png'), fullPage: true })
  await page.click('#areas button[data-area=home]'); const home1 = await text(page, '#hdl')
  step('A2. Protección: "Respaldar ahora" creates an encrypted, verified backup; the list shows it; "Verificar" proves it signed by this server; the schedule is changed from the screen (12 h, 5 copies; same-disk warning); Inicio then shows the last backup as verified',
    /creado y verificado/.test(bmsg) && rows >= 1 && /íntegro/.test(vmsg) && conf?.everyHours === 12 && conf?.keep === 5 && /verificado/.test(home1),
    `${bmsg} rows=${rows} ${vmsg} conf=${JSON.stringify(conf)}`)

  // ---- A3. Sistema: machine state and sanitized diagnostics download ----
  await page.click('#areas button[data-area=system]')
  const sys = await text(page, '#odl')
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#odiag')])
  const diagFile = join(EVIDENCE, 'diagnostico-equipo.json'); await dl.saveAs(diagFile)
  const diag = readFileSync(diagFile, 'utf8'), dbPassword = createKeyStore(join(DATA, 'edge'), 'dpapi').read('secrets/db.password').toString('utf8')
  const leaks = [dbPassword, ADMIN[1], readFileSync(join(DATA, 'admin.token'), 'utf8').trim(), 'PRIVATE KEY', 'MC4CAQAw', token].filter((v) => diag.includes(v)).length
  step('A3. Sistema: installed version, PostgreSQL, schema (332 of 332, compatible) and network addresses on screen; "Exportar diagnóstico del equipo" downloads a report with schema and logs and NO secret',
    /0\.1\.0-rc\.1/.test(sys) && /PostgreSQL\) 18/.test(sys) && /332 de 332 migraciones, compatible/.test(sys) && JSON.parse(diag).schema?.compatible === true && leaks === 0,
    `${sys.replace(/\s+/g, ' ').slice(0, 260)} leaks=${leaks}`)

  // ---- A4. contingency: granted from the admin center, operated on the Windows register by clicking ----
  await page.click('#areas button[data-area=terminals]')
  await page.selectOption('#kterm', terminals.t1); await page.fill('#kprod', P.id); await page.fill('#kqty', '5'); await page.fill('#khours', '24'); await page.click('#kf button[type=submit]')
  await page.waitForFunction(() => document.querySelector('#km').textContent.length > 0)
  const kmsg = await text(page, '#km')
  const rp = T1.page, wsMsg = () => rp.locator('#edgeWorkspaceMessage').innerText(), wsBody = () => rp.locator('#edgeWorkspaceBody').innerText()
  await rp.evaluate(() => window.runly.refresh()); await rp.locator('#edgeContingency').dispatchEvent('click')
  await until(async () => /Conectada al Edge/.test(await wsBody()), 20000)
  const c0 = await wsBody()
  await rp.locator('#edgeWorkspaceBody').getByRole('button', { name: 'Preparar contingencia' }).click()
  await until(async () => /instalados en esta caja/.test(await wsMsg()) && /Cupos vigentes: 1/.test(await wsBody()), 30000)
  const cPrep = await wsMsg()
  hostCli(DATA, ['stop'])
  await rp.locator('#edgeContingency').dispatchEvent('click')
  await until(async () => /Lista para contingencia/.test(await wsBody()), 30000, 1000)
  const cReady = await wsBody()
  await rp.screenshot({ path: join(EVIDENCE, 'a4-caja-lista.png') })
  await rp.locator('#edgeWorkspaceBody').getByRole('button', { name: 'Activar con supervisor' }).click()
  await rp.getByLabel('ID de supervisor', { exact: true }).fill(supervisor.id); await rp.getByRole('button', { name: 'Aceptar' }).click()
  await rp.getByLabel('PIN del supervisor', { exact: true }).fill(PIN.supervisor); await rp.getByRole('button', { name: 'Aceptar' }).click()
  await until(async () => /Contingencia activa/.test(await wsMsg()) && /Contingencia activa/.test(await wsBody()), 30000)
  const cAct = await wsMsg()
  const local = await sell(T1, 'REF600', 2)
  await rp.screenshot({ path: join(EVIDENCE, 'a4-caja-contingencia.png') })
  startHost(DATA); await waitState(DATA, ['RUNNING']); token = await adminLogin(edgeUrl, ca, ...ADMIN)
  await rp.locator('#edgeContingency').dispatchEvent('click')
  await until(async () => (await rp.locator('#edgeWorkspaceBody').getByRole('button', { name: 'Volver al Edge' }).count()) > 0, 20000)
  const back = await until(async () => {
    const b = rp.locator('#edgeWorkspaceBody').getByRole('button', { name: 'Volver al Edge' })
    if (await b.count()) { await b.click(); await until(async () => /Edge restablecido|Conectada al Edge|Entregando/.test(await wsBody()), 15000) } else await rp.locator('#edgeContingency').dispatchEvent('click')
    const body = await wsBody(); return /Edge restablecido|Conectada al Edge/.test(body) ? body.split('\n')[0] : null
  }, 120000, 3000)
  const orders = (await call('GET', '/edge/sales?limit=50&paged=1')).body?.data
  step('A4. contingency end to end in the UIs: the admin center reserves 5 units for Caja 1; on the Windows register "Contingencia" shows "Conectada al Edge", "Preparar contingencia" installs quota and folios; with the Edge stopped it shows "Lista para contingencia", "Activar con supervisor" asks ID and PIN and activates; the register sells locally; with the Edge back "Volver al Edge" delivers and returns to "Conectada al Edge"',
    /Cupo reservado/.test(kmsg) && /Conectada al Edge/.test(c0) && /instalados/.test(cPrep) && /Lista para contingencia/.test(cReady) && /Contingencia activa/.test(cAct) && local.charge?.v?.state === 'CONFIRMED_LOCAL' && !!back && (orders?.items ?? []).some((o) => o.saleId === local.saleId),
    `grant=${kmsg} prep=${cPrep} ready=${cReady.replace(/\s+/g, ' ').slice(0, 80)} act=${cAct} local=${local.charge?.v?.state ?? why(local.charge ?? local.prepared)} back=${back} delivered=${(orders?.items ?? []).some((o) => o.saleId === local.saleId)}`)

  // ---- A5. recovery screen after a restore ----
  const bk = await A.call('/api/service/backup-now', { method: 'POST' })
  const after = await sell(T2, 'REF600', 1) // exists only on the register once the server is replaced
  hostCli(DATA, ['stop'])
  seedConfig(DATA2); startHost(DATA2); await waitState(DATA2, ['SETUP'])
  const B = await admin(DATA2, ports), postB = (path, body) => B.call(path, { method: 'POST', body: JSON.stringify(body) })
  await postB('/api/setup/recovery-key', { publicPath: join(DATA, 'recovery.pub.json') })
  const rs = await postB('/api/setup/restore', { backupPath: bk.body.file, recoveryPath: join(USB, 'clave-recuperacion.json'), custodyPath: join(USB, 'custodia-raiz.json') })
  await postB('/api/setup/storage', { dir: BACKUPS, everyHours: 24, keep: 3 }); await postB('/api/setup/finish', {})
  await waitState(DATA2, ['RUNNING'])
  await page.goto(B.url); await page.waitForURL(/\/edge\/admin/)
  await page.fill('#id', ADMIN[0]); await page.fill('#pw', ADMIN[1]); await page.click('#lf button[type=submit]'); await page.waitForSelector('#areas:not([hidden])')
  const homeAlert = await page.locator('#home.alert').count(), homeMsg = await text(page, '#hm')
  await page.click('#areas button[data-area=protect]')
  const rec0 = await text(page, '#rdl')
  const confirmClose = async () => { await page.click('#rdone'); await page.fill('#confirmReason', 'Cajas revisadas por el encargado'); await page.click('#confirmAction button[value=ok]') }
  await confirmClose(); await page.waitForFunction(() => document.querySelector('#rm').textContent.length > 0)
  const refused = await text(page, '#rm')
  await page.screenshot({ path: join(EVIDENCE, 'a5-recuperacion-pendiente.png'), fullPage: true })
  token = await adminLogin(edgeUrl, ca, ...ADMIN)
  for (const tm of [T1, T2]) await tm.inv('identity_renew', { apiUrl: URL_, identifier: ADMIN[0], password: ADMIN[1] })
  await until(async () => { for (const tm of [T1, T2]) await tm.sync(URL_); const v = (await call('GET', '/edge/admin/recovery')).body?.data; return v?.registers?.every((r) => r.reported) ? v : null }, 120000, 3000)
  await page.reload(); await page.fill('#id', ADMIN[0]); await page.fill('#pw', ADMIN[1]); await page.click('#lf button[type=submit]'); await page.waitForSelector('#areas:not([hidden])')
  await page.click('#areas button[data-area=protect]')
  const rec1 = await text(page, '#rdl')
  await confirmClose(); await page.waitForFunction(() => /cerrada/.test(document.querySelector('#rm').textContent) || /cerrada/.test(document.querySelector('#rdl')?.textContent ?? ''), null, { timeout: 30000 })
  const closed = (await call('GET', '/edge/admin/recovery')).body?.data
  const delivered = await until(async () => { const r = await T2.inv('edge_sale_commit', { saleId: after.saleId }); return r.v?.state === 'CONFIRMED_EDGE' ? r : null }, 60000, 3000)
  await page.screenshot({ path: join(EVIDENCE, 'a5-recuperacion-cerrada.png'), fullPage: true })
  step('A5. recovery screen after a restore on a replacement data directory: Inicio is flagged, Protección shows the restore and each register "pendiente"; closing with a reason is REFUSED while registers have not reported (message on screen); after both report it shows "informó" and closing succeeds; the sale made after the backup is confirmed once',
    bk.body?.ok && rs.body?.ok && homeAlert === 1 && /restaurado/.test(homeMsg) && /pendiente/.test(rec0) && refused.length > 0 && !/cerrada/.test(refused) && /informó/.test(rec1) && !/pendiente/.test(rec1) && closed?.state === 'RECOVERED' && !!delivered,
    `restore=${rs.body?.code ?? rs.body?.state} home=${homeMsg} rec0=${rec0.replace(/\s+/g, ' ').slice(-90)} refused=${refused} rec1=${rec1.replace(/\s+/g, ' ').slice(-70)} state=${closed?.state} delivered=${delivered?.v?.state}`)
  writeFileSync(join(EVIDENCE, 'result.json'), JSON.stringify({ sha: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), checks }, null, 2))
} catch (err) {
  step('lab aborted', false, err?.stack ?? err)
} finally {
  if (existsSync(EVIDENCE)) writeFileSync(join(EVIDENCE, 'checks.json'), JSON.stringify(checks, null, 2))
  await browser?.close().catch(() => {})
  await T1.kill().catch(() => {}); await T2.kill().catch(() => {})
  await kit.transport?.stop().catch(() => {})
  for (const d of [DATA, DATA2]) if (existsSync(join(INST, 'app', 'runly-edge.mjs'))) hostCli(d, ['stop'])
  if (kit.host) try { execFileSync('taskkill', ['/F', '/T', '/PID', String(kit.host.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
  for (const d of [DATA, DATA2]) if (existsSync(join(d, 'pg', 'PG_VERSION')) && existsSync(join(INST, 'pgsql/bin/pg_ctl.exe'))) spawnSync(join(INST, 'pgsql/bin/pg_ctl.exe'), ['stop', '-D', join(d, 'pg'), '-m', 'fast', '-w'], { stdio: 'ignore' })
  if (existsSync(join(INST, 'Uninstall.exe'))) { spawnSync(join(INST, 'Uninstall.exe'), ['/S', '/PURGE']); await until(async () => (reg().status !== 0 ? true : null), 60000, 500) }
  if (reg().status === 0 && reg().stdout.includes(INST)) spawnSync('reg', ['delete', REG, '/f'])
  if (existsSync(join(ROOT, '.runly-lab-owner')) && !process.env.LAB_KEEP) rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 })
  if (!labAppDirExisted && existsSync(LAB_APP_DIR) && readdirSync(LAB_APP_DIR).length === 0) rmSync(LAB_APP_DIR, { recursive: true })
  console.log(failed ? 'RESULT: FAIL' : 'RESULT: PASS')
  process.exit(failed ? 1 : 0)
}
