// F02-F HTTPS release lab. The RELEASE-LAB build (scripts/build-pos.mjs lab) against the real offline-device and
// commercial routers (apps/api/scripts/offline-real-backend.mjs, disposable PostgreSQL) behind local TLS proxies:
//   good       certificate for localhost/127.0.0.1 issued by a per-run laboratory CA (given to the lab build only)
//   selfsigned a self-signed certificate for localhost
//   wrongname  issued by the lab CA, but for another host name
// TLS is never relaxed: the lab build ADDS the lab CA as one more root, verification stays on. The PRODUCT build is
// then started with the same lab variables and must refuse the lab CA and ignore the data directory override.
// Everything lives in one per-run directory marked .runly-lab-owner; only that directory is removed.
// Nothing is installed in the Windows certificate store.
//   node scripts/build-pos.mjs lab && node scripts/build-pos.mjs product     (from apps/local-runtime)
//   node apps/local-runtime/scripts/https-lab.mjs     LAB_SALES=60 LAB_SHOTS=<dir>
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { labCerts, labTlsProxy } from './lab-tls.mjs'
import { freeLabPort } from './lab-release.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'

const LAB_EXE = resolve('apps/local-runtime/src-tauri/target-pos-lab/release/runly_local_runtime.exe')
const PRODUCT_EXE = resolve('apps/local-runtime/src-tauri/target-pos-product/release/runly_local_runtime.exe')
const RUN = `f02f-https-${process.pid}-${randomUUID().slice(0, 8)}`
const ROOT = join(tmpdir(), `runly-${RUN}`)
const PRODUCT_DATA = join(process.env.LOCALAPPDATA ?? '', 'mx.runly.pos')
const SALES = Number(process.env.LAB_SALES ?? 60)
const SHOTS = process.env.LAB_SHOTS ?? join(tmpdir(), 'runly-f02f-shots')
const PIN = { cashier: '735204', supervisor: '482913' }
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 300)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 150) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))] * 10) / 10 : null }

for (const exe of [LAB_EXE, PRODUCT_EXE]) if (!existsSync(exe)) throw new Error(`Build first: node scripts/build-pos.mjs lab|product (${exe})`)

const certs = () => labCerts(join(ROOT, 'pki'), RUN)
const proxy = labTlsProxy

