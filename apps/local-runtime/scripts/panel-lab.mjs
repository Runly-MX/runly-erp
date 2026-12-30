// The Caja panel as a person uses it: every tool opens, fits its width at several window sizes and really closes (X, Esc,
// and X before the tool has finished loading); the PIN works from the keyboard without touching the field; entries,
// withdrawals and the cut are single forms. Real clicks and keys on the debug POS binary, real routers over a disposable
// PostgreSQL. Synthetic data, no printer.  node apps/local-runtime/scripts/panel-lab.mjs   LAB_SHOTS=<dir>
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'
import { preflightOrExit } from './lab-preflight.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { openTill } from './lab-ui.mjs'

const EXE = resolve(process.env.LAB_EXE ?? 'apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(EXE, { kind: 'debug' })
const ROOT = join(tmpdir(), `runly-panel-lab-${process.pid}`), SHOTS = process.env.LAB_SHOTS, CDP = await freeLabPort()
const PIN = { cashier: '735204', supervisor: '48291357' }
let failed = false, page, browser, app
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${!ok && detail ? ` - ${String(detail).slice(0, 700)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 15000, every = 80) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const shot = async (n) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${n}.png`) }) }
const inv = (c, a) => page.evaluate(([x, y]) => window.runly.invoke(x, y).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })), [c, a ?? {}])
const T = (action, args = {}) => inv('pos_till', { action, args })
const sheet = () => page.evaluate(() => document.getElementById('app').dataset.sheet ?? null)
/** What sticks out of its panel, or is cut because its box is narrower than what it holds. */
const spills = (root) => page.evaluate((sel) => {
  const box = document.querySelector(sel); if (!box) return ['no existe']
  const r = box.getBoundingClientRect(), out = []
  if (r.left < -1 || r.right > innerWidth + 1) out.push(`${sel} fuera de la ventana`)
  const scroller = (e) => { for (let p = e.parentElement; p && p !== box.parentElement; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p !== box.querySelector('.sheet-body, .dialog-body')) return true; return false }
  for (const e of box.querySelectorAll('*')) {
    const b = e.getBoundingClientRect(); if (!b.width || !b.height || e.closest('.sr, svg, pre')) continue
    if ((b.right > r.right + 1 || b.left < r.left - 1) && !scroller(e)) out.push(`${e.tagName}.${e.className} "${(e.textContent || e.value || '').slice(0, 30)}" sale ${Math.round(b.right - r.right)}px`)
    if (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1) out.push(`boton cortado "${e.textContent.slice(0, 40)}"`)
  }
  return out.slice(0, 5)
}, root)
const settle = () => page.evaluate(async () => { const b = document.getElementById('tillbar'); let last = ''; for (let i = 0; i < 25; i++) { await new Promise((r) => setTimeout(r, 60)); const now = `${b.innerHTML.length}`; if (now === last && !/Buscando…/.test(b.textContent)) return; last = now } })

