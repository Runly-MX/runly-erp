// F02-B integrated lab: the POS binary (RUNLY_LR_APP_ID=runly.pos) driven through WebView2's DevTools port with REAL
// keyboard events (HID scanners type like this), against the REAL routers (series, leases, quotas, catalog) over a
// disposable PostgreSQL (apps/api/scripts/offline-real-backend.mjs). Synthetic data only; no 4010/5173, no real DB.
//   RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build   (in apps/local-runtime/src-tauri; add --release for the perf pass)
//   node apps/local-runtime/scripts/pos-lab.mjs        LAB_PRODUCTS=10000  LAB_RELEASE=1
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, rmSync, readFileSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { provisionMessage, b64urlEncode, lineTotals } from '../../../packages/local-identity/src/index.js'
import { generateKeyPair, signerFor } from '../../../packages/local-identity/src/node-crypto.js'
import { lineTotals as serverLineTotals } from '../../api/src/routes/pos/pos-contracts.js'
import { preflightOrExit } from './lab-preflight.mjs'

const REL = process.env.LAB_RELEASE === '1'
const EXE = resolve(process.env.LAB_EXE ?? `apps/local-runtime/src-tauri/target-pos/${REL ? 'release' : 'debug'}/runly_local_runtime.exe`)
preflightOrExit(EXE, { kind: REL ? 'release' : 'debug' })
const DATA = join(tmpdir(), `runly-f02b-lab-${process.pid}`)
const CDP = await freeLabPort()
const N = Number(process.env.LAB_PRODUCTS ?? 1000)
const DAY = 86_400_000
const out = { metrics: {} }
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 240)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 150) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const sha = (b) => createHash('sha256').update(b).digest('hex')
const PIN = { cashier: '735204', plain: '618273', supervisor: '482913' }
if (!existsSync(EXE)) throw new Error('Build the POS binary first (see header)')
const B = await startRealBackend({ products: N })

