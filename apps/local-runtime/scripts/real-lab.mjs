// F01-E real-integration lab: the POS preparation binary (RUNLY_LR_APP_ID=runly.pos) driven through WebView2's
// DevTools port against the REAL offline-device service/routers and catalog projection over a disposable
// PostgreSQL (apps/api/scripts/offline-real-backend.mjs). Synthetic data only; never 4010/5173, never a real DB.
//   RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build   (in apps/local-runtime/src-tauri)
//   node apps/local-runtime/scripts/real-lab.mjs        LAB_PRODUCTS=10000 for the size pass
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { provisionMessage, b64urlEncode } from '../../../packages/local-identity/src/index.js'
import { generateKeyPair, signerFor } from '../../../packages/local-identity/src/node-crypto.js'

const EXE = resolve('apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
const DATA = join(tmpdir(), `runly-f01e-lab-${process.pid}`)
const CDP = 9733 + (process.pid % 200)
const N = Number(process.env.LAB_PRODUCTS ?? 1000)
const DAY = 86_400_000
const VAL = Number(process.env.LAB_VALIDITY_DAYS ?? 7) // 7, 15 or 30: the grant validity under test
const out = { metrics: {} }
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 260)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 200) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const sha = (b) => createHash('sha256').update(b).digest('hex')
const PIN = { cashier: '735204', supervisor: '482913', nobody: '314159' }

