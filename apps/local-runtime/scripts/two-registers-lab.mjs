// Two registers of one outlet selling at the same time, each in its own data folder, on the real Windows debug binary
// against the REAL routers over a disposable PostgreSQL: folios never cross and each sale reaches the instance once.
// EVIDENCE KIND: CONTROLLED.   node apps/local-runtime/scripts/two-registers-lab.mjs
import { spawn, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'
import { claimLabRoot, releaseLabRoot } from './lab-owner.mjs'
import { preflightOrExit } from './lab-preflight.mjs'
import { exited } from './lab-window.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'

const EXE = resolve('apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(EXE, { kind: 'debug' })
const OWNER = 'apps/local-runtime/scripts/two-registers-lab.mjs'
const ROOT = join(tmpdir(), `runly-two-${process.pid}`)
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 700)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 15000, every = 50) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }

async function register(name) {
  const CDP = await freeLabPort()
  let app, browser, page
async function launch() {
  app = spawn(EXE, [], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, name, 'wv2'), RUNLY_LR_DATA_DIR: join(ROOT, name, 'data'), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok, 60000)
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`), 30000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost') && !p.url().includes('customer.html')), 30000)
  page.setDefaultTimeout(20000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyPos && window.runlyTill), null, { timeout: 30000 })
}
async function kill() {
  await browser?.close().catch(() => {})
  if (app && !exited(app.pid)) { try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ } }
  await sleep(600)
}
const wrap = (fn) => (...a) => page.evaluate(fn, a).catch((e) => ({ ok: false, e: `EVAL:${String(e).slice(0, 120)}` }))
const inv = wrap(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const cart = wrap(([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const T = wrap(([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const why = (r) => r?.e ?? r?.v?.reason ?? (r?.ok ? 'ok' : JSON.stringify(r).slice(0, 80))
async function sell(code) {
  const c = (await cart('create')).v
  const add = await cart('add', { cartId: c?.cartId, code, qty: 1 }); if (!add.ok) return add
  const g = (await cart('get', { cartId: c.cartId })).v
  const p = (await cart('prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })).v
  const attemptId = randomUUID()
  const b = await T('chargeBegin', { attemptId, cartId: p.cartId, hash: p.preparedHash }); if (!b.ok) return b
  return T('charge', { attemptId, payments: [{ method: 'CASH', tendered: '1000.00' }] })
}
const folioOf = (r) => r?.v?.sale?.folio ?? r?.v?.folio
const status = async () => (await inv('commerce_status')).v?.status ?? {}
  await launch()
  return { inv, T, sell, status, kill, folioOf, refresh: () => page.evaluate(() => window.runly.refresh()) }
}

claimLabRoot(ROOT, { owner: OWNER, purpose: 'two registers of one outlet' })
const B = await startRealBackend({ products: 8 })
const regs = []
try {
  const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }, co = B.company.id, PIN = '482913'
  await B.db.posPaymentMethod.create({ data: { companyId: co, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const sku = (await B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[3] } })).sku
  for (const [name, code, user] of [['Caja PC', 'LAB-PC', B.users.supervisor], ['Caja Barra', 'LAB-BARRA', B.users.supervisor]]) {
    const terminal = await B.uuid()
    await B.db.posTerminal.create({ data: { id: terminal, companyId: co, outletId: B.outletA, name } })
    await fetch(B.apiUrl + '/pos/commercial/series', { method: 'POST', headers: auth, body: JSON.stringify({ outletId: B.outletA, terminalId: terminal, code, issuer: 'DEVICE' }) })
    const r = await register(code); regs.push(r)
    r.prov = await r.inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: co, label: name, validity: '30d', branchId: B.outletA, terminalId: terminal, operators: [{ userId: user, pin: PIN }] } })
    await r.inv('sync_run', { baseUrl: B.apiUrl, real: true }); await r.inv('identity_login', { userId: user, pin: PIN }); await r.refresh(); await sleep(300)
    r.open = await r.T('open', { opId: randomUUID(), opening: '100.00' })
  }
  step('T1. two registers of one outlet are linked at the same time, each with its own device', regs.every((r) => r.prov.ok && r.open.ok) && regs[0].prov.v.deviceId !== regs[1].prov.v.deviceId)
  const sales = await Promise.all(regs.map(async (r) => { const out = []; for (let i = 0; i < 3; i++) out.push(r.folioOf(await r.sell(sku))); return out }))
  const all = sales.flat()
  step('T2. selling at the same time, every folio is unique and belongs to its own register', all.every(Boolean) && new Set(all).size === 6 && sales[0].every((f) => f.startsWith('LAB-PC-')) && sales[1].every((f) => f.startsWith('LAB-BARRA-')), all.join(' '))
  await Promise.all(regs.map((r) => r.inv('sync_run', { baseUrl: B.apiUrl, real: true }))); await Promise.all(regs.map((r) => r.inv('sync_run', { baseUrl: B.apiUrl, real: true })))
  const st = await Promise.all(regs.map((r) => r.status())), orders = await B.db.posOrder.count({ where: { companyId: co } })
  step('T3. both sent everything together: six sales on the instance, once each, nothing to review', orders === 6 && st.every((s) => s.pending === 0 && s.reconcile === 0), `orders=${orders} ${JSON.stringify(st.map((s) => [s.pending, s.reconcile]))}`)
} catch (e) { failed = true; console.error('LAB ERROR', e) } finally {
  for (const r of regs) await r.kill().catch(() => {})
  await B.stop().catch(() => {})
  releaseLabRoot(ROOT, { owner: OWNER })
}
console.log(failed ? 'TWO REGISTERS LAB FAILED' : 'TWO REGISTERS LAB OK')
process.exit(failed ? 1 : 0)
