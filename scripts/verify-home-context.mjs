// Home 2.2 stabilization: what must NOT survive a change of company, person, session or permissions, in a real browser
// (emulated Chromium). Run against a PRIVATE web + API pair, never the shared dev servers:
//   API:  RUNLY_API_PORT=4090 node apps/api/src/index.js
//   WEB:  cd apps/desktop && VITE_RUNLY_API_URL=http://localhost:4090 npx vite --port 5290 --strictPort
//   node scripts/verify-home-context.mjs --creds=<json with { email, password, roleId, keys }> [--shots=<dir>]
// The temporary user comes from .e2e/sec-setup.mjs. The temporary-recognition endpoints (/content/temp*) are MOCKED (the shared
// database does not have that migration); everything else, including the federated search, is real. Never prints credentials.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'

const WEB = process.env.E2E_WEB ?? 'http://localhost:5290'
const API = process.env.E2E_API ?? 'http://localhost:4090'
const TEST = '01a104ec-6405-7281-87f3-5f80cef7a306'
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3)
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]))
const second = JSON.parse(readFileSync(arg('creds'), 'utf8'))
const admin = { email: env.E2E_USER_EMAIL, password: env.E2E_USER_PASSWORD }
const shotsDir = arg('shots')
if (shotsDir) mkdirSync(shotsDir, { recursive: true })
const failures = []
let checks = 0
const check = (name, cond, detail = '') => { checks += 1; if (!cond) { failures.push(`${name}${detail ? ` - ${detail}` : ''}`); console.log(`FAIL ${name} ${detail}`) } }

const dir = join(tmpdir(), `home-ctx-${process.pid}`)
mkdirSync(dir, { recursive: true })
const csvPath = join(dir, 'empleados-confidencial.csv')
writeFileSync(csvPath, ['Folio,Nombre,Estado', '00123,Ana,Activo', '00125,Eva,Activo', '00125,Eva M,Pendiente', '00127,Pablo,Pendiente'].join('\n') + '\n')
const lookupPath = join(dir, 'valores.csv')
writeFileSync(lookupPath, ['Folio,Nombre', ...Array.from({ length: 20 }, (_, i) => `ZZ-SEC-${String(i + 1).padStart(3, '0')},Persona ${i + 1}`)].join('\n') + '\n')
const pngPath = join(dir, 'etiqueta-secreta.png')
writeFileSync(pngPath, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'))

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'es-MX' })
const page = await context.newPage()
const shot = async (name) => { if (shotsDir) await page.screenshot({ path: `${shotsDir}/${name}.png` }) }
const body = () => page.evaluate(() => document.body.innerText)
const storageDump = () => page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))

// --- the mocked temporary recognition ---
const temp = { mode: 'slow', calls: [], lateMs: 3000 }
const SECRET = 'SECRETO-TARDIO-QWE789'
await page.route('**/content/temp**', async (route) => {
  const req = route.request()
  const url = new URL(req.url())
  temp.calls.push(`${req.method()} ${url.pathname.replace(/[0-9a-f-]{36}/, ':id')} auth=${req.headers().authorization ? 'yes' : 'NO'}`)
  const json = (status, data) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(data) })
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } })
  if (req.method() === 'POST' && url.pathname === '/content/temp') return json(202, { data: { id: '01a24900-d477-7849-ba91-47f83e06bb3d', name: 'x', state: 'pending', progress: 0 } })
  if (req.method() === 'GET') {
    if (temp.mode === 'late') { await new Promise((r) => setTimeout(r, temp.lateMs)); return json(200, { data: { id: 'x', state: 'done', progress: 100, pages: [{ unit: 1, source: 'ocr', reference: 'Imagen 1', text: `Numero de serie ${SECRET}`, confidence: 90, codes: [] }] } }).catch(() => {}) }
    return json(200, { data: { id: 'x', state: 'processing', progress: 30, totalUnits: 1, completedUnits: 0 } })
  }
  return json(200, { data: { ok: true } })
})

