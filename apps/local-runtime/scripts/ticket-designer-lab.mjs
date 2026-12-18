// F05-B integrated lab (autonomous register): receipt designs on the POS binary (RUNLY_LR_APP_ID=runly.pos), driven
// through WebView2's DevTools port, against the REAL template, receipt-profile and offline-device routers over a
// disposable PostgreSQL (apps/api/scripts/offline-real-backend.mjs). Printing goes only to "Microsoft Print to PDF" with
// the lab's own output folder (RUNLY_LR_PRINT_OUTPUT_DIR, never a dialog, never OneNote). Synthetic data only.
// Edge permanent, hybrid and contingency are covered by edge-permanent-lab.mjs / edge-hybrid-pos-lab.mjs (T-steps there).
//   cd apps/local-runtime/src-tauri && RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build
//   node apps/local-runtime/scripts/build-pos.mjs lab --no-bundle
//   node apps/local-runtime/scripts/ticket-designer-lab.mjs        LAB_SHOTS=<dir>
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, rmSync, readFileSync, statSync, mkdirSync, cpSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { deflateSync } from 'node:zlib'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { newBlock } from '../../../packages/local-identity/src/receipt-template.js'
import { RELEASE_LAB_EXE, releaseRun, freeLabPort } from './lab-release.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { preflightOrExit } from './lab-preflight.mjs'
import { tap } from './lab-ui.mjs'

const DEBUG_EXE = resolve(process.env.LAB_EXE ?? 'apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(DEBUG_EXE, { kind: 'debug' })
const REL = releaseRun('ticket-designer-lab')
const ROOT = join(tmpdir(), `runly-f05b-lab-${process.pid}`)
const DATA = join(ROOT, 'data'), PRINT_OUT = join(ROOT, 'printed')
const SHOTS = process.env.LAB_SHOTS ?? resolve('.artifacts/f05b')
const CDP = await freeLabPort()
const PDF_PRINTER = 'Microsoft Print to PDF'
const metrics = {}, results = []
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; results.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 300) }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 300)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 120) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const pct = (a, q) => { const v = [...a].sort((x, y) => x - y); return v[Math.min(v.length - 1, Math.floor(v.length * q))] }
const stat = (a, note) => ({ n: a.length, p50: pct(a, 0.5), p95: pct(a, 0.95), max: Math.max(...a), note })
const PIN = { cashier: '735204', supervisor: '482913' }
const pdfOk = (job) => until(async () => { const f = join(PRINT_OUT, `${job}.pdf`); return existsSync(f) && statSync(f).size > 800 && readFileSync(f).subarray(0, 5).toString() === '%PDF-' }, 15000, 250)

