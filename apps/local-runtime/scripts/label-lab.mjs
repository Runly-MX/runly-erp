// F04-D CP3 label lab on the real POS binary (RUNLY_LR_APP_ID=runly.pos), driven through WebView2's DevTools port, offline after
// provisioning against the REAL offline-device/commercial routers over a disposable PostgreSQL.
// EVIDENCE KIND: label bytes go to a controlled loopback TCP receiver (127.0.0.1:9103, LAN path) and to the lab RAW sink
// (Windows-printer path, never a real spooler and never OneNote). No physical Zebra/TSC printer is used: the bytes are checked
// against the generator's contract, not against a printed label.
//   cd apps/local-runtime/src-tauri && RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build
//   node apps/local-runtime/scripts/label-lab.mjs     LAB_SHOTS=<dir>
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, cpSync, rmSync, mkdirSync } from 'node:fs'
import net from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'
import { claimLabRoot, releaseLabRoot } from './lab-owner.mjs'
import { LAB_SINK_PRINTER } from './lab-print-targets.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { preflightOrExit } from './lab-preflight.mjs'
import { tap } from './lab-ui.mjs'

const EXE = resolve('apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(EXE, { kind: 'debug' })
const ROOT = join(tmpdir(), `runly-f04d-label-lab-${process.pid}`), DATA = join(ROOT, 'data'), SINK = join(ROOT, 'sink')
const SHOTS = process.env.LAB_SHOTS ?? join(tmpdir(), 'runly-f04d-shots')
const CDP = await freeLabPort()
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 300)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 15000, every = 100) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const PIN = { cashier: '735204', supervisor: '482913' }
const sup = { userId: null, pin: PIN.supervisor }
const onenote = () => { try { return (execFileSync('tasklist', ['/FI', 'IMAGENAME eq ONENOTE.EXE', '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).match(/ONENOTE\.EXE/gi) ?? []).length } catch { return -1 } }
function peek(fn) {
  const copy = join(ROOT, `peek-${Date.now()}`); cpSync(DATA, copy, { recursive: true })
  const db = new DatabaseSync(join(copy, 'store.db'))
  try { return fn(db) } finally { db.close(); rmSync(copy, { recursive: true, force: true }) }
}
const effects = () => peek((db) => Object.fromEntries(['sale', 'sale_payment', 'stock_consumption', 'cash_movement', 'folio_issued', 'cart_reserve'].map((t) => [t, db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n])))
function receiver(port) {
  const r = { port, docs: [] }
  r.srv = net.createServer((s) => { const chunks = []; s.on('data', (d) => chunks.push(d)); s.on('close', () => r.docs.push(Buffer.concat(chunks))); s.on('error', () => {}) })
  r.srv.listen(port, '127.0.0.1'); r.close = () => new Promise((ok) => r.srv.close(ok)); return r
}

if (!existsSync(EXE)) throw new Error('Build the POS binary first (see header)')
mkdirSync(SHOTS, { recursive: true })
claimLabRoot(ROOT, { owner: 'apps/local-runtime/scripts/label-lab.mjs', purpose: 'F04-D label lab' })
mkdirSync(SINK, { recursive: true })
const B = await startRealBackend({ products: 20 })
const oneNoteBefore = onenote()
let app, browser, page, rc = receiver(9103)
async function launch(env = {}) {
  app = spawn(EXE, [], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'wv2'), RUNLY_LR_DATA_DIR: DATA, RUNLY_LR_FAULT: '', RUNLY_LR_PRINT_FAULT: '', RUNLY_LR_RAW_SINK_DIR: SINK, ...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
  await until(async () => (await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok, 60000)
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`), 30000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost') && !p.url().includes('customer.html')), 30000)
  await page.waitForFunction(() => Boolean(window.runly && window.runlyPos && window.runlyHubLabels), null, { timeout: 30000 })
}
async function kill() {
  await browser?.close().catch(() => {})
  try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
  await until(async () => { try { await fetch(`http://127.0.0.1:${CDP}/json/version`); return false } catch { return true } }, 20000)
  await sleep(600)
}
const wrap = (fn) => (...a) => page.evaluate(fn, a).catch((e) => ({ ok: false, e: `EVAL:${String(e).slice(0, 120)}` }))
const inv = wrap(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })))
const PR = wrap(([a, x]) => window.__TAURI_INTERNALS__.invoke('pos_print', { action: a, args: x ?? {} }).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const D = wrap(([a, x]) => window.__TAURI_INTERNALS__.invoke('pos_doc', { action: a, args: x ?? {} }).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })))
const login = async (user, pin) => { const r = await inv('identity_login', { userId: user, pin }); await page.evaluate(() => window.runly.refresh()); await sleep(400); return r }
const hub = () => page.locator('#devicesHub').innerText()
const openLabels = async () => { await tap(page, '#tillPrinter'); await page.waitForSelector('#devicesHub button[role="tab"]', { timeout: 10000 }); await page.click('#devicesHub button[role="tab"]:has-text("Etiquetas")'); await page.waitForSelector('#devicesHub button:has-text("Agregar impresora de etiquetas")') }
const shot = async (name) => { for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); await page.locator('#devicesHub').screenshot({ path: join(SHOTS, `f04d-labels-${name}-${scheme}.png`) }) } await page.emulateMedia({ colorScheme: 'light' }) }
const job = async (id) => (await D('job', { jobId: id })).v?.job ?? (await D('job', { jobId: id })).v
const ZPL = { language: 'ZPL', dpi: 203, widthMm: 50, heightMm: 30, gapMm: 2, marginMm: 1, orientation: 'NORMAL' }