let app, browser, page, cdp
async function launch(exe, env) {
  cdp = await freeLabPort()
  app = spawn(exe, [], { env: { ...process.env, ...env, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'wv2'), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${cdp}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${cdp}/json/version`)).ok, 60000)
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${cdp}`), 30000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlySetup && window.runlyDiag), null, { timeout: 30000 })
}
async function kill() {
  await browser?.close().catch(() => {})
  try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
  await until(async () => { try { await fetch(`http://127.0.0.1:${cdp}/json/version`); return false } catch { return true } }, 20000)
  await sleep(600)
}
const ev = (fn, a) => page.evaluate(fn, a).catch((e) => ({ ok: false, e: `EVAL:${String(e).slice(0, 160)}` }))
const inv = (c, a) => ev(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [c, a])
const T = (a, x) => ev(([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
const cart = (a, x) => ev(([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
const timed = (a, x) => ev(async ([a, x]) => { const t0 = performance.now(); const v = await window.runlyTill.till(a, x).catch((e) => ({ ok: false, reason: String(e) })); return { ok: v?.ok !== false, v, ms: performance.now() - t0 } }, [a, x])
const why = (r) => r?.e ?? r?.v?.reason ?? r?.v?.error ?? String(JSON.stringify(r?.v)).slice(0, 160)
/** UX matrix: emulated window sizes and scale factors (CDP), light and dark; horizontal overflow fails, one
 * screenshot per size. Emulation, not Windows display scaling itself (that stays a manual pilot check). */
async function uxMatrix(name, selector) {
  const cdpSession = await page.context().newCDPSession(page)
  const bad = []
  for (const [w, h] of [[1024, 768], [1280, 720], [1366, 768], [1920, 1080]]) {
    for (const dpr of [1, 1.25, 1.5]) {
      for (const scheme of ['light', 'dark']) {
        // Windows scaling shrinks the CSS viewport: a 1366 px screen at 150 % is ~911 CSS px wide.
        await cdpSession.send('Emulation.setDeviceMetricsOverride', { width: Math.round(w / dpr), height: Math.round(h / dpr), deviceScaleFactor: dpr, mobile: false })
        await page.emulateMedia({ colorScheme: scheme }); await sleep(120)
        const o = await ev((sel) => { const el = document.querySelector(sel); return { doc: document.scrollingElement.scrollWidth - window.innerWidth, el: el ? el.scrollWidth - el.clientWidth : 0 } }, selector)
        if (o.doc > 1 || o.el > 1) bad.push(`${w}x${h}@${dpr}/${scheme}:${o.doc}/${o.el}`)
        if (dpr === 1.5 || (dpr === 1 && scheme === 'light')) await page.screenshot({ path: join(SHOTS, `f02f-${name}-${w}x${h}-${dpr}-${scheme}.png`) })
      }
    }
  }
  await cdpSession.send('Emulation.clearDeviceMetricsOverride'); await page.emulateMedia({ colorScheme: 'light' }); await cdpSession.detach()
  return bad
}
const creds = (apiUrl, companyId) => ({ input: { apiUrl, identifier: 'admin@example.test', password: 'lab-pass', ...(companyId ? { companyId } : {}) } })

let B, proxies = []
const productDataExisted = existsSync(PRODUCT_DATA)
const LAB_APP_DIR = join(process.env.LOCALAPPDATA ?? '', 'mx.runly.pos.lab')
const labAppDirExisted = existsSync(LAB_APP_DIR)
try {
  mkdirSync(ROOT, { recursive: true })
  writeFileSync(join(ROOT, '.runly-lab-owner'), JSON.stringify({ owner: 'apps/local-runtime/scripts/https-lab.mjs', run: RUN, pid: process.pid, createdAt: new Date().toISOString() }))
  mkdirSync(SHOTS, { recursive: true })
  const pki = certs()
  B = await startRealBackend({ products: 300 })
  const A = B.company.id
  const T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: A, outletId: B.outletA, name: 'Caja 1' } })
  const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
  const admin = async (method, path, body) => { const r = await fetch(B.apiUrl + path, { method, headers: auth, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) } }
  const series = await admin('POST', '/pos/commercial/series', { outletId: B.outletA, terminalId: T1, code: 'LAB-H01', issuer: 'DEVICE' })
  await B.db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const [good, self, wrong] = await Promise.all([proxy(B.apiUrl, pki.good), proxy(B.apiUrl, pki.self), proxy(B.apiUrl, pki.wrong)])
  // An instance without the offline POS migrations, as the compatibility guard answers it (valid certificate).
  const outdated = (_req, res) => { res.writeHead(503, { 'content-type': 'application/json' }); res.end(JSON.stringify({ code: 'SCHEMA_INCOMPATIBLE', missing: ['20270203000000_pos_offline_refunds'] })) }
  proxies = [good, self, wrong]
  const GOOD = `https://localhost:${good.port}`
  step('H0. per-run lab CA, localhost certificate, self-signed and wrong-name certificates; TLS proxies; device series', series.status === 200)

  // ---- Release-lab build ----
  const labEnv = { RUNLY_LR_DATA_DIR: join(ROOT, 't1'), RUNLY_LR_LAB_CA_PEM: pki.ca }
  await launch(LAB_EXE, labEnv)
  const info = await inv('app_info')
  step('H1. release-lab build identifies itself (Runly POS LAB, mx.runly.pos.lab, build release-lab, appId runly.pos)', info.v?.build === 'release-lab' && info.v?.identifier === 'mx.runly.pos.lab' && info.v?.appId === 'runly.pos', JSON.stringify(info.v ?? info.e))
  const plain = await inv('identity_provision_options', creds(B.apiUrl))
  const selfR = await inv('identity_provision_options', creds(`https://localhost:${self.port}`))
  const wrongR = await inv('identity_provision_options', creds(`https://localhost:${wrong.port}`))
  step('H2. http:// is refused before any request (HTTPS_REQUIRED)', !plain.ok && plain.e === 'HTTPS_REQUIRED', why(plain))
  step('H3. a self-signed certificate is refused (TLS_CERTIFICATE_REJECTED), credentials are never sent', !selfR.ok && selfR.e === 'TLS_CERTIFICATE_REJECTED', why(selfR))
  step('H4. a lab-CA certificate for another host name is refused (TLS_CERTIFICATE_REJECTED)', !wrongR.ok && wrongR.e === 'TLS_CERTIFICATE_REJECTED', why(wrongR))
  const setupShown = await ev(() => !document.getElementById('setup').hidden && document.getElementById('pos').hidden)
  step('H5. an unprovisioned Runly POS opens on the provisioning wizard, not on the sales screen', setupShown === true)
  const uxSetup = await uxMatrix('setup', '#setup')
  step('H5b. wizard: no horizontal overflow at 1024x768..1920x1080, scale 100/125/150 %, light and dark (24 combinations)', uxSetup.length === 0, uxSetup.join(' '))

  // ---- Provisioning through the real wizard (DOM), over HTTPS ----
  const box = page.locator('#setupBody')
  // Inputs: instance address, Edge fingerprint (F03-A, left empty: a plain instance), administrator, password.
  await box.locator('input').nth(0).fill(GOOD)
  await box.locator('input').nth(2).fill('admin@example.test')
  await box.locator('input').nth(3).fill('lab-pass')
  await box.getByRole('button', { name: 'Conectar' }).click()
  const terminalStep = await until(async () => (await box.getByText('Serie de folios del dispositivo: LAB-H01').count()) > 0, 20000)
  step('H6. wizard over HTTPS: single company skipped, outlet and terminal listed with its device series', !!terminalStep, await page.locator('#setupMsg').textContent())
  await page.screenshot({ path: join(SHOTS, 'f02f-setup-terminal.png') })
  await box.getByRole('button', { name: 'Continuar' }).click()
  await until(async () => (await box.locator('.setup-users li').count()) > 0, 10000)
  await ev(([pins]) => {
    for (const li of document.querySelectorAll('#setupBody .setup-users li')) {
      const name = li.querySelector('label span').textContent.split(' · ')[0]
      const pin = pins[name]; if (!pin) continue
      const [cb] = li.querySelectorAll('input[type=checkbox]'); cb.click()
      const [a, b] = li.querySelectorAll('input[type=password]'); a.value = pin; b.value = pin
    }
  }, [{ Cajero: PIN.cashier, Supervisor: PIN.supervisor }])
  await page.screenshot({ path: join(SHOTS, 'f02f-setup-operators.png') })
  await box.getByRole('button', { name: 'Conectar esta caja' }).click()
  const ready = await until(async () => (await box.getByText('La caja está lista').count()) > 0, 60000)
  const checklist = await box.locator('.setup-check').textContent().catch(() => '')
  step('H7. provisioning + first download over HTTPS: catalog complete, folios reserved, quotas and receipt profile, caja lista', !!ready, `${checklist} ${await page.locator('#setupMsg').textContent()}`)
  await page.screenshot({ path: join(SHOTS, 'f02f-setup-ready.png') })
  await box.getByRole('button', { name: 'Ir a la caja' }).click()
  const onPos = await until(async () => ev(() => document.getElementById('setup').hidden && !document.getElementById('pos').hidden), 10000)
  const device = (await inv('identity_status')).v
  const dev = await B.db.offlineDevice.findUnique({ where: { id: device.deviceId } })
  step('H8. after "Ir a la caja" the sales screen shows; the device is ACTIVE on the instance with 2 operators', !!onPos && dev?.status === 'ACTIVE' && device.grant?.users?.length === 2, `${dev?.status} ${device.grant?.users?.length}`)

  // ---- Sale confirm latency, release-lab, local only (the instance unreachable, like F02-C) ----
  const lg = await inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier }); await ev(() => window.runly.refresh())
  const opened = await T('open', { opId: randomUUID(), opening: '500.00' })
  B.faults.offline = true
  const ms = []
  // Sellable simple products as the other labs pick them (the first ones are inactive or hidden at outlet A on purpose).
  const codes = (await B.db.catalogProduct.findMany({ where: { id: { in: B.ids.simple.slice(3, 43) } }, select: { sku: true } })).map((p) => p.sku)
  const sku = (i) => ({ code: codes[i % codes.length] })
  for (let i = 0; i < SALES; i++) {
    const cr = await cart('create')
    if (!cr.ok) { step(`H9. cart ${i} (login/open: ${JSON.stringify(lg)} ${why(opened)})`, false, why(cr)); break }
    const c = cr.v
    const ad = await cart('add', { cartId: c.cartId, ...sku(i), qty: 1 })
    if (!ad.ok || ad.v?.ok === false) { step(`H9. add ${i} (login ${JSON.stringify(lg?.v ?? lg?.e)}, open ${why(opened)})`, false, why(ad)); break }
    const g = (await cart('get', { cartId: c.cartId })).v
    if (!g) { step(`H9. cart ${i}`, false, 'GET'); break }
    const pr = await cart('prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })
    if (!pr.ok || !pr.v?.preparedHash) { step(`H9. prepare ${i}`, false, `${why(pr)} lines=${g.lines?.length}`); break }
    const p = pr.v
    const attemptId = randomUUID()
    await T('chargeBegin', { attemptId, cartId: p.cartId, hash: p.preparedHash })
    const r = await timed('charge', { attemptId, payments: [{ method: 'CASH', tendered: '2000.00' }] })
    if (r.ok) ms.push(r.ms); else { step(`H9. sale ${i}`, false, why(r)); break }
  }
  const perf = { n: ms.length, p50: pct(ms, 0.5), p95: pct(ms, 0.95), max: Math.round(Math.max(...ms) * 10) / 10 }
  step(`H9. ${SALES} cash sales confirmed offline in the release-lab build, p95 < 300 ms`, opened.ok && ms.length === SALES && perf.p95 < 300, JSON.stringify(perf))
  // The figure F02-C..F02-E2 reported: F8 to "Venta confirmada" through the real UI (same method as till-lab P1).
  const ui = []
  for (let i = 0; i < Math.min(SALES, 30); i++) {
    await ev(() => window.runlyPos.clear()); await page.focus('#scan'); await page.fill('#scan', ''); await page.keyboard.type(codes[i % codes.length], { delay: 0 }); await page.keyboard.press('Enter'); await sleep(80)
    const t = Date.now(); await page.keyboard.press('F8'); await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 })
    await page.click('#chargebox button:has-text("Exacto")'); await page.focus('#chargebox input.cash'); await page.keyboard.press('Enter')
    if (!(await until(async () => /Venta confirmada/.test(await page.locator('#chargebox').textContent()), 10000, 10))) break
    ui.push(Date.now() - t); await page.click('#chargebox button:has-text("Nueva venta")')
  }
  const uiPerf = { n: ui.length, p50: pct(ui, 0.5), p95: pct(ui, 0.95), max: Math.max(...ui) }
  step('H9b. F8 to "Venta confirmada" through the UI, release-lab, offline, p95 < 300 ms', ui.length === Math.min(SALES, 30) && uiPerf.p95 < 300, JSON.stringify(uiPerf))
  await page.screenshot({ path: join(SHOTS, 'f02f-sale-confirmed.png') })
  const uxPos = await uxMatrix('pos', '#pos')
  step('H9c. sales screen with an open till: no horizontal overflow at 1024x768..1920x1080, scale 100/125/150 %, light and dark (24 combinations)', uxPos.length === 0, uxPos.join(' '))
  B.faults.offline = false
  const s1 = await inv('sync_run', { baseUrl: GOOD, real: true })
  const s2 = await inv('sync_run', { baseUrl: GOOD, real: true })
  const orders = await B.db.posOrder.count({ where: { companyId: A } })
  const com = (await inv('commerce_status')).v?.status
  const held = await B.db.posCommerceInbox.findFirst({ where: { companyId: A, state: { not: 'APPLIED' } }, select: { state: true, reasonCode: true } })
  step('H10. sync over HTTPS consolidates every sale exactly once (orders = sales, nothing pending)', s1.ok && s2.ok && orders === SALES + ui.length && com?.salesPending === 0, `${orders}/${SALES + ui.length} ${JSON.stringify(com)} ${JSON.stringify(held)}`)
  // An instance that is not up to date answers 503 SCHEMA_INCOMPATIBLE: the terminal keeps the pending sale, says why
  // and pauses its commerce push (5 min) instead of hammering the instance.
  {
    const c = (await cart('create')).v
    await cart('add', { cartId: c.cartId, ...sku(0), qty: 1 })
    const g = (await cart('get', { cartId: c.cartId })).v
    const p = (await cart('prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })).v
    const attemptId = randomUUID()
    await T('chargeBegin', { attemptId, cartId: p.cartId, hash: p.preparedHash })
    await T('charge', { attemptId, payments: [{ method: 'CASH', tendered: '2000.00' }] })
  }
  // Same address (a linked register only talks to its own instance, D1): the instance itself is the one that fell behind.
  const upToDate = good.server.listeners('request'); good.server.removeAllListeners('request'); good.server.on('request', outdated)
  const incompatible = await inv('sync_run', { baseUrl: GOOD, real: true })
  good.server.removeAllListeners('request'); for (const l of upToDate) good.server.on('request', l)
  const kept = (await inv('commerce_status')).v?.status
  step('H10b. an outdated instance (503 SCHEMA_INCOMPATIBLE): the terminal keeps its pending sale and reports the reason', kept?.salesPending === 1 && JSON.stringify(incompatible).includes('SCHEMA_INCOMPATIBLE'), `${kept?.salesPending} ${JSON.stringify(incompatible).slice(0, 240)}`)
  const renew = await inv('identity_renew', { apiUrl: GOOD, identifier: 'admin@example.test', password: 'lab-pass' })
  step('H11. grant renewal over HTTPS', renew.ok && renew.v?.ok !== false, why(renew))
  const report = await ev(() => window.runlyDiag.build().then((r) => JSON.stringify(r)))
  const leaks = [PIN.cashier, PIN.supervisor, 'lab-pass', 'lab-token', 'Cajero', 'Supervisor', device.deviceId, A, B.users.cashier].filter((s) => typeof report === 'string' && report.includes(s))
  step('H12. diagnostics report: release-lab identity, storage and commerce state, no PIN/password/token/names/full ids', typeof report === 'string' && report.includes('"build":"release-lab"') && leaks.length === 0, leaks.join(','))
  writeFileSync(join(SHOTS, 'f02f-diagnostics-sample.json'), report)
  const rv = await admin('POST', `/offline-devices/${device.deviceId}/revoke`, { reason: 'Prueba de revocacion', kind: 'ADMINISTRATIVE' })
  await inv('sync_run', { baseUrl: GOOD, real: true })
  const after = (await inv('identity_status')).v
  step('H13. revocation reaches the terminal over HTTPS (revoked state, data kept)', rv.status === 200 && after.revoked === true && after.storage?.ok === true, `${rv.status} ${after.revoked}`)
  // Storage at rest (store, WAL, backups, exported packages, everything in the data dir): secrets must never appear.
  const backup = await inv('storage_backup')
  await kill()
  const files = []; const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(join(d, e.name)) : files.push(join(d, e.name)) }; walk(join(ROOT, 't1'))
  const enc = (t) => [Buffer.from(t, 'utf8'), Buffer.from(t, 'utf16le')]
  const secrets = { pinCashier: PIN.cashier, pinSupervisor: PIN.supervisor, adminPassword: 'lab-pass', sessionToken: 'lab-token' }
  const metadata = { operatorName: 'Cajero', productName: 'Ñandú', folioSeries: 'LAB-H01' }
  const scan = (m) => Object.fromEntries(Object.entries(m).map(([k, t]) => [k, files.filter((p) => { const b = readFileSync(p); return enc(t).some((x) => b.includes(x)) }).map((p) => p.slice(ROOT.length + 4))]))
  // Six digits also turn up by chance inside a timestamp or an id: such a run has more digits right beside it. A stored PIN does not.
  const loose = (p, t) => new RegExp(`(?<![0-9a-f])${t}(?![0-9a-f])`).test(readFileSync(p).toString('latin1').replace(/\0/g, ''))
  const sec = scan(secrets), inf = scan(metadata)
  for (const [k, t] of [['pinCashier', PIN.cashier], ['pinSupervisor', PIN.supervisor]]) sec[k] = sec[k].filter((rel) => { const p = join(ROOT, 't1', rel); if (loose(p, t)) return true; const s = readFileSync(p).toString('latin1'), i = s.indexOf(t); console.log(`INFO H13b. ${k} digits inside a longer number in ${rel}: ${JSON.stringify(s.slice(Math.max(0, i - 24), i + 24))}`); return false })
  step('H13b. no PIN, password or session token in any file of the data dir (store, WAL, backups, packages)', backup.ok && files.length > 0 && Object.values(sec).every((x) => x.length === 0), JSON.stringify(sec))
  console.log(`INFO H13b. ${files.length} files scanned; plaintext presence (catalog/identity metadata, by design or to review): ${JSON.stringify(inf)}`)

  // ---- Product build: the lab variables must change nothing ----
  if (productDataExisted) step('H14. product build negative control skipped: %LOCALAPPDATA%\\mx.runly.pos already exists and is not this run\'s', false, 'PARTIAL')
  else {
    await launch(PRODUCT_EXE, labEnv)
    const pinfo = (await inv('app_info')).v
    const pref = await inv('identity_provision_options', creds(GOOD))
    const ui = await ev(() => ({ devmain: !!document.getElementById('devmain'), prep: !!document.getElementById('prep'), title: document.title, setup: !document.getElementById('setup').hidden }))
    const st = (await inv('identity_status')).v
    step('H14. product build: release, mx.runly.pos, lab CA ignored (TLS_CERTIFICATE_REJECTED on the lab certificate), no dev section or lab banner, opens on the wizard', pinfo?.build === 'release' && pinfo?.identifier === 'mx.runly.pos' && pref.e === 'TLS_CERTIFICATE_REJECTED' && !ui.devmain && !ui.prep && ui.title === 'Runly POS' && ui.setup, `${pinfo?.build} ${pref.e} ${JSON.stringify(ui)}`)
    step('H15. product build ignores RUNLY_LR_DATA_DIR (its store lives under %LOCALAPPDATA%\\mx.runly.pos, the lab store is untouched)', existsSync(PRODUCT_DATA) && st?.provisioned === false && !existsSync(join(ROOT, 't1', 'product-wrote-here')))
    await page.screenshot({ path: join(SHOTS, 'f02f-product-first-start.png') })
    await kill()
  }
} catch (err) {
  step('lab aborted', false, err?.stack ?? err)
} finally {
  await browser?.close().catch(() => {})
  try { if (app?.pid) execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
  for (const p of proxies) p.server.close()
  await B?.stop()
  await sleep(800)
  // Own resources only: the marked run directory, and the product data directory only if this run created it.
  if (existsSync(join(ROOT, '.runly-lab-owner')) && !process.env.LAB_KEEP) rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 })
  if (!productDataExisted && existsSync(PRODUCT_DATA)) rmSync(PRODUCT_DATA, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 })
  // Tauri creates the identifier folder on start even with the lab data dir elsewhere: remove it only if this run created it and it is empty.
  if (!labAppDirExisted && existsSync(LAB_APP_DIR) && readdirSync(LAB_APP_DIR).length === 0) rmSync(LAB_APP_DIR, { recursive: true })
  console.log(failed ? 'RESULT: FAIL' : 'RESULT: PASS')
  process.exit(failed ? 1 : 0)
}