if (!existsSync(EXE)) throw new Error('Build the POS preparation binary first (see header)')
const B = await startRealBackend({ products: N })
let app, browser, page
async function launch(offsetMs = 0) {
  const t0 = Date.now()
  app = spawn(EXE, [], { env: { ...process.env, RUNLY_LR_DATA_DIR: DATA, RUNLY_LR_CLOCK_OFFSET_MS: String(offsetMs), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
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
const search = (query, limit = 10) => inv('local_catalog_search', { query, limit })
const sync = () => inv('sync_run', { baseUrl: B.apiUrl, real: true })
const workingSetMb = () => { try { return Number(execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process runly_local_runtime | Measure-Object WorkingSet64 -Sum).Sum / 1MB`], { encoding: 'utf8' }).trim()).toFixed(0) } catch { return null } }
const pad = (i) => String(i).padStart(6, '0')
const server = async (sql) => B.db.$queryRawUnsafe(sql)

try {
  rmSync(DATA, { recursive: true, force: true })
  const now = () => Date.now() + B.clock.offset

  // ---- Server side: the endpoint is device-authenticated, scoped and minimal (adversarial, no native app) ----
  const instanceId = await B.service.instanceId()
  const mkDevice = async ({ outlet, caps, label, user = B.users.cashier }) => {
    const key = generateKeyPair(), requestId = await B.uuid()
    const proof = b64urlEncode(await signerFor(key.privateKey)(new TextEncoder().encode(provisionMessage({ instanceId, companyId: B.company.id, appId: 'runly.pos', requestId, devicePublicKey: key.publicKey }))))
    const r = await B.service.provision({ companyId: B.company.id, actorId: B.users.admin, body: { provisionRequestId: requestId, appId: 'runly.pos', label, devicePublicKey: key.publicKey, proof, users: [{ userId: user }], branchId: outlet, capabilities: caps } })
    return { id: r.device.id, key }
  }
  const get = async (dev, pathq, { ts = now(), tamper = null, id = dev.id } = {}) => {
    const proof = b64urlEncode(await signerFor(dev.key.privateKey)(new TextEncoder().encode(`runly.sync/v1|${instanceId}|${dev.id}|${ts}|${sha(pathq)}`)))
    const res = await fetch(B.apiUrl + (tamper ?? pathq), { headers: { 'x-runly-device': id, 'x-runly-timestamp': String(ts), 'x-runly-proof': proof } })
    return { status: res.status, body: await res.json().catch(() => ({})) }
  }
  const P = '/offline-devices/sync/catalog?limit=500'
  const devA = await mkDevice({ outlet: B.outletA, caps: ['pos.catalog.read'], label: 'A' })
  const devB = await mkDevice({ outlet: B.outletB, caps: ['pos.catalog.read'], label: 'B' })
  const devNoOutlet = await mkDevice({ outlet: null, caps: ['pos.catalog.read'], label: 'sin sucursal' })
  const devNoCap = await mkDevice({ outlet: B.outletA, caps: ['device.recover'], label: 'sin capacidad', user: B.users.admin })
  const all = async (dev) => { let cursor = null, r, items = []; do { r = await get(dev, `${P}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`); items = items.concat(r.body.items); cursor = r.body.nextCursor } while (r.body.hasMore); return { status: r.status, body: { items, manifest: r.body.manifest } } }
  const ra = await all(devA), rb = await all(devB)
  const flat = (r) => r.body.items.flatMap((i) => i.rows)
  const hiddenId = B.ids.simple[2], inactiveId = B.ids.simple[1]
  step('S1. catalog projection: device proof accepted; sellable rows carry price, tax, SKU, barcode', ra.status === 200 && flat(ra).length > 0 && flat(ra).every((r) => r.price != null && r.tax?.rate != null && r.currency === 'MXN'), `${ra.status} rows=${flat(ra).length}`)
  const forbidden = ['description', 'comparePrice', 'compare_price', 'weight', 'stock', 'attributes', 'cost', 'images', 'slug']
  step('S2. projection is minimal: no description, compare price, stock, weight or cost anywhere in the payload', !forbidden.some((k) => JSON.stringify(ra.body).includes(`"${k}"`)))
  const aRow = flat(ra).find((r) => r.productId === hiddenId), bRow = flat(rb).find((r) => r.productId === hiddenId)
  step('S3. outlet scoping: a product hidden at outlet A is inactive there and active at outlet B', aRow && bRow && aRow.active === false && bRow.active === true)
  step('S4. disabled product is delivered as inactive (a tombstone for the till), not omitted', flat(ra).find((r) => r.productId === inactiveId)?.active === false)
  const bad = []
  bad.push(['wrong proof', (await get(devA, P, { tamper: P + '&cursor=2000-01-01T00:00:00.000000%7C' + '0'.repeat(8) + '-0000-0000-0000-' + '0'.repeat(12) })).status])
  bad.push(['stale timestamp', (await get(devA, P, { ts: now() - 10 * 60_000 })).status])
  bad.push(['foreign device id', (await get(devA, P, { id: devB.id })).status])
  bad.push(['unknown device', (await get(devA, P, { id: '01900000-0000-7000-8000-00000000dead' })).status])
  bad.push(['no outlet', (await get(devNoOutlet, P)).status])
  bad.push(['no capability', (await get(devNoCap, P)).status])
  bad.push(['bad cursor', (await get(devA, P + '&cursor=garbage')).status])
  step('S5. rejected: tampered query 401, stale proof 401, another device\'s id 401, unknown 401, no outlet 409, no capability 403, bad cursor 400', JSON.stringify(bad.map((b) => b[1])) === '[401,401,401,401,409,403,400]', JSON.stringify(bad))
  await B.service.revoke({ companyId: B.company.id, actorId: B.users.admin, deviceId: devB.id, reason: 'lab' })
  step('S6. a revoked device is refused (410) and nothing is served', (await get(devB, P)).status === 410)
  const last = await (async () => { let cursor = null, r, pages = 0; do { r = await get(devA, `${P}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`); cursor = r.body.nextCursor; pages++ } while (r.body.hasMore); return { r, pages } })()
  const expected = await server(`SELECT count(*)::int c FROM catalog_product WHERE company_id='${B.company.id}'`)
  step('S7. final page carries the manifest (product and variant id digests) matching the database', last.r.body.manifest?.count === expected[0].c && /^[0-9a-f]{64}$/.test(last.r.body.manifest.digest) && last.r.body.manifest.variantCount === B.vrows.length, JSON.stringify(last.r.body.manifest).slice(0, 120))

  // ---- Native: provision, interrupted first download, verified completion ----
  out.metrics.firstLaunchMs = await launch()
  const terminalId = await B.uuid()
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: B.company.id, label: 'Caja 1', validity: `${VAL}d`, branchId: B.outletA, terminalId, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.supervisor, pin: PIN.supervisor }, { userId: B.users.nobody, pin: PIN.nobody }] } })
  step('N1. provisioned against the real service; an operator without pos.terminal.use never enters the grant', prov.ok && prov.v.enrolled.includes(B.users.cashier) && prov.v.enrolled.includes(B.users.supervisor) && !prov.v.enrolled.includes(B.users.nobody), JSON.stringify(prov.v ?? prov.e))
  const st0 = (await inv('identity_status')).v
  step('N2. the app is the POS preparation shell (runly.pos), unprovisioned data empty', st0.appId === 'runly.pos' && st0.storage.ok, `${st0.appId}`)
  await inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier })
  const simBlocked = await inv('local_sim_create', { opId: await B.uuid(), code: 'SKU-000003', qty: 1 })
  step('N3. no commercial or simulated operation exists in the POS preparation build', !simBlocked.ok && /PREPARATION_ONLY/.test(simBlocked.e), simBlocked.e)

  B.faults.cutNthSync = 2
  const t1 = Date.now()
  const cut = await sync()
  const mid = (await inv('sync_status')).v.status
  const blocked = await search('SKU-000010')
  step('N4. interrupted download: state DOWNLOADING and commercial reads refused (no partial catalog is usable)', cut.v.summary.pull.error === 'UNREACHABLE' && mid.projection?.state === 'DOWNLOADING' && /PROJECTION_INCOMPLETE/.test(blocked.e ?? ''), `${mid.projection?.state} ${blocked.e}`)
  const s1 = await sync()
  out.metrics.initialSyncMs = Date.now() - t1
  const st1 = (await inv('sync_status')).v.status
  const sellable = (await server(`SELECT (SELECT count(*) FROM catalog_product p WHERE company_id='${B.company.id}' AND product_type='SIMPLE') + (SELECT count(*) FROM catalog_product_variant WHERE company_id='${B.company.id}') AS c`))[0].c
  step('N5. resumed from the stored cursor; manifest verified; state COMPLETE; row count equals the server', s1.v.summary.pull.verdict?.state === 'COMPLETE' && st1.projection.state === 'COMPLETE' && st1.catalogItems === Number(sellable), `items=${st1.catalogItems} server=${sellable} ${out.metrics.initialSyncMs} ms`)
  out.metrics.workingSetMbAfterLoad = workingSetMb()

  const truth = async (sku) => (await server(`SELECT p.price::text, p.price_version FROM catalog_product p WHERE p.company_id='${B.company.id}' AND p.sku='${sku}'`))[0]
  let allMatch = true
  for (const i of [3, 4, 5, 7, 11, 12, 13, 23, Math.floor(N / 2) | 1, N - 1].filter((i) => i % 10 !== 0 && i !== 1 && i !== 2 && i < N)) {
    const r = (await search(`SKU-${pad(i)}`)).v.items[0], t = await truth(`SKU-${pad(i)}`)
    if (!r || Number(r.price) !== Number(t.price) || r.priceVersion !== t.price_version || r.taxRate !== '16.0000' || r.taxIncluded !== true || r.currency !== 'MXN') allMatch = false
  }
  const bar = (await search(`750${String(4).padStart(10, '0')}`)).v.items[0]
  const vrow = B.vrows[0]
  const variant = (await search(vrow.barcode)).v.items[0]
  step('N6. local lookups equal the server: price, price version, tax rate and inclusion, currency; barcode and variant barcode resolve', allMatch && bar?.sku === 'SKU-000004' && variant?.variantLabel === 'Chica' && Number(variant.price) === 20, `${bar?.sku} ${variant?.variantLabel}`)
  // Integrated timings (binary + IPC + DOM), not the Rust bench: each query typed into the reference UI.
  const uiMs = async (q) => page.evaluate(async (query) => {
    const ul = document.getElementById('results'); const t0 = performance.now()
    document.getElementById('q').value = query; document.getElementById('search').click()
    await new Promise((r) => { const done = () => { if (ul.querySelectorAll('li').length) { mo.disconnect(); r() } }; const mo = new MutationObserver(done); mo.observe(ul, { childList: true }); done() })
    await new Promise((r) => requestAnimationFrame(() => r()))
    return performance.now() - t0
  }, q)
  const avg = async (qs) => { const v = []; for (const q of qs) v.push(await uiMs(q)); v.sort((x, y) => x - y); return { p50: Number(v[Math.floor(v.length / 2)].toFixed(1)), max: Number(v.at(-1).toFixed(1)) } }
  const sample = (n) => Array.from({ length: n }, (_, i) => 1 + ((i * 37) % Math.max(N - 1, 1))).map((i) => (i % 10 === 0 ? i + 1 : i))
  out.metrics.ui = { exactSku: await avg(sample(20).map((i) => `SKU-${pad(i)}`)), barcode: await avg(sample(20).map((i) => `750${String(i).padStart(10, '0')}`)), partialName: await avg(Array.from({ length: 10 }, (_, i) => `ndu ${i}`).map(() => 'ndu')), prefixName: await avg(Array.from({ length: 10 }, (_, i) => `Producto ${i + 1}`)) }
  out.metrics.slowest = await page.evaluate(async () => { const r = []; for (let i = 0; i < 24; i++) { const q = `SKU-${String(1 + i + Math.floor(i / 9)).padStart(6, '0')}`; const t0 = performance.now(); const v = await window.runly.invoke('local_catalog_search', { query: q, limit: 8 }); r.push([q, Number((performance.now() - t0).toFixed(1)), v.items?.length, v.items?.[0]?.sku]) } return r.sort((x, y) => y[1] - x[1]).slice(0, 4) })
  out.metrics.ipc = await page.evaluate(async () => { const t = (n, f) => async () => { const t0 = performance.now(); for (let i = 0; i < n; i++) await f(i); return (performance.now() - t0) / n }; return { exactSku: await t(30, (i) => window.runly.invoke('local_catalog_search', { query: `SKU-${String(1 + i + Math.floor(i / 9)).padStart(6, '0')}`, limit: 8 }))(), skuPrefix: await t(15, () => window.runly.invoke('local_catalog_search', { query: 'SKU-0000', limit: 8 }))(), partial: await t(30, () => window.runly.invoke('local_catalog_search', { query: 'ndu', limit: 8 }))(), page: await t(30, () => window.runly.invoke('local_catalog_search', { query: '', limit: 50 }))() } })
  const hid = (await server(`SELECT sku FROM catalog_product WHERE id='${hiddenId}'`))[0].sku, ina = (await server(`SELECT sku FROM catalog_product WHERE id='${inactiveId}'`))[0].sku
  const [hx, ix] = [(await search(hid)).v.items[0], (await search(ina)).v.items[0]]
  step('N7. inactive and outlet-hidden products: text search omits them; an exact code returns the row flagged active=false so the till can refuse it', hx?.active === false && ix?.active === false && !(await search('Producto 2 ')).v.items.some((x) => x.sku === ina), `${hid} ${ina}`)

  // ---- Cold start with the instance unreachable ----
  await kill(); B.faults.offline = true
  out.metrics.coldStartMs = await launch()
  const st2 = (await inv('identity_status')).v
  await inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier })
  const off = await search('SKU-000005'), offSync = await sync()
  step('N8. cold start with the instance down: identity, PIN login and the real catalog work; sync reports UNREACHABLE without harming data', st2.provisioned && off.v.items[0]?.sku === 'SKU-000005' && offSync.v.summary.pull.error === 'UNREACHABLE' && (await search('SKU-000005')).v.items.length === 1, `coldStart ${out.metrics.coldStartMs} ms`)
  const files = readdirSync(DATA).filter((f) => statSync(join(DATA, f)).isFile())
  const dbBytes = files.filter((f) => f.startsWith('store.db')).map((f) => readFileSync(join(DATA, f)).toString('latin1')).join('')
  out.metrics.dataDirKiB = Math.round(files.reduce((a, f) => a + statSync(join(DATA, f)).size, 0) / 1024)
  step('N9. at rest (honest): catalog fields ARE readable in store.db (public commercial data); identity files hold no PIN, token or key in clear', dbBytes.includes('Producto 3') && !files.filter((f) => !f.startsWith('store.db') && f !== 'audit.log').some((f) => [PIN.cashier, PIN.supervisor, 'lab-pass', 'lab-token'].some((x) => readFileSync(join(DATA, f)).toString('latin1').includes(x))), files.join(','))

  // ---- Incremental changes ----
  B.faults.offline = false
  const cheap = B.ids.simple[5], toDisable = B.ids.simple[6], toHide = B.ids.simple[7], toDelete = B.ids.simple[8]
  await B.db.catalogProduct.update({ where: { id: cheap }, data: { price: 5.5, priceVersion: { increment: 1 } } })
  await B.db.catalogProduct.update({ where: { id: toDisable }, data: { enabled: false } })
  await B.db.catalogPosAvailability.create({ data: { companyId: B.company.id, productId: toHide, outletId: B.outletA, enabled: false } })
  const fresh = await B.db.catalogProduct.create({ data: { id: await B.uuid(), companyId: B.company.id, categoryId: null, name: 'Producto nuevo', slug: 'nuevo-1', sku: 'SKU-NEW-1', barcode: '7509999999999', price: 42, currency: 'MXN' } })
  const skuOf = async (id) => (await server(`SELECT sku FROM catalog_product WHERE id='${id}'`))[0].sku
  const i1 = await sync()
  step('N10. incremental sync touches only what changed (4 products) and verifies against the manifest', i1.v.summary.pull.verdict?.state === 'COMPLETE' && i1.v.summary.pull.applied.upserts === 4, JSON.stringify(i1.v.summary.pull))
  const [pc, pd, ph, pn] = [(await search(await skuOf(cheap))).v.items[0], (await search(await skuOf(toDisable))).v.items, (await search(await skuOf(toHide))).v.items, (await search('SKU-NEW-1')).v.items[0]]
  step('N11. price change applied, inactivation applied, outlet hide applied, new product searchable', Number(pc?.price) === 5.5 && pc.priceVersion === 2 && pd[0]?.active === false && ph[0]?.active === false && pn?.name === 'Producto nuevo', `${pc?.price} v${pc?.priceVersion}`)
  const delSku = await skuOf(toDelete)
  await B.db.catalogProduct.deleteMany({ where: { id: toDelete } })
  const i2 = await sync()
  const blockedAfterDelete = await search('SKU-000010')
  step('N12. a hard-deleted product is detected by the manifest: the update is rejected as a whole and the previous complete catalog keeps serving', i2.v.summary.pull.verdict?.activated === false && i2.v.summary.pull.verdict?.rejected === 'MANIFEST_MISMATCH' && !blockedAfterDelete.e, JSON.stringify(i2.v.summary.pull.verdict))
  const i3 = await sync()
  const gone = await search(delSku)
  step('N13. the full pass drops the deleted product and the catalog is usable again', i3.v.summary.pull.verdict?.state === 'COMPLETE' && !gone.v.items.length && (await search('SKU-000011')).v.items.length === 1, JSON.stringify(i3.v.summary.pull.verdict))
  const aVar = B.vrows.at(-1)
  await B.db.catalogProductVariant.delete({ where: { id: aVar.id } })
  const i4 = await sync(), i5 = await sync()
  step('N14. a hard-deleted variant (no version change at all) is caught through the variant digest and removed', i4.v.summary.pull.verdict?.activated === false && i5.v.summary.pull.verdict?.activated === true && !(await search(aVar.barcode)).v.items.length, `${i4.v.summary.pull.verdict?.rejected}->${i5.v.summary.pull.verdict?.mode}`)

  // ---- Simulated time (NOT 30 real days) ----
  const probe = async (label) => { const a = (await inv('identity_status')).v; const s = await search('SKU-000005'); return { label, auth: a.authorization ?? a.mode ?? null, read: s.ok && s.v.ok !== false && s.v.items?.length === 1, reason: s.v?.reason ?? s.e ?? null } }
  const tl = []
  for (const days of [VAL - 1, VAL + 1, VAL + 5]) { await kill(); await launch(days * DAY); const lg = await inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier }); const p = await probe(`+${days}d`); p.login = lg.ok ? (lg.v.ok === false ? lg.v.reason : 'ok') : lg.e; tl.push(p) }
  step(`T1. simulated clock (NOT ${VAL} real days): readable at +${VAL - 1}d (valid) and +${VAL + 1}d (read grace), refused at +${VAL + 5}d (expired)`, tl[0].read && tl[1].read && !tl[2].read, JSON.stringify(tl))
  B.clock.offset = (VAL + 5) * DAY
  const ren = await inv('identity_renew', { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass' })
  await inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier })
  const afterRenew = await probe('renewed'), syncAfter = await sync()
  step(`T2. reconnecting at +${VAL + 5}d (both clocks moved) renews the grant; reads and sync work again`, ren.ok && afterRenew.read && syncAfter.v?.summary?.pull?.error === undefined, `${JSON.stringify(ren.v ?? ren.e).slice(0, 100)} ${JSON.stringify(afterRenew)}`)

  // ---- Settings change reaches every product; revocation stops downloads ----
  await B.db.posSettings.updateMany({ where: { companyId: B.company.id }, data: { defaultTaxRate: 8 } })
  const sNow = await sync()
  const r8 = (await search('SKU-000005')).v.items[0]
  step('N15. a company tax-rate change re-delivers the catalog with the new rate', sNow.v.summary.pull.verdict?.state === 'COMPLETE' && r8?.taxRate === '8.0000', `${r8?.taxRate}`)
  const devId = (await inv('identity_status')).v.deviceId
  await B.service.revoke({ companyId: B.company.id, actorId: B.users.admin, deviceId: devId, reason: 'lab' })
  const rev = await sync()
  step('N16. revoked on the server: the next download is refused (HTTP_410)', rev.v.summary.pull.error === 'HTTP_410', JSON.stringify(rev.v.summary.pull))

  out.metrics.products = N
  out.metrics.sellableRows = Number(sellable)
  console.log(JSON.stringify(out.metrics))
  console.log(failed ? 'REAL LAB FAILED' : 'REAL LAB OK')
} catch (e) { failed = true; console.error('LAB ERROR', e) }
finally { await kill().catch(() => {}); await B.stop(); rmSync(DATA, { recursive: true, force: true }); process.exitCode = failed ? 1 : 0 }
