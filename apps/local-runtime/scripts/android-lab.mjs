// F07 Android lab: the REAL Runly POS APK on a disposable emulator (AVD RunlyPosLab, created and removed by this lab's caller),
// driven through the WebView DevTools socket forwarded by adb, against the real offline-device backend on a disposable PostgreSQL
// reached through `adb reverse` (loopback, so the debug build's http loopback rule applies; never a production URL).
//   build: see docs/RUNLY_POS_ANDROID_F07.md ; run: ADB_SERIAL=emulator-5590 node apps/local-runtime/scripts/android-lab.mjs
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:net'
import { createServer as createHttp } from 'node:http'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { createPosCardTerminalService } from '../../api/src/routes/pos/pos-card-terminal-service.js'
import { SIM_READER, SIM_TOKEN, serveMercadoPagoSim } from '../../../scripts/fixtures/mercado-pago-sim.mjs'

const QRCode = createRequire(new URL('../../api/package.json', import.meta.url))('qrcode')
const SDK = join(process.env.LOCALAPPDATA, 'Android/Sdk')
const ADB = join(SDK, 'platform-tools/adb.exe')
const SERIAL = process.env.ADB_SERIAL ?? 'emulator-5590'
const APK = resolve(process.env.LAB_APK ?? 'apps/local-runtime/src-tauri/gen/android/app/build/outputs/apk/x86_64/debug/app-x86_64-debug.apk')
const PKG = 'mx.runly.pos'
const SHOTS = process.env.LAB_SHOTS ?? join(tmpdir(), 'runly-android-shots'); mkdirSync(SHOTS, { recursive: true })
const PIN = { cashier: '735204', supervisor: '48291357' }
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 260)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 200) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const adb = (...a) => execFileSync(ADB, ['-s', SERIAL, ...a], { encoding: 'utf8', timeout: 120000 }).replace(/\r/g, '')
const PORT_CDP = 9344
if (!existsSync(APK)) throw new Error('build the APK first (docs/RUNLY_POS_ANDROID_F07.md)')
const mp = await serveMercadoPagoSim(0)
process.env.RUNLY_MP_API_BASE = mp.url; process.env.NODE_ENV = 'test'; process.env.JWT_SECRET ??= 'android-lab-secret'
const B = await startRealBackend({ products: 20 })
const FEED_PORT = 4587, feed = { body: '{}' }
const feedServer = createHttp((_, res) => res.end(feed.body)); await new Promise((r) => feedServer.listen(FEED_PORT, '127.0.0.1', r))
const apiPort = new URL(B.apiUrl).port
// Playwright cannot attach to an Android WebView (no browser-context management), so this is a minimal CDP client:
// Runtime.evaluate over the page target's WebSocket, which is all the lab needs.
let sku, KG, ws, msgId = 0; const pending = new Map()
const cdp = (method, params = {}) => new Promise((res, rej) => { const id = ++msgId; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })) })
const page = {
  async evaluate(fn, args) {
    const expr = `(${fn.toString()})(${JSON.stringify(args === undefined ? undefined : args)})`.replace('(undefined)', '()')
    const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  },
  async waitForFunction(fn, _a, { timeout = 30000 } = {}) { const v = await until(() => this.evaluate(fn), timeout); if (!v) throw new Error('waitForFunction timeout') },
}

// Codes as rectangles in modules, for the drawn camera scene.
const qrRects = (text) => { const { modules: m } = QRCode.create(text, { errorCorrectionLevel: 'M' }); return { w: m.size, h: m.size, r: [...m.data].flatMap((on, i) => (on ? [[i % m.size, Math.floor(i / m.size), 1, 1]] : [])) } }
function eanRects(code) {
  const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'], inv = (s) => [...s].map((b) => 1 - b).join(''), P = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'][code[0]]
  const bits = `101${[...code.slice(1, 7)].map((d, i) => (P[i] === 'L' ? L[d] : [...inv(L[d])].reverse().join(''))).join('')}01010${[...code.slice(7)].map((d) => inv(L[d])).join('')}101`
  return { w: 95, h: 55, r: [...bits].flatMap((b, i) => (b === '1' ? [[i, 0, 1, 55]] : [])) }
}

