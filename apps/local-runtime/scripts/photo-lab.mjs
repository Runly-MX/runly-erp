// AirFlow Delivery 2 lab: product photos on the REAL Windows POS binary against the REAL offline-device routers over a
// disposable PostgreSQL, with an in-memory object store standing in for Supabase Storage (offline-real-backend.mjs).
// Sync fetches verified thumbnails into the register's bounded cache; the AirFlow grid shows them, offline too;
// a broken source or a damaged cache entry only ever means the monogram. Synthetic data only; never touches 4010/5173.
//   sh .artifacts/airflow-e1/rebuild.sh   (or the debug build in the card-lab header)
//   node apps/local-runtime/scripts/photo-lab.mjs     LAB_SHOTS=<dir>
import { spawn, execFileSync } from 'node:child_process'
import { rmSync, mkdirSync, cpSync } from 'node:fs'
import { createRequire } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { preflightOrExit } from './lab-preflight.mjs'

const sharp = createRequire(resolve('apps/api/package.json'))('sharp')
const DEBUG_EXE = resolve(process.env.LAB_EXE ?? 'apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(DEBUG_EXE, { kind: 'debug' })
const ROOT = join(tmpdir(), `runly-photo-lab-${process.pid}`)
const SHOTS = process.env.LAB_SHOTS ?? join(tmpdir(), 'runly-photo-shots')
const CDP = await freeLabPort()
const PIN = { cashier: '735204' }
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 300)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 150) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }

mkdirSync(SHOTS, { recursive: true })
const storage = new Map()
const B = await startRealBackend({ products: 50, storage })
const A = B.company.id

let app, browser, page
async function launch() {
  app = spawn(DEBUG_EXE, [], { env: { ...process.env, RUNLY_LR_DATA_DIR: join(ROOT, 'data'), WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'wv2'), RUNLY_LR_FAULT: '', WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok, 60000)
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`), 30000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyPos && window.runlyTill), null, { timeout: 30000 })
}
async function kill() {
  await browser?.close().catch(() => {})
  try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
  await until(async () => { try { await fetch(`http://127.0.0.1:${CDP}/json/version`); return false } catch { return true } }, 20000)
  await sleep(600)
}
const inv = (c, a) => page.evaluate(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [c, a]).catch((e) => ({ ok: false, e: String(e) }))
const sync = () => inv('sync_run', { baseUrl: B.apiUrl, real: true })
const login = async () => { await inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier }); await page.evaluate(() => window.runly.refresh()); await sleep(500) }
const shot = async (name) => { for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); await page.screenshot({ path: join(SHOTS, `photo-${name}-${scheme}.png`) }) } await page.emulateMedia({ colorScheme: null }) }
/** sku -> 'img' | 'mono' for the tiles on screen, once the photo pass settled. */
const tiles = (skus) => page.evaluate((skus) => Object.fromEntries(skus.map((s) => { const t = document.querySelector(`#grid .tile[data-sku="${s}"]`); return [s, !t ? 'none' : t.querySelector('img.tile-pic') ? 'img' : 'mono'] })), skus)
const reloadGrid = async () => { await page.evaluate(() => window.runly.refresh()); await sleep(1500) }
// A copy of the live data folder (with its WAL): the running app keeps store.db locked.
const cache = () => { const c = join(ROOT, `peek-${Date.now()}`); cpSync(join(ROOT, 'data'), c, { recursive: true }); const d = new DatabaseSync(join(c, 'store.db')); try { return d.prepare('SELECT ref, size FROM catalog_image ORDER BY ref').all() } finally { d.close(); rmSync(c, { recursive: true, force: true }) } }

