// F01-D native lab: the real debug binary (apps/local-runtime) driven through WebView2's DevTools port against
// loopback reference servers (scripts/ref-servers.mjs). No database, no Docker, never 4010/5173.
//   cargo build   (in apps/local-runtime/src-tauri)   then   node apps/local-runtime/scripts/native-lab.mjs
//   LAB_ITEMS=50000 node ...   (catalog size for the performance pass)
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer as createHttp } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { startRefServers } from './ref-servers.mjs'

const EXE = resolve('apps/local-runtime/src-tauri/target/debug/runly_local_runtime.exe')
const DATA = join(tmpdir(), `runly-f01d-lab-${process.pid}`)
const CDP = 9533 + (process.pid % 200)
const N = Number(process.env.LAB_ITEMS ?? 3000)
const out = { steps: [], metrics: {} }
let failed = false
const step = (name, ok, detail = '') => { out.steps.push({ name, ok: Boolean(ok), detail }); if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 200) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }

const COMPANY = '01900000-0000-7000-8000-0000000000c0'
const SUP = '01900000-0000-7000-8000-0000000000a1', CASH = '01900000-0000-7000-8000-0000000000a2'
const PIN = { [SUP]: '482913', [CASH]: '735204' }
const refs = await startRefServers({ companyId: COMPANY, users: [
  { userId: SUP, name: 'Supervisor', capabilities: ['prototype.catalog.read', 'prototype.sim.create', 'device.recover'] },
  { userId: CASH, name: 'Cajero', capabilities: ['prototype.catalog.read', 'prototype.sim.create'] },
] })