async function launch() {
  adb('shell', 'am', 'start', '-n', `${PKG}/.MainActivity`)
  const pid = await until(async () => adb('shell', 'pidof', PKG).trim().split(/\s+/)[0] || null, 20000)
  const sock = await until(async () => adb('shell', 'cat', '/proc/net/unix').split('\n').map((l) => l.trim().split(/\s+/).pop()).find((n) => n?.startsWith(`@webview_devtools_remote_${pid}`))?.slice(1) ?? null, 30000)
  adb('forward', `tcp:${PORT_CDP}`, `localabstract:${sock}`)
  const target = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT_CDP}/json`)).json()).find((t) => t.type === 'page' && t.url.includes('tauri.localhost')), 30000, 400)
  ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  ws.onmessage = (m) => { const d = JSON.parse(m.data); const p = pending.get(d.id); if (p) { pending.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result) } }
  await page.waitForFunction(() => Boolean(window.runly && window.runlySetup && window.runlyPos && window.runlyTill), null, { timeout: 40000 })
}
async function stop() { try { ws?.close() } catch { /* closed */ }; adb('shell', 'am', 'force-stop', PKG); await sleep(800) }
const wrap = (fn) => (...a) => page.evaluate(fn, a).catch((e) => ({ ok: false, e: `EVAL:${String(e).slice(0, 120)}` }))
const inv = wrap(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })))
const cartCmd = wrap(([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })))
const T = wrap(([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const shot = (name) => { try { writeFileSync(join(SHOTS, `android-${name}.png`), execFileSync(ADB, ['-s', SERIAL, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 })) } catch { /* optional */ } }
async function sell(sku, qty) {
  const c = (await cartCmd('create')).v
  const a = await cartCmd('add', { cartId: c.cartId, code: sku, qty }); if (!a.ok) return a
  const g = (await cartCmd('get', { cartId: c.cartId })).v
  const p = (await cartCmd('prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })).v
  const attemptId = randomUUID()
  const b = await T('chargeBegin', { attemptId, cartId: p.cartId, hash: p.preparedHash }); if (!b.ok) return b
  return T('charge', { attemptId, payments: [{ method: 'CASH', tendered: '1000.00' }] })
}

try {
  const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
  const admin = async (path, body) => { const r = await fetch(B.apiUrl + path, { method: 'POST', headers: auth, body: JSON.stringify(body) }); return r.status }
  const T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: B.company.id, outletId: B.outletA, name: 'Caja Android' } })
  await B.db.posPaymentMethod.create({ data: { companyId: B.company.id, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  // A terminal of the simulated provider given to this register, before it syncs its payment methods.
  await B.db.posPaymentMethod.create({ data: { companyId: B.company.id, name: 'Tarjeta', code: 'card', kind: 'CARD' } })
  const role = (await B.db.membership.findFirst({ where: { companyId: B.company.id, userId: B.users.cashier } })).roleId
  const pay = await B.db.permission.upsert({ where: { key: 'pos.payments.create' }, create: { key: 'pos.payments.create', name: 'pos.payments.create' }, update: {} })
  await B.db.rolePermission.create({ data: { roleId: role, permissionId: pay.id } }).catch(() => {})
  const cards = createPosCardTerminalService({ prisma: B.db })
  await cards.connect(B.company.id, B.users.admin, { provider: 'MERCADO_PAGO', accessToken: SIM_TOKEN })
  await cards.assign(B.company.id, B.users.admin, (await B.db.posCardReader.findFirst({ where: { companyId: B.company.id, externalId: SIM_READER } })).id, T1)
  sku = (await B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[3] } })).sku
  // An item sold by weight, with the stock this register may sell.
  KG = await B.uuid()
  await B.db.catalogProduct.create({ data: { id: KG, companyId: B.company.id, categoryId: (await B.db.catalogCategory.findFirst({ where: { companyId: B.company.id } })).id, productType: 'SIMPLE', name: 'Tomate a granel', slug: 'kg-001', sku: 'KG-001', barcode: '990000000001', price: 89.9, currency: 'MXN', stock: 25, trackStock: true, quantityUnit: 'KG', quantityMin: '0.050', quantityStep: '0.010' } })
  await B.db.catalogStockBalance.create({ data: { companyId: B.company.id, productId: KG, outletId: B.outletA, scope: 'OUTLET', quantity: 25 } })
  step('S1. lab setup: 5 kg assigned to the Android terminal', await admin('/pos/commercial/quotas', { outletId: B.outletA, terminalId: T1, productId: KG, quantity: '5', requestId: await B.uuid() }) === 200)
  step('S0. lab setup: device series for the Android terminal', await admin('/pos/commercial/series', { outletId: B.outletA, terminalId: T1, code: 'LAB-AND', issuer: 'DEVICE' }) === 200)

} catch (e) { failed = true; console.log('FAIL setup', String(e).slice(0, 300)) }
try { adb('uninstall', PKG) } catch { /* not installed yet */ }
try {
  adb('reverse', `tcp:${apiPort}`, `tcp:${apiPort}`)
  adb('install', '-r', '-g', APK)
  adb('shell', 'pm', 'grant', PKG, 'android.permission.CAMERA')
  await launch()
  const id0 = (await inv('identity_status')).v
  step('A1. the APK starts the shared runtime; protected storage is the Android Keystore and the database is healthy', id0?.protectedStorage === 'android-keystore-aes-gcm' && id0.storage?.ok === true && id0.provisioned === false, JSON.stringify({ b: id0?.protectedStorage, s: id0?.storage }))
  await page.evaluate(() => window.runly.refresh())
  const wiz = await until(() => page.evaluate(() => !document.getElementById('setup').hidden), 8000)
  step('A2. the unlinked terminal shows the setup wizard', !!wiz, JSON.stringify(await page.evaluate(() => ({ hidden: document.getElementById('setup').hidden, app: window.runly.identity?.appId, body: document.getElementById('setupBody').textContent.slice(0, 60) }))))
  shot('wizard')
  // rc.5: the link form stacks label over a full-width field on the phone (labels no longer squeeze the inputs).
  const form = await page.evaluate(() => [...document.querySelectorAll('#setup .setup-grid .field')].map((f) => { const l = f.firstElementChild.getBoundingClientRect(), i = f.querySelector('input').getBoundingClientRect(); return { below: i.top >= l.bottom - 1, wide: i.width >= innerWidth * 0.7 } }))
  step('A14. phone link form: every label sits above its field and the field spans the form width', form.length >= 4 && form.every((f) => f.below && f.wide), JSON.stringify(form))
  const T1 = (await B.db.posTerminal.findFirst({ where: { name: 'Caja Android' } })).id
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: B.company.id, label: 'Caja Android', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
  const first = await inv('sync_run', { baseUrl: B.apiUrl, real: true })
  step('A3. provisioned on the emulator; first sync installs catalog and folio range', prov.ok && first.v?.summary?.pull?.verdict?.state === 'COMPLETE' && first.v.summary.commercial?.folio?.ok === true, JSON.stringify(first.v?.summary?.commercial ?? prov.e).slice(0, 200))
  // Restart: identity (Keystore-sealed) and catalog survive.
  await stop(); await launch()
  const id1 = (await inv('identity_status')).v
  step('A4. after killing and relaunching the app the linked identity and grant are still valid (Keystore unseal)', id1?.provisioned === true && id1.grant?.exp > Date.now() && id1.storage?.ok === true)
  B.faults.offline = true
  await inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier })
  const open = await T('open', { opId: randomUUID(), opening: '500.00' })
  const s1 = await sell(sku, 2), s2 = await sell(sku, 1)
  step('A5. offline: open the till and sell twice with folios from the leased range', open.ok && s1.ok && s2.ok, `${open.e ?? ''} ${s1.e ?? s1.v?.reason ?? ''}`)
  await stop(); await launch(); await inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier })
  const sales = (await T('sales', { limit: 20 })).v?.sales ?? []
  const st0 = (await inv('commerce_status')).v
  step('A6. after another restart both sales are still local and pending delivery', sales.length === 2 && st0.status.pending >= 2, JSON.stringify(st0))
  B.faults.offline = false
  const sync = await inv('sync_run', { baseUrl: B.apiUrl, real: true })
  const st1 = (await inv('commerce_status')).v
  const central = await B.db.posOrder.count({ where: { companyId: B.company.id, source: 'OFFLINE_DEVICE' } }).catch(() => -1)
  step('A7. reconnecting consolidates the sales in the central instance', sync.ok && st1.status.consolidated >= 2 && st1.status.pending === 0, `${JSON.stringify(st1)} central=${central}`)
  const cam = await page.evaluate(async () => { try { const s = await navigator.mediaDevices.getUserMedia({ video: true }); const ok = s.getVideoTracks().length > 0; s.getTracks().forEach((t) => t.stop()); return { ok, bd: typeof BarcodeDetector } } catch (e) { return { ok: false, e: String(e) } } })
  step('A8. the camera opens inside the app WebView (virtual scene camera)', cam.ok, JSON.stringify(cam))
  await page.evaluate(() => window.runly.refresh()); await sleep(500)
  await page.evaluate(() => window.runlyPos.clear?.())
  const hasBtn = await page.evaluate(() => !!document.getElementById('scanCamera'))
  await page.evaluate(() => document.getElementById('scanCamera')?.click())
  const live = await until(() => page.evaluate(() => { const v = document.querySelector('[aria-label="Escanear con la cámara"] video'); return v && v.readyState >= 2 && v.videoWidth > 0 && !v.paused }), 20000)
  const said = await page.evaluate(() => document.getElementById('posmsg')?.textContent ?? '')
  const diag = await page.evaluate(async () => { const v = document.querySelector('[aria-label="Escanear con la cámara"] video'); let f = null; try { f = await BarcodeDetector.getSupportedFormats() } catch (e) { f = String(e) } return { overlay: !!document.querySelector('[aria-label="Escanear con la cámara"]'), rs: v?.readyState, vw: v?.videoWidth, paused: v?.paused, formats: f } })
  const gum = await page.evaluate(async () => { const t = Date.now(); try { const st = await Promise.race([navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }), new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 8000))]); st.getTracks().forEach((x) => x.stop()); return { ok: true, ms: Date.now() - t } } catch (e) { return { ok: false, e: String(e), ms: Date.now() - t } } })
  shot('camera')
  await page.evaluate(() => [...document.querySelectorAll('[aria-label="Escanear con la cámara"] button')].find((b) => /Cerrar/.test(b.textContent))?.click())
  // Barcode decoding is a platform feature (Play Services): where the image has none the app says so instead of failing silently.
  step('A10. the camera scanner opens a live preview, or states clearly that this device cannot decode codes (real decoding: F08 physical check)', hasBtn && (!!live || /no puede leer códigos/i.test(said)), `button=${hasBtn} live=${!!live} msg=${said.slice(0, 80)} ${JSON.stringify(diag)} gum=${JSON.stringify(gum)}`)
  // A22. Real decoding with three codes in view at once: the camera is replaced by a drawn 1080x1920 scene, everything after it is the product's.
  const qrSku = (await B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[4] } })).sku // not the product of A11
  const codes = { ean: eanRects('7501234567893'), other: eanRects('7509876543213'), qr: qrRects(qrSku) }
  const scan = (centre, above, below, name) => page.evaluate(async ([list, ms]) => {
    const c = document.createElement('canvas'); c.width = 1080; c.height = 1920; const x = c.getContext('2d')
    const draw = () => { x.fillStyle = '#c9b79c'; x.fillRect(0, 0, 1080, 1920); for (const [k, i] of list.map((v, i) => [v, i])) { const px = k.w > 60 ? 4 : 11, w = k.w * px, h = k.h * px, cy = [960, 330, 1590][i]; x.fillStyle = '#fff'; x.fillRect(540 - w / 2 - 50, cy - h / 2 - 50, w + 100, h + 100); x.fillStyle = '#000'; for (const [a, b, rw, rh] of k.r) x.fillRect(540 - w / 2 + a * px, cy - h / 2 + b * px, rw * px, rh * px) } }
    draw(); const t = setInterval(draw, 60), md = navigator.mediaDevices, real = md.getUserMedia.bind(md), got = []
    md.getUserMedia = async () => c.captureStream(15)
    const off = window.runlyScan.onResult((ev, r) => got.push([ev?.raw, r.status]))
    document.getElementById('scanCamera').click(); await new Promise((r) => setTimeout(r, ms))
    window.__camEnd = () => { clearInterval(t); off(); md.getUserMedia = real; [...document.querySelectorAll('.cam button')].find((b) => /Cerrar/.test(b.textContent))?.click(); return got }
  }, [[codes[centre], codes[above], codes[below]], 2200]).then(async () => { shot(`scan-${name}`); await sleep(3000); const got = await page.evaluate(() => window.__camEnd()); await sleep(400); return got }).catch((e) => [['error', String(e).slice(0, 160)]])
  const bar = await scan('ean', 'qr', 'other', 'barcode'), qr = await scan('qr', 'ean', 'other', 'qr')
  step('A22. three codes in view: only the one inside the frame is read, once while it stays there; a bar code and a QR', bar.length === 1 && bar[0][0] === '7501234567893' && qr.length === 1 && qr[0][0] === qrSku && qr[0][1] === 'ADDED', JSON.stringify({ bar, qr }))
  const lines0 = await page.evaluate(() => document.querySelectorAll('#lines li').length)
  await page.evaluate((code) => window.runlyScan.engine.submit({ raw: code, origin: 'CAMERA', transport: 'CAMERA' }), sku)
  const added = await until(() => page.evaluate((n) => document.querySelectorAll('#lines li').length > n, lines0), 8000)
  step('A11. a CAMERA-origin read goes through the same scan engine and adds the product to the sale', !!added, `lines before=${lines0}`)
  // A23. Real touches: the system keyboard opens only when the person taps the search field; never by itself after adding a product or to charge.
  const tap = async (q) => { const p = await page.evaluate((q) => { const e = [...document.querySelectorAll(q)].find((x) => x.checkVisibility()); if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 } }, q); if (!p) return false
    await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] }); await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(1500); return true }
  const keyboard = () => /mInputShown=true/.test(adb('shell', 'dumpsys', 'input_method'))
  const kb = { tapped: [] }
  kb.tapped.push(await tap('#grid button')); kb.added = keyboard()
  kb.tapped.push(await tap('#scan')); kb.search = keyboard()
  kb.tapped.push(await tap('#grid button')); kb.again = keyboard()
  kb.tapped.push(await tap('#cartbar .btn-pay')); kb.charge = keyboard(); shot('charge')
  kb.tapped.push(await tap('#chargebox .ch-head .btn-ghost'))
  step('A23. the system keyboard opens only from a tap on the search field, not after adding a product nor to charge in cash', kb.tapped.every(Boolean) && kb.search && !kb.added && !kb.again && !kb.charge, JSON.stringify(kb))
  const small = await page.evaluate(() => ({ w: innerWidth, h: innerHeight, over: document.documentElement.scrollWidth > innerWidth + 1 }))
  step('A9. the phone layout does not overflow horizontally', !small.over, JSON.stringify(small))
  shot('till')
  // rc.4: safe areas. The WebView must sit inside the system bars (its viewport is smaller than the display by at least the
  // status bar), the search field keeps room to type next to the camera icon, in portrait and in landscape.
  const phys = adb('shell', 'wm', 'size').match(/(\d+)x(\d+)/).slice(1).map(Number)
  // rc.14: network printer set up from the screen; a sale prints by itself and the exact ESC/POS bytes reach the receiver.
  const got = [], sink = createServer((c) => { const b = []; c.on('data', (d) => b.push(d)); c.on('end', () => { if (b.length) got.push(Buffer.concat(b)); c.end() }); c.on('error', () => {}) })
  await new Promise((r, j) => { sink.once('error', j); sink.listen(9107, '127.0.0.1', r) })
  const as = async (who) => { await inv('identity_logout'); const r = await inv('identity_login', { userId: B.users[who], pin: PIN[who] }); await page.evaluate(() => window.runly.refresh()); await sleep(600); return r }
  try {
    await as('supervisor') // only a supervisor may set equipment up
    const ui = await page.evaluate(async () => {
      const wait = async (f, ms = 12000) => { const t = Date.now(); for (;;) { const v = f(); if (v) return v; if (Date.now() - t > ms) return null; await new Promise((r) => setTimeout(r, 150)) } }
      const set = (label, v) => { const i = document.querySelector(`#devicesHub [aria-label="${label}"]`); i.value = v; i.dispatchEvent(new Event('change')) }, b = (t) => [...document.querySelectorAll('#devicesHub .panel:first-child button, #devicesHub button')].find((x) => x.textContent === t)
      document.getElementById('tillPrinter').click()
      if (!await wait(() => document.querySelector('#devicesHub [aria-label="Dirección de la impresora"]'))) return { stage: 'screen', text: document.getElementById('devicesHub')?.textContent.slice(0, 200) }
      set('Dirección de la impresora', '10.0.2.2'); set('Puerto', '9107'); set('Cuándo imprimir', 'AUTO'); b('Guardar').click()
      const test = await wait(() => b('Imprimir prueba')), over = document.documentElement.scrollWidth > innerWidth + 1
      if (!test) return { stage: 'save', text: document.getElementById('devicesHub')?.textContent.slice(0, 200) }
      test.click(); const asked = await wait(() => b('Sí, salió')); asked?.click()
      return { stage: 'done', asked: !!asked, over, windows: /Impresora de Windows|instálala en Windows/.test(document.getElementById('devicesHub').textContent) }
    })
    await sleep(800); shot('printer')
    const bt = await inv('pos_print', { action: 'ports', args: {} })
    step('A17. the network printer is set up from Equipos and the test reaches it', ui.stage === 'done' && ui.asked && !ui.over && !ui.windows && got.length === 1, JSON.stringify({ ...ui, got: got.length }))
    await page.evaluate(() => document.getElementById('sheetClose').click()); got.length = 0
    await as('cashier')
    const s3 = await sell(sku, 1), job = s3.v?.effects?.print
    if (job?.jobId) await inv('pos_print', { action: 'print', args: { jobId: job.jobId } })
    await until(async () => got.length, 8000)
    step('A18. a sale creates its automatic ticket and the printer receives it whole (starts with ESC @, ends after the cut)', s3.ok && job?.origin === 'AUTO' && got.length === 1 && got[0].length > 300 && got[0][0] === 0x1b && got[0][1] === 0x40 && got[0].includes(Buffer.from([0x1d, 0x56])), JSON.stringify({ e: s3.e, origin: job?.origin, bytes: got[0]?.length }))
    await page.evaluate(() => window.runlyPos.clear?.())
    step('A19. asking for paired Bluetooth printers answers without failing (a real one is a physical check)', bt.ok && Array.isArray(bt.v?.ports), JSON.stringify(bt).slice(0, 200))
    await as('cashier')
  } finally { sink.close() }
  const geo = () => page.evaluate(() => { const r = (id) => { const b = document.getElementById(id)?.getBoundingClientRect(); return b ? { l: Math.round(b.left), t: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), b: Math.round(b.bottom) } : null }
    return { w: innerWidth, h: innerHeight, dpr: devicePixelRatio, over: document.documentElement.scrollWidth > innerWidth + 1, scan: r('scan'), cam: r('scanCamera') } })
  const insetOk = (g, [pw, ph]) => { const [W, H] = g.w > g.h ? [Math.max(pw, ph), Math.min(pw, ph)] : [Math.min(pw, ph), Math.max(pw, ph)]; return Math.round(g.w * g.dpr) < W - 20 || Math.round(g.h * g.dpr) < H - 20 }
  const portrait = await geo()
  step('A12. portrait: the content sits inside the system bars (viewport smaller than the display), the search field is in view with room to type, the camera is a compact icon that covers nothing',
    insetOk(portrait, phys) && portrait.scan?.t >= 0 && portrait.scan.w >= 100 && (portrait.cam?.w ?? 0) <= 60 && (!portrait.cam || portrait.cam.l >= portrait.scan.l + portrait.scan.w) && !portrait.over, JSON.stringify({ phys, ...portrait }))
  adb('shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0'); adb('shell', 'settings', 'put', 'system', 'user_rotation', '1')
  await until(() => page.evaluate(() => innerWidth > innerHeight), 10000); await sleep(800)
  const land = await geo(); shot('landscape')
  step('A13. landscape: content inside the system bars, no horizontal overflow, the search field in view with room to type', land.w > land.h && insetOk(land, phys) && land.scan?.t >= 0 && land.scan.b <= land.h && land.scan.w >= 120 && !land.over, JSON.stringify(land))
  // rc.5: in landscape the ticket lines stay visible above the totals; tapping one shows quantity and remove, and Cobrar stays in view.
  const lineBox = await page.evaluate(() => { const li = document.querySelector('#lines li'); const r = li?.getBoundingClientRect(); return r ? { t: Math.round(r.top), b: Math.round(r.bottom), h: Math.round(r.height) } : null })
  await page.evaluate(() => document.querySelector('#lines li .line-main')?.click()); await sleep(500)
  const acts = await page.evaluate(() => { const v = (el) => { const r = el?.getBoundingClientRect(); return !!r && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight }; const a = document.querySelector('#lines .line-acts'); return { stepper: v(a?.querySelector('.stepper')), remove: v(a?.querySelector('.danger')), pay: v(document.getElementById('prepare').hidden ? document.getElementById('charge') : document.getElementById('prepare')) } })
  shot('landscape-line')
  step('A15. landscape: the ticket lines are visible, a tapped line offers quantity and remove, Cobrar stays visible', !!lineBox && lineBox.h > 0 && lineBox.b <= land.h && acts.stepper && acts.remove && acts.pay, JSON.stringify({ lineBox, acts }))
  // rc.5: a long customer name is cut in the narrow landscape panel; tapping the sale header shows it whole, then folds back.
  const nameCheck = await page.evaluate(async () => { const t = document.getElementById('cartTitle'), head = document.getElementById('saleHead'), keep = t.textContent
    t.textContent = 'Distribuidora de Abarrotes y Cremería La Esperanza del Norte'; const cut = t.scrollHeight > t.clientHeight + 1 || t.scrollWidth > t.clientWidth + 1 || t.parentElement.scrollWidth > t.parentElement.clientWidth + 1
    head.click(); await new Promise((r) => setTimeout(r, 200)); const sp = t.parentElement, full = sp.scrollWidth <= sp.clientWidth + 1 && t.scrollHeight <= t.clientHeight + 1 && head.hasAttribute('data-full'), pay = document.getElementById('prepare').getBoundingClientRect().bottom <= innerHeight
    head.click(); const folded = !head.hasAttribute('data-full'); t.textContent = keep; return { cut, full, pay, folded } })
  step('A16. landscape: a long customer name is cut by default, a tap on the sale header shows it whole with Cobrar still in view, a second tap folds it', nameCheck.cut && nameCheck.full && nameCheck.pay && nameCheck.folded, JSON.stringify(nameCheck))
  // rc.16: a charge on the connected terminal, from the phone's own screens and in landscape, the narrowest height there is.
  const has = (sel) => page.evaluate((q) => { const r = document.querySelector(q)?.getBoundingClientRect(); return r && r.height > 0 ? { in: r.top >= 0 && r.bottom <= innerHeight + 1 } : null }, sel)
  const press = (sel) => page.evaluate((q) => document.querySelector(q)?.click(), sel)
  const offer = () => page.evaluate(() => /Cobrar en la terminal/.test(document.querySelector('#chargebox .btn-pay')?.textContent ?? ''))
  await press('#prepare'); await until(() => has('#chargebox [data-m=card]'), 10000); await press('#chargebox [data-m=card]')
  const offered = await until(offer, 15000); shot('terminal-landscape')
  await press('#chargebox .btn-pay'); const wait = await until(() => has('#terminalCancel'), 15000); await sleep(400); shot('terminal-wait-landscape')
  adb('shell', 'settings', 'put', 'system', 'user_rotation', '0'); await until(() => page.evaluate(() => innerWidth < innerHeight), 10000); await sleep(900)
  const waitP = await has('#terminalCancel'); shot('terminal-wait')
  await press('#simOk'); const paid = await until(() => page.evaluate(() => !!document.querySelector('#chargebox .paid li')), 15000); await sleep(400); shot('terminal-approved')
  await press('#chargebox .btn-pay'); await until(async () => !(await has('#chargebox .btn-pay')), 10000)
  await inv('sync_run', { baseUrl: B.apiUrl, real: true })
  const matched = await until(() => B.db.posCardCharge.findFirst({ where: { companyId: B.company.id, kind: 'CHARGE', paymentId: { not: null } } }), 20000)
  step('A20. a card charge on the connected terminal: the amount travels alone, the cancel button is on screen in both positions, the approval closes the sale and the central matches it', !!offered && wait?.in && waitP?.in && !!paid && !!matched && mp.sim.orders.size === 1, JSON.stringify({ offered, wait, waitP, paid, matched: !!matched, orders: mp.sim.orders.size }))
  // rc.23: a sale by weight without internet, typed on the phone's own screen; the central keeps the three decimals and the stock.
  B.faults.offline = true
  await press('#chargebox .btn-primary'); await page.evaluate(() => window.runlyPos.clear?.()); await sleep(500)
  await page.evaluate(() => { window.runlyScan.engine.submit({ raw: '990000000001', origin: 'CAMERA', transport: 'CAMERA' }) }) // not awaited: it ends when the quantity is typed
  const askQty = await until(() => has('input[aria-label="Cantidad de Tomate a granel en kilogramos"]'), 10000); await sleep(400); shot('weight')
  const rows = () => page.evaluate(() => document.querySelectorAll('.qty-ask').length)
  await page.evaluate(async () => { const it = await window.runlyPosQty.byCode('990000000001'); window.runlyPos.pick(it) }); await sleep(900) // its tile tapped again: still one row
  const single = await rows()
  await page.evaluate(() => { for (const b of document.querySelector('input[aria-label^="Cantidad de Tomate"]').closest('.panel').querySelectorAll('button')) b.dataset.k = b.getAttribute('aria-label') || b.textContent })
  // On its side and on a tablet the field and "Agregar" must stay within reach too.
  const reach = {}, both = () => page.evaluate(() => [document.querySelector('.qty-ask input'), document.querySelector('.qty-ask [data-k="Agregar"]')].every((e) => { e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e }))
  adb('shell', 'settings', 'put', 'system', 'user_rotation', '1'); await until(() => page.evaluate(() => innerWidth > innerHeight), 10000); await sleep(900); reach.side = await both(); shot('weight-landscape')
  adb('shell', 'settings', 'put', 'system', 'user_rotation', '0'); adb('shell', 'wm', 'size', '2000x3200'); await sleep(2500); reach.tablet = await both(); shot('weight-tablet')
  adb('shell', 'settings', 'put', 'system', 'user_rotation', '1'); await sleep(1800); reach.tabletSide = await both(); shot('weight-tablet-landscape')
  adb('shell', 'settings', 'put', 'system', 'user_rotation', '0'); adb('shell', 'wm', 'size', 'reset'); await sleep(2500)
  const typed = []; for (const k of ['0', 'Punto decimal', '8', '5']) typed.push(await tap(`[data-k="${k}"]`))
  const kgKeyboard = keyboard(); shot('weight-typed'); typed.push(await tap('[data-k="Agregar"]'))
  const total = await until(() => page.evaluate(() => { const t = document.getElementById('total').dataset.amount; return t !== '0.00' && t }), 8000); shot('weight-line')
  const folded = await page.evaluate(() => !document.getElementById('cart').hasAttribute('data-open')) && Boolean((await has('#cartbar .btn-pay'))?.in)
  const wc = await page.evaluate(() => window.runlyPos.current.cartId)
  const wp = (await cartCmd('prepare', { cartId: wc, expectedTotal: total })).v, wa = randomUUID()
  await T('chargeBegin', { attemptId: wa, cartId: wc, hash: wp?.preparedHash })
  const ws1 = await T('charge', { attemptId: wa, payments: [{ method: 'CASH', tendered: '100.00' }] })
  B.faults.offline = false; await inv('sync_run', { baseUrl: B.apiUrl, real: true })
  const kgLine = await until(() => B.db.posOrderLine.findFirst({ where: { productId: KG } }), 15000), kgLeft = await B.db.catalogStockBalance.findFirst({ where: { productId: KG, outletId: B.outletA } })
  step('A24. sale by weight without internet: 0.850 kg typed on the phone costs 76.42, and the central receives it and lowers the stock to 24.150', !!askQty?.in && typed.every(Boolean) && single === 1 && reach.side && reach.tablet && reach.tabletSide && !kgKeyboard && folded && total === '76.42' && ws1.ok && kgLine?.quantity.toString() === '0.85' && kgLine.quantityUnit === 'KG' && kgLine.totalAmount.toString() === '76.42' && kgLeft.quantity.toString() === '24.15', JSON.stringify({ askQty, single, reach, typed, kgKeyboard, folded, total, e: ws1.e ?? ws1.v?.reason, line: kgLine && [kgLine.quantity, kgLine.quantityUnit, kgLine.totalAmount], left: kgLeft?.quantity }))
  // rc.21: the app notices that the phone lost its network, and that it came back.
  const says = () => page.evaluate(() => document.getElementById('statusBtn').textContent)
  adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'enable'); const off = await until(async () => /^Sin internet/.test(await says()), 15000), offText = await says(); shot('offline')
  adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'disable'); const on = await until(async () => /^En línea/.test(await says()), 40000)
  step('A21. airplane mode: the status says "Sin internet"; with the network back it returns to "En línea"', !!off && !!on, `${offText} -> ${await says()}`)
  adb('shell', 'settings', 'put', 'system', 'user_rotation', '0')
  // rc.24: notice of a newer version. The APK must be built with RUNLY_LR_UPDATE_FEED=http://127.0.0.1:4587/ (an app gets no environment).
  adb('reverse', `tcp:${FEED_PORT}`, `tcp:${FEED_PORT}`); feed.body = JSON.stringify({ windows: '0.0.1', android: '99.0.0' })
  await page.evaluate(() => window.runlyUpdate.check()); await page.evaluate(() => window.runlyUpdate.open())
  const upText = await until(async () => { const t = await page.evaluate(() => document.querySelector('dialog[aria-label=Actualizaciones]')?.textContent); return /99\.0\.0/.test(t ?? '') ? t : null }, 8000)
  const upDot = await page.evaluate(() => document.querySelector('#nav [data-go=more]').hasAttribute('data-update')); await sleep(500); shot('update')
  const opened = await inv('shell_update_open')
  const sent = await until(async () => /runly\.mx\/\.\.\.|dat=https:\/\/runly\.mx/.test(adb('shell', 'dumpsys', 'activity', 'activities')) || null, 10000)
  step('A25. a newer version: dot on Más, dialog with the steps for Android, and the button opens the download page in the browser', !!upText && /Actualizar/.test(upText) && upDot && opened.ok && !!sent, JSON.stringify({ upDot, opened, sent, text: upText?.slice(0, 120) }))
} catch (e) { failed = true; console.log('FAIL lab error', String(e?.stack ?? e).slice(0, 500)) } finally {
  try { ws?.close() } catch { /* closed */ }
  try { adb('shell', 'am', 'force-stop', PKG); adb('forward', '--remove', `tcp:${PORT_CDP}`); adb('reverse', '--remove', `tcp:${apiPort}`) } catch { /* emulator may be gone */ }
  feedServer.close(); await B.stop?.().catch(() => {})
  console.log(failed ? 'ANDROID LAB FAILED' : 'ANDROID LAB OK')
  process.exit(failed ? 1 : 0)
}