/** w x h grayscale PNG with a black bar: a valid logo under the instance and device rules. */
function png(w, h) {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)) } return ~c >>> 0 }
  const chunk = (type, data) => { const t = Buffer.from(type), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(data.length); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([l, t, data, c]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0
  const raw = Buffer.alloc((w + 1) * h, 255); for (let y = 0; y < h; y++) { raw[y * (w + 1)] = 0; if (y >= h / 4 && y < (3 * h) / 4) for (let x = 8; x < w - 8; x++) raw[y * (w + 1) + 1 + x] = 0 }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
/** Row counts of the commercial tables, read from a COPY of the store after the process is gone. */
function effects() {
  const copy = join(ROOT, `peek-${Date.now()}`); cpSync(DATA, copy, { recursive: true })
  const db = new DatabaseSync(join(copy, 'store.db'))
  try { return Object.fromEntries(['sale', 'sale_payment', 'stock_consumption', 'cash_movement', 'journal', 'folio_issued', 'outbox', 'device_action'].map((t) => { try { return [t, db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n] } catch { return [t, null] } })) } finally { db.close(); rmSync(copy, { recursive: true, force: true }) }
}

mkdirSync(SHOTS, { recursive: true })
const B = await startRealBackend({ products: 50 })
let app, browser, page
async function launch({ env = {}, exe = DEBUG_EXE } = {}) {
  const t0 = Date.now()
  app = spawn(exe, [], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'wv2'), RUNLY_LR_DATA_DIR: DATA, RUNLY_LR_FAULT: '', RUNLY_LR_PRINT_FAULT: '', RUNLY_LR_PRINT_OUTPUT_DIR: PRINT_OUT, ...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok, 60000)
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`), 30000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyPos && window.runlyTill && window.runlyDocs), null, { timeout: 30000 })
  return Date.now() - t0
}
async function kill() {
  await browser?.close().catch(() => {})
  try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
  await until(async () => { try { await fetch(`http://127.0.0.1:${CDP}/json/version`); return false } catch { return true } }, 20000)
  await sleep(600)
}
const wrap = (fn) => (...a) => page.evaluate(fn, a).catch((e) => ({ ok: false, e: `EVAL:${String(e).slice(0, 120)}` }))
const inv = wrap(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })))
const cartCmd = wrap(([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })))
const T = wrap(([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const D = wrap(([a, x]) => window.__TAURI_INTERNALS__.invoke('pos_doc', { action: a, args: x ?? {} }).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const PR = wrap(([a, x]) => window.__TAURI_INTERNALS__.invoke('pos_print', { action: a, args: x ?? {} }).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const js = (x) => String(JSON.stringify(x ?? null))
const why = (r) => r?.e ?? r?.v?.reason ?? r?.v?.error ?? js(r?.v ?? null).slice(0, 140)
const sync = () => inv('sync_run', { baseUrl: B.apiUrl, real: true })
const login = async (user, pin) => { const r = await inv('identity_login', { userId: user, pin }); await page.evaluate(() => window.runly.refresh()); await sleep(300); return r }
const box = () => page.evaluate(() => { const b = document.getElementById('chargebox'); return b.hidden ? '' : b.textContent })
async function scan(code) { await page.focus('#scan'); await page.fill('#scan', ''); await page.keyboard.type(code, { delay: 0 }); await page.keyboard.press('Enter'); await sleep(80) }
async function answer(text) { const i = page.locator('#tillform input').last(); await i.waitFor({ timeout: 5000 }); await i.fill(text); await i.press('Enter'); await sleep(150) }
/** Direct sale (no UI): returns the confirmed sale with its receipt snapshot. */
async function sell(code) {
  const c = (await cartCmd('create')).v; await cartCmd('add', { cartId: c.cartId, code, qty: 1 })
  const g = (await cartCmd('get', { cartId: c.cartId })).v, p = (await cartCmd('prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })).v
  const att = randomUUID(); await T('chargeBegin', { attemptId: att, cartId: c.cartId, hash: p.preparedHash })
  const r = await T('charge', { attemptId: att, payments: [{ method: 'CASH', tendered: g.totals.totalAmount }] })
  return r.ok ? (await D('sale', { saleId: r.v.sale?.saleId ?? r.v.saleId })).v : { error: why(r) }
}
const text = async (saleId, extra = {}) => { const v = (await D('preview', { kind: 'SALE', id: saleId, paper: 80, ...extra })).v; return { body: (v?.lines ?? []).map((l) => l.t ?? 'LOGO').join('\n'), html: v?.html ?? '' } }
const setPrinter = async (cfg) => { const cur = (await D('printer')).v.printer; return D('printerSet', { printer: PDF_PRINTER, paper: 80, columns: 48, marginMm: 0, mode: 'MANUAL', ...cfg, version: cur.version }) }
const shot = async (name) => { for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); await page.screenshot({ path: join(SHOTS, `pos-${name}-${scheme}.png`) }) } await page.emulateMedia({ colorScheme: 'light' }) }

try {
  rmSync(ROOT, { recursive: true, force: true }); mkdirSync(PRINT_OUT, { recursive: true })
  const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
  const api = async (method, path, body) => { const r = await fetch(B.apiUrl + path, { method, headers: auth, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) } }
  const TPL = '/pos/commercial/receipt-templates'
  // The lab supervisor (role lab-admin) may print design tests; the cashier role may not (the default for cashiers).
  const perm = await B.db.permission.upsert({ where: { key: 'pos.receiptDesign.testPrint' }, update: {}, create: { key: 'pos.receiptDesign.testPrint', name: 'Imprimir prueba de diseno', moduleKey: 'runly.pos' } })
  const adminRole = await B.db.role.findFirst({ where: { companyId: B.company.id, key: 'lab-admin' } })
  await B.db.rolePermission.create({ data: { roleId: adminRole.id, permissionId: perm.id } })
  const T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: B.company.id, outletId: B.outletA, name: 'Caja 1' } })
  const SK = (await B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[3] } })).sku
  await api('POST', '/pos/commercial/series', { outletId: B.outletA, terminalId: T1, code: 'TD-C01', issuer: 'DEVICE' })
  const logo1 = png(96, 32), logo2 = png(64, 32)
  const prof = await api('PUT', '/pos/commercial/receipt-profile', { version: 0, businessName: 'Abarrotes Diseno', thanks: 'Gracias por su compra', showLogo: true, paperWidth: 80, logoPngBase64: logo1.toString('base64') })
  // A design from the Moderno starter with a marker text, published as V1 and assigned to the company for sales.
  const created = await api('POST', TPL, { design: 'moderno', documentType: 'SALE', paper: 80, name: 'Mostrador laboratorio' })
  const tid = created.body.data?.id
  const mark = async (label) => { const t = (await api('GET', `${TPL}/${tid}`)).body.data; const blocks = t.draftBody.blocks.filter((b) => b.id !== 'lab-mark'); const b = { ...newBlock('text', blocks), id: 'lab-mark', props: { text: label, size: 'T' } }; blocks.splice(1, 0, b); const u = await api('PUT', `${TPL}/${tid}`, { draftRevision: t.draftRevision, draftBody: { ...t.draftBody, blocks } }); return api('POST', `${TPL}/${tid}/publish`, { draftRevision: u.body.data.draftRevision }) }
  const v1 = await mark('MARCA DISENO V1')
  let rev = 0
  const assign = async (templateId, pinnedVersion = null) => { const r = await api('PUT', `${TPL}/assignments`, { documentType: 'SALE', scope: 'COMPANY', templateId, pinnedVersion, revision: rev }); rev = r.body.data?.revision ?? rev; return r }
  const a1 = await assign(tid)
  step('T0. setup on the real routes: receipt profile v1 with a logo; design "Mostrador laboratorio" from the Moderno starter with a marker, published V1 (immutable) and assigned to the company for sales', prof.status === 200 && created.status === 200 && v1.body.data?.published?.version === 1 && a1.status === 200, `${prof.status} ${created.status} v${v1.body.data?.published?.version} assign ${a1.status} ${js(a1.body).slice(0, 80)}`)

  // ---- 1. Provisioning + first sync install the design with the profile ----
  await launch()
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: B.company.id, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
  const first = await sync()
  const rp = first.v?.summary?.commercial?.receiptProfile
  await login(B.users.cashier, PIN.cashier)
  const st1 = (await D('templates')).v?.templates
  step('T1. provisioning + first sync: the profile and the SALE design V1 install in one transaction (hash, validator and document type checked on the device); REFUND and CASH_CLOSE stay on the standard format', prov.ok && rp?.installed === true && rp.templates?.installed === true && st1?.active?.SALE?.version === 1 && st1.active.REFUND === null && st1.active.CASH_CLOSE === null, js(rp?.templates ?? first.e ?? prov.e).slice(0, 160))

  // ---- 2. Design test print: own capability, demonstration data, no commercial effect, no drawer ----
  const cashierTest = await D('templateTest', { sha256: st1.active.SALE.sha256 })
  await login(B.users.supervisor, PIN.supervisor); await setPrinter({})
  await tap(page, '#tillPrinter'); await page.waitForSelector('#devicesHub button[role="tab"]', { timeout: 10000 }); await sleep(300)
  await page.click('#devicesHub button[role="tab"]:has-text("Disenos de comprobante")')
  await page.waitForSelector('#devicesHub button:has-text("Imprimir prueba del diseno")', { timeout: 8000 })
  const hubText = await page.evaluate(() => document.getElementById('devicesHub').textContent)
  await shot('hub-designs')
  await kill(); const fx0 = effects(); await launch(); await login(B.users.supervisor, PIN.supervisor)
  const tt = await D('templateTest', { sha256: st1.active.SALE.sha256 })
  const ttRun = tt.ok ? await PR('print', { jobId: tt.v.jobId }) : tt
  const ttJob = tt.ok ? (await D('job', { jobId: tt.v.jobId })).v.job : null
  const ttPdf = tt.ok && await pdfOk(tt.v.jobId)
  const unknownTpl = await D('templateTest', { sha256: 'f'.repeat(64) })
  const plainWithId = await D('enqueue', { kind: 'TEST', origin: 'TEST', id: st1.active.SALE.sha256 })
  const plainJob = plainWithId.ok ? (await D('job', { jobId: plainWithId.v.jobId })).v.job : null
  await D('resolve', { jobId: plainWithId.v?.jobId, outcome: 'CANCEL' }).catch(() => null)
  await kill(); const fx1 = effects(); await launch(); await login(B.users.cashier, PIN.cashier)
  step('T2. the device hub lists the design (Venta: Mostrador laboratorio V1); a cashier cannot print a design test; the supervisor\'s test is a TEST job sent to the lab PDF printer, an unknown version is refused, and a plain test page never names a design', /Mostrador laboratorio · V1/.test(hubText) && /Formato estandar/.test(hubText) && !cashierTest.ok && /CAPABILITY|DENIED|NOT_ALLOWED|FORBIDDEN/i.test(why(cashierTest)) && ttRun.ok && ttJob?.docKind === 'TEST' && ttJob.docId === st1.active.SALE.sha256 && ttPdf && /TEMPLATE_NOT_INSTALLED/.test(why(unknownTpl)) && plainJob?.docId == null, `cashier ${why(cashierTest)} | ${js(ttJob).slice(0, 120)} | unknown ${why(unknownTpl)} | plain doc ${plainJob?.docId}`)
  step('T3. the design test changed nothing commercial: same rows in sale, payment, stock, cash, journal, folio, outbox and drawer actions', JSON.stringify(fx0) === JSON.stringify(fx1), `${JSON.stringify(fx0)} vs ${JSON.stringify(fx1)}`)

  // ---- 3. Sale with V1 ----
  await page.fill('#openFund', '500.00'); await page.press('#openFund', 'Enter'); await until(async () => (await T('current')).v?.state === 'OPEN') // AirFlow opening card
  const s1 = await sell(SK)
  const s1doc = await text(s1.saleId)
  step('T4. a sale issued with V1: its immutable snapshot names the template and version; the receipt is laid out with the design (marker, folio, total)', s1.receipt?.presentation?.template?.version === 1 && s1doc.body.includes('MARCA DISENO V1') && s1doc.body.includes('TD-C01-00000001') && /TOTAL/.test(s1doc.body), `${js(s1.receipt?.presentation?.template ?? s1.error).slice(0, 120)}`)

  // ---- 4. V2 and a new logo published while the register is offline: it keeps V1 and never blocks a sale ----
  const v2 = await mark('MARCA DISENO V2')
  const prof2 = await api('PUT', '/pos/commercial/receipt-profile', { version: 1, logoPngBase64: logo2.toString('base64') })
  B.faults.offline = true
  const offSync = await sync()
  const s2 = await sell(SK)
  step('T5. V2 and a new logo are published while the register is offline: the sync fails, the register keeps V1 and sells (V1 on the new sale); nothing blocks', v2.body.data?.published?.version === 2 && prof2.status === 200 && s2.receipt?.presentation?.template?.version === 1 && (await D('templates')).v.templates.active.SALE.version === 1, `sync ${js(offSync.v?.summary?.commercial?.receiptProfile ?? offSync.e).slice(0, 80)} | s2 ${js(s2.receipt?.presentation?.template ?? s2.error).slice(0, 80)}`)

  // ---- 5. Back online: V2 installs atomically; history keeps V1 and its original logo ----
  B.faults.offline = false
  const on = await sync()
  const s3 = await sell(SK)
  const s3doc = await text(s3.saleId), s1again = await text(s1.saleId)
  // R08 both ways: the cashier (no pos.receipts.reprint) is refused and no reprint job appears; the supervisor below may reprint.
  const reprints = async () => ((await D('jobs', { docId: s1.saleId, limit: 50 })).v?.jobs ?? []).filter((j) => j.origin === 'REPRINT').length
  const rp0 = await reprints()
  const deniedRj = await D('enqueue', { kind: 'SALE', id: s1.saleId, origin: 'REPRINT', reason: 'Cajero sin permiso' })
  step('T6a. R08: the cashier, without pos.receipts.reprint, is refused a reprint (CAPABILITY_DENIED) and no reprint job is created', !deniedRj.ok && /CAPABILITY_DENIED/.test(JSON.stringify(deniedRj.v ?? deniedRj.e)) && (await reprints()) === rp0, JSON.stringify(deniedRj.v ?? deniedRj.e))
  await login(B.users.supervisor, PIN.supervisor) /* R08: reprinting needs pos.receipts.reprint, which the lab cashier role does not hold */
  const rj = await D('enqueue', { kind: 'SALE', id: s1.saleId, origin: 'REPRINT', reason: 'Copia de laboratorio' })
  const rjRun = rj.ok ? await PR('print', { jobId: rj.v.jobId }) : rj
  await login(B.users.cashier, PIN.cashier)
  const logoOf = (html) => (html.match(/data:image\/png;base64,([A-Za-z0-9+/=]+)/) ?? [])[1] ?? null
  step('T6. back online V2 and the new logo install; a new sale uses V2; the first sale reprints with V1 and its ORIGINAL logo (byte-identical document), on paper as a copy', on.v?.summary?.commercial?.receiptProfile?.templates?.installed === true && s3.receipt?.presentation?.template?.version === 2 && s3doc.body.includes('MARCA DISENO V2') && s1again.body === s1doc.body && logoOf(s1again.html) === logo1.toString('base64') && logoOf(s3doc.html) === logo2.toString('base64') && rjRun.ok && await pdfOk(rj.v.jobId), `installed=${on.v?.summary?.commercial?.receiptProfile?.templates?.installed} v2text=${s3doc.body.includes('MARCA DISENO V2')} print=${rjRun.ok ? 'ok' : JSON.stringify(rjRun.e ?? rjRun.v).slice(0, 160)} pdf=${rj.ok ? await pdfOk(rj.v.jobId) : 'no-job'} s3 v${s3.receipt?.presentation?.template?.version} same=${s1again.body === s1doc.body} logo1=${logoOf(s1again.html) === logo1.toString('base64')} logo2=${logoOf(s3doc.html) === logo2.toString('base64')}`)

  // ---- 6. Rollback by pinning V1, then no assignment (standard format); history never changes ----
  const pin1 = await assign(tid, 1); await sync()
  const s4 = await sell(SK)
  const none = await assign(null); await sync()
  const s5 = await sell(SK), s5doc = await text(s5.saleId)
  const s3again = await text(s3.saleId)
  step('T7. rollback: pinning V1 makes new sales use V1 again; removing the assignment returns new sales to the standard Runly format; the V2 sale still reprints with V2', pin1.status === 200 && s4.receipt?.presentation?.template?.version === 1 && none.status === 200 && s5.receipt?.presentation?.template === null && !s5doc.body.includes('MARCA DISENO') && s3again.body === s3doc.body, `pin ${pin1.status} s4 v${s4.receipt?.presentation?.template?.version} none ${none.status} s5 ${JSON.stringify(s5.receipt?.presentation?.template)}`)

  // ---- 7. Restart: versions, history and storage survive ----
  await kill(); await launch(); await login(B.users.cashier, PIN.cashier)
  const st2 = (await D('templates')).v.templates, sv = await inv('storage_verify')
  const s1r = await text(s1.saleId), s3r = await text(s3.saleId)
  step('T8. after a restart the register still holds V1 and V2 for reprints (no active design), every document reprints as issued and storage verifies', st2.versions.length === 2 && st2.active.SALE === null && s1r.body === s1doc.body && s3r.body === s3doc.body && sv.v?.ok === true, `${st2.versions.length} versions, verify ${sv.v?.ok}`)
  // A design test with sales, cash and folios already on the device: still no commercial row changes.
  await kill(); const fxA = effects(); await launch(); await login(B.users.supervisor, PIN.supervisor)
  const tt2 = await D('templateTest', { sha256: st2.versions[0].sha256 }); const tt2Run = tt2.ok ? await PR('print', { jobId: tt2.v.jobId }) : tt2
  const tt2Pdf = tt2.ok && await pdfOk(tt2.v.jobId)
  await kill(); const fxB = effects(); await launch(); await login(B.users.cashier, PIN.cashier)
  step('T3b. a design test of a stored (not active) version, with 5 sales, a cash session and folios on the device: printed to the lab PDF and not one commercial row changed', tt2Run.ok && tt2Pdf && fxA.sale === 5 && JSON.stringify(fxA) === JSON.stringify(fxB), `${js(fxA)} vs ${js(fxB)} ${why(tt2Run)}`)
  await assign(tid); await sync() // V2 active again for the release measurement
  await kill()

  // ---- 8. Release measurement with a design active, on a copy of this device ----
  if (existsSync(RELEASE_LAB_EXE)) {
    REL.prepare(DATA)
    try {
      metrics.releaseColdStartMs = await launch({ exe: RELEASE_LAB_EXE, env: REL.env })
      await login(B.users.cashier, PIN.cashier)
      const invoke = [], ui = [], render = [], testRender = []
      for (let i = 0; i < 15; i++) {
        const c = (await cartCmd('create')).v; await cartCmd('add', { cartId: c.cartId, code: SK, qty: 1 })
        const g = (await cartCmd('get', { cartId: c.cartId })).v, p = (await cartCmd('prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })).v
        const att = randomUUID(); await T('chargeBegin', { attemptId: att, cartId: c.cartId, hash: p.preparedHash })
        const t0 = Date.now(); const r = await T('charge', { attemptId: att, payments: [{ method: 'CASH', tendered: g.totals.totalAmount }] }); if (r.ok) invoke.push(Date.now() - t0)
      }
      // Same method as F04-E (device-hub-integrated-lab sellOnScreen): t0 at Enter on the charge dialog, stop when the till
      // lists the sale. f8 additionally measures from F8 (opening the dialog included) to "Venta confirmada".
      const f8 = [], count = async () => (await T('sales', { limit: 200 })).v.sales.length
      for (let i = 0; i < 10; i++) {
        await page.evaluate(() => window.runlyPos.clear()); await scan(SK); const before = await count(); const tf = Date.now(); await page.keyboard.press('F8')
        await page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 }); await page.click('#chargebox button:has-text("Exacto")'); await page.focus('#chargebox input.cash')
        const t = Date.now(); await page.keyboard.press('Enter')
        if (await until(async () => (await count()) > before, 10000, 5)) ui.push(Date.now() - t)
        await until(async () => /Venta confirmada/.test(await box()), 10000, 5); f8.push(Date.now() - tf); await page.click('#chargebox button:has-text("Nueva venta")')
      }
      metrics.f8ToConfirmedUiMs = stat(f8, 'release-lab, F8 (dialog opening included) to "Venta confirmada"')
      const last = (await T('sales', { limit: 1 })).v.sales[0].saleId
      const timed = (a) => page.evaluate(async (x) => { const t = performance.now(); await window.__TAURI_INTERNALS__.invoke('pos_doc', x); return Math.round(performance.now() - t) }, a)
      for (let i = 0; i < 10; i++) render.push(await timed({ action: 'preview', args: { kind: 'SALE', id: last, paper: 80 } }))
      for (let i = 0; i < 10; i++) render.push(await timed({ action: 'preview', args: { kind: 'SALE', id: s1.saleId, paper: 80 } }))
      for (let i = 0; i < 10; i++) testRender.push(await timed({ action: 'templates', args: {} }))
      const lastSale = (await D('sale', { saleId: last })).v
      Object.assign(metrics, {
        commercialConfirmInvokeMs: stat(invoke, 'release-lab, pos_till charge invoke round trip with a design active (snapshot names the version)'),
        commercialConfirmFromUiMs: stat(ui, 'release-lab, Enter on the charge dialog to the sale listed by the till, design active (F04-E method)'),
        receiptRenderWithDesignMs: stat(render, 'pos_doc preview: current design (V2) and a historical V1 sale'), templatesStateMs: stat(testRender, 'pos_doc templates (device hub list)'),
      })
      step('T9. release, design active: full commercial confirmation from the UI p95 under 300 ms (F04-E reference 18 ms p95), charge invoke and receipt render with a design measured; the sale names V2', invoke.length === 15 && ui.length === 10 && pct(ui, 0.95) < 300 && lastSale.receipt?.presentation?.template?.version === 2, JSON.stringify({ ui: metrics.commercialConfirmFromUiMs, invoke: metrics.commercialConfirmInvokeMs, render: metrics.receiptRenderWithDesignMs }))
    } finally { await kill().catch(() => {}); REL.cleanup() }
  } else { console.log('SKIP T9. release-lab binary not built (see header)'); results.push({ name: 'T9', ok: null, detail: 'SKIPPED' }) }
  console.log(JSON.stringify(metrics))
} catch (e) { failed = true; console.error('LAB ERROR', e); results.push({ name: 'lab aborted', ok: false, detail: String(e?.stack ?? e).slice(0, 300) }) }
finally {
  await kill().catch(() => {}); await B.stop(); rmSync(ROOT, { recursive: true, force: true }); REL.cleanup()
  writeFileSync(join(SHOTS, 'pos-lab.json'), JSON.stringify({ at: new Date().toISOString(), results, metrics }, null, 2))
  console.log(failed ? 'TICKET DESIGNER LAB FAILED' : 'TICKET DESIGNER LAB OK')
  process.exitCode = failed ? 1 : 0
}