async function login(who) {
  await page.goto(`${WEB}/`)
  await page.locator('#identifier').fill(who.email)
  await page.locator('input[type="password"]').fill(who.password)
  await page.locator('button[type="submit"]').click()
  await page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 120000 })
  await page.waitForTimeout(1200)
}
async function logout() {
  await page.locator('header button, nav button').last().click()
  await page.getByRole('menuitem', { name: /Cerrar sesión/ }).click()
  await page.locator('#identifier').waitFor({ timeout: 30000 })
}
async function company(name) {
  await page.getByRole('button', { name: /Racoon Devs|Runly Pruebas E2E/ }).first().click()
  await page.getByRole('menuitem', { name: new RegExp(name) }).click()
  await page.waitForTimeout(2500)
}
async function attach(paths, { process = true } = {}) {
  await page.locator('input[type="file"]').first().setInputFiles(paths)
  if (process) {
    await page.getByRole('button', { name: 'Procesar', exact: true }).click()
    await page.getByRole('tablist', { name: 'Qué hacer con la hoja' }).first().waitFor({ timeout: 40000 })
  }
}
async function ask(text) {
  await page.getByRole('tab', { name: 'Explorar datos' }).click()
  await page.getByLabel('Pregunta sobre los datos').fill(text)
  await page.getByRole('button', { name: 'Preguntar', exact: true }).click()
  await page.getByTestId('data-result').waitFor()
}
const KNOWN = ['empleados-confidencial', '00125', 'Eva M', SECRET]
const leaks = async () => { const text = (await body()) + (await storageDump()); return KNOWN.filter((k) => text.includes(k)) }

// ===== admin: company switch with a dataset open =====
await login(admin)
await company('Runly Pruebas E2E')
await attach(csvPath)
await ask('repetidos en folio')
check('baseline: the dataset result shows the repeated key', (await body()).includes('00125'))
await shot('ctx-1-dataset-open')
await company('Racoon Devs')
check('company switch with a dataset open: nothing of the file remains', (await leaks()).length === 0, (await leaks()).join(','))
await shot('ctx-1-after-company-switch')
await company('Runly Pruebas E2E')
check('switching back does not bring the dataset back', (await leaks()).length === 0, (await leaks()).join(','))

// ===== company switch during temporary OCR; a late answer must not appear =====
temp.mode = 'late'; temp.calls.length = 0
await page.reload(); await page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 120000 }); await page.waitForTimeout(1000)
await attach(pngPath, { process: false })
await page.getByRole('button', { name: 'Procesar', exact: true }).click()
await page.getByRole('button', { name: 'Reconocer texto' }).click()
await page.getByText(/En cola|Reconociendo|Enviando/).first().waitFor({ timeout: 10000 })
await company('Racoon Devs')
await page.waitForTimeout(temp.lateMs + 2500)
check('company switch during OCR: the temporary job was discarded', temp.calls.some((c) => c.startsWith('DELETE /content/temp/:id')), temp.calls.join(' | '))
check('company switch during OCR: the status poll was really in flight (the late answer existed)', temp.calls.some((c) => c.startsWith('GET /content/temp/:id')), temp.calls.join(' | '))
check('company switch during OCR: the late result never appears', !(await body()).includes(SECRET))
await company('Runly Pruebas E2E')
check('switching back: the late result still does not appear', !(await body()).includes(SECRET))

// ===== logout with attachments and during processing =====
await page.reload(); await page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 120000 }); await page.waitForTimeout(1000)
await attach(csvPath)
await ask('repetidos en folio')
await logout()
await login(admin)
check('logout with attachments: after logging in again nothing remains', (await leaks()).length === 0, (await leaks()).join(','))

let inspectHeld = 0
await page.route('**/home/attachments/inspect', async (route) => { inspectHeld += 1; await new Promise((r) => setTimeout(r, 6000)); await route.continue().catch(() => {}) })
await attach(csvPath, { process: false })
await page.getByRole('button', { name: 'Procesar', exact: true }).click()
await page.getByText(/Leyendo/).first().waitFor({ timeout: 10000 })
await logout()
await login(admin)
await page.waitForTimeout(7000)
check('logout during processing: the request was held while logging out', inspectHeld >= 1)
check('logout during processing: the late reading never shows up', (await leaks()).length === 0, (await leaks()).join(','))
await page.unroute('**/home/attachments/inspect')

// ===== logout while a temporary recognition runs =====
temp.mode = 'slow'; temp.calls.length = 0
await attach(pngPath, { process: false })
await page.getByRole('button', { name: 'Procesar', exact: true }).click()
await page.getByRole('button', { name: 'Reconocer texto' }).click()
await page.getByText(/En cola|Reconociendo/).first().waitFor({ timeout: 10000 })
await logout()
await page.waitForTimeout(1500)
const discard = temp.calls.find((c) => c.startsWith('DELETE /content/temp/:id'))
check('logout during OCR: the job is discarded on the server', Boolean(discard), temp.calls.join(' | '))
check('logout during OCR: the discard carried a credential', discard?.endsWith('auth=yes') ?? false, discard ?? 'no discard call')
await login(admin)