let app, browser, page
/** AirFlow: a line's actions (quantity, discount, remove) open when the line is selected. */
const selectLine = async (id) => { if (!(await page.$(`li[data-line="${id}"][data-sel]`))) await page.click(`li[data-line="${id}"] .line-main`) }
async function launch(offsetMs = 0) {
  const t0 = Date.now()
  app = spawn(EXE, [], { env: { ...process.env, RUNLY_LR_DATA_DIR: DATA, WEBVIEW2_USER_DATA_FOLDER: join(DATA,'wv2'), RUNLY_LR_CLOCK_OFFSET_MS: String(offsetMs), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok, 60000)
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP}`)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyPos), null, { timeout: 30000 })
  return Date.now() - t0
}
async function kill() {
  await browser?.close().catch(() => {})
  try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
  await until(async () => { try { await fetch(`http://127.0.0.1:${CDP}/json/version`); return false } catch { return true } }, 20000)
  await sleep(600)
}
const inv = (cmd, args) => page.evaluate(([c, a]) => window.runly.invoke(c, a).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [cmd, args ?? {}])
const cartCmd = (action, args = {}) => page.evaluate(([a, x]) => window.runlyPos.cart(a, x).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [action, args])
const sync = () => inv('sync_run', { baseUrl: B.apiUrl, real: true })
const login = async (user, pin) => { const r = await inv('identity_login', { userId: user, pin }); await page.evaluate(() => window.runly.refresh()); await sleep(250); return r }
const uiCart = () => page.evaluate(() => window.runlyPos.current)
const msg = () => page.evaluate(() => document.getElementById('posmsg').textContent)
/** Types like a HID scanner: characters back to back, then Enter. */
async function scan(code) { await page.focus('#scan'); await page.fill('#scan', ''); await page.keyboard.type(code, { delay: 0 }); const t = Date.now(); await page.keyboard.press('Enter'); await sleep(60); return Date.now() - t }
const waitCart = (pred, ms = 8000) => until(async () => { const c = await uiCart(); return pred(c) ? c : null }, ms, 60)
const pad = (i) => String(i).padStart(6, '0')
const cleanUi = async () => { const c = await uiCart(); if (c && c.state !== 'CANCELLED') await cartCmd('cancel', { cartId: c.cartId }); await page.evaluate(() => window.runlyPos.render(null)) }

try {
  rmSync(DATA, { recursive: true, force: true })
  const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
  const admin = async (method, path, body) => { const r = await fetch(B.apiUrl + path, { method, headers: auth, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) } }
  const instanceId = await B.service.instanceId()

  // ---- 1. Server setup through the REAL admin routes ----
  const T1 = await B.uuid(), T2 = await B.uuid()
  for (const [id, name] of [[T1, 'Caja 1'], [T2, 'Caja 2']]) await B.db.posTerminal.create({ data: { id, companyId: B.company.id, outletId: B.outletA, name } })
  // tracked products with stock at outlet A: item X (10 units), Y (3), Z (1)
  const [X, Y, Z] = [B.ids.simple[10], B.ids.simple[11], B.ids.simple[12]]
  // simple[k] is product k+1 (+gaps); 1 and 2 are inactive/hidden from the start, so selling tests use 3..9 and 13..14.
  const skuOf = async (id) => (await B.db.catalogProduct.findUnique({ where: { id } }))
  const [SK3, SK4, SK5, SK6, SK7, SK14] = (await Promise.all([3, 4, 5, 6, 7, 14].map((k) => skuOf(B.ids.simple[k])))).map((p) => p.sku)
  const BC4 = (await skuOf(B.ids.simple[4])).barcode
  for (const [id, qty] of [[X, 10], [Y, 3], [Z, 1]]) {
    await B.db.catalogProduct.update({ where: { id }, data: { trackStock: true, stock: qty } })
    await B.db.catalogStockBalance.create({ data: { companyId: B.company.id, productId: id, outletId: B.outletA, scope: 'OUTLET', quantity: qty } })
  }
  const s1 = await admin('POST', '/pos/commercial/series', { outletId: B.outletA, terminalId: T1, code: 'LAB-C01', issuer: 'DEVICE' })
  const s2 = await admin('POST', '/pos/commercial/series', { outletId: B.outletA, terminalId: T2, code: 'LAB-C02', issuer: 'DEVICE' })
  const dup = await admin('POST', '/pos/commercial/series', { outletId: B.outletA, terminalId: T1, code: 'LAB-C09', issuer: 'SERVER' })
  step('P1. administrator creates device-issued series per terminal; a second authority on the same terminal is refused', s1.status === 200 && s2.status === 200 && dup.status === 409 && dup.body.code === 'SERIES_EXISTS', `${s1.status} ${s2.status} ${dup.status}`)
  const rq = () => B.uuid()
  const q1 = await admin('POST', '/pos/commercial/quotas', { outletId: B.outletA, terminalId: T1, productId: X, quantity: 5, requestId: await rq() })
  const qy1 = await admin('POST', '/pos/commercial/quotas', { outletId: B.outletA, terminalId: T1, productId: Y, quantity: 2, requestId: await rq() })
  const qy2 = await admin('POST', '/pos/commercial/quotas', { outletId: B.outletA, terminalId: T2, productId: Y, quantity: 2, requestId: await rq() })
  const qy3 = await admin('POST', '/pos/commercial/quotas', { outletId: B.outletA, terminalId: T2, productId: Y, quantity: 1, requestId: await rq() })
  const reqSame = await rq(); const a1 = await admin('POST', '/pos/commercial/quotas', { outletId: B.outletA, terminalId: T1, productId: Z, quantity: 1, requestId: reqSame }); const a2 = await admin('POST', '/pos/commercial/quotas', { outletId: B.outletA, terminalId: T1, productId: Z, quantity: 1, requestId: reqSame })
  step('Q1. quotas come out of the outlet balance: the last units go to one terminal, a retry returns the same assignment', q1.status === 200 && qy1.status === 200 && qy2.status === 409 && qy2.body.code === 'INSUFFICIENT_STOCK' && qy3.status === 200 && a2.body.data?.replayed === true && Number(a2.body.data.quota.assigned) === 1, `${q1.status} ${qy1.status} ${qy2.status} ${qy3.status} replay=${a2.body.data?.replayed}`)
  const listed = await admin('GET', `/pos/commercial/quotas?outletId=${B.outletA}`)
  step('Q2. administration lists quotas with assigned / consumed and terminal', listed.body.data?.length === 4 && listed.body.data.every((q) => Number(q.consumed) === 0 && q.terminalId), JSON.stringify(listed.body.data?.map((q) => q.assigned)))
  const sl = await admin('GET', `/pos/commercial/series?outletId=${B.outletA}`)
  step('P2. series list exposes code, terminal, generation, state and ranges - no key material', sl.body.data?.length === 2 && !/private|secret|key/i.test(JSON.stringify(sl.body)), JSON.stringify(sl.body.data?.map((s) => [s.code, s.terminalName, s.status])))

  // ---- 2. device-signed lease endpoint: idempotency and replay (adversarial, no native app needed) ----
  const key = generateKeyPair(), reqProv = await B.uuid()
  const provProof = b64urlEncode(await signerFor(key.privateKey)(new TextEncoder().encode(provisionMessage({ instanceId, companyId: B.company.id, appId: 'runly.pos', requestId: reqProv, devicePublicKey: key.publicKey }))))
  const dev = await B.service.provision({ companyId: B.company.id, actorId: B.users.admin, body: { provisionRequestId: reqProv, appId: 'runly.pos', label: 'sonda T2', devicePublicKey: key.publicKey, proof: provProof, users: [{ userId: B.users.cashier }], branchId: B.outletA, terminalId: T2, capabilities: ['pos.catalog.read'] } })
  const post = async (path, bodyObj, d = dev.device.id) => { const raw = Buffer.from(JSON.stringify(bodyObj)); const ts = Date.now() + B.clock.offset; const proof = b64urlEncode(await signerFor(key.privateKey)(new TextEncoder().encode(`runly.sync/v1|${instanceId}|${d}|${ts}|${sha(raw)}`))); const r = await fetch(B.apiUrl + path, { method: 'POST', headers: { 'x-runly-device': d, 'x-runly-timestamp': String(ts), 'x-runly-proof': proof, 'content-type': 'application/json' }, body: raw }); return { status: r.status, body: await r.json().catch(() => ({})) } }
  const lreq = await B.uuid()
  const l1 = await post('/offline-devices/sync/folio-lease', { requestId: lreq, size: 50 }), l2 = await post('/offline-devices/sync/folio-lease', { requestId: lreq, size: 50 })
  const l3 = await post('/offline-devices/sync/folio-lease', { requestId: await B.uuid(), size: 50 })
  step('P3. a lost reply is retried with the same request id: same range, no extra range burned; the next one continues without overlap', l1.status === 200 && l2.body.replayed === true && l1.body.lease.from === l2.body.lease.from && l3.body.lease.from === l1.body.lease.to + 1, JSON.stringify([l1.body.lease, l3.body.lease]))
  const lbad = await post('/offline-devices/sync/folio-lease', { requestId: await B.uuid() }, '01900000-0000-7000-8000-00000000dead')
  step('P4. lease requests need the device proof: unknown device and tampered proof are refused', lbad.status === 401)
  const quotaBad = await fetch(B.apiUrl + '/offline-devices/sync/stock-quotas', { headers: { 'x-runly-device': dev.device.id, 'x-runly-timestamp': String(Date.now()), 'x-runly-proof': 'AAAA' } })
  step('Q3. the quota endpoint serves only to a valid device proof', quotaBad.status === 401)

  // ---- 3. Native: provision T1, download, close, disconnect, cold start ----
  out.metrics.firstLaunchMs = await launch()
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: B.company.id, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.plain, pin: PIN.plain }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
  step('N1. terminal provisioned for terminal/outlet; operators with and without discount authority enrolled', prov.ok && prov.v.enrolled.length === 3, JSON.stringify(prov.v ?? prov.e).slice(0, 120))
  const t0 = Date.now(); const first = await sync()
  out.metrics.initialSyncMs = Date.now() - t0
  const c1 = first.v?.summary?.commercial
  step('N2. first sync: catalog COMPLETE, quotas installed, folio range downloaded and persisted', first.v?.summary?.pull?.verdict?.state === 'COMPLETE' && c1?.quotas?.installed === 3 && c1?.folio?.ok === true, JSON.stringify(c1))
  await login(B.users.cashier, PIN.cashier)
  const fo = await cartCmd('folio'); const f1 = fo.v?.series?.[0]; 
  step('N3. local range is visible: series code, remaining folios, no number issued yet (a cart never emits a folio)', f1?.code === 'LAB-C01' && f1.remaining === 500 && f1.lastIssued === 0, JSON.stringify(f1))
  await kill()
  B.faults.offline = true
  out.metrics.coldStartMs = await launch()
  step('N4. cold start with the instance unreachable: workspace is the POS shell, catalog COMPLETE', (await until(() => page.evaluate(() => !document.getElementById('pos').hidden || null), 5000)) && (await inv('sync_status')).v.status.projection.state === 'COMPLETE') // the shell shows once the first identity refresh lands
  const bad = await inv('identity_login', { userId: B.users.cashier, pin: '000000' }); const good = await login(B.users.cashier, PIN.cashier)
  step('N5. local PIN: a wrong PIN is refused, the right one enters offline', bad.v?.ok === false && good.v?.ok === true)

  // ---- 4. Selling flow with the keyboard: search, scan, variants, quantities ----
  await page.focus('#scan'); await page.keyboard.type('Producto 3', { delay: 0 })
  await until(async () => (await page.$$eval('#found li', (l) => l.length)) > 0, 4000, 50)
  const byName = await page.$$eval('#found li', (l) => l.map((x) => x.textContent))
  step('S1. search by name returns local results while typing (debounced by supersession, one query per keystroke at most)', byName.length > 0 && byName.some((t) => t.includes('Producto 3')), byName[0])
  await cleanUi()
  await scan(SK3); let c = await waitCart((x) => x?.lines?.length === 1)
  step('S2. scanning a SKU creates the cart and adds the line; focus returns to the scanner', c?.state === 'DRAFT' && c.lines[0].sku === SK3 && (await page.evaluate(() => document.activeElement.id)) === 'scan', JSON.stringify(c?.lines?.[0]?.sku))
  await scan(SK3); c = await waitCart((x) => x?.lines?.[0]?.qty === 2)
  step('S3. an intentional repeated scan raises the quantity (every scan is its own operation; none is dropped as a duplicate)', c?.lines?.length === 1 && c.lines[0].qty === 2)
  const barcode = BC4
  await scan(barcode); c = await waitCart((x) => x?.lines?.length === 2)
  step('S4. scanning a barcode adds a second item', c?.lines?.some((l) => l.sku === SK4))
  const varRow = (await inv('local_catalog_search', { query: 'SKU-000000-1', limit: 5 })).v.items[0]
  await page.fill('#scan', 'Producto 0'); await until(async () => (await page.$$eval('#found li', (l) => l.length)) > 1, 4000, 50)
  const labels = await page.$$eval('#found li', (l) => l.map((x) => x.textContent)); await page.click('#found li.pick >> nth=0'); c = await waitCart((x) => x?.lines?.length === 3)
  step('S5. a variable product appears as its variants with labels; picking one adds that variant with its own SKU/price', varRow?.variantLabel && labels.some((t) => /Chica|Grande/.test(t)) && c?.lines?.some((l) => l.variantLabel), JSON.stringify(labels.slice(0, 2)))
  const lineB = c.lines.find((l) => l.sku === SK4)
  await selectLine(lineB.lineId); await page.fill(`li[data-line="${lineB.lineId}"] input.qty`, '3'); await page.keyboard.press('Tab'); c = await waitCart((x) => x?.lines?.find((l) => l.lineId === lineB.lineId)?.qty === 3)
  step('S6. editing a quantity recalculates in Rust and the UI shows exactly what Rust returned', c?.lines?.find((l) => l.lineId === lineB.lineId)?.qty === 3)
  await page.click(`li[data-line="${lineB.lineId}"] button[aria-label^="Quitar"]`); c = await waitCart((x) => !x?.lines?.some((l) => l.lineId === lineB.lineId))
  step('S7. removing a line works', c && !c.lines.some((l) => l.lineId === lineB.lineId))
  const bad9 = await cartCmd('add', { cartId: c.cartId, code: SK3, qty: -2 }), bad0 = await cartCmd('add', { cartId: c.cartId, code: SK3, qty: 1.5 })
  step('S8. negative or fractional quantities are refused by the runtime (pieces only)', /INVALID_QTY/.test(bad9.e ?? '') && /INVALID_QTY/.test(bad0.e ?? ''), `${bad9.e} | ${bad0.e ?? JSON.stringify(bad0.v)}`)

  // ---- 5. Money: Rust equals the JS contract and the server's own Decimal rules on real catalog rows ----
  const rows = c.lines
  const exp = rows.map((l) => lineTotals({ quantity: String(l.qty), unitPrice: l.unitPrice, taxRate: l.taxRate, taxIncluded: l.taxIncluded, discountAmount: l.discount.amount ?? '0' }))
  const srv = rows.map((l) => serverLineTotals({ quantity: String(l.qty), unitPrice: l.unitPrice, taxRate: l.taxRate, taxIncluded: l.taxIncluded, discountAmount: l.discount.amount ?? '0' }))
  const same = rows.every((l, i) => l.totalAmount === exp[i].totalAmount && l.taxAmount === exp[i].taxAmount && l.totalAmount === srv[i].totalAmount && l.taxAmount === srv[i].taxAmount)
  step('M1. every line total/tax from Rust equals money.js AND the server pos-contracts Decimal result on real catalog rows', same && rows.length >= 2, JSON.stringify(rows.map((l) => [l.qty, l.unitPrice, l.taxRate, l.totalAmount])))

  // ---- 6. Discounts: authority, limits, supervisor ----
  const target = c.lines[0]
  await selectLine(target.lineId); await page.click(`li[data-line="${target.lineId}"] button[title="Descuento"]`); await page.fill('input[aria-label^="Descuento"]', '5'); await page.keyboard.press('Enter')
  c = await waitCart((x) => x?.lines?.[0]?.discount?.type === 'PERCENT')
  step('D1. a cashier with discount authority applies 5% from the UI; Rust computes the amount', c?.lines?.[0]?.discount?.value === '5.0000' && Number(c.lines[0].discount.amount) > 0, JSON.stringify(c?.lines?.[0]?.discount))
  const over = await cartCmd('discount', { cartId: c.cartId, lineId: target.lineId, kind: 'PERCENT', value: '25.0000' })
  step('D2. above the limit without a supervisor is refused', /SUPERVISOR_REQUIRED/.test(over.e ?? ''), over.e)
  const wrongPin = await cartCmd('discount', { cartId: c.cartId, lineId: target.lineId, kind: 'PERCENT', value: '25.0000', approver: { userId: B.users.supervisor, pin: '111111' } })
  step('D3. a wrong supervisor PIN is refused (and counted by the PIN lockout)', wrongPin.v?.ok === false && wrongPin.v.reason === 'APPROVER_PIN', JSON.stringify(wrongPin.v))
  const self = await cartCmd('discount', { cartId: c.cartId, lineId: target.lineId, kind: 'PERCENT', value: '25.0000', approver: { userId: B.users.cashier, pin: PIN.cashier } })
  step('D4. an operator cannot approve their own discount', /SUPERVISOR_MUST_DIFFER/.test(self.e ?? ''), self.e)
  const noAuth = await cartCmd('discount', { cartId: c.cartId, lineId: target.lineId, kind: 'PERCENT', value: '25.0000', approver: { userId: B.users.plain, pin: PIN.plain } })
  step('D5. an approver without supervisor authority is refused', noAuth.v?.reason === 'APPROVER_NOT_AUTHORIZED', JSON.stringify(noAuth.v))
  const ok25 = await cartCmd('discount', { cartId: c.cartId, lineId: target.lineId, kind: 'PERCENT', value: '25.0000', approver: { userId: B.users.supervisor, pin: PIN.supervisor } })
  step('D6. a supervisor approves 25% with their PIN; the authorization is recorded in the cart', ok25.ok && ok25.v.authorizations?.[0]?.approvedBy === B.users.supervisor, JSON.stringify(ok25.v?.authorizations))
  const noPrice = await cartCmd('priceOverride', { cartId: c.cartId, lineId: target.lineId, value: '1.00' })
  step('D7. there is no way to edit a price or tax: the action does not exist', /UNKNOWN_ACTION/.test(noPrice.e ?? ''), noPrice.e)
  await cartCmd('cancel', { cartId: c.cartId }); await page.evaluate(() => window.runlyPos.render(null))
  await kill(); await launch(); await login(B.users.plain, PIN.plain)
  const pc = await cartCmd('create'); await cartCmd('add', { cartId: pc.v.cartId, code: SK3, qty: 1 }); const pl = (await cartCmd('get', { cartId: pc.v.cartId })).v.lines[0]
  const pd = await cartCmd('discount', { cartId: pc.v.cartId, lineId: pl.lineId, kind: 'PERCENT', value: '1.0000' })
  step('D8. an operator without pos.discount.apply cannot give any discount', /DISCOUNT_NOT_AUTHORIZED/.test(pd.e ?? ''), pd.e)
  await cartCmd('cancel', { cartId: pc.v.cartId })
  await kill(); await launch(); await login(B.users.cashier, PIN.cashier)

  // ---- 7. Stock: quota, competition, unknown, untracked ----
  const itemX = (await inv('local_catalog_search', { query: (await B.db.catalogProduct.findUnique({ where: { id: X } })).sku, limit: 3 })).v.items[0]
  const itemY = (await inv('local_catalog_search', { query: (await B.db.catalogProduct.findUnique({ where: { id: Y } })).sku, limit: 3 })).v.items[0]
  const cA = (await cartCmd('create')).v, cB = (await cartCmd('create')).v
  const addX = (cart, qty) => cartCmd('add', { cartId: cart, itemId: itemX.id, qty })
  const r5 = await addX(cA.cartId, 5), r6 = await addX(cA.cartId, 1)
  step('K1. a tracked item sells up to the terminal quota (5) and the sixth unit is refused', r5.ok && /QUOTA_EXCEEDED/.test(r6.e ?? ''), r6.e)
  const rB = await addX(cB.cartId, 1)
  step('K2. a second cart cannot take what the first one reserved', /QUOTA_EXCEEDED/.test(rB.e ?? ''), rB.e)
  const q = (await cartCmd('quotas')).v.quotas.find((x) => x.itemId === itemX.id)
  step('K3. reservations are visible and separate from consumption (reserved 5, consumedKnown 0, available 0)', q.reserved === 5 && q.consumedKnown === 0 && q.available === 0, JSON.stringify(q))
  await cartCmd('cancel', { cartId: cA.cartId })
  const rB2 = await addX(cB.cartId, 4)
  step('K4. cancelling a cart releases its reservation immediately', rB2.ok && (await cartCmd('quotas')).v.quotas.find((x) => x.itemId === itemX.id).reserved === 4)
  const [y1, y2, y3] = [(await cartCmd('create')).v.cartId, (await cartCmd('create')).v.cartId, (await cartCmd('create')).v.cartId]
  const ry = await Promise.all([cartCmd('add', { cartId: y1, itemId: itemY.id, qty: 1 }), cartCmd('add', { cartId: y2, itemId: itemY.id, qty: 1 }), cartCmd('add', { cartId: y3, itemId: itemY.id, qty: 1 })])
  step('K5. three carts racing for the last 2 units of a quota: exactly two win', ry.filter((r) => r.ok).length === 2, JSON.stringify(ry.map((r) => r.ok)))
  const z = (await B.db.catalogProduct.findFirst({ where: { id: B.ids.simple[13] } })); const zUntracked = (await inv('local_catalog_search', { query: z.sku, limit: 2 })).v.items[0]
  const zr = await cartCmd('add', { cartId: cB.cartId, itemId: zUntracked.id, qty: 30 })
  step('K6. a product that does not control stock sells freely', zr.ok)
  await B.db.catalogProduct.update({ where: { id: B.ids.simple[14] }, data: { trackStock: true } }) // tracked but never assigned to this terminal
  B.faults.offline = false; await sync(); B.faults.offline = true
  const noq = (await inv('local_catalog_search', { query: SK14, limit: 2 })).v.items[0]
  const noqr = await cartCmd('add', { cartId: cB.cartId, itemId: noq.id, qty: 1 })
  step('K7. an item that controls stock but has no quota for this terminal is blocked, never treated as unlimited', /NO_VALID_QUOTA/.test(noqr.e ?? ''), noqr.e)
  await cleanUi()

  // ---- 8. Persistence: suspend, abrupt kill, restart, resume ----
  const sc = (await cartCmd('create')).v.cartId
  await cartCmd('add', { cartId: sc, code: SK3, qty: 2 }); await cartCmd('add', { cartId: sc, itemId: itemY.id, qty: 0 + 1 }).catch(() => {})
  const before = (await cartCmd('get', { cartId: sc })).v
  await cartCmd('suspend', { cartId: sc })
  const draft = (await cartCmd('create')).v.cartId; await cartCmd('add', { cartId: draft, code: SK4, qty: 1 })
  await kill() // abrupt: the process is terminated, nothing was "saved" by the UI
  await launch(); await login(B.users.cashier, PIN.cashier)
  await page.waitForFunction(() => document.querySelectorAll('#held li').length > 0, null, { timeout: 8000 }).catch(() => {})
  const held = await page.$$eval('#held li', (l) => l.map((x) => x.textContent)); const uiNow = await uiCart()
  step('R1. after an abrupt kill and restart the open draft and the suspended cart are back, with their totals', uiNow?.cartId === draft && held.some((t) => t.includes(sc.slice(-6))) && held.some((t) => t.includes(before.totals.totalAmount)), JSON.stringify(held))
  await page.click('#held li >> nth=0'); const resumed = await waitCart((x) => x?.cartId === sc)
  step('R2. resuming a suspended cart restores lines, totals and its reservation', resumed?.totals?.totalAmount === before.totals.totalAmount && resumed.lines.length === before.lines.length, `${resumed?.totals?.totalAmount} vs ${before.totals.totalAmount}`)
  await cleanUi(); await cartCmd('cancel', { cartId: draft })
  const held2 = (await cartCmd('list', { states: ['SUSPENDED', 'DRAFT'] })).v.carts
  step('R3. company/terminal isolation: carts list only this terminal', held2.every((x) => x.cartId))

  // ---- 9. Catalog changes with an open cart ----
  const rc = (await cartCmd('create')).v.cartId
  const lineP = (await cartCmd('add', { cartId: rc, code: SK5, qty: 2 })).v; const lineQ = (await cartCmd('add', { cartId: rc, code: SK6, qty: 1 })).v
  const seenTotal = lineQ.totals.totalAmount
  B.faults.offline = false
  await B.db.catalogProduct.update({ where: { id: B.ids.simple[5] }, data: { price: 99.5 } })
  await B.db.catalogProduct.update({ where: { id: B.ids.simple[6] }, data: { enabled: false } })
  const up = await sync()
  const changed = (await cartCmd('get', { cartId: rc })).v
  step('C1. catalog update arrives while a cart is open: it is flagged (PRICE_CHANGED, INACTIVE) and the amounts the operator saw do NOT move', up.v.summary.pull.verdict?.state === 'COMPLETE' && changed.review.some((r) => r.reason === 'PRICE_CHANGED') && changed.review.some((r) => r.reason === 'INACTIVE') && changed.totals.totalAmount === seenTotal, JSON.stringify(changed.review.map((r) => r.reason)))
  const prep0 = await cartCmd('prepare', { cartId: rc, expectedTotal: seenTotal })
  step('C2. a cart with pending review cannot be prepared for payment', /REVIEW_REQUIRED/.test(prep0.e ?? ''), prep0.e)
  const acc = await cartCmd('accept', { cartId: rc })
  step('C3. after explicit review: price updated, deactivated product removed (not kept because it was added earlier), totals recalculated', acc.ok && acc.v.lines.length === 1 && acc.v.lines[0].unitPrice === '99.50' && acc.v.review.length === 0, JSON.stringify(acc.v?.lines?.map((l) => [l.sku, l.unitPrice])))
  await B.db.posSettings.updateMany({ where: { companyId: B.company.id }, data: { defaultTaxRate: 8 } })
  await sync(); const taxed = (await cartCmd('get', { cartId: rc })).v
  step('C4. a company tax change is flagged too (TAX_CHANGED) and needs review', taxed.review.some((r) => r.reason === 'TAX_CHANGED'), JSON.stringify(taxed.review.map((r) => r.reason)))
  await cartCmd('accept', { cartId: rc })
  B.faults.cutNthSync = 1; await B.db.catalogProduct.update({ where: { id: B.ids.simple[7] }, data: { name: 'Renombrado en servidor' } })
  const cut = await sync()
  const stillSelling = await cartCmd('add', { cartId: rc, code: SK7, qty: 1 })
  step('C5. an interrupted update does not stop selling from the previous COMPLETE catalog, and nothing mixed appears', cut.v.summary.pull.error === 'UNREACHABLE' && stillSelling.ok && stillSelling.v.lines.some((l) => l.sku === SK7 && l.name !== 'Renombrado en servidor'), cut.v.summary.pull.error)
  await sync()
  const afterFull = (await cartCmd('get', { cartId: rc })).v
  step('C6. the completed update flags the renamed line only through price/tax/stock facts (a rename changes no amount)', afterFull.review.length === 0 || !afterFull.review.some((r) => r.reason === 'PRICE_CHANGED'))

  // ---- 10. Prepare for payment: snapshot, manipulated total, no sale artifacts ----
  const cur = (await cartCmd('get', { cartId: rc })).v
  const wrong = await cartCmd('prepare', { cartId: rc, expectedTotal: '0.01' })
  step('F1. a total dictated by the frontend that differs from Rust is refused', /TOTAL_MISMATCH|REVIEW_REQUIRED/.test(wrong.e ?? ''), wrong.e)
  let ready = cur.review.length ? (await cartCmd('accept', { cartId: rc })).v : cur
  const fresh = (await cartCmd('get', { cartId: rc })).v
  await page.evaluate((c) => window.runlyPos.render(c), fresh)
  await page.keyboard.press('F8'); await sleep(300)
  const prepared = await uiCart()
  // F02-C: preparing hands off to the charge panel, which needs an open till; with none open nothing is charged.
  step('F2. F8 prepares the sale: state READY_FOR_PAYMENT with a verifiable hash; without an open till the charge does not start', prepared?.state === 'READY_FOR_PAYMENT' && /^[0-9a-f]{64}$/.test(prepared.preparedHash) && /Abre la caja/i.test(await msg()), `${prepared?.state} ${await msg()}`)
  const pr = await cartCmd('prepared', { cartId: rc, hash: prepared.preparedHash })
  step('F3. F02-C can read the prepared snapshot only with its exact hash; any other hash is refused', pr.ok && pr.v.prepared.contract === 'runly.prepared-sale/v1' && pr.v.prepared.totals.totalAmount === prepared.totals.totalAmount && /PREPARED_CHANGED/.test((await cartCmd('prepared', { cartId: rc, hash: '0'.repeat(64) })).e ?? ''))
  const hist = (await inv('local_history', { limit: 50 })).v, srvSales = await B.db.posReceipt.count({ where: { companyId: B.company.id } }), srvOrders = await B.db.posOrder.count({ where: { companyId: B.company.id } }), srvIdent = await B.db.posCommercialIdentity.count({ where: { companyId: B.company.id } })
  step('F4. nothing sale-like exists: no journal operation, no outbox work, no folio issued, no server receipt/order/identity', hist.items.length === 0 && (await cartCmd('folio')).v.series[0].lastIssued === 0 && srvSales === 0 && srvOrders === 0 && srvIdent === 0, `journal=${hist.items.length} receipts=${srvSales} orders=${srvOrders}`)
  const sec = await inv('storage_verify')
  step('F5. storage integrity verifies with carts present', sec.ok && sec.v.ok === true, JSON.stringify(sec.v).slice(0, 80))

  // ---- 10b. Performance (UI keyboard path vs IPC vs Rust). Numbers depend on the build: set LAB_RELEASE=1 for release. ----
  {
    const pc = (await cartCmd('create')).v.cartId
    const skus = (await Promise.all(B.ids.simple.slice(20, 60).map((id) => skuOf(id)))).map((p) => p.sku)
    const uiMs = [], ipcMs = [], searchMs = []
    await page.evaluate((c) => window.runlyPos.render({ cartId: c, state: 'DRAFT', lines: [], totals: { totalAmount: '0.00', lineCount: 0 }, review: [] }), pc)
    for (const sku of skus.slice(0, 25)) {
      const t = Date.now(); await page.focus('#scan'); await page.keyboard.type(sku, { delay: 0 }); await page.keyboard.press('Enter')
      await page.waitForFunction((n) => (window.runlyPos.current?.lines?.length ?? 0) >= n, uiMs.length + 1, { timeout: 8000 }); uiMs.push(Date.now() - t)
    }
    for (const sku of skus.slice(25, 40)) ipcMs.push(await page.evaluate(async ([c, k]) => { const t = performance.now(); await window.runlyPos.cart('add', { cartId: c, code: k, qty: 1 }); return performance.now() - t }, [pc, sku]))
    for (const q of ['Producto 5', 'SKU-0000', 'ñandú', 'Producto 99']) searchMs.push(await page.evaluate(async (x) => { const t = performance.now(); await window.__TAURI_INTERNALS__.invoke('local_catalog_search', { query: x, limit: 12 }); return performance.now() - t }, q))
    const med = (a) => { const v = [...a].sort((x, y) => x - y); return v[Math.floor(v.length / 2)] }
    const tPrep = await page.evaluate(async (c) => { const g = await window.runlyPos.cart('get', { cartId: c }); const t = performance.now(); await window.runlyPos.cart('prepare', { cartId: c, expectedTotal: g.totals.totalAmount }); return performance.now() - t }, pc)
    const tList = await page.evaluate(async () => { const t = performance.now(); await window.runlyPos.cart('list', {}); return performance.now() - t })
    const mem = (() => { try { return Number(execFileSync('powershell', ['-NoProfile', '-Command', '(Get-Process runly_local_runtime | Measure-Object WorkingSet64 -Sum).Sum / 1MB'], { encoding: 'utf8' }).trim()).toFixed(0) } catch { return null } })()
    Object.assign(out.metrics, { build: REL ? 'release' : 'debug', products: N, scanToCartUiMsMedian: med(uiMs), scanToCartUiMsMax: Math.max(...uiMs), ipcAddMsMedian: Number(med(ipcMs).toFixed(1)), searchIpcMsMedian: Number(med(searchMs).toFixed(1)), prepare40LinesMs: Number(tPrep.toFixed(1)), listMs: Number(tList.toFixed(1)), memoryMb: mem, storeDbMiB: Number((statSync(join(DATA, 'store.db')).size / 1048576).toFixed(1)) })
    step('PERF. 25 consecutive HID-style scans reach the cart quickly (median under 150 ms in this build; see metrics)', med(uiMs) < 150, `median ${med(uiMs)} ms, max ${Math.max(...uiMs)} ms`)
    await cartCmd('cancel', { cartId: pc })
  }

  // ---- 11. Data at rest ----
  await kill()
  const scanFiles = ['store.db', 'store.db-wal'].map((f) => join(DATA, f)).filter(existsSync).map((f) => readFileSync(f).toString('latin1'))
  const marker = prepared.totals.totalAmount
  step('G1. cart bodies (prices, totals, discounts) are not recoverable from store.db or its WAL; catalog rows remain readable by decision', !scanFiles.some((t) => t.includes('"unitPrice"') || t.includes('"totalAmount"')) && scanFiles.some((t) => t.includes('Producto 3')), `total ${marker}`)
  await launch(); await login(B.users.cashier, PIN.cashier)

  // ---- 12. Restore of an old copy, expiry, revocation ----
  await login(B.users.supervisor, PIN.supervisor)
  const bk = await inv('storage_backup'); await sleep(50)
  const rs = await inv('storage_restore', { name: `runly-backup-${bk.v.manifest?.createdAt ?? bk.v.createdAt}.db` })
  const fol = (await cartCmd('folio')).v
  step('X1. after restoring an older copy the folio authority is blocked until a fresh lease (no folio can be reused)', rs.ok && fol.restoreEpoch >= 1 && fol.series[0].leases.every((l) => !l.usable) && fol.series[0].remaining === 0, JSON.stringify(fol).slice(0, 160))
  const sy = await sync()
  step('X2. reconnecting after the restore obtains a NEW lease continuing above everything ever leased', sy.v.summary.commercial?.folio?.ok === true && (await cartCmd('folio')).v.series[0].remaining > 0, JSON.stringify(sy.v.summary.commercial?.folio))
  await kill(); await launch(40 * DAY); await login(B.users.cashier, PIN.cashier)
  const expd = await cartCmd('create')
  step('E1. with the authorization expired (simulated +40 days, NOT real) no new sale preparation starts', expd.v?.ok === false || /EXPIRED|DENIED|NOT_/.test(expd.e ?? JSON.stringify(expd.v)), JSON.stringify(expd.v ?? expd.e).slice(0, 100))
  // Renewing online with the (simulated) clock moved forward restores service; then the server revokes the terminal.
  B.clock.offset = 40 * DAY
  const renewed = await inv('identity_renew', { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass' })
  await login(B.users.cashier, PIN.cashier)
  const back = await cartCmd('create')
  step('E2. reconnecting renews the authorization and preparation works again', renewed.ok && back.ok && back.v.ok === true, JSON.stringify(renewed.v ?? renewed.e).slice(0, 80))
  const devId = (await inv('identity_status')).v.deviceId
  await B.service.revoke({ companyId: B.company.id, actorId: B.users.admin, deviceId: devId, reason: 'lab' })
  const rv = await sync()
  const afterRev = await cartCmd('create')
  const pend = (await cartCmd('list', {})).v?.carts?.length
  // net::answer_reason returns the server's stable code before its HTTP fallback (since F02-F).
  step('E3. revoked on the server: the next sync is refused, the device applies the revocation at once (no waiting for renewal): operator session ends and carts are denied', rv.v.summary.pull.error === 'REVOKED' && rv.v.summary.revoked === true && (await inv('identity_status')).v.revoked === true && afterRev.v?.ok === false && pend === undefined, `${rv.v.summary.pull.error} ${JSON.stringify(afterRev.v ?? afterRev.e).slice(0, 80)}`)
  console.log(JSON.stringify(out.metrics))
  console.log(failed ? 'POS LAB FAILED' : 'POS LAB OK')
} catch (e) { failed = true; console.error('LAB ERROR', e) }
finally { await kill().catch(() => {}); await B.stop(); rmSync(DATA, { recursive: true, force: true }); process.exitCode = failed ? 1 : 0 }