const storage = new Map(), B = await startRealBackend({ products: 40, storage })
try {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
  const terminal = await B.uuid()
  await B.db.posTerminal.create({ data: { id: terminal, companyId: B.company.id, outletId: B.outletA, name: 'Caja 1' } })
  await fetch(`${B.apiUrl}/pos/commercial/series`, { method: 'POST', headers: { authorization: 'Bearer lab-token', 'content-type': 'application/json' }, body: JSON.stringify({ outletId: B.outletA, terminalId: terminal, code: 'LAB-P01', issuer: 'DEVICE' }) })
  const product = await B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[3] } })
  const dear = await B.db.catalogProduct.update({ where: { id: B.ids.simple[4] }, data: { price: 1850 } })
  // the company's own logo and accent, as Administración > Apariencia saves them
  storage.set('brand/logo.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><circle cx="200" cy="200" r="190" fill="#9f1239"/><path d="M110 270 200 110 290 270Z" fill="#fde68a"/></svg>'))
  const logoFile = await B.db.fileAsset.create({ data: { bucket: 'brand', objectKey: 'logo.svg', originalName: 'logo.svg', mimeType: 'image/svg+xml', sizeBytes: 200 } })
  const brand = async (accentColor, logoFileId) => {
    await B.db.posSettings.upsert({ where: { companyId: B.company.id }, update: { accentColor }, create: { companyId: B.company.id, accentColor } })
    await B.db.brandingConfig.upsert({ where: { companyId: B.company.id }, update: { logoFileId }, create: { companyId: B.company.id, primaryColor: '#2563eb', logoFileId } })
  }
  await brand('#be123c', logoFile.id)
  app = spawn(EXE, [], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'wv2'), RUNLY_LR_DATA_DIR: join(ROOT, 'data'), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP}` }, stdio: 'ignore' })
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`), 60000, 300)
  page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
  page.setDefaultTimeout(8000)
  const errors = []; page.on('pageerror', (e) => errors.push(String(e)))
  await page.waitForFunction(() => Boolean(window.runlyAirflow && window.runlyTill), null, { timeout: 30000 })
  await page.setViewportSize({ width: 1366, height: 768 }); await page.addStyleTag({ content: '.labbar{display:none!important}' })
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: B.company.id, label: 'Caja 1', validity: '30d', branchId: B.outletA, terminalId: terminal, operators: ['cashier', 'supervisor'].map((k) => ({ userId: B.users[k], pin: PIN[k] })) } })
  const sync = await inv('sync_run', { baseUrl: B.apiUrl, real: true })
  await page.evaluate(() => window.runly.refresh())
  step('0. register linked and synchronized', prov.ok && sync.ok, prov.e ?? sync.e)

  // ---- company logo and accent -------------------------------------------------------------------------------------
  const look = () => page.evaluate(() => { const a = document.getElementById('app'), i = document.querySelector('#lock .co-logo'); return { accent: a.hasAttribute('data-accent'), primary: getComputedStyle(a).getPropertyValue('--co-fill').trim(), logo: Boolean(i?.complete && i.naturalWidth), rail: Boolean(document.querySelector('#navMark .co-logo')) } })
  const own = await until(async () => { const l = await look(); return l.logo && l.rail && l.primary === '#be123c' ? l : null }, 6000)
  await shot('marca'); await page.evaluate(() => { document.getElementById('app').dataset.theme = 'dark' }); await shot('marca-oscuro'); await page.evaluate(() => { document.getElementById('app').dataset.theme = 'light' })
  await brand(null, null); await inv('sync_run', { baseUrl: B.apiUrl, real: true }); await page.evaluate(() => window.runly.refresh())
  const plain = await until(async () => { const l = await look(); return !l.accent && !l.logo && !l.rail ? l : null }, 6000)
  step('0b. the company logo and accent reach the register, and leave it when they are removed', own && plain, JSON.stringify(await look()))
  await brand('#be123c', logoFile.id); await inv('sync_run', { baseUrl: B.apiUrl, real: true }); await page.evaluate(() => window.runly.refresh())

  // ---- PIN from the keyboard --------------------------------------------------------------------------------------
  const operator = async () => (await inv('identity_status')).v?.operator ?? null
  const signIn = async (who, digits, enter) => {
    await page.waitForSelector('#lockPin', { state: 'attached' })
    await page.click(`.lg-ops button >> nth=${await page.evaluate((id) => (window.runly.identity.grant.users.filter((u) => u.enrolled)).findIndex((u) => u.userId === id), B.users[who])}`)
    await page.mouse.click(300, 500); await page.evaluate(() => document.activeElement?.blur()) // the focus is nowhere near the PIN; a person types slower than a reader (35 ms)
    await page.keyboard.type(digits, { delay: 70 }); if (enter) await page.keyboard.press('Enter')
    return until(async () => (await operator()) === B.users[who], 6000)
  }
  const out = async () => { await page.evaluate(() => document.getElementById('switchOp').click()); await until(async () => !(await operator())) }
  await page.waitForSelector('#lockPin', { state: 'attached' }); await shot('pin')
  const first = await signIn('supervisor', PIN.supervisor, true); await out()
  const second = await signIn('supervisor', PIN.supervisor, false); await out() // eight digits: it must not stop at six
  const wrong = await (async () => { await signIn('cashier', PIN.cashier, true); await out(); await page.click(`.lg-ops button >> nth=0`); return true })()
  const cashier = await signIn('cashier', PIN.cashier, false)
  step('1. the PIN is typed with the focus anywhere; Enter the first time, alone afterwards, also with eight digits', first && second && wrong && cashier, JSON.stringify({ first, second, cashier }))

  // ---- open the till and sell one, so the lists have something ----------------------------------------------------
  await page.fill('#openFund', '500.00'); await page.press('#openFund', 'Enter'); await until(async () => (await T('current')).v?.state === 'OPEN')
  await page.fill('#scan', product.sku); await page.evaluate(() => { document.getElementById('scan').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); dispatchEvent(new KeyboardEvent('keydown', { key: 'F9', cancelable: true })) }) // F9 in the same instant as the read: it waits for the product instead of being ignored
  await page.waitForSelector('#chargebox input.cash'); await page.click('#chargebox button:has-text("Exacto")'); await page.keyboard.press('Enter')
  await until(() => page.evaluate(() => !!document.getElementById('chargebox').dataset.done)); await page.keyboard.press('Enter')

  // ---- every tool: opens, fits, closes ----------------------------------------------------------------------------
  const TOOLS = ['tillMove', 'tillClose', 'tillSales', 'tillRefund', 'tillQuotes', 'tillJobs', 'tillCloses', 'tillIncidents', 'tillAnalytics', 'tillPrinter']
  const bad = { spill: [], x: [], esc: [], race: [], focus: [] }
  for (const [w, hgt] of [[1366, 768], [1024, 700], [640, 560], [390, 844]]) {
    await page.setViewportSize({ width: w, height: hgt })
    await openTill(page); await sleep(280); for (const s of await spills('#tillbar')) bad.spill.push(`${w} Caja: ${s}`); await shot(`home-${w}`)
    for (const id of TOOLS) {
      await openTill(page); await page.click(`#${id}`); await settle()
      for (const s of await spills('#tillbar')) bad.spill.push(`${w} ${id}: ${s}`)
      await shot(`${id}-${w}`)
      await page.click('#sheetClose'); await sleep(90)
      if (await sheet()) bad.x.push(`${w} ${id}`)
      if (w !== 1366) continue
      await openTill(page); await page.click(`#${id}`); await settle(); await page.locator('#tillform input:visible, #refundbox input:visible, #tillform select:visible').first().focus({ timeout: 300 }).catch(() => {})
      await page.keyboard.press('Escape'); await sleep(60); if (await sheet()) bad.esc.push(id)
      await openTill(page); await page.click(`#${id}`); await page.click('#sheetClose'); await sleep(700); if (await sheet()) bad.race.push(id)
    }
  }
  step('2. each of the ten tools closes with X at four window sizes and does not come back', !bad.x.length, bad.x.join(', '))
  step('3. Esc closes each tool, also with the cursor inside one of its fields', !bad.esc.length, bad.esc.join(', '))
  step('4. closing before the tool finishes loading keeps it closed', !bad.race.length, bad.race.join(', '))

  await page.setViewportSize({ width: 1366, height: 768 })
  await openTill(page); await page.click('#tillPrinter'); await page.waitForSelector('#devicesHub [role=tab]')
  const tabs = await page.locator('#devicesHub [role=tab]').allTextContents()
  for (const w of [1366, 640, 390]) {
    await page.setViewportSize({ width: w, height: 800 })
    for (const [i, t] of tabs.entries()) {
      await page.click(`#devicesHub [role=tab] >> nth=${i}`); await until(() => page.evaluate((n) => document.querySelectorAll('#devicesHub [role=tab]')[n].getAttribute('aria-selected') === 'true', i)); await settle()
      await page.evaluate(() => { for (const d of document.querySelectorAll('#devicesHub details')) d.open = true })
      for (const add of await page.locator('#devicesHub .hubpanel button:text-matches("^(Agregar|Configurar) (impresora|b[aá]scula|lector)", "i")').all()) await add.click().catch(() => {})
      await page.evaluate(() => { for (const d of document.querySelectorAll('#devicesHub details')) d.open = true })
      for (const s of await spills('#tillbar')) bad.spill.push(`${w} Equipos/${t}: ${s}`)
      await shot(`equipos-${i}-${w}`)
    }
  }
  step('4b. a cashier without the permission reads one note in Equipos, not an error per tab', /Solo un supervisor puede cambiar los equipos/.test(await page.locator('#devicesHub').textContent()) && !/Sin permiso/.test(await page.locator('#posmsg').textContent()), await page.locator('#posmsg').textContent())
  await page.click('#sheetClose')
  for (const w of [1366, 390]) {
    await page.setViewportSize({ width: w, height: 800 })
    for (const [n, open] of [['mas', () => page.click('#nav button[data-go="more"]')], ['config', () => page.evaluate(() => window.runlyConfig.open())], ['ayuda', () => page.evaluate(() => window.runlyHelp.open())], ['pin', () => page.evaluate(() => window.runlyAccount.pin())]]) {
      await open(); await page.waitForSelector('dialog[open]'); await sleep(260)
      for (const s of await spills('dialog[open]')) bad.spill.push(`${w} ${n}: ${s}`)
      await shot(`dialogo-${n}-${w}`); await page.keyboard.press('Escape'); await until(() => page.evaluate(() => !document.querySelector('dialog[open]')))
    }
  }
  step('5. nothing sticks out of the panel or of a dialog, at any size, with every section unfolded', !bad.spill.length, bad.spill.join(' | '))

  // ---- charging with a tool open ----
  await page.setViewportSize({ width: 1366, height: 768 }); await page.fill('#scan', product.sku); await page.press('#scan', 'Enter'); await until(() => page.evaluate(() => window.runlyPos.current?.lines?.length === 1))
  await openTill(page); await page.click('#tillJobs'); await settle(); await page.keyboard.press('F9'); await page.waitForSelector('#chargebox input.cash')
  const left = await sheet(); await page.click('#chargebox button:has-text("Exacto")'); await page.keyboard.press('Enter'); await until(() => page.evaluate(() => !!document.getElementById('chargebox').dataset.done)); await page.keyboard.press('Enter'); await sleep(200)
  step('5b. charging with a tool open leaves it: after the sale the person is back at the sale screen', !left && !(await sheet()), String(left))

  // ---- four figures: the comma is only for reading, the engine still gets the plain amount ----
  await page.fill('#scan', dear.sku); await page.press('#scan', 'Enter'); await until(() => page.evaluate(() => window.runlyPos.current?.lines?.length === 1))
  const shown = await page.textContent('#total'); await shot('miles')
  await page.setViewportSize({ width: 390, height: 844 }); await page.evaluate(() => { Object.defineProperty(navigator, 'onLine', { value: false, configurable: true }); dispatchEvent(new Event('offline')) }); await page.evaluate(() => window.runly.refresh()); await sleep(300)
  const offline = await page.locator('#statusBtn span').isVisible() && /^Sin internet/.test(await page.textContent('#statusBtn')); await shot('sin-internet-telefono')
  await page.evaluate(() => { delete navigator.onLine; dispatchEvent(new Event('online')) }); await page.setViewportSize({ width: 1366, height: 768 }); await page.evaluate(() => window.runly.refresh())
  await page.keyboard.press('F9'); await page.waitForSelector('#chargebox input.cash'); const due = await page.textContent('#chargebox .due strong'); await shot('miles-cobro')
  const over = []
  for (const w of [1366, 1100, 800, 390]) {
    await page.setViewportSize({ width: w, height: w === 390 ? 844 : 768 }); await sleep(120)
    if (await page.evaluate(() => { const f = document.querySelector('#chargebox .entry-form').getBoundingClientRect(); return [...document.querySelectorAll('#chargebox .sugs button')].some((b) => b.getBoundingClientRect().right > f.right + 1 || b.scrollWidth > b.clientWidth + 1) })) over.push(w)
    await shot(`miles-cobro-${w}`)
  }
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.click('#chargebox button:has-text("Exacto")'); await page.keyboard.press('Enter'); await until(() => page.evaluate(() => !!document.getElementById('chargebox').dataset.done)); await shot('miles-listo')
  const ticket = await page.textContent('#chargebox .ticket').catch(() => ''); await page.keyboard.press('Enter'); await sleep(200)
  const sold = (await inv('pos_doc', { action: 'history', args: { limit: 1 } })).v?.sales?.[0]?.total
  step('5c. a sale of $1,850 reads with its comma, is charged and stored as 1850.00; without internet the phone says so', shown === '1,850.00' && due === '$1,850.00' && /\$1,850\.00/.test(ticket) && sold === '1850.00' && offline && !over.length, JSON.stringify({ shown, due, sold, offline, over }))

  // ---- cash in and out, and the cut, as forms ---------------------------------------------------------------------
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.keyboard.press('F6'); await page.fill('#tillform input[aria-label="Importe"]', '100.00'); await page.fill('#tillform input[aria-label="Motivo"]', 'Cambio'); await page.keyboard.press('Enter')
  const inOk = await until(async () => (await T('movements')).v.movements.some((m) => m.kind === 'IN' && m.amount === '100.00'))
  await page.click('#tillform button:has-text("Sale efectivo")'); await page.fill('#tillform input[aria-label="Importe"]', '50.00'); await page.fill('#tillform input[aria-label="Motivo"]', 'Pago a proveedor')
  await page.keyboard.press('Enter'); await sleep(250); const refused = !(await T('movements')).v.movements.some((m) => m.kind === 'OUT')
  await page.fill('#tillform input[aria-label="PIN del supervisor"]', PIN.supervisor); await shot('retiro'); await page.click('#tillform button:has-text("Registrar retiro")')
  const outOk = await until(async () => (await T('movements')).v.movements.find((m) => m.kind === 'OUT' && m.amount === '50.00' && m.approvedBy === B.users.supervisor))
  step('6. an entry is one form; a withdrawal waits for the PIN of a supervisor chosen by name', inOk && refused && outOk, JSON.stringify({ inOk, refused, outOk: !!outOk }))

  await page.keyboard.press('F7'); await page.fill('#tillform input[aria-label="Efectivo contado"]', '1.00'); await page.keyboard.press('Enter')
  await page.waitForSelector('.tallies'); await shot('corte'); await page.click('#sheetClose'); await sleep(300)
  const half = await page.locator('#tillGate button:has-text("Seguir vendiendo")').isVisible(); await shot('corte-a-medias')
  await page.click('#tillGate button:has-text("Seguir vendiendo")'); const again = await until(async () => (await T('current')).v?.state === 'OPEN')
  await page.keyboard.press('F7'); await page.fill('#tillform input[aria-label="Efectivo contado"]', '1.00'); await page.keyboard.press('Enter'); await page.waitForSelector('.tallies')
  await page.fill('#tillform input[aria-label="Motivo de la diferencia"]', 'Prueba'); const needs = page.locator('#tillform input[aria-label="PIN del supervisor"]'); if (await needs.count()) await needs.fill(PIN.supervisor)
  await page.click('#tillform button:has-text("Cerrar caja")'); const closed = await until(async () => (await T('current')).v?.state === 'NONE'); await page.waitForSelector('#tillout pre.receipt'); await shot('corte-hecho')
  await page.click('#sheetClose'); await sleep(400); const calm = !/a medias/.test(await page.locator('#tillGate').textContent())
  step('7. leaving the cut half way lets the person sell again or go on; the difference and its reason are on one screen', half && again && closed && calm && !(await sheet()), JSON.stringify({ half, again, closed, calm }))
  step('8. no script errors along the way', !errors.length, errors.join(' | '))
} catch (e) {
  step('unexpected', false, e.stack)
  console.log('screen at the failure:', await page?.evaluate(() => JSON.stringify({ msg: document.getElementById('posmsg')?.textContent, till: document.getElementById('tillmsg')?.textContent, alert: document.getElementById('tillalert')?.textContent, scan: document.getElementById('scan')?.value, reason: window.runlyScan?.sensitiveReason(), last: window.runlyScan?.last, cart: window.runlyPos?.current && { state: window.runlyPos.current.state, lines: window.runlyPos.current.lines.length, review: window.runlyPos.current.review }, sheet: document.querySelector('.app')?.dataset.sheet ?? null, charge: document.getElementById('chargebox')?.hidden })).catch(() => null))
} finally {
  await browser?.close().catch(() => {})
  try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
  await sleep(700); await B.stop().catch(() => {}); rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
process.exit(failed ? 1 : 0)
