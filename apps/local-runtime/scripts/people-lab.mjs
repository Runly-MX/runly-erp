// People lab: an administrator adds and takes out a cashier from the register itself, and a deactivation made in Runly
// arrives by itself. Clicks and typing on the real Windows debug binary against the REAL offline-device and commercial routers
// over a disposable PostgreSQL. EVIDENCE KIND: CONTROLLED. No printer, no physical device, own data folder.
//   node apps/local-runtime/scripts/people-lab.mjs
import { spawn, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'
import { claimLabRoot, releaseLabRoot } from './lab-owner.mjs'
import { preflightOrExit } from './lab-preflight.mjs'
import { exited } from './lab-window.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { createPosStaffService } from '../../api/src/routes/pos/pos-staff-service.js'

const EXE = resolve('apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(EXE, { kind: 'debug' })
const OWNER = 'apps/local-runtime/scripts/people-lab.mjs'
const ROOT = join(tmpdir(), `runly-people-${process.pid}`)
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

const SHOTS = resolve('.artifacts/pos-redesign/people'); mkdirSync(SHOTS, { recursive: true })
const shot = async (n) => { for (const [k, width, height] of [['pc', 1280, 800], ['tel', 390, 844]]) { await page.setViewportSize({ width, height }); await sleep(250); await page.screenshot({ path: join(SHOTS, `${n}-${k}.png`) }) } await page.setViewportSize({ width: 1280, height: 800 }) }
const dlg = () => page.locator('dialog[open]').last()
const click = (name) => dlg().getByRole('button', { name, exact: true }).last().click()
const account = async (password = 'lab-pass') => { await dlg().getByLabel('Correo o usuario del administrador').fill('admin@example.test'); await dlg().getByLabel('Contraseña').fill(password) }

claimLabRoot(ROOT, { owner: OWNER, purpose: 'cashiers lab' })
const B = await startRealBackend({ products: 8 })
try {
  const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
  const co = B.company.id, terminal = await B.uuid(), { supervisor, cashier } = B.users
  await B.db.posTerminal.create({ data: { id: terminal, companyId: co, outletId: B.outletA, name: 'Caja PC' } })
  await fetch(B.apiUrl + '/pos/commercial/series', { method: 'POST', headers: auth, body: JSON.stringify({ outletId: B.outletA, terminalId: terminal, code: 'LAB-PC', issuer: 'DEVICE' }) })
  await B.db.posPaymentMethod.create({ data: { companyId: co, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const sku = (await B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[3] } })).sku
  const PIN = { [supervisor]: '482913', [cashier]: '735204' }
  const sync = () => inv('sync_run', { baseUrl: B.apiUrl, real: true })
  const ident = async () => (await inv('identity_status')).v
  const here = async () => (await ident()).grant.users.map((u) => u.userId)
  const refresh = async () => { await page.evaluate(() => window.runly.refresh()); await sleep(300) }
  const enter = async (u) => { await inv('identity_logout'); const r = await inv('identity_login', { userId: u, pin: PIN[u] }); await refresh(); return r }
  const access = (enabled) => B.db.membership.updateMany({ where: { companyId: co, userId: cashier }, data: { enabled } })
  const orders = () => B.db.posOrder.count({ where: { companyId: co } })
  const openPeople = async () => { await page.evaluate(() => window.runlyPeople.open()); await until(() => page.isVisible('#peopleList')) }
  const gone = () => until(async () => !(await here()).includes(cashier))
  const add = async () => {
    await openPeople(); await click('Agregar cajero'); await until(() => dlg().getByLabel('Contraseña').isVisible()); await account(); await click('Buscar personas')
    await until(() => dlg().getByLabel('PIN nuevo').isVisible()); await dlg().getByLabel('Persona', { exact: true }).selectOption(cashier)
    await dlg().getByLabel('PIN nuevo').fill(PIN[cashier]); await dlg().getByLabel('Repite el PIN').fill(PIN[cashier])
  }
  await launch()
  await page.addStyleTag({ content: '.labbar{display:none!important}' })
  const prov = await inv('identity_provision', { input: { apiUrl: B.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: co, label: 'Caja PC', validity: '30d', branchId: B.outletA, terminalId: terminal, operators: [{ userId: supervisor, pin: PIN[supervisor] }] } })
  await sync(); await enter(supervisor)
  await T('open', { opId: randomUUID(), opening: '100.00' })

  await openPeople(); const alone = await page.locator('#peopleList li').count(), canRemove = await dlg().getByRole('button', { name: /^Quitar/ }).count(); await click('Cerrar')
  await add(); await shot('1-agregar'); await click('Agregar a esta caja')
  const listed = await until(async () => (await page.locator('#peopleList li').count()) === 2, 20000); await shot('2-cajeros'); await click('Cerrar')
  const inside = await enter(cashier)
  step('P1. an administrator adds someone to a linked register and they get in with their PIN; the only person cannot be taken out', prov.ok && alone === 1 && canRemove === 0 && !!listed && inside.ok, `prov=${why(prov)} login=${why(inside)}`)

  B.faults.offline = true; const s1 = await sell(sku); B.faults.offline = false
  await enter(supervisor); await openPeople(); await click('Quitar: Cajero'); await until(() => dlg().getByLabel('Contraseña').isVisible())
  await account('wrong'); await click('Quitar de esta caja'); const wrong = await until(async () => /no coinciden/.test(await dlg().locator('[role=status]').textContent())); const still = (await here()).includes(cashier)
  await shot('3-quitar'); await account(); await click('Quitar de esta caja')
  const out = await gone(); await until(() => page.isVisible('#peopleList')); await click('Cerrar')
  const old = await inv('identity_login', { userId: cashier, pin: PIN[cashier] })
  await sync(); const a = (await inv('commerce_status')).v?.status ?? {}
  step('P2. taken out with a sale still unsent: the PIN stops at once, the sale arrives with its author and nothing needs review',
    s1.ok && !!wrong && still && !!out && !old.ok && a.pending === 0 && a.reconcile === 0 && (await orders()) === 1 && (await B.db.posOrder.findFirst({ where: { companyId: co } })).createdById === cashier, `sale=${why(s1)} old=${why(old)} ${JSON.stringify(a)}`)

  await add(); await click('Agregar a esta caja'); await until(async () => (await here()).includes(cashier)); await until(() => page.isVisible('#peopleList')); await click('Cerrar')
  await enter(cashier); await access(false); await sync(); const cut = !(await here()).includes(cashier) && !(await ident()).operator
  const no = await inv('identity_login', { userId: cashier, pin: PIN[cashier] })
  await refresh(); await shot('4-entrar')
  await access(true); await sync(); const yes = await enter(cashier)
  step('P3. deactivated in Runly: the next sync closes their session and refuses the PIN; given access again, they are back with the same PIN', cut && !no.ok && yes.ok, `cut=${cut} no=${why(no)} yes=${why(yes)}`)

  const c = (await cart('create')).v; await cart('add', { cartId: c.cartId, code: sku, qty: 1 })
  const g = (await cart('get', { cartId: c.cartId })).v, p = (await cart('prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })).v, attemptId = randomUUID()
  const begun = await T('chargeBegin', { attemptId, cartId: p.cartId, hash: p.preparedHash })
  await access(false); await sync(); const kept = (await ident()).operator === cashier
  const paid = await T('charge', { attemptId, payments: [{ method: 'CASH', tendered: '1000.00' }] }); await sync(); await sync()
  const after = await ident(), b = (await inv('commerce_status')).v?.status ?? {}
  step('P4. deactivated in the middle of a charge: the charge ends and is delivered, and only then they are out', begun.ok && kept && paid.ok && !after.operator && b.pending === 0 && b.reconcile === 0 && (await orders()) === 2, `begin=${why(begun)} kept=${kept} paid=${why(paid)} out=${!after.operator} ${JSON.stringify(b)}`)

  const last = await inv('identity_people', { identifier: 'admin@example.test', password: 'lab-pass', remove: supervisor })
  const none = await inv('identity_people', { identifier: 'admin@example.test', password: 'lab-pass', add: B.users.nobody, pin: '735204' })
  step('P5. the last person and someone without permission to sell are refused', /LAST_USER/.test(last.e ?? '') && /USER_NOT_ELIGIBLE/.test(none.e ?? '') && (await here()).length === 1, `${why(last)} ${why(none)}`)
  // An HR employee without a Runly account, flagged in Punto de venta > Administración > Cajeros.
  const staff = createPosStaffService({ prisma: B.db })
  const employee = await B.db.hrEmployee.create({ data: { companyId: co, firstName: 'Lucía', lastName: 'Prueba' } }), PIN6 = '918273'
  const flagged = (await staff.add({ companyId: co, actorId: supervisor, authUserId: null, body: { role: 'CASHIER', employeeId: employee.id } })).staff[0]
  const offer = (await inv('identity_people', { identifier: 'admin@example.test', password: 'lab-pass' })).v?.users ?? []
  await openPeople(); await click('Agregar cajero'); await until(() => dlg().getByLabel('Contraseña').isVisible()); await account(); await click('Buscar personas')
  await until(() => dlg().getByLabel('PIN nuevo').isVisible()); await dlg().getByLabel('Persona', { exact: true }).selectOption(employee.id)
  await dlg().getByLabel('PIN nuevo').fill(PIN6); await dlg().getByLabel('Repite el PIN').fill(PIN6); await shot('5-rh'); await click('Agregar a esta caja')
  await until(async () => (await here()).includes(employee.id)); await until(() => page.isVisible('#peopleList')); await click('Cerrar')
  PIN[employee.id] = PIN6
  const hired = await enter(employee.id), s6 = await sell(sku); await sync(); const d6 = await status()
  const sold = await B.db.posOrder.findFirst({ where: { companyId: co, createdById: employee.id } })
  step('P6. an HR employee with no Runly account is offered instead of every user, enters with a PIN and sells; the sale arrives in their name',
    flagged?.active && offer.some((u) => u.userId === employee.id && u.name === 'Lucía Prueba') && !offer.some((u) => u.userId === cashier) && hired.ok && s6.ok && !!sold && d6.pending === 0 && d6.reconcile === 0,
    `offer=${offer.map((u) => u.name)} login=${why(hired)} sale=${why(s6)} ${JSON.stringify(d6)}`)
  await B.db.hrEmployee.update({ where: { id: employee.id }, data: { status: 'inactive' } }); await sync()
  const fired = await inv('identity_login', { userId: employee.id, pin: PIN6 })
  step('P7. inactive in HR: the register stops accepting their PIN at the next sync', !(await here()).includes(employee.id) && !fired.ok, why(fired))
  // Both new ways in from the register itself: a brand new person, and an HR employee not flagged for POS yet.
  const toChoose = async () => { await openPeople(); await click('Agregar cajero'); await until(() => dlg().getByLabel('Contraseña').isVisible()); await account(); await click('Buscar personas'); await until(() => dlg().getByLabel('PIN nuevo').isVisible()) }
  // The open list has to be captured per size: resizing closes it.
  const shotOpen = async (n, theme = 'light') => {
    const was = await page.evaluate((t) => { const app = document.getElementById('app'), old = app.dataset.theme ?? ''; app.dataset.theme = t; return old }, theme)
    for (const [k, width, height] of [['pc', 1280, 800], ['tel', 390, 844]]) {
      await page.setViewportSize({ width, height }); await sleep(250); await page.screenshot({ path: join(SHOTS, `${n}-cerrado-${k}.png`) })
      await dlg().getByLabel('Persona', { exact: true }).click(); await sleep(300); await page.screenshot({ path: join(SHOTS, `${n}-abierto-${k}.png`) })
      await page.keyboard.press('Escape'); await sleep(200)
    }
    await page.setViewportSize({ width: 1280, height: 800 }); await page.evaluate((t) => { document.getElementById('app').dataset.theme = t }, was)
  }
  const join_ = async (pin) => { await dlg().getByLabel('PIN nuevo').fill(pin); await dlg().getByLabel('Repite el PIN').fill(pin) }
  const added = async (id) => { const ok = await until(async () => (await here()).includes(id), 20000); await until(() => page.isVisible('#peopleList')); return !!ok }
  await enter(supervisor)
  await toChoose()
  await dlg().getByRole('radio', { name: 'Crear persona nueva' }).click()
  await dlg().getByLabel('Nombre').fill('Nora'); await dlg().getByLabel('Apellidos').fill('Nueva'); await join_('564738'); await shot('6-nueva')
  await click('Agregar a esta caja')
  const nora = await until(() => B.db.hrEmployee.findFirst({ where: { companyId: co, firstName: 'Nora', lastName: 'Nueva' } }))
  const noraIn = nora && await added(nora.id)
  const noraRow = await B.db.posStaff.findFirst({ where: { companyId: co, employeeId: nora?.id, enabled: true } })
  const noraListed = (await page.locator('#peopleList li', { hasText: 'Nora Nueva' }).count()) === 1
  await shot('7-cajeros'); await click('Cerrar')
  PIN[nora?.id] = '564738'
  const noraEnters = await enter(nora?.id)
  step('P8. a brand new person is created from the register as cashier: HR employee and POS staff exist, they enter with the PIN and are listed',
    !!noraIn && noraRow?.role === 'CASHIER' && noraListed && noraEnters.ok && (await B.db.hrEmployee.count({ where: { companyId: co, firstName: 'Nora' } })) === 1, `in=${noraIn} row=${noraRow?.role} listed=${noraListed} login=${why(noraEnters)}`)

  const marco = await B.db.hrEmployee.create({ data: { companyId: co, firstName: 'Marco Antonio', lastName: 'Hernández de la Fuente Villaseñor', jobTitle: 'Encargado de mostrador' } })
  await enter(supervisor); await toChoose()
  const look = await dlg().getByLabel('Persona', { exact: true }).evaluate((e) => getComputedStyle(e).appearance)
  await dlg().getByLabel('Persona', { exact: true }).selectOption(marco.id); await dlg().getByLabel('Función').selectOption('SUPERVISOR'); await join_('675849')
  await shotOpen('8-lista'); await shotOpen('9-lista-oscura', 'dark')
  await click('Agregar a esta caja')
  const marcoIn = await added(marco.id); await click('Cerrar')
  const marcoRow = await B.db.posStaff.findFirst({ where: { companyId: co, employeeId: marco.id, enabled: true } })
  PIN[marco.id] = '675849'
  const marcoEnters = await enter(marco.id)
  step('P9. an HR employee not flagged for POS is picked in the same dialog, with the chosen role, and enters with the PIN', marcoIn && marcoRow?.role === 'SUPERVISOR' && marcoEnters.ok && look === 'base-select', `in=${marcoIn} row=${marcoRow?.role} login=${why(marcoEnters)} appearance=${look}`)

  await enter(supervisor); await toChoose(); await dlg().getByRole('radio', { name: 'Crear persona nueva' }).click()
  await dlg().getByLabel('Nombre').fill('Rita'); await dlg().getByLabel('Apellidos').fill('Repite'); await join_('456123')
  B.faults.refuse = /\/renew$/; await click('Agregar a esta caja')
  const refused = await until(async () => /LAB_REFUSED|No se pudo/.test(await dlg().locator('[role=status]').textContent())); B.faults.refuse = null
  await click('Agregar a esta caja')
  const rita = await B.db.hrEmployee.findMany({ where: { companyId: co, firstName: 'Rita' } }), ritaIn = await added(rita[0]?.id); await click('Cerrar')
  step('P10. saved but not added to the register: pressing again adds that same person, never a second one', !!refused && rita.length === 1 && ritaIn, `refused=${refused} rows=${rita.length} in=${ritaIn}`)

  B.faults.refuse = /^\/pos\/staff/; await toChoose()
  const only = await dlg().getByRole('radio').count(), told = await dlg().getByText('Runly debe estar actualizado').isVisible(); await shot('10-sin-crear'); B.faults.refuse = null; await click('Cancelar')
  step('P11. an instance that cannot create people yet: the list still works and the dialog says why', only === 0 && told, `radios=${only} told=${told}`)
} catch (e) { failed = true; console.error('LAB ERROR', e); await page?.screenshot({ path: join(SHOTS, 'error.png') }).catch(() => {}) } finally {
  await kill().catch(() => {})
  await B.stop().catch(() => {})
  releaseLabRoot(ROOT, { owner: OWNER })
}
console.log(failed ? 'PEOPLE LAB FAILED' : 'PEOPLE LAB OK')
process.exit(failed ? 1 : 0)
