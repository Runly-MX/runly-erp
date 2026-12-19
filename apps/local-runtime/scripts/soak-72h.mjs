// F08 prolonged offline lab, REAL TIME ONLY. One command runs the whole thing in one long-lived process (keep the PC awake):
//   node apps/local-runtime/scripts/soak-72h.mjs start          72 h by default (SOAK_HOURS to shorten: any value < 72 is reported as NOT 72 h)
//   node apps/local-runtime/scripts/soak-72h.mjs status [dir]   latest state, counters and verdict so far
//   node apps/local-runtime/scripts/soak-72h.mjs stop [dir]     asks the running lab to finish now; evidence is kept
//   node apps/local-runtime/scripts/soak-72h.mjs report [dir]   resource trend report from the recorded samples
// It provisions a lab register against a disposable instance, keeps the instance unreachable for the whole span, sells every
// SOAK_TICK_MIN minutes, restarts the register every SOAK_RESTART_H hours (graceful and forced alternately), samples process
// memory/handles/store size every minute, and at the end restores the connection, syncs and compares what the register sold with what
// the instance holds (count, no duplicated folio, no pending). Time is never simulated. Evidence: .artifacts/soak-72h-<id>/.
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { labCerts, labTlsProxy } from './lab-tls.mjs'
import { RELEASE_LAB_EXE, requireReleaseLab, freeLabPort } from './lab-release.mjs'

const [cmd = 'start', arg] = process.argv.slice(2)
const ART = resolve('.artifacts')
const latest = () => readdirSync(ART).filter((d) => d.startsWith('soak-72h-')).map((d) => join(ART, d)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
const read = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return d } }

if (cmd === 'status' || cmd === 'stop' || cmd === 'report') {
  const dir = arg ? resolve(arg) : latest()
  if (!dir) { console.log('no soak run found under .artifacts'); process.exit(1) }
  if (cmd === 'stop') { writeFileSync(join(dir, 'STOP'), new Date().toISOString()); console.log(`stop requested for ${dir}; the lab finishes its current step, reconnects and verifies`) }
  else if (cmd === 'status') { const st = read(join(dir, 'state.json'), {}); console.log(JSON.stringify({ dir, ...st, verdict: read(join(dir, 'verdict.json'), null) }, null, 1)) }
  else { const r = spawnSync(process.execPath, [join(import.meta.dirname, 'soak-monitor.mjs'), 'report', join(dir, 'samples.jsonl')], { stdio: 'inherit' }); process.exit(r.status ?? 1) }
  process.exit(0)
}