try {
  rmSync(ROOT, { recursive: true, force: true }); mkdirSync(ROOT, { recursive: true })
  const T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: A, outletId: B.outletA, name: 'Caja 1' } })
  const s1 = await fetch(B.apiUrl + '/pos/commercial/series', { method: 'POST', headers: { authorization: 'Bearer lab-token', 'content-type': 'application/json' }, body: JSON.stringify({ outletId: B.outletA, terminalId: T1, code: 'LAB-F01', issuer: 'DEVICE' }) })
  const prods = await Promise.all([3, 4, 5].map((i) => B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[i] } }))) // simple[1] is disabled and simple[2] hidden at outlet A by the backend
  const png = await sharp({ create: { width: 900, height: 700, channels: 3, background: '#d94' } }).png().toBuffer()
  const jpg = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: '#2a7' } }).jpeg().toBuffer()
  const asset = async (key, bytes, mime) => { if (bytes) storage.set(`catalog/${key}`, bytes); return B.db.fileAsset.create({ data: { bucket: 'catalog', objectKey: key, originalName: key, mimeType: mime, sizeBytes: bytes?.length ?? 1000, entityId: A, contentRevision: 1 } }) }
  const [a0, a1, a2] = [await asset('p0.png', png, 'image/png'), await asset('p1.jpg', jpg, 'image/jpeg'), await asset('missing.png', null, 'image/png')]
  for (const [p, a] of [[prods[0], a0], [prods[1], a1], [prods[2], a2]]) await B.db.catalogProduct.update({ where: { id: p.id }, data: { coverAssetId: a.id } })
  const skus = prods.map((p) => p.sku)
  step('S0. lab: three products with covers (a PNG, a large JPEG, one whose object is missing from storage)', s1.status === 200 && skus.every(Boolean), s1.status)

  // ---- F1. Provision and sync: the two real covers arrive as verified WebP thumbnails; the broken one is remembered ----
  await launch()
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: A, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }] } })
  const first = await sync()
  const img = first.v?.summary?.images
  const c1 = cache()
  step('F1. sync fetched the covers: 3 requested, 2 stored (each <= 256 KiB), the missing one failed without blocking the sync', prov.ok && first.ok && img?.requested === 3 && img?.stored === 2 && img?.failed === 1 && c1.length === 2 && c1.every((r) => r.size < 262144), JSON.stringify(img ?? first.e))

  // ---- F2. The AirFlow grid shows the photos; the rest keep their monogram ----
  await login()
  await page.fill('#openFund', '500.00'); await page.press('#openFund', 'Enter')
  await until(async () => (await page.evaluate(() => !document.getElementById('pos').hasAttribute('data-closed'))), 8000)
  await until(async () => (await tiles(skus))[skus[0]] === 'img', 10000)
  const t2 = await tiles(skus)
  step('F2. the grid shows the two photos and the monogram for the product whose photo could not be fetched', t2[skus[0]] === 'img' && t2[skus[1]] === 'img' && t2[skus[2]] === 'mono', JSON.stringify(t2))
  await page.locator(`#grid .tile[data-sku="${skus[0]}"]`).scrollIntoViewIfNeeded(); await shot('grid')

  // ---- F3. Offline restart: the photos are local ----
  await kill(); B.faults.offline = true; await launch(); await login(); await reloadGrid()
  await until(async () => (await tiles(skus))[skus[0]] === 'img', 10000)
  const t3 = await tiles(skus)
  step('F3. with no connection, after a restart, the grid still shows both photos from the cache', t3[skus[0]] === 'img' && t3[skus[1]] === 'img', JSON.stringify(t3))

  // ---- F4. A damaged cache entry is never shown and comes back from the next sync ----
  await kill()
  const ref0 = c1.find((r) => r.ref.startsWith(a0.id)).ref
  { const d = new DatabaseSync(join(ROOT, 'data', 'store.db')); try { d.prepare("UPDATE catalog_image SET bytes = CAST('RIFF0000WEBPdamaged' AS BLOB) WHERE ref = ?").run(ref0) } finally { d.close() } }
  await launch(); await login(); await reloadGrid()
  const t4 = await tiles(skus)
  B.faults.offline = false
  const again = await sync(); await reloadGrid()
  await until(async () => (await tiles(skus))[skus[0]] === 'img', 10000)
  const t4b = await tiles(skus)
  step('F4. a tampered photo fails its SHA-256 on read: the monogram is shown, the entry is dropped and the next sync fetches it again', t4[skus[0]] === 'mono' && t4[skus[1]] === 'img' && again.v?.summary?.images?.stored === 1 && t4b[skus[0]] === 'img', `${JSON.stringify(t4)} ${JSON.stringify(again.v?.summary?.images)} ${JSON.stringify(t4b)}`)

  // ---- F5. A new revision of a cover replaces the cached photo; the old one is pruned ----
  await B.db.fileAsset.update({ where: { id: a1.id }, data: { contentRevision: 2 } })
  await B.db.catalogProduct.update({ where: { id: prods[1].id }, data: { name: `${prods[1].name} ` } })
  const r5 = await sync(); await reloadGrid()
  const c5 = cache()
  step('F5. a new cover revision is fetched and the old revision leaves the cache (only refs the catalog names are kept)', c5.some((r) => r.ref === `${a1.id}.2`) && !c5.some((r) => r.ref === `${a1.id}.1`) && (await tiles(skus))[skus[1]] === 'img', `${JSON.stringify(r5.v?.summary?.images)} ${JSON.stringify(c5.map((r) => r.ref))}`)
} catch (e) { failed = true; console.log('FAIL unexpected', e?.stack ?? e) }
finally { await kill().catch(() => {}); await B.stop(); try { rmSync(ROOT, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }) } catch (e) { console.log(`cleanup: ${ROOT} still locked (${e.code})`) } console.log(failed ? 'PHOTO LAB FAILED' : 'PHOTO LAB OK'); process.exitCode = failed ? 1 : 0 }