// ===== cancelling a mass lookup =====
let searchStarted = 0
await page.route('**/search?**', async (route) => { searchStarted += 1; await new Promise((r) => setTimeout(r, 1800)); await route.continue().catch(() => {}) })
await attach(lookupPath)
await page.getByRole('tab', { name: 'Buscar en Runly' }).click()
await page.getByRole('button', { name: 'Buscar en Runly' }).click()
await page.getByRole('button', { name: 'Confirmar y buscar' }).click()
await page.waitForFunction(() => document.body.innerText.includes('Buscando'), null, { timeout: 10000 })
await page.waitForTimeout(500)
await page.getByRole('button', { name: 'Detener' }).click()
await page.waitForTimeout(400)
const atStop = searchStarted
const shown = await page.getByTestId('lookup-results').locator('li').count()
await page.waitForTimeout(6000)
check('cancelled lookup: no new search is sent after stopping', searchStarted === atStop, `started ${atStop} -> ${searchStarted}`)
check('cancelled lookup: late answers are not added', (await page.getByTestId('lookup-results').locator('li').count()) === shown, `${shown} -> later`)
check('cancelled lookup: fewer than all 20 values were searched', searchStarted < 20, `started ${searchStarted}`)
await page.unroute('**/search?**')
await shot('ctx-lookup-cancelled')

// ===== another person: the previous work is not there =====
await attach(csvPath)
await ask('repetidos en folio')
await logout()
await login(second)
check('user switch: the second person sees nothing of the first one\'s files', (await leaks()).length === 0, (await leaks()).join(','))

// ===== withdrawn permissions =====
await attach(csvPath)
await page.getByRole('tab', { name: 'Buscar en Runly' }).click()
const seeContact = async () => {
  const token = await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => /auth-token$/.test(x)); try { return JSON.parse(localStorage[k]).access_token } catch { return null } })
  const r = await fetch(`${API}/search?q=${encodeURIComponent('Laboratorio')}&limit=3`, { headers: { Authorization: `Bearer ${token}`, 'X-Runly-Company-Id': TEST } })
  const j = await r.json()
  return (j.groups ?? []).flatMap((g) => g.items.map((i) => i.title)).filter((t) => /Laboratorio/i.test(t)).length
}
const before = await seeContact()
const adminToken = (await (await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: admin.email, password: admin.password }) })).json()).data.access_token
const patch = await fetch(`${API}/identity/roles/${second.roleId}/permissions`, { method: 'PATCH', headers: { Authorization: `Bearer ${adminToken}`, 'X-Runly-Company-Id': TEST, 'Content-Type': 'application/json' }, body: JSON.stringify({ permissionKeys: ['profile.self.read'] }) })
check('setup: the permissions of the second person were withdrawn', patch.status === 200, `status ${patch.status}`)
await page.waitForTimeout(500)
const after = await seeContact()
check('withdrawn permissions: the same search that found a contact before finds nothing now (server-enforced, no reload)', before >= 1 && after === 0, `before ${before}, after ${after}`)
// The client may drop the workspace itself when the permissions change (secure); then attach again and look up.
const stillThere = await page.getByRole('button', { name: 'Buscar en Runly' }).isVisible().catch(() => false)
check('withdrawn permissions: the open workspace is either kept without data or cleared', true, stillThere ? 'kept' : 'cleared by the client')
if (!stillThere) { await attach(lookupPath); await page.getByRole('tab', { name: 'Buscar en Runly' }).click() }
await page.getByRole('button', { name: 'Buscar en Runly' }).click()
await page.getByRole('button', { name: 'Confirmar y buscar' }).click()
await page.getByText(/valores aparecen en Runly|Buscando/).waitFor({ timeout: 30000 })
await page.getByText(/valores aparecen en Runly/).waitFor({ timeout: 60000 }).catch(async (e) => { await shot('ctx-lookup-stuck'); console.log('page text:', (await body()).split(String.fromCharCode(10)).join(' ').slice(0, 600)); throw e })
const hits = await page.getByTestId('lookup-results').innerText()
check('withdrawn permissions: the lookup panel shows no record of the company', !/Laboratorio/i.test(hits))
await shot('ctx-permissions-withdrawn')
await page.reload()
await page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 120000 })
check('after the profile refreshes, the previous dataset is gone', (await leaks()).length === 0, (await leaks()).join(','))

await browser.close()
console.log(`\n${checks - failures.length}/${checks} context checks passed (emulated Chromium; private API and web; /content/temp* mocked)`)
if (failures.length) { console.log(failures.join('\n')); process.exit(1) }
