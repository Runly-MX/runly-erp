// Setup lab: the linking wizard, sign-in, renewal and PIN dialogs used the way a shop does, with clicks and typing only,
// on the real Windows debug binary against the REAL offline-device router over a disposable PostgreSQL. It also proves
// that going back keeps what was typed and that every failure says what to do. Screenshots: .artifacts/pos-redesign/setup.
//   node apps/local-runtime/scripts/setup-lab.mjs
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'
import { claimLabRoot, releaseLabRoot } from './lab-owner.mjs'
import { preflightOrExit } from './lab-preflight.mjs'
import { exited } from './lab-window.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'

const EXE = resolve('apps/local-runtime/src-tauri/target-pos/debug/runly_local_runtime.exe')
preflightOrExit(EXE, { kind: 'debug' })
const OWNER = 'apps/local-runtime/scripts/setup-lab.mjs'
const ROOT = join(tmpdir(), `runly-setup-${process.pid}`)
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
const SHOTS = resolve('.artifacts/pos-redesign/setup'); mkdirSync(SHOTS, { recursive: true })
const shot = async (name) => { await sleep(300); return page.screenshot({ path: join(SHOTS, `${name}.png`) }) }
const body = () => page.textContent('#setupBody'), msg = () => page.textContent('#setupMsg')
const press = (name, root = '#setupBody') => page.locator(root).getByRole('button', { name, exact: true }).click()
const says = (re, ms = 15000) => until(async () => { const t = await msg(); return re.test(t) && t }, ms)