let app, browser, page
async function launch(env = {}) {
  const t0 = Date.now()
  app = spawn(EXE, [], { env: { ...process.env, RUNLY_LR_DATA_DIR: DATA, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}`, ...env }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok, 60000)
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP}`)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
  await page.waitForFunction(() => Boolean(window.runly), null, { timeout: 30000 })
  return Date.now() - t0
}
async function kill() {
  await browser?.close().catch(() => {})
  try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
  await until(async () => { try { await fetch(`http://127.0.0.1:${CDP}/json/version`); return false } catch { return true } }, 20000)
  await sleep(700)
}
const inv = (cmd, args) => page.evaluate(([c, a]) => window.runly.invoke(c, a).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [cmd, args ?? {}])
const uuid = () => crypto.randomUUID()
const sim = (code, opId = uuid(), qty = 1) => inv('local_sim_create', { opId, code, qty })
const states = async () => Object.fromEntries((await inv('local_history', { limit: 500 })).v.items.map((i) => [i.opId, i.state]))
const workingSetMb = () => { try { return Number(execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process runly_local_runtime | Measure-Object WorkingSet64 -Sum).Sum / 1MB`], { encoding: 'utf8' }).trim()).toFixed(0) } catch { return null } }

if (!existsSync(EXE)) throw new Error('Build the runtime first: cargo build (apps/local-runtime/src-tauri)')
try {
  rmSync(DATA, { recursive: true, force: true })
  out.metrics.firstLaunchMs = await launch()
  const st0 = (await inv('identity_status')).v
  step('1. fresh install: SQLite store open, protected storage, unprovisioned', st0.storage.ok && st0.storage.engine === 'sqlite-wal' && st0.storage.pageEncryption === false && st0.storage.encryption === 'field-aes-256-gcm' && st0.protectedStorage === 'windows-dpapi-user' && !st0.provisioned, JSON.stringify(st0.storage))

  const prov = await inv('identity_provision', { input: { apiUrl: refs.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: COMPANY, label: 'Terminal lab', validity: '7d', operators: [{ userId: SUP, pin: PIN[SUP] }, { userId: CASH, pin: PIN[CASH] }] } })
  step('2. provisioning installs the signed grant and enrolls both operators', prov.ok && prov.v.enrolled.length === 2, JSON.stringify(prov.v ?? prov.e))

  refs.seed(N)
  const pre = await inv('local_catalog_search', { query: 'x' })
  step('3a. no operator session: local data is refused', pre.v?.reason === 'NO_OPERATOR', pre.v?.reason)
  await inv('identity_login', { userId: CASH, pin: PIN[CASH] })
  const t = Date.now()
  const s1 = await inv('sync_run', { baseUrl: refs.syncUrl })
  out.metrics.initialSyncMs = Date.now() - t
  step(`3. initial download of ${N} items, cursor stored`, s1.ok && s1.v.summary.pull.applied.upserts === N && s1.v.status.catalogItems === N && s1.v.status.catalogCursor === String(N), `${out.metrics.initialSyncMs} ms ${JSON.stringify(s1.v?.summary?.pull)}`)

  const timed = async (cmd, args, reps = 20) => { const r = await page.evaluate(async ([c, a, n]) => { const t0 = performance.now(); for (let i = 0; i < n; i++) await window.runly.invoke(c, a(i)); return (performance.now() - t0) / n }, [cmd, null, reps].map((x, i) => (i === 1 ? args : x))); return Number(r.toFixed(2)) }
  const exact = await inv('local_catalog_search', { query: 'SKU-000042' })
  const bar = await inv('local_catalog_search', { query: '7500000000042' })
  const part = await inv('local_catalog_search', { query: 'ndu', limit: 10 })
  step('4. search: exact SKU, barcode and partial name, accent-insensitive', exact.v.items[0]?.sku === 'SKU-000042' && bar.v.items[0]?.sku === 'SKU-000042' && part.v.items.length === 10, `${exact.v.items.length}/${bar.v.items.length}/${part.v.items.length}`)
  out.metrics.invokeSearchMs = {
    exact: await page.evaluate(async () => { const t0 = performance.now(); for (let i = 0; i < 20; i++) await window.runly.invoke('local_catalog_search', { query: `SKU-${String(i * 7).padStart(6, '0')}`, limit: 5 }); return (performance.now() - t0) / 20 }),
    partial: await page.evaluate(async () => { const t0 = performance.now(); for (let i = 0; i < 20; i++) await window.runly.invoke('local_catalog_search', { query: 'ndu', limit: 25 }); return (performance.now() - t0) / 20 }),
  }
  out.metrics.workingSetMbAfterLoad = workingSetMb()

  refs.sync.faults.offline = true
  const a = uuid()
  const r1 = await sim('SKU-000001', a, 2), r1b = await sim('SKU-000001', a, 2)
  const r2 = await sim('7500000000002', uuid(), 1), r3 = await sim('SKU-000003', uuid(), 3)
  const bad = await sim('NOPE'), qty = await sim('SKU-000001', uuid(), 0)
  step('5. offline: three simulated receipts committed; unknown item and bad quantity rejected', r1.v?.result.totalMinor === 2 * 1001 && r2.v?.ok && r3.v?.ok && !bad.ok && /ITEM_NOT_FOUND/.test(bad.e) && !qty.ok && /INVALID_QTY/.test(qty.e))
  step('6. retrying the same operation id applies nothing twice', r1b.v?.replayed === true && (await inv('local_history', {})).v.items.length === 3)
  const offlineSync = await inv('sync_run', { baseUrl: refs.syncUrl })
  const stAfterFail = await states()
  step('7. no connection: push fails, operations stay resendable (RETRYABLE), nothing lost', offlineSync.v.summary.push.error === 'UNREACHABLE' && Object.values(stAfterFail).every((s) => s === 'RETRYABLE'), JSON.stringify(stAfterFail).slice(0, 120))

  await kill()
  out.metrics.coldStartMs = await launch()
  const afterKill = (await inv('identity_status')).v
  await inv('identity_login', { userId: CASH, pin: PIN[CASH] })
  const hist = (await inv('local_history', {})).v.items
  step('8. kill -9 and restart: history and pending intact, operator session not restored', afterKill.operator === null && afterKill.pending === 3 && hist.length === 3 && afterKill.storage.ok, `coldStart ${out.metrics.coldStartMs} ms`)

  const files = readdirSync(DATA).filter((f) => statSync(join(DATA, f)).isFile())
  const bytes = (f) => readFileSync(join(DATA, f)).toString('latin1')
  const dbFiles = files.filter((f) => f.startsWith('store.db'))
  const leak = dbFiles.some((f) => bytes(f).includes('"simulation"') || bytes(f).includes('unitPriceMinor'))
  const sealedLeak = files.filter((f) => !f.startsWith('store.db') && f !== 'audit.log').some((f) => [CASH, SUP, '735204', '482913', 'eyJ2Ijoi'].some((x) => bytes(f).includes(x)))
  step('9. at rest: operation payloads absent from the db and WAL; identity files sealed (catalog columns are searchable, not encrypted)', !leak && !sealedLeak && dbFiles.length >= 1 && bytes('store.db').includes('SQLite format 3'), `files=${files.join(',')}`)

  refs.sync.faults.offline = false
  refs.sync.faults.dropReplyOnce = true
  await sleep(2600)
  const lost = await inv('sync_run', { baseUrl: refs.syncUrl })
  const serverApplied = refs.sync.applied
  await sleep(4200)
  const resent = await inv('sync_run', { baseUrl: refs.syncUrl })
  const stNow = await states()
  step('10. reply lost: server applied the batch, the resend is answered DUPLICATE and acknowledged once', lost.v.summary.push.error && serverApplied === 3 && resent.v.summary.push.acked === 3 && refs.sync.applied === 3 && refs.sync.ops.size === 3 && Object.values(stNow).every((s) => s === 'ACKNOWLEDGED'), `${JSON.stringify(lost.v.summary.push)} applied=${refs.sync.applied}`)

  const c = uuid()
  await sim('SKU-000005', c, 1)
  refs.upsert({ id: 'it-5', sku: 'SKU-000005', barcode: `750${String(5).padStart(10, '0')}`, name: 'Producto 5 Ñandú', priceMinor: 1005, active: false })
  refs.upsert({ id: 'it-10', sku: 'SKU-000010', barcode: `750${String(10).padStart(10, '0')}`, name: 'Renombrado Diez', priceMinor: 1010 })
  refs.remove('it-11')
  await sleep(2600)
  const inc = await inv('sync_run', { baseUrl: refs.syncUrl })
  const conf = (await states())[c]
  const gone = await inv('local_catalog_search', { query: 'SKU-000011' }), renamed = await inv('local_catalog_search', { query: 'renombrado' }), inactive = await inv('local_catalog_search', { query: 'SKU-000005' })
  step('11. incremental download (2 changes + 1 tombstone) and a conflict kept visible', inc.v.summary.pull.applied.upserts === 2 && inc.v.summary.pull.applied.deleted === 1 && conf === 'CONFLICT' && gone.v.items.length === 0 && renamed.v.items[0]?.sku === 'SKU-000010', `${JSON.stringify(inc.v.summary.pull.applied)} op=${conf} inactiveHits=${inactive.v.items.length}`)

  refs.sync.faults.hangMs = 4000
  const d = uuid()
  await sim('SKU-000020', d, 1)
  await page.evaluate((u) => { window.runly.invoke('sync_run', { baseUrl: u }).catch(() => {}) }, refs.syncUrl)
  await sleep(900)
  await kill()
  refs.sync.faults.hangMs = 0
  await launch()
  await inv('identity_login', { userId: SUP, pin: PIN[SUP] })
  await sleep(4500)
  const mid = (await states())[d]
  await sleep(2600)
  const fin = await inv('sync_run', { baseUrl: refs.syncUrl })
  const after = (await states())[d]
  step('12. killed while IN_FLIGHT: restart returns it to RETRYABLE and it is delivered exactly once', ['RETRYABLE', 'PENDING'].includes(mid) && after === 'ACKNOWLEDGED' && [...refs.sync.ops.keys()].filter((k) => k === d).length === 1, `restart=${mid} final=${after}`)

  const denied = await (async () => { await inv('identity_logout'); await inv('identity_login', { userId: CASH, pin: PIN[CASH] }); const r = await inv('storage_backup'); await inv('identity_logout'); await inv('identity_login', { userId: SUP, pin: PIN[SUP] }); return r })()
  const bk = await inv('storage_backup')
  const before = (await inv('local_history', { limit: 500 })).v.items.length
  const e1 = uuid()
  await sim('SKU-000030', e1); await sim('SKU-000031')
  await sleep(2600); await inv('sync_run', { baseUrl: refs.syncUrl })
  const name = `runly-backup-${bk.v.manifest.createdAt}.db`
  const traversal = await inv('storage_restore', { name: '..\\..\\evil.db' })
  const rs = await inv('storage_restore', { name })
  const restored = (await inv('local_history', { limit: 500 })).v.items.length
  const st = (await inv('identity_status')).v
  const post = uuid()
  await sim('SKU-000032', post)
  await sleep(100)
  const rec = await inv('sync_run', { baseUrl: refs.syncUrl })
  step('13. backup: cashier refused; restore rolls back, keeps the replaced file, raises the epoch and flags reconciliation', denied.v?.ok === false && bk.v?.ok && !traversal.ok && rs.v?.ok && rs.v.restoreEpoch === 1 && restored === before && st.storage.reconcile && readdirSync(DATA).some((f) => f.startsWith('store.db.replaced-')), `epoch=${rs.v?.restoreEpoch} reconcile=${st.storage.reconcile} history ${before}->${restored}`)
  const postRow = (await inv('local_history', { limit: 500 })).v.items.find((i) => i.opId === post)
  step('13b. an operation created after the restore reuses a rolled-back sequence: the remote refuses it as SEQ_REUSED (why folios need ADR-05)', postRow?.state === 'CONFLICT' && postRow.lastError === 'SEQ_REUSED' && rec.v.summary.push.reconcile === true, `post-restore op ${postRow?.state}/${postRow?.lastError}; push=${JSON.stringify(rec.v?.summary?.push)}`)

  const ver = await inv('storage_verify')
  step('14. integrity report: SQLite, hash chain, sealed payloads and journal/outbox pairing are consistent', ver.v?.ok === true, JSON.stringify({ ...ver.v, tailMac: undefined }))

  refs.sync.faults.noSeqCheck = true // 13b already proved the restore sequence collision; here only delivery after revocation is under test
  refs.sync.faults.offline = true
  const lastOp = uuid()
  await sim('SKU-000040', lastOp)
  refs.sync.faults.offline = false
  refs.stub.revoked.add(prov.v.deviceId)
  const pendingBefore = (await inv('local_pending')).v.items.length
  await inv('identity_logout')
  const ren = await inv('identity_renew', { apiUrl: refs.apiUrl, identifier: 'admin@example.test', password: 'lab-pass' })
  const catAfter = await inv('local_catalog_search', { query: 'x' })
  const cleanup = (await inv('identity_status')).v
  step('15. revocation: access and downloaded data removed, pending work preserved and still deliverable', ren.v?.status === 'REVOKED' && catAfter.v?.ok === false && cleanup.revoked && cleanup.pending === pendingBefore, `pending=${pendingBefore} catalog=${catAfter.v?.reason}`)
  const revSync = await inv('sync_run', { baseUrl: refs.syncUrl })
  const lateOp = await sim('SKU-000041')
  step('15b. a revoked device still delivers its pending operations (sync intent) but cannot create new ones', revSync.ok && revSync.v.summary.push?.acked === 1 && refs.sync.ops.has(lastOp) && lateOp.v?.ok === false, `push=${JSON.stringify(revSync.v?.summary?.push)} create=${lateOp.v?.reason}`)

  const sql = await inv('plugin:sql|execute', { db: 'x', query: 'select 1' })
  const remote = createHttp((q, r) => { r.setHeader('Content-Type', 'text/html'); r.end('<!doctype html><p>remote</p>') })
  await new Promise((r) => remote.listen(0, '127.0.0.1', r))
  await page.goto(`http://127.0.0.1:${remote.address().port}/`)
  const probe = await page.evaluate(async () => {
    const i = window.__TAURI_INTERNALS__; if (!i?.invoke) return { internals: false }
    const res = {}
    for (const c of ['local_sim_create', 'local_history', 'sync_run', 'storage_backup', 'storage_restore', 'storage_verify']) res[c] = await i.invoke(c, { opId: 'x', code: 'x', qty: 1, baseUrl: 'http://127.0.0.1:1', name: 'x', limit: 1 }).then((v) => 'ALLOWED', (e) => String(e).slice(0, 60))
    return { internals: true, res }
  })
  remote.close()
  step('16. remote origin: every new native command refused; generic SQL plugin absent', !sql.ok && (probe.internals === false || Object.values(probe.res).every((v) => v !== 'ALLOWED')), JSON.stringify(probe).slice(0, 200))
} catch (err) {
  step('lab crashed', false, String(err?.stack ?? err).slice(0, 400))
} finally {
  await kill().catch(() => {})
  refs.close()
  rmSync(DATA, { recursive: true, force: true })
  console.log(JSON.stringify(out.metrics))
  console.log(failed ? 'LAB FAILED' : `LAB OK (${out.steps.length} checks)`)
  process.exit(failed ? 1 : 0)
}
