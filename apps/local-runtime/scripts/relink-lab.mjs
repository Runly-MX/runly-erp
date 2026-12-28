// Relink lab: the same register is revoked and linked again to the SAME terminal (what a shop does when an authorization
// expired or a PIN was wrong), on the real Windows debug binary against the REAL offline-device and commercial routers over
// a disposable PostgreSQL. EVIDENCE KIND: CONTROLLED. No printer, no physical device, own data folder.
//   node apps/local-runtime/scripts/relink-lab.mjs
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
const OWNER = 'apps/local-runtime/scripts/relink-lab.mjs'
const ROOT = join(tmpdir(), `runly-relink-${process.pid}`)
const CDP = await freeLabPort()
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 700)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 15000, every = 50) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }

let app, browser, page
async function launch() {
  app = spawn(EXE, [], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'wv2'), RUNLY_LR_DATA_DIR: join(ROOT, 'data'), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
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

claimLabRoot(ROOT, { owner: OWNER, purpose: 'same-terminal relink lab' })
const B = await startRealBackend({ products: 8 })
try {
  const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
  const co = B.company.id, terminal = await B.uuid()
  await B.db.posTerminal.create({ data: { id: terminal, companyId: co, outletId: B.outletA, name: 'Caja PC' } })
  await fetch(B.apiUrl + '/pos/commercial/series', { method: 'POST', headers: auth, body: JSON.stringify({ outletId: B.outletA, terminalId: terminal, code: 'LAB-PC', issuer: 'DEVICE' }) })
  await B.db.posPaymentMethod.create({ data: { companyId: co, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const sku = (await B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[3] } })).sku
  const PIN = '482913'
  const provision = (pin = PIN) => inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: co, label: 'Caja PC', validity: '30d', branchId: B.outletA, terminalId: terminal, operators: [{ userId: B.users.supervisor, pin }] } })
  const sync = () => inv('sync_run', { baseUrl: B.apiUrl, real: true })
  const revoke = async (id) => (await fetch(`${B.apiUrl}/offline-devices/${id}/revoke`, { method: 'POST', headers: auth, body: JSON.stringify({ reason: 'Volver a vincular', kind: 'ADMINISTRATIVE' }) })).status
  const login = async () => { const r = await inv('identity_login', { userId: B.users.supervisor, pin: PIN }); await page.evaluate(() => window.runly.refresh()); await sleep(300); return r }
  const devices = () => B.db.offlineDevice.count({ where: { companyId: co } })
  const orders = () => B.db.posOrder.count({ where: { companyId: co } })
  const closeTill = async () => {
    const cur = (await T('current')).v, counted = cur?.expected ?? cur?.session?.expected ?? cur?.summary?.expected ?? '100.00'
    let n = await T('count', { counted })
    const diff = n.v?.difference ?? n.v?.count?.difference
    if (n.ok && diff && Number(diff) !== 0) n = await T('count', { counted: (Number(counted) - Number(diff)).toFixed(2) })
    return n.ok ? T('close', { opId: randomUUID(), reason: 'Cierre de laboratorio' }) : n
  }

  await launch()
  const bad = await provision('1234')
  step('R1. a PIN that breaks the rule is refused before linking: nothing is created on the instance', !bad.ok && /PIN_FORMAT/.test(bad.e ?? '') && (await devices()) === 0, `${why(bad)} devices=${await devices()}`)
  if (bad.ok) { await sync(); await revoke(bad.v.deviceId); await sync() }

  const p1 = await provision(); await sync(); await login()
  const o1 = await T('open', { opId: randomUUID(), opening: '100.00' })
  const s1 = await sell(sku); await sync()
  const a1 = await status()
  step('R2. first link: the sale reaches the instance', p1.ok && o1.ok && s1.ok && a1.pending === 0 && a1.reconcile === 0 && (await orders()) === 1, `prov=${why(p1)} open=${why(o1)} sale=${why(s1)} ${folioOf(s1)} ${JSON.stringify(a1)}`)

  const cl = await closeTill(); await sync()
  const rv = await revoke(p1.v?.deviceId); await sync()
  const p2 = await provision(); const y2 = await sync(); await login()
  const o2 = await T('open', { opId: randomUUID(), opening: '100.00' })
  const s2 = await sell(sku); await sync()
  const a2 = await status()
  step('R3. revoked and linked again to the same terminal: a new folio range is granted to the new device and its sale is consolidated, not sent to reconciliation',
    rv === 200 && p2.ok && p2.v?.deviceId !== p1.v?.deviceId && o2.ok && s2.ok && a2.reconcile === 0 && a2.pending === 0 && (await orders()) === 2,
    `revoke=${rv} prov=${why(p2)} folio=${JSON.stringify(y2.v?.summary?.commercial?.folio ?? null)} open=${why(o2)} sale=${why(s2)} ${folioOf(s1)} -> ${folioOf(s2)} orders=${await orders()} ${JSON.stringify(a2)} close=${why(cl)} ${JSON.stringify((await B.db.posCommerceInbox.findMany({ where: { companyId: co } })).filter((r) => r.state !== 'APPLIED').map((r) => [r.opType, r.state, r.reasonCode]))}`)

  B.faults.offline = true
  const s3 = await sell(sku)
  B.faults.offline = false
  await revoke(p2.v?.deviceId); await sync()
  const before = await status(), n = await devices()
  const p3 = await provision()
  const after = await status()
  step('R4. revoked with an unsent sale: linking again is refused until that sale is recovered; nothing is deleted and no device is created',
    s3.ok && !p3.ok && /RECOVER_PENDING_FIRST/.test(p3.e ?? '') && (await devices()) === n && before.pending > 0 && after.pending === before.pending, `sale=${why(s3)} prov=${why(p3)} before=${JSON.stringify(before)} after=${JSON.stringify(after)}`)

  const auth5 = await (await fetch(`${B.apiUrl}/pos/commercial/sync/recoveries`, { method: 'POST', headers: auth, body: JSON.stringify({ deviceId: p2.v?.deviceId, reason: 'Recuperar ventas antes de vincular' }) })).json()
  const rec = await inv('commerce_recovery', { token: auth5.data?.token ?? '', mode: 'network', baseUrl: null })
  const p5 = await provision(); await sync(); await login()
  await T('open', { opId: randomUUID(), opening: '100.00' }) // the till of the previous link may still be open: selling decides
  const s5 = await sell(sku); await sync()
  const a5 = await status()
  step('R5. once the pending sale is recovered the register links again and sells: it is not blocked forever', rec.ok && p5.ok && s5.ok && a5.pending === 0, `recovery=${why(rec)} ${JSON.stringify(rec.v?.summary ?? null)} prov=${why(p5)} sale=${why(s5)} ${folioOf(s5)} ${JSON.stringify(a5)}`)

  const e1 = await inv('identity_enroll', { identifier: 'admin@example.test', password: 'wrong', userId: B.users.supervisor, pin: '593824' })
  const e2 = await inv('identity_enroll', { identifier: 'admin@example.test', password: 'lab-pass', userId: B.users.supervisor, pin: '593824' })
  await inv('identity_logout')
  const oldPin = await inv('identity_login', { userId: B.users.supervisor, pin: PIN }), newPin = await inv('identity_login', { userId: B.users.supervisor, pin: '593824' })
  step('R6. an administrator replaces a PIN without linking again; a wrong password changes nothing', !e1.ok && /LOGIN_FAILED/.test(e1.e ?? '') && e2.ok && !oldPin.ok && newPin.ok, `${why(e1)} ${why(e2)} old=${why(oldPin)} new=${why(newPin)}`)

  const oldExp = (await inv('identity_status')).v?.grant?.exp
  const rn = await inv('identity_renew', { apiUrl: '', identifier: 'admin@example.test', password: 'lab-pass' })
  const newExp = (await inv('identity_status')).v?.grant?.exp
  step('R7. renewing the authorization extends it without linking again', rn.ok && newExp >= oldExp, `${why(rn)} ${oldExp} -> ${newExp}`)
} catch (e) { failed = true; console.error('LAB ERROR', e) } finally {
  await kill().catch(() => {})
  await B.stop().catch(() => {})
  releaseLabRoot(ROOT, { owner: OWNER })
}
console.log(failed ? 'RELINK LAB FAILED' : 'RELINK LAB OK')
process.exit(failed ? 1 : 0)