try {
  const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
  const T1 = await B.uuid()
  await B.db.posTerminal.create({ data: { id: T1, companyId: B.company.id, outletId: B.outletA, name: 'Caja 1' } })
  const s1 = await fetch(B.apiUrl + '/pos/commercial/series', { method: 'POST', headers: auth, body: JSON.stringify({ outletId: B.outletA, terminalId: T1, code: 'LAB-S01', issuer: 'DEVICE' }) })
  await B.db.catalogProduct.update({ where: { id: B.ids.simple[4] }, data: { barcode: '7501234567893' } })
  const prod = await B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[4] } })
  sup.userId = B.users.supervisor
  await launch()
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: B.company.id, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: T1, operators: [{ userId: B.users.cashier, pin: PIN.cashier }, { userId: B.users.supervisor, pin: PIN.supervisor }] } })
  const first = await inv('sync_run', { baseUrl: B.apiUrl, real: true })
  step('S1. provisioning + first sync (the last network access of this lab)', s1.status === 200 && prov.ok && first.ok, JSON.stringify(first.e ?? prov.e ?? '').slice(0, 160))
  await kill(); B.faults.offline = true
  await launch(); await login(B.users.supervisor, PIN.supervisor)
  const fx0 = effects()

  // ---- P. printers ----
  await openLabels()
  const empty = await hub()
  await page.click('#devicesHub button:has-text("Agregar impresora de etiquetas")')
  await page.fill('#devicesHub input[aria-label="Nombre"]', 'Etiquetas LAN')
  await page.fill('#devicesHub input[aria-label="Host"]', '127.0.0.1'); await page.fill('#devicesHub input[aria-label="Puerto"]', '9103')
  await shot('printer-form')
  await page.click('#devicesHub button:has-text("Guardar impresora")')
  const lan = await until(async () => (await PR('peripherals')).v.devices.find((d) => d.kind === 'LABEL_PRINTER' && d.name === 'Etiquetas LAN'), 6000)
  step('P1. from the hub: a ZPL 203 dpi 50x30 mm LAN label printer is saved with declared capabilities and NOTHING verified; its address stays inside Rust', /compatibles con Zebra \(ZPL\) o TSC \(TSPL\)/.test(empty) && lan?.transport === 'TCP' && lan.target === null && lan.options.language === 'ZPL' && lan.options.dpi === 203 && lan.options.declared.length === 3 && lan.options.verified.length === 0, JSON.stringify(lan))
  const tspl = (await PR('peripheralSave', { kind: 'LABEL_PRINTER', name: 'Etiquetas TSPL', transport: 'WINDOWS_RAW', target: LAB_SINK_PRINTER, options: { ...ZPL, language: 'TSPL', dpi: 300, widthMm: 60, heightMm: 40 } })).v?.device
  const bad = await Promise.all([
    PR('peripheralSave', { kind: 'LABEL_PRINTER', name: 'x', transport: 'WINDOWS_RAW', target: 'OneNote (Desktop)', options: ZPL }),
    PR('peripheralSave', { kind: 'LABEL_PRINTER', name: 'x', transport: 'WINDOWS_RAW', target: 'No existe', options: ZPL }),
    PR('peripheralSave', { kind: 'LABEL_PRINTER', name: 'x', transport: 'TCP', host: '8.8.8.8', port: 9100, options: ZPL }),
    PR('peripheralSave', { kind: 'LABEL_PRINTER', name: 'x', transport: 'TCP', host: '127.0.0.1', port: 9103, options: { ...ZPL, dpi: 600 } }),
    PR('peripheralSave', { kind: 'LABEL_PRINTER', name: 'x', transport: 'TCP', host: '127.0.0.1', port: 9103, options: { ...ZPL, language: 'EPL' } }),
    PR('peripheralSave', { kind: 'LABEL_PRINTER', name: 'x', transport: 'TCP', host: '127.0.0.1', port: 9103, options: { ...ZPL, widthMm: 400 } }),
  ])
  step('P2. a TSPL 300 dpi printer on the lab RAW sink is accepted; OneNote, a missing Windows printer, a public address, 600 dpi, an unknown language and an impossible size are refused', tspl?.options?.language === 'TSPL' && bad.every((r) => !r.ok), bad.map((r) => r.e ?? r.v?.reason).join(' | '))

  // ---- T. templates, preview, catalog authority, sanitization ----
  const f = { name: 'Laptop 14', assetId: 'ACT-0042', serial: 'SN-77X', text1: 'Destino: Bodega 3', text2: 'Ref 991', barcode: 'PKG-2026-0001' }
  const all = {}
  for (const t of ['PRODUCT_PRICE', 'PRODUCT_BARCODE', 'INVENTORY_SKU', 'ASSET_ID', 'EQUIPMENT_SERIAL', 'LOGISTICS_SIMPLE']) {
    const a = { deviceId: lan.deviceId, templateId: t, quantity: 1, fields: f, itemCode: t.startsWith('PRODUCT') || t === 'INVENTORY_SKU' ? prod.sku : undefined }
    const z = (await PR('labelPreview', a)).v, ts = (await PR('labelPreview', { ...a, deviceId: tspl.deviceId })).v
    all[t] = [z?.preview?.elements?.length, z?.preview?.commands?.startsWith('^XA'), ts?.preview?.commands?.startsWith('SIZE 60 mm,40 mm'), z?.reason ?? ts?.reason]
  }
  step('T1. the six reference templates preview on both printers (ZPL 203 dpi and TSPL 300 dpi) with drawable elements and generated commands', Object.values(all).every(([n, z, t]) => n > 0 && z && t), JSON.stringify(all))
  const forged = (await PR('labelPreview', { deviceId: lan.deviceId, templateId: 'PRODUCT_PRICE', itemCode: prod.sku, quantity: 1, fields: { name: 'Gratis', price: '0.01', sku: 'HACK' } })).v
  const catalogPrice = (await inv('local_catalog_search', { query: prod.sku, limit: 1 })).v?.items?.[0]?.price
  step('T2. catalog authority: for product templates name, SKU and price come from the local catalog by code; values sent by the page are ignored', forged.document.price === catalogPrice && forged.document.sku === prod.sku && !JSON.stringify(forged.document).includes('Gratis') && !forged.preview.commands.includes('HACK'), JSON.stringify([forged.document, catalogPrice]))
  const evil = (await PR('labelPreview', { deviceId: lan.deviceId, templateId: 'EQUIPMENT_SERIAL', quantity: 2, fields: { name: '^XA^PQ999^XZ ~JA', serial: 'S1' } })).v.preview.commands
  const nl = await PR('labelPreview', { deviceId: lan.deviceId, templateId: 'EQUIPMENT_SERIAL', quantity: 1, fields: { name: 'a\r\n^XA^PQ999', serial: 'S1' } })
  const quote = await PR('labelPreview', { deviceId: tspl.deviceId, templateId: 'EQUIPMENT_SERIAL', quantity: 1, fields: { name: 'x" PRINT 999 "', serial: 'S1' } })
  step('T3. sanitization end to end: command-like text is hex-escaped (one ^XA, one ^XZ, one ^PQ2, no ~), a line break is refused, a TSPL quote becomes an apostrophe and is reported',
    evil.match(/\^XA/g).length === 1 && evil.match(/\^XZ/g).length === 1 && /\^PQ2\r\n/.test(evil) && !evil.includes('~') && !nl.ok && /CONTROL_CHAR/.test(nl.e) && quote.v.preview.replacedChars === 2 && quote.v.preview.commands.split('\r\n').filter((l) => l.startsWith('PRINT')).length === 1, JSON.stringify([nl.e, quote.v?.preview?.replacedChars]))
  const q = { zero: await PR('labelPreview', { deviceId: lan.deviceId, templateId: 'INVENTORY_SKU', itemCode: prod.sku, quantity: 0 }), over: await PR('labelPreview', { deviceId: lan.deviceId, templateId: 'INVENTORY_SKU', itemCode: prod.sku, quantity: 501 }), missing: await PR('labelPreview', { deviceId: lan.deviceId, templateId: 'INVENTORY_SKU', itemCode: 'NO-SUCH', quantity: 1 }), unknown: await PR('labelPreview', { deviceId: lan.deviceId, templateId: 'RAW_ZPL', quantity: 1 }) }
  step('T4. limits: quantity 0 and 501, an unknown product code and a template outside the closed set are refused', Object.values(q).every((r) => !r.ok), JSON.stringify(Object.fromEntries(Object.entries(q).map(([k, v]) => [k, v.e ?? v.v?.reason]))))

  // ---- F. the POS/Inventory flow in the UI: product, template, printer, quantity, preview, send, result ----
  const old = await page.$('#devicesHub select[aria-label="Plantilla"]')
  await page.click('#devicesHub button[role="tab"]:has-text("Etiquetas")')
  if (old) await page.waitForFunction((o) => !o.isConnected, old, { timeout: 8000 })
  await page.waitForSelector('#devicesHub button:has-text("Vista previa")')
  await page.selectOption('#devicesHub select[aria-label="Plantilla"]', 'PRODUCT_BARCODE')
  await page.selectOption('#devicesHub select[aria-label="Impresora"]', lan.deviceId)
  await page.fill('#devicesHub input[aria-label="Producto (catálogo local)"]', prod.sku)
  await page.fill('#devicesHub input[aria-label="Cantidad"]', '3')
  await page.click('#devicesHub button:has-text("Vista previa")'); await until(async () => /Vista previa aproximada/.test(await hub()), 5000)
  await shot('preview')
  const before = rc.docs.length
  await page.click('#devicesHub button:has-text("Imprimir"):not(:has-text("impresora"))')
  await until(async () => rc.docs.length > before && /Enviada a la impresora/.test(await hub()), 8000)
  const sent = rc.docs.at(-1)?.toString('latin1') ?? ''
  await shot('sent')
  const jobs1 = (await D('jobs', { limit: 10 })).v.jobs.filter((j) => j.docKind === 'LABEL')
  step('F1. UI flow: product by code, PRODUCT_BARCODE, LAN printer, 3 labels, preview, send: the receiver gets ONE ZPL document with ^PQ3, the EAN-13 (12 digits, check digit by the printer) and the escaped product name; the job is SUBMITTED',
    sent.startsWith('^XA') && /\^PQ3\r\n\^XZ/.test(sent) && sent.includes('^FD750123456789^FS') && rc.docs.length === before + 1 && jobs1[0]?.state === 'SUBMITTED' && jobs1[0]?.docKind === 'LABEL', `${sent.slice(0, 200)} | ${JSON.stringify(jobs1[0])}`)
  const tj = (await PR('labelPrint', { deviceId: tspl.deviceId, templateId: 'EQUIPMENT_SERIAL', quantity: 2, fields: { name: 'Ñandú báscula', serial: 'SN-77X' } })).v
  const ts = (await PR('print', { jobId: tj.jobId })).v
  const sinkFile = readdirSync(SINK).find((n) => n.startsWith(tj.jobId))
  const sb = sinkFile ? readFileSync(join(SINK, sinkFile)) : Buffer.alloc(0)
  step('F2. TSPL through the Windows-printer path lands ONLY in the lab sink: SIZE/GAP/CODEPAGE 1252/PRINT 2, Latin-1 kept as single bytes', ts.ok && sb.toString('latin1').startsWith('SIZE 60 mm,40 mm') && sb.includes(Buffer.from('PRINT 2\r\n')) && sb.includes(Buffer.from([0xd1, 0x61, 0x6e, 0x64, 0xfa])), `${ts.job?.state} ${sb.length}B`)

  // ---- A. authorization ----
  await login(B.users.cashier, PIN.cashier)
  const cash = { print: await PR('labelPrint', { deviceId: lan.deviceId, templateId: 'INVENTORY_SKU', itemCode: prod.sku, quantity: 2 }), big: await PR('labelPrint', { deviceId: lan.deviceId, templateId: 'INVENTORY_SKU', itemCode: prod.sku, quantity: 51 }), save: await PR('peripheralSave', { kind: 'LABEL_PRINTER', name: 'x', transport: 'TCP', host: '127.0.0.1', port: 9103, options: ZPL }), confirm: await PR('labelConfirm', { deviceId: lan.deviceId, capability: 'qr' }) }
  step('A1. a cashier may request up to 50 labels; 51 need a supervisor; configuring a printer and confirming a capability are refused', cash.print.ok && cash.big.v?.reason === 'SUPERVISOR_REQUIRED' && !cash.save.ok && !cash.confirm.ok, JSON.stringify(Object.fromEntries(Object.entries(cash).map(([k, v]) => [k, v.ok ? 'ok' : (v.e ?? v.v?.reason)]))))
  const queued = cash.print.v.jobId

  // ---- Q. persistent queue: UNKNOWN never repeats a batch ----
  await kill(); await launch({ RUNLY_LR_PRINT_FAULT: 'tcp-partial' }); await login(B.users.cashier, PIN.cashier)
  const n0 = rc.docs.length
  const u = (await PR('print', { jobId: queued })).v
  await until(async () => rc.docs.length > n0, 4000)
  await kill(); await launch(); await login(B.users.cashier, PIN.cashier)
  const afterRestart = await job(queued)
  const again = await PR('print', { jobId: queued })
  const retryUnknown = await D('retry', { jobId: queued })
  const cashRes = await D('resolve', { jobId: queued, outcome: 'NOT_PRINTED' })
  await sleep(400)
  const n1 = rc.docs.length
  step('Q1. a batch cut mid-send is UNKNOWN; after a restart it is still UNKNOWN and is neither sent again nor resendable (RESOLVE_FIRST); a cashier cannot declare it not printed', u.job?.state === 'UNKNOWN' && afterRestart.state === 'UNKNOWN' && !again.ok && !retryUnknown.ok && /SUPERVISOR_REQUIRED/.test(cashRes.e ?? cashRes.v?.reason) && n1 === n0 + 1, JSON.stringify([u.job?.state, u.error, afterRestart.state, again.e ?? again.v?.reason, retryUnknown.e ?? retryUnknown.v?.reason, cashRes.e ?? cashRes.v?.reason, n1 - n0]))
  const supRes = await D('resolve', { jobId: queued, outcome: 'NOT_PRINTED', approver: sup })
  const resend = await D('retry', { jobId: queued })
  const rs = resend.v?.jobId ? (await PR('print', { jobId: resend.v.jobId })).v : null
  await until(async () => rc.docs.length > n1, 4000)
  const second = await D('retry', { jobId: queued })
  step('Q2. a supervisor closes it as not printed; the resend is ONE new job linked to it that prints once; a second resend of the same job is refused', supRes.ok && resend.ok && rs?.job?.state === 'SUBMITTED' && rc.docs.length === n1 + 1 && !second.ok, JSON.stringify([supRes.e, resend.e, rs?.job?.state, second.e ?? second.v?.reason]))
  await rc.close()
  const down = (await PR('labelPrint', { deviceId: lan.deviceId, templateId: 'INVENTORY_SKU', itemCode: prod.sku, quantity: 1 })).v
  const df = (await PR('print', { jobId: down.jobId })).v
  rc = receiver(9103); await sleep(300)
  const dr = await D('retry', { jobId: down.jobId }); const dp = dr.v?.jobId ? (await PR('print', { jobId: dr.v.jobId })).v : null
  step('Q3. printer unreachable: the job FAILS (certainly not sent) and its resend prints once the printer is back', df.job?.state === 'FAILED' && dp?.job?.state === 'SUBMITTED', JSON.stringify([df.job?.state, df.error, dp?.job?.state]))

  // ---- C. declared vs physically verified ----
  await login(B.users.supervisor, PIN.supervisor)
  const conf = (await PR('labelConfirm', { deviceId: lan.deviceId, capability: 'qr' })).v
  const badCap = await PR('labelConfirm', { deviceId: lan.deviceId, capability: 'rfid' })
  const cur = (await PR('peripherals')).v.devices.find((d) => d.deviceId === lan.deviceId)
  const resaved = (await PR('peripheralSave', { kind: 'LABEL_PRINTER', name: 'Etiquetas LAN', transport: 'TCP', host: '127.0.0.1', port: 9103, deviceId: cur.deviceId, version: cur.version, options: { ...ZPL, dpi: 300 } })).v.device
  step('C1. a supervisor records that a person saw the QR test label (evidence PERSON_SAW_TEST_LABEL); an undeclared capability is refused; changing the profile resets the verified evidence', conf.device?.options?.verified?.[0]?.capability === 'qr' && conf.device.options.verified[0].evidence === 'PERSON_SAW_TEST_LABEL' && !badCap.ok && resaved.options.verified.length === 0, JSON.stringify([conf.device?.options?.verified, badCap.e]))
  await page.click('#devicesHub button[role="tab"]:has-text("Etiquetas")').catch(() => {}); await openLabels().catch(() => {})
  await shot('printers')

  // ---- Z. integrity ----
  await kill()
  const fx1 = effects()
  const imm = peek((db) => { const r = {}; for (const [k, sql] of [['update', "UPDATE label_request SET quantity=500"], ['delete', 'DELETE FROM label_request']]) { try { db.exec(sql); r[k] = 'ALLOWED' } catch (e) { r[k] = String(e.message).includes('LABEL_REQUEST_IMMUTABLE') ? 'REFUSED' : e.message } } r.rows = db.prepare('SELECT COUNT(*) AS n FROM label_request').get().n; return r })
  step('Z1. integrity: labels touched no sale, payment, stock, cash, folio or reservation; label requests are immutable and never deleted', JSON.stringify(fx0) === JSON.stringify(fx1) && imm.update === 'REFUSED' && imm.delete === 'REFUSED', JSON.stringify([fx0, fx1, imm]))
  const audit = readFileSync(join(DATA, 'audit.log'), 'utf8')
  step('Z2. audited: peripheral-save, label-request, label-confirm', ['peripheral-save', 'label-request', 'label-confirm'].every((e) => audit.includes(e)))
  const oneNoteAfter = onenote()
  step('Z3. no OneNote process was started and nothing reached a real spooler (Windows path went to the lab sink only)', oneNoteAfter <= oneNoteBefore, `${oneNoteBefore} -> ${oneNoteAfter}`)
  console.log('SKIP Z4. NOT EXECUTED: printing on a physical Zebra/TSC printer, scanning the printed barcodes, Bluetooth COM label printer')
  console.log(failed ? 'LABEL LAB FAILED' : 'LABEL LAB OK')
} catch (e) { failed = true; console.error('LAB ERROR', e) }
finally { await kill().catch(() => {}); await rc.close().catch(() => {}); await B.stop(); releaseLabRoot(ROOT, { owner: 'apps/local-runtime/scripts/label-lab.mjs' }); process.exitCode = failed ? 1 : 0 }