claimLabRoot(ROOT, { owner: OWNER, purpose: 'setup wizard click lab' })
const B = await startRealBackend({ products: 8 })
try {
  const auth = { authorization: 'Bearer lab-token', 'content-type': 'application/json' }
  const co = B.company.id, terminal = await B.uuid()
  await B.db.posTerminal.create({ data: { id: terminal, companyId: co, outletId: B.outletA, name: 'Caja PC' } })
  await fetch(B.apiUrl + '/pos/commercial/series', { method: 'POST', headers: auth, body: JSON.stringify({ outletId: B.outletA, terminalId: terminal, code: 'LAB-PC', issuer: 'DEVICE' }) })
  await launch()
  await page.addStyleTag({ content: '.labbar{display:none!important}' }) // the laboratory ribbon covers the last control
  await until(() => page.isVisible('#setupUrl'))
  await shot('1-conectar')
  step('S1. the first screen asks for three things; the Edge fingerprint is folded away', await page.isVisible('#setupPass') && !(await page.isVisible('#setupFingerprint')), await page.textContent('#setupCount'))

  const theme = () => page.getAttribute('#app', 'data-theme'), t0 = await theme()
  await page.click('.su-steps .theme-switch'); const t1 = await theme(); await shot('1-conectar-otro-tema'); await page.click('.su-steps .theme-switch')
  step('S2. the theme changes by hand before anything is linked', t0 !== t1 && (await theme()) === t0, `${t0} -> ${t1}`)

  await press('Conectar'); const empty = await msg()
  await page.fill('#setupUrl', `${B.apiUrl}/app/m/runly.pos`); await page.fill('#setupUser', 'admin@example.test'); await page.fill('#setupPass', 'otra')
  await press('Conectar'); const wrong = await says(/contraseña no coinciden/)
  await page.fill('#setupUrl', 'http://127.0.0.1:9'); await page.fill('#setupPass', 'lab-pass'); await press('Conectar'); const far = await says(/No pudimos llegar/)
  step('S3. empty form, wrong password and unreachable address each say what to do', /Escribe la dirección/.test(empty) && !!wrong && !!far, `${empty} | ${wrong} | ${far}`)

  await page.fill('#setupUrl', `${B.apiUrl}/app/m/runly.pos`); await press('Conectar')
  await until(() => page.isVisible('#setupTerminal')); await page.selectOption('#setupTerminal', terminal); await page.fill('#setupLabel', 'Mostrador'); await page.selectOption('#setupValidity', '30d')
  await shot('2-caja')
  step('S4. the address of a page of the web app is enough to find Runly', await page.isVisible('#setupTerminal'))
  await press('Continuar'); await until(() => page.isVisible('.setup-users'))
  step('S4b. before linking, one line says which company, outlet and register this will be', /Caja PC/.test(await page.textContent('#setupReview')) && /Mostrador · permiso de 30 días/.test(await page.textContent('#setupReview')), await page.textContent('#setupReview'))
  const person = page.locator('.setup-users li').first(); await person.locator('input[type=checkbox]').check()
  const pins = person.locator('input[type=password]')
  await pins.nth(0).fill('1234'); await pins.nth(1).fill('1234'); await press('Conectar esta caja')
  const badPin = await person.locator('small.bad').textContent(); await shot('3-personas-pin-inválido')
  step('S5. a PIN that breaks the rule is explained beside the person and nothing is linked', /6 a 12 números/.test(badPin) && (await B.db.offlineDevice.count({ where: { companyId: co } })) === 0, badPin)

  await press('Atrás'); const kept = [await page.inputValue('#setupTerminal'), await page.inputValue('#setupLabel'), await page.inputValue('#setupValidity')]
  await press('Atrás'); const url = await page.inputValue('#setupUrl'), user = await page.inputValue('#setupUser')
  await press('Conectar'); await until(() => page.isVisible('#setupTerminal')); const again = await page.inputValue('#setupLabel'); await press('Continuar')
  await until(() => page.isVisible('.setup-users')); const still = await person.locator('input[type=checkbox]').isChecked()
  step('S6. going back to correct something keeps everything already typed', kept[0] === terminal && kept[1] === 'Mostrador' && kept[2] === '30d' && user === 'admin@example.test' && /runly\.pos/.test(url) && again === 'Mostrador' && still, JSON.stringify([...kept.slice(1), url, again, still]))

  await pins.nth(0).fill('482913'); await pins.nth(1).fill('482913'); await press('Conectar esta caja')
  await until(async () => /La caja está lista|Falta un paso/.test(await body()), 40000); await until(async () => (await msg()) === ''); await shot('4-lista')
  const ready = await body()
  step('S7. linked and downloaded: the last step says the register is ready', /La caja está lista/.test(ready), ready.slice(0, 260))

  await press('Ir a la caja'); await until(() => page.isVisible('#lockPin, .lg-pin')); await shot('5-entrar')
  await page.click('#lockForgot'); await until(() => page.isVisible('dialog[open]')); await shot('6-cambiar-pin')
  const d = page.locator('dialog[open]')
  await d.getByLabel('PIN nuevo').fill('593824'); await d.getByLabel('Repite el PIN').fill('593825'); await d.getByLabel('Correo o usuario del administrador').fill('admin@example.test'); await d.getByLabel('Contraseña').fill('lab-pass')
  await press('Guardar PIN', 'dialog[open]'); const diff = await until(async () => { const t = await d.locator('[role=status]').textContent(); return /no son iguales/.test(t) && t })
  const enrolled = (await inv('identity_status')).v.grant.users.find((u) => u.enrolled); await d.locator('select').selectOption(enrolled.userId)
  await d.getByLabel('Repite el PIN').fill('593824'); await press('Guardar PIN', 'dialog[open]')
  const closed = await until(async () => (await page.locator('dialog[open]').count()) === 0)
  await page.locator('#lockPin').pressSequentially('593824'); await page.press('#lockPin', 'Enter').catch(() => {})
  const inside = await until(async () => (await inv('identity_status')).v?.operator)
  step('S8. a forgotten PIN is replaced from the sign-in screen and the person gets in with the new one', !!diff && !!closed && !!inside, `${diff} in=${!!inside}`)

  await inv('identity_logout'); await page.evaluate(() => window.runly.refresh()); await until(() => page.isVisible('.lg-pin'))
  // The clock of the instance is real here: the notice is drawn from a status with little time left, the renewal is real.
  const soon = (await inv('identity_status')).v
  await page.evaluate((s) => window.runlyLogin.render(s), { ...soon, grant: { ...soon.grant, exp: Date.now() + 30 * 3_600_000 } }); await shot('7-por-vencer')
  const notice = await page.textContent('#lockRenew').catch(() => '')
  await page.click('#lockRenew button'); await d.getByLabel('Correo o usuario del administrador').fill('admin@example.test'); await d.getByLabel('Contraseña').fill('lab-pass'); await shot('8-renovar')
  await press('Renovar', 'dialog[open]'); const renewed = await until(async () => (await inv('identity_status')).v?.grant?.exp > soon.grant.exp && (await page.locator('dialog[open]').count()) === 0)
  step('S9. before the authorization runs out the sign-in screen offers to renew it, and renewing works', /vence en 2 días/.test(notice) && !!renewed && !!(await until(async () => !(await page.isVisible('#lockRenew')))), notice)
  // Drawn and read in one go: the next background refresh puts the real state back.
  const none = await page.evaluate((s) => { window.runlyLogin.render(s); return { title: document.querySelector('.lg-main h1').textContent, way: !!document.getElementById('lockCreatePin') } }, { ...soon, grant: { ...soon.grant, users: soon.grant.users.map((u) => ({ ...u, enrolled: false })) } })
  await shot('9-sin-pin')
  step('S10. with nobody enrolled the screen offers the way out', none.way, none.title)
  // Help and configuration, from the sign-in screen and from inside.
  await page.evaluate(() => window.runly.refresh()); await until(() => page.isVisible('#lockHelp')); await page.click('#lockHelp')
  const topics = await page.locator('.help-list button').count(); await shot('10-ayuda'); await press('Olvidé mi PIN', 'dialog[open]'); await shot('11-ayuda-pin')
  await press('Crear un PIN nuevo', 'dialog[open]'); const fromHelp = await until(() => page.locator('dialog[open]').getByLabel('PIN nuevo').isVisible()); await press('Cancelar', 'dialog[open]')
  step('S11. help answers in steps without internet and its button opens the solution', topics >= 8 && !!fromHelp, `${topics} topics`)

  await page.locator('#lockPin').pressSequentially('593824'); await page.press('#lockPin', 'Enter').catch(() => {}); await until(async () => (await inv('identity_status')).v?.operator)
  const saved = await inv('pos_print', { action: 'deviceSave', args: { kind: 'PRINTER', name: 'Cocina', transport: 'TCP', host: '127.0.0.1', port: 9100, columns: 42, paper: 80, profile: 'generic-80' } })
  const cfg = await page.evaluate(() => window.runlyConfig.build()), text = JSON.stringify(cfg)
  step('S12. the exported file carries the address and the devices, and no PIN, key, person or authorization', cfg.kind === 'runly-pos-config' && !!cfg.instanceUrl && saved.ok && cfg.devices[0]?.name === 'Cocina' && !/pin|grant|token|secret|userId|deviceId|password|privateKey/i.test(text.replace(/drawerPin/g, '')), `${saved.ok ? '' : `printer: ${saved.e ?? saved.v?.reason} `}${text.slice(0, 400)}`)

  const openConfig = async () => { await page.evaluate(() => window.runlyConfig.open()); await until(() => page.isVisible('.config-list')) }
  const choose = async (content) => { const [c] = await Promise.all([page.waitForEvent('filechooser'), press('Elegir archivo', 'dialog[open]')]); await c.setFiles({ name: 'config.json', mimeType: 'application/json', buffer: Buffer.from(content) }) }
  await openConfig(); await shot('12-configuración')
  await choose('{"kind":"otra"}'); const bad = await until(async () => { const t = await page.locator('dialog[open] [role=status]').textContent(); return /no es una configuración/.test(t) && t })
  await choose(JSON.stringify({ ...cfg, devices: [...cfg.devices, { kind: 'PRINTER', name: 'Cocina copia', transport: 'TCP', host: '127.0.0.1', port: 9100, columns: 42, paper: 80, profile: 'generic-80' }, { kind: 'PRINTER', name: 'Mala', transport: 'TCP', host: 'no-existe.invalid', port: 9100, columns: 42, paper: 80, profile: 'generic-80' }], scanners: [{ name: 'Lector mostrador', source: 'KEYBOARD', prefix: '', suffix: 'ENTER', minLength: 4, maxLength: 40, maxGapMs: 50, symbologies: [], normalize: { trim: true, upper: false } }] }))
  await until(() => page.locator('dialog[open]').getByText('Cargar configuración').isVisible()); await page.locator('dialog[open] footer .btn-primary').last().click()
  await until(() => page.isVisible('#configResult')); const result = await page.textContent('#configResult'); await shot('13-cargada')
  const profiles = (await inv('pos_doc', { action: 'scanProfiles', args: {} })).v?.profiles ?? []
  step('S13. a foreign file is refused; a good one adds what it can and names what it could not', !!bad && profiles.some((p) => p.name === 'Lector mostrador') && /Lector mostradorAgregado/.test(result) && /CocinaYa estaba/.test(result) && /Cocina copiaAgregado/.test(result) && !/MalaAgregado/.test(result), result)
  await press('Listo', 'dialog[open]'); await sleep(1500); await until(() => page.evaluate(() => Boolean(window.runlyConfig)))

  await inv('identity_logout'); await page.evaluate(() => window.runly.refresh()); await until(() => page.isVisible('#lockConfig')); await page.click('#lockConfig'); await until(() => page.isVisible('.config-list'))
  await press('Empezar de cero', 'dialog[open]'); await until(() => page.isVisible('#resetSure')); await shot('14-empezar-de-cero')
  await d.getByLabel('Correo o usuario del administrador').fill('admin@example.test'); await d.getByLabel('Contraseña').fill('otra'); await press('Empezar de cero', 'dialog[open]')
  const unsure = await until(async () => { const t = await d.locator('[role=status]').textContent(); return /Marca la casilla/.test(t) && t })
  await page.check('#resetSure'); await press('Empezar de cero', 'dialog[open]'); const denied = await until(async () => { const t = await d.locator('[role=status]').textContent(); return /no coinciden/.test(t) && t })
  const intact = (await inv('identity_status')).v?.provisioned
  await d.getByLabel('Contraseña').fill('lab-pass'); await press('Empezar de cero', 'dialog[open]')
  const clean = await until(async () => (await page.isVisible('#setupUrl')) && !(await inv('identity_status')).v?.provisioned, 30000); await shot('15-como-nueva')
  const revoked = await B.db.offlineDevice.count({ where: { companyId: co, status: 'REVOKED' } })
  step('S14. starting over asks twice, needs the right account, disconnects the register and returns to the first step', !!unsure && !!denied && intact === true && !!clean && revoked === 1, `unsure=${!!unsure} denied=${!!denied} intact=${intact} clean=${!!clean} revoked=${revoked}`)
  // Closed halfway: the wizard starts over cleanly and the instance has no half-made device.
  const count = () => B.db.offlineDevice.count({ where: { companyId: co } })
  const connect = async () => {
    await until(() => page.isVisible('#setupUrl')); await page.fill('#setupUrl', B.apiUrl); await page.fill('#setupUser', 'admin@example.test'); await page.fill('#setupPass', 'lab-pass'); await press('Conectar')
    await until(() => page.isVisible('#setupTerminal')); await page.selectOption('#setupTerminal', terminal); await press('Continuar'); await until(() => page.isVisible('.setup-users'))
  }
  await connect(); const before = await count(); await kill(); await launch(); await page.addStyleTag({ content: '.labbar{display:none!important}' })
  const again2 = await until(() => page.isVisible('#setupUrl'))
  step('S15. closed halfway and reopened, the wizard starts again and no device was created', !!again2 && (await count()) === before && !(await page.inputValue('#setupPass')), `devices=${await count()}`)

  await connect(); const who2 = page.locator('.setup-users li').first(), pin2 = who2.locator('input[type=password]'); await who2.locator('input[type=checkbox]').check(); await pin2.nth(0).fill('602417'); await pin2.nth(1).fill('602417'); await press('Conectar esta caja')
  const back = await until(async () => /La caja está lista/.test(await body()), 40000); await press('Ir a la caja'); await until(() => page.isVisible('.lg-pin'))
  await page.locator('#lockPin').pressSequentially('602417'); await page.press('#lockPin', 'Enter').catch(() => {}); await until(async () => (await inv('identity_status')).v?.operator)
  await openConfig(); await choose(JSON.stringify(cfg)); await until(() => page.locator('dialog[open]').getByText('Cargar configuración').isVisible()); await page.locator('dialog[open] footer .btn-primary').last().click()
  await until(() => page.isVisible('#configResult')); const restored = await page.textContent('#configResult')
  const active = await B.db.offlineDevice.count({ where: { companyId: co, status: { not: 'REVOKED' } } })
  step('S16. started over, linked again by hand and loaded its file: the printer is back and one device is active', !!back && /CocinaAgregado/.test(restored) && active === 1, `${restored} active=${active}`)
} catch (e) { failed = true; console.error('LAB ERROR', e); await shot('error').catch(() => {}) } finally {
  await kill().catch(() => {})
  await B.stop().catch(() => {})
  releaseLabRoot(ROOT, { owner: OWNER })
}
console.log(failed ? 'SETUP LAB FAILED' : 'SETUP LAB OK')
process.exit(failed ? 1 : 0)