const HOURS = Number(process.env.SOAK_HOURS ?? 72), TICK = Number(process.env.SOAK_TICK_MIN ?? 10) * 60000, RESTART = Number(process.env.SOAK_RESTART_H ?? 6) * 3600000
// UTC run stamp for a folder name, not a local date
// eslint-disable-next-line no-restricted-syntax
const ID = `${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}-${randomUUID().slice(0, 6)}`
const DIR = join(ART, `soak-72h-${ID}`), DATA = join(DIR, 'data'); mkdirSync(DATA, { recursive: true })
writeFileSync(join(DIR, '.runly-lab-owner'), JSON.stringify({ owner: 'apps/local-runtime/scripts/soak-72h.mjs', pid: process.pid, createdAt: new Date().toISOString() }))
const PIN = { cashier: '735204', supervisor: '482913' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (o) => appendFileSync(join(DIR, 'events.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...o }) + '\n')
const state = { id: ID, startedAt: new Date().toISOString(), targetHours: HOURS, sales: 0, saleFailures: 0, restarts: { graceful: 0, forced: 0 }, phase: 'starting' }
const save = () => writeFileSync(join(DIR, 'state.json'), JSON.stringify({ ...state, elapsedHours: Number(((Date.now() - Date.parse(state.startedAt)) / 3600000).toFixed(3)) }, null, 1))
if (!requireReleaseLab) throw new Error('lab release helper missing')
requireReleaseLab()

let app, browser, page, cdp, B, GOOD, CA
const until = async (fn, ms = 30000, every = 300) => { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
async function launch() {
  cdp = await freeLabPort()
  app = spawn(RELEASE_LAB_EXE, [], { env: { ...process.env, RUNLY_LR_DATA_DIR: DATA, WEBVIEW2_USER_DATA_FOLDER: join(DATA, 'wv2'), RUNLY_LR_FAULT: '', RUNLY_LR_LAB_CA_PEM: CA, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${cdp}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${cdp}/json/version`)).ok, 60000)
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${cdp}`), 30000)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyTill && window.runlyPos), null, { timeout: 30000 })
}
async function stopApp(forced) {
  await browser?.close().catch(() => {}); browser = null
  if (forced) spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' })
  else { spawnSync('taskkill', ['/PID', String(app.pid)], { stdio: 'ignore' }); if (!(await until(async () => !spawnSync('tasklist', ['/FI', `PID eq ${app.pid}`, '/NH'], { encoding: 'utf8' }).stdout.includes(String(app.pid)), 15000))) { spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }); state.restarts.forced++; return 'forced-fallback' } }
  await sleep(1500)
  return forced ? 'forced' : 'graceful'
}
const ev = (fn, a) => page.evaluate(fn, a).catch((e) => ({ ok: false, e: `EVAL:${String(e).slice(0, 160)}` }))
const inv = (c, a) => ev(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [c, a])
const T = (a, x) => ev(([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
const cart = (a, x) => ev(([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
async function sell(code) {
  const c = (await cart('create')).v
  const a = await cart('add', { cartId: c.cartId, code, qty: 1 }); if (!a.ok || a.v?.ok === false) return a
  const g = (await cart('get', { cartId: c.cartId })).v
  const p = (await cart('prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })).v
  const attemptId = randomUUID()
  await T('chargeBegin', { attemptId, cartId: p.cartId, hash: p.preparedHash })
  return T('charge', { attemptId, payments: [{ method: 'CASH', tendered: '5000.00' }] })
}
const login = async () => { const r = await inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier }); await ev(() => window.runly.refresh()); return r }
const pending = async () => (await inv('commerce_status')).v?.status?.salesPending

function sample() {
  const ps = `Get-Process -Name runly_local_runtime,msedgewebview2 -ErrorAction SilentlyContinue | ForEach-Object { '{0},{1},{2}' -f $_.Id, $_.WorkingSet64, $_.HandleCount }`
  const out = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).stdout.trim()
  const rows = out ? out.split(/\r?\n/).map((l) => l.split(',').map(Number)) : []
  const sz = (f) => (existsSync(f) ? statSync(f).size : 0), store = join(DATA, 'local-identity', 'store.db')
  appendFileSync(join(DIR, 'samples.jsonl'), JSON.stringify({ at: new Date().toISOString(), running: rows.length, rssMb: Math.round(rows.reduce((s, x) => s + x[1], 0) / 1048576), handles: rows.reduce((s, x) => s + x[2], 0), storeBytes: sz(store), walBytes: sz(`${store}-wal`) }) + '\n')
}

try {
  B = await startRealBackend({ products: 200 })
  const pki = labCerts(join(DIR, 'pki'), ID); CA = pki.ca
  const proxy = await labTlsProxy(B.apiUrl, pki.good); GOOD = `https://localhost:${proxy.port}`
  const A = B.company.id, T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: A, outletId: B.outletA, name: 'Caja soak' } })
  await B.db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  await fetch(`${B.apiUrl}/pos/commercial/series`, { method: 'POST', headers: { authorization: 'Bearer lab-token', 'content-type': 'application/json' }, body: JSON.stringify({ outletId: B.outletA, terminalId: T1, code: 'SOAK-01', issuer: 'DEVICE' }) })
  const codes = (await B.db.catalogProduct.findMany({ where: { id: { in: B.ids.simple.slice(0, 40) } }, select: { sku: true } })).map((p) => p.sku)
  await launch()
  const prov = await inv('identity_provision', { input: { apiUrl: GOOD, identifier: 'admin@example.test', password: 'lab-pass', companyId: A, label: 'Caja soak', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
  const first = await inv('sync_run', { baseUrl: GOOD, real: true })
  await login(); const opened = await T('open', { opId: randomUUID(), opening: '500.00' })
  if (!prov.ok || !first.ok || !opened.ok) throw new Error(`setup failed: ${JSON.stringify({ prov, first, opened }).slice(0, 300)}`)
  B.faults.offline = true // the instance stays unreachable for the whole span
  state.phase = 'offline'; state.offlineSince = new Date().toISOString(); log({ ev: 'offline-start' }); save()
  const end = Date.now() + HOURS * 3600000
  let nextRestart = Date.now() + RESTART, nextSample = 0, nextTick = Date.now(), i = 0
  while (Date.now() < end && !existsSync(join(DIR, 'STOP'))) {
    if (Date.now() >= nextSample) { sample(); nextSample = Date.now() + 60000; save() }
    if (Date.now() >= nextRestart) {
      const how = await stopApp(state.restarts.graceful > state.restarts.forced)
      if (how === 'graceful') state.restarts.graceful++; else if (how === 'forced') state.restarts.forced++
      await launch(); const l = await login(); log({ ev: 'restart', how, loginOk: l.ok, pending: await pending() }); nextRestart = Date.now() + RESTART
    }
    if (Date.now() >= nextTick) {
      let r = await sell(codes[i++ % codes.length])
      for (let k = 0; k < 5 && /ITEM_INACTIVE/.test(String(r.e ?? JSON.stringify(r.v ?? ''))); k++) r = await sell(codes[i++ % codes.length]) // skip seeded inactive products
      if (r.ok) state.sales++; else { state.saleFailures++; log({ ev: 'sale-failed', why: String(r.e ?? JSON.stringify(r.v)).slice(0, 200) }) }
      nextTick = Date.now() + TICK
    }
    await sleep(5000)
  }
  state.phase = 'reconnecting'; save(); sample()
  const pendingBefore = await pending(); B.faults.offline = false
  let sync = null; for (let k = 0; k < 5 && !sync?.ok; k++) { sync = await inv('sync_run', { baseUrl: GOOD, real: true }); await sleep(2000) }
  const orders = await B.db.posOrder.count({ where: { companyId: A } }), after = await pending()
  const folios = (await B.db.$queryRaw`SELECT folio_text AS f FROM pos_receipt WHERE company_id = ${A}::uuid AND folio_text IS NOT NULL`).map((r) => r.f)
  const realHours = (Date.now() - Date.parse(state.offlineSince)) / 3600000
  const verdict = { realHoursOffline: Number(realHours.toFixed(2)), reached72h: realHours >= 72, sales: state.sales, saleFailures: state.saleFailures, pendingBeforeReconnect: pendingBefore, ordersInInstance: orders, pendingAfter: after, duplicatedFolios: folios.length - new Set(folios).size, restarts: state.restarts, consolidatedExactly: orders === state.sales && after === 0, stoppedEarly: existsSync(join(DIR, 'STOP')) }
  verdict.pass = verdict.consolidatedExactly && verdict.duplicatedFolios === 0 && state.saleFailures === 0
  writeFileSync(join(DIR, 'verdict.json'), JSON.stringify(verdict, null, 1)); state.phase = 'done'; save(); log({ ev: 'verdict', ...verdict })
  console.log(JSON.stringify(verdict, null, 1)); console.log(verdict.reached72h ? 'SOAK 72h: ' + (verdict.pass ? 'PASS' : 'FAIL') : `SOAK: only ${verdict.realHoursOffline} h offline, NOT a 72 h result (${verdict.pass ? 'logic ok' : 'logic FAIL'})`)
  process.exitCode = verdict.pass ? 0 : 1
} catch (e) { state.phase = 'error'; state.error = String(e?.stack ?? e).slice(0, 600); save(); console.log('SOAK ERROR', state.error); process.exitCode = 2 }
finally { await stopApp(true).catch(() => {}); await B?.stop?.().catch(() => {}); process.exit(process.exitCode ?? 0) }
