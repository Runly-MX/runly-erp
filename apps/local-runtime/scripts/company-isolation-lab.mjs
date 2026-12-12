// F05-B CP0: two synthetic companies on ONE Runly POS installation (same data folder, same device key history), on the
// real Windows debug binary against the REAL offline-device and commercial routers over a disposable PostgreSQL.
// The authorized move between companies is: deliver pending work, the administrator revokes the device, the register
// learns it, then it is provisioned for the other company. A move while the previous company still has undelivered work
// is refused (COMPANY_CHANGE_PENDING_WORK) and deletes nothing.
// EVIDENCE KIND: CONTROLLED. Printer = loopback TCP receiver of this lab (writes time out: UNKNOWN on purpose). No Windows
// printer, no OneNote, no physical device.
//   node apps/local-runtime/scripts/company-isolation-lab.mjs
import { spawn, execFileSync } from 'node:child_process'
import { cpSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import net from 'node:net'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'
import { claimLabRoot, releaseLabRoot } from './lab-owner.mjs'
import { preflightOrExit } from './lab-preflight.mjs'
import { exited } from './lab-window.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'

const EXE = resolve('apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(EXE, { kind: 'debug' })
const OWNER = 'apps/local-runtime/scripts/company-isolation-lab.mjs'
const ROOT = join(tmpdir(), `runly-f05b-companies-${process.pid}`), DATA = join(ROOT, 'data')
const CDP = await freeLabPort()
const RX_PORT = 9107
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 360)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 15000, every = 50) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const onenote = () => { try { return (execFileSync('tasklist', ['/FI', 'IMAGENAME eq ONENOTE.EXE', '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).match(/ONENOTE\.EXE/gi) ?? []).length } catch { return -1 } }
const PIN = { supA: '482913', cashA: '735204', supB: '591736', cashB: '864205' }

const rx = { conns: [] }
const rxSrv = net.createServer((so) => { const c = { chunks: [] }; rx.conns.push(c); so.on('data', (d) => c.chunks.push(d)); so.on('error', () => {}) })
await new Promise((r) => rxSrv.listen(RX_PORT, '127.0.0.1', r))

let app, browser, page
async function launch() {
  // Every LAN write times out: the print job ends UNKNOWN (the evidence an uncertain job stays with its company).
  app = spawn(EXE, [], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'wv2'), RUNLY_LR_DATA_DIR: DATA, RUNLY_LR_PRINT_FAULT: 'tcp-write-timeout', WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok, 60000)
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`), 30000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost') && !p.url().includes('customer.html')), 30000)
  page.setDefaultTimeout(20000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyPos && window.runlyTill), null, { timeout: 30000 })
}
async function kill() {
  await browser?.close().catch(() => {})
  if (app && !exited(app.pid)) { try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ } }
  await until(async () => { try { await fetch(`http://127.0.0.1:${CDP}/json/version`); return false } catch { return true } }, 20000)
  await sleep(600)
}
function peek(fn) {
  const copy = join(ROOT, `peek-${Date.now()}`); cpSync(DATA, copy, { recursive: true })
  const db = new DatabaseSync(join(copy, 'store.db'))
  try { return fn(db) } finally { db.close(); rmSync(copy, { recursive: true, force: true }) }
}
const local = () => peek((db) => ({
  sales: db.prepare('SELECT company_id AS c, COUNT(*) AS n FROM sale GROUP BY company_id').all(),
  pending: db.prepare("SELECT j.company_id AS c, COUNT(*) AS n FROM outbox o JOIN journal j USING(op_id) WHERE o.state<>'ACKNOWLEDGED' GROUP BY j.company_id").all(),
  jobs: db.prepare('SELECT company_id AS c, state, COUNT(*) AS n FROM print_job GROUP BY company_id, state').all(),
  devices: db.prepare('SELECT company_id AS c, COUNT(*) AS n FROM device WHERE enabled=1 GROUP BY company_id').all(),
}))
const wrap = (fn) => (...a) => page.evaluate(fn, a).catch((e) => ({ ok: false, e: `EVAL:${String(e).slice(0, 120)}` }))
const inv = wrap(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const PR = wrap(([a, x]) => window.__TAURI_INTERNALS__.invoke('pos_print', { action: a, args: x ?? {} }).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const D = wrap(([a, x]) => window.__TAURI_INTERNALS__.invoke('pos_doc', { action: a, args: x ?? {} }).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const cartCmd = wrap(([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const T = wrap(([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const why = (r) => r?.e ?? r?.v?.reason ?? (r?.ok ? 'ok' : JSON.stringify(r).slice(0, 80))
const login = async (user, pin) => { const r = await inv('identity_login', { userId: user, pin }); await page.evaluate(() => window.runly.refresh()); await sleep(300); return r }
async function sell(code) {
  const c = (await cartCmd('create')).v
  const add = await cartCmd('add', { cartId: c.cartId, code, qty: 1 }); if (!add.ok) return add
  const g = (await cartCmd('get', { cartId: c.cartId })).v
  const p = (await cartCmd('prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })).v
  const attemptId = randomUUID()
  const b = await T('chargeBegin', { attemptId, cartId: p.cartId, hash: p.preparedHash }); if (!b.ok) return b
  return T('charge', { attemptId, payments: [{ method: 'CASH', tendered: '1000.00' }] })
}
const saleOf = (r) => r?.v?.sale ?? r?.v
const salesList = async () => (await T('sales', { limit: 200 })).v?.sales ?? []

claimLabRoot(ROOT, { owner: OWNER, purpose: 'F05-B two-company isolation lab' })
const B = await startRealBackend({ products: 8 })
const oneNoteBefore = onenote()
try {
  const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
  const coA = B.company.id
  const TA = await B.uuid()
  await B.db.posTerminal.create({ data: { id: TA, companyId: coA, outletId: B.outletA, name: 'Caja Alfa' } })
  await fetch(B.apiUrl + '/pos/commercial/series', { method: 'POST', headers: auth, body: JSON.stringify({ outletId: B.outletA, terminalId: TA, code: 'LAB-A01', issuer: 'DEVICE' }) })
  await B.db.posPaymentMethod.create({ data: { companyId: coA, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const beta = await B.addCompany('Beta')
  await B.db.posPaymentMethod.create({ data: { companyId: beta.company.id, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const coB = beta.company.id, TB = await B.uuid()
  await B.db.posTerminal.create({ data: { id: TB, companyId: coB, outletId: beta.outlet, name: 'Caja Beta' } })
  B.tenant.companyId = coB
  await fetch(B.apiUrl + '/pos/commercial/series', { method: 'POST', headers: auth, body: JSON.stringify({ outletId: beta.outlet, terminalId: TB, code: 'LAB-B01', issuer: 'DEVICE' }) })
  B.tenant.companyId = coA
  const skuA = (await B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[3] } })).sku
  const skuB = (await B.db.catalogProduct.findUnique({ where: { id: beta.ids[1] } })).sku
  const provision = (companyId, branchId, terminalId, ops) => inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId, label: 'Caja compartida', validity: '30d', branchId, terminalId, operators: ops } })
  const opsA = [{ userId: B.users.supervisor, pin: PIN.supA }, { userId: B.users.cashier, pin: PIN.cashA }]
  const opsB = [{ userId: beta.users.supervisor, pin: PIN.supB }, { userId: beta.users.cashier, pin: PIN.cashB }]
  const sync = () => inv('sync_run', { baseUrl: B.apiUrl, real: true })
  const revoke = async (co, deviceId) => { B.tenant.companyId = co; const r = await fetch(`${B.apiUrl}/offline-devices/${deviceId}/revoke`, { method: 'POST', headers: auth, body: JSON.stringify({ reason: 'Cambio de empresa', kind: 'ADMINISTRATIVE' }) }); return r.status }

  await launch()
  // ---- Company A: catalog, device, till, one delivered sale, one UNKNOWN print job, one sale still pending ----
  const pA = await provision(coA, B.outletA, TA, opsA); await sync()
  await login(B.users.supervisor, PIN.supA)
  const lan = (await PR('deviceSave', { kind: 'PRINTER', name: 'Alfa LAN', transport: 'TCP', host: '127.0.0.1', port: RX_PORT, profile: 'generic-80', writeTimeoutMs: 1000 })).v?.device
  await D('roleSet', { purpose: 'SALE', deviceId: lan?.deviceId })
  const open = await T('open', { opId: randomUUID(), opening: '100.00' })
  const sA1 = saleOf(await sell(skuA))
  const jobA = (await D('enqueue', { kind: 'SALE', id: sA1?.saleId })).v?.jobId
  if (jobA) await PR('print', { jobId: jobA })
  const jA = await until(async () => { const j = (await D('job', { jobId: jobA })).v?.job; return j && ['UNKNOWN', 'FAILED', 'SUBMITTED'].includes(j.state) && j }, 10000)
  await sync()
  B.faults.offline = true
  const sA2 = saleOf(await sell(skuA))
  const before = local()
  step('A1. company A works normally: provisioned, catalog, LAN printer, till, two sales (one delivered, one still pending offline), and one print job left UNKNOWN',
    pA.ok && !!lan && open.ok && !!sA1?.saleId && !!sA2?.saleId && jA?.state === 'UNKNOWN', `prov=${why(pA)} open=${why(open)} job=${jA?.state} ${JSON.stringify(before)}`)

  // ---- The move to company B is refused while A has undelivered work; nothing is deleted ----
  B.faults.offline = false
  B.tenant.companyId = coB
  const blocked = await provision(coB, beta.outlet, TB, opsB)
  const afterBlock = local()
  const stillA = (await inv('identity_status')).v
  step('A2. provisioning company B while company A still has an undelivered sale is REFUSED before any network call (COMPANY_CHANGE_PENDING_WORK); every row of A is intact and the register stays company A',
    !blocked.ok && /COMPANY_CHANGE_PENDING_WORK/.test(blocked.e ?? '') && JSON.stringify(afterBlock) === JSON.stringify(before) && stillA?.companyId === coA, `${why(blocked)} company=${stillA?.companyId === coA ? 'A' : stillA?.companyId}`)

  // ---- Authorized move: deliver, revoke, learn, provision B ----
  B.tenant.companyId = coA
  const delivered = await sync()
  const pendingA = local().pending.find((p) => p.c === coA)?.n ?? 0
  const rvA = await revoke(coA, pA.v?.deviceId)
  await sync()
  B.tenant.companyId = coB
  const pB = await provision(coB, beta.outlet, TB, opsB); await sync()
  step('A3. authorized move: A delivers its pending sale, the administrator revokes the device, the register learns it and is provisioned for company B',
    delivered.ok && pendingA === 0 && rvA === 200 && pB.ok, `pendingA=${pendingA} revoke=${rvA} provB=${why(pB)}`)

  // ---- Inside company B nothing of A is reachable ----
  const asA = await login(B.users.cashier, PIN.cashA)
  const lgB = await login(beta.users.supervisor, PIN.supB)
  const catA = await inv('local_catalog_search', { query: skuA }), catB = await inv('local_catalog_search', { query: skuB })
  const devB = (await D('deviceRegistry')).v
  const salesB0 = await salesList()
  const jobsB = (await D('jobs', { limit: 50 })).v?.jobs ?? []
  const peekJob = await D('job', { jobId: jobA })
  const resolveA = await D('resolve', { jobId: jobA, outcome: 'NOT_PRINTED' })
  const reprintA = await D('enqueue', { kind: 'SALE', id: sA1?.saleId, origin: 'REPRINT', reason: 'Intento entre empresas' })
  const previewA = await D('preview', { kind: 'SALE', id: sA1?.saleId })
  const exportB = await inv('identity_recover_export')
  const tillB = (await T('current')).v
  step('A4. company B sees none of A: A\'s cashier cannot sign in, A\'s catalog is absent (B\'s is there), no devices, no sales, no print jobs, no UNKNOWN; A\'s job cannot be read or resolved and A\'s sale cannot be reprinted or previewed; the recovery export holds nothing of A; no till of A',
    !asA.ok && lgB.ok && !JSON.stringify(catA.v ?? {}).includes(skuA) && JSON.stringify(catB.v ?? {}).includes(skuB) && (devB?.devices ?? []).length === 0 && salesB0.length === 0 && jobsB.length === 0
      && !peekJob.ok && !resolveA.ok && !reprintA.ok && !previewA.ok && exportB.ok && (exportB.v?.items ?? []).length === 0 && (exportB.v?.unpaidDrafts ?? []).length === 0 && tillB?.state !== 'OPEN',
    JSON.stringify({ asA: why(asA), catA: why(catA), dev: devB?.devices?.length, sales: salesB0.length, jobs: jobsB.length, job: why(peekJob), resolve: why(resolveA), reprint: why(reprintA), preview: why(previewA), export: exportB.v?.items?.length, till: tillB?.state }))

  const openB = await T('open', { opId: randomUUID(), opening: '50.00' })
  const sB1 = saleOf(await sell(skuB))
  await sync()
  step('A5. company B sells with its own series (LAB-B01) and its own catalog; the sale reaches company B on the instance',
    openB.ok && /^LAB-B01-/.test(sB1?.folio ?? '') && (await B.db.posOrder.count({ where: { companyId: coB } })) === 1, `folio=${sB1?.folio} open=${why(openB)}`)

  // ---- Restart: still company B, still isolated ----
  await kill(); await launch()
  await login(beta.users.supervisor, PIN.supB)
  const st = (await inv('identity_status')).v
  const salesB1 = await salesList(), jobsB1 = (await D('jobs', { limit: 50 })).v?.jobs ?? []
  step('A6. after a restart the register is still company B with only B\'s sale and no job of A',
    st?.companyId === coB && salesB1.length === 1 && salesB1[0].saleId === sB1?.saleId && jobsB1.length === 0, `company=${st?.companyId === coB ? 'B' : st?.companyId} sales=${salesB1.length} jobs=${jobsB1.length}`)

  // ---- Back to A by the same authorized path: A's own history returns, untouched; B's stays out ----
  const rvB = await revoke(coB, pB.v?.deviceId)
  await sync()
  B.tenant.companyId = coA
  const pA2 = await provision(coA, B.outletA, TA, opsA); await sync()
  await login(B.users.supervisor, PIN.supA)
  const salesA = await salesList()
  const jA2 = (await D('job', { jobId: jobA })).v?.job
  const asB = await login(beta.users.cashier, PIN.cashB)
  await login(B.users.supervisor, PIN.supA)
  const fin = local()
  step('A7. revoked from B and linked to A again: A sees exactly its two old sales and its UNKNOWN job (still UNKNOWN, never resent), B\'s cashier cannot sign in, B\'s sale is not listed',
    rvB === 200 && pA2.ok && salesA.length === 2 && salesA.every((s) => [sA1?.saleId, sA2?.saleId].includes(s.saleId)) && jA2?.state === 'UNKNOWN' && !asB.ok,
    `revoke=${rvB} prov=${why(pA2)} sales=${salesA.map((s) => s.folio)} job=${jA2?.state} asB=${why(asB)} ${JSON.stringify(fin)}`)

  // ---- Instance side ----
  const [oa, ob] = await Promise.all([B.db.posOrder.count({ where: { companyId: coA } }), B.db.posOrder.count({ where: { companyId: coB } })])
  const rx0 = rx.conns.length
  step('A8. on the instance every sale landed in its own company (A=2, B=1); no print reached the receiver beyond A\'s uncertain attempt; no OneNote process',
    oa === 2 && ob === 1 && rx0 <= 1 && onenote() === oneNoteBefore, `A=${oa} B=${ob} rx=${rx0} onenote=${onenote()}`)
  console.log('NOT EXECUTED: two companies on two different instances (a device is pinned to one instance: WRONG_INSTANCE by design); Ticket Designer templates (covered by the F05-B integrated lab)')
} catch (e) { failed = true; console.error('LAB ERROR', e) }
finally {
  await kill().catch(() => {})
  rxSrv.close()
  await B.stop().catch(() => {})
  releaseLabRoot(ROOT, { owner: OWNER })
}
console.log(failed ? 'COMPANY ISOLATION LAB FAILED' : 'COMPANY ISOLATION LAB OK')
process.exit(failed ? 1 : 0)
