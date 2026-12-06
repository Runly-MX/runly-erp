// Home 2.2 U4c: the document experience in a real browser (emulated Chromium) against the running dev servers (web 5173, API 4010).
// The PDF reading is REAL (the dev API's /home/attachments/inspect on synthetic PDFs). The temporary recognition endpoints
// (/content/temp*) are MOCKED here because the dev database is shared and the additive migration must not be applied to it; the
// real endpoints and the real ONNX worker are covered by apps/api/src/services/content-intelligence/temp-jobs.test.js.
//   node scripts/verify-home-documents.mjs [--shots=<dir>]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'

const WEB = process.env.E2E_WEB ?? 'http://localhost:5173'
const COMPANY = process.env.E2E_COMPANY ?? '01a104ec-6405-7281-87f3-5f80cef7a306'
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]))
const shotsDir = process.argv.find((a) => a.startsWith('--shots='))?.slice(8)
if (shotsDir) mkdirSync(shotsDir, { recursive: true })
const failures = []
let checks = 0
const check = (name, cond, detail = '') => { checks += 1; if (!cond) { failures.push(`${name}${detail ? ` - ${detail}` : ''}`); console.log(`FAIL ${name} ${detail}`) } }

const corpus = await import('../apps/api/src/services/ai/__tests__/pdf-corpus.js')
const dir = join(tmpdir(), `home-docs-${process.pid}`)
mkdirSync(dir, { recursive: true })
const files = {
  columnas: [join(dir, 'politica-dos-columnas.pdf'), await corpus.twoColumns()],
  mixto: [join(dir, 'acta-mixta.pdf'), await corpus.mixed()],
  escaneado: [join(dir, 'acta-escaneada.pdf'), await corpus.scanned()],
  largo: [join(dir, 'largo-120.pdf'), await corpus.longDocument(120)],
}
for (const [path, buf] of Object.values(files)) writeFileSync(path, buf)
// A 1x1 PNG with the real magic bytes: the Home only needs a valid image to preview.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
const pngPath = join(dir, 'etiqueta.png')
writeFileSync(pngPath, png)

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'es-MX' })
await context.addInitScript((id) => { try { localStorage.setItem('runly-active-company', id) } catch { /* ignore */ } }, COMPANY)
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: WEB }).catch(() => {})
const page = await context.newPage()

// --- mocked temporary recognition (scenario chosen per test) ---
const calls = []
let scenario = 'ok'
let polls = 0
const OCR_PAGES = [{ unit: 1, source: 'ocr', reference: 'Imagen 1', text: 'RUNLY INVENTARIO\nService Tag ABC123XYZ\nNumero de serie O0 11 S5 B8 Z2', confidence: 91.4, codes: [] }]
await page.route('**/content/temp**', async (route) => {
  const req = route.request()
  const url = new URL(req.url())
  calls.push(`${req.method()} ${url.pathname} session=${req.headers()['x-work-session'] ? 'yes' : 'NO'}`)
  const json = (status, body) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) })
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } })
  if (req.method() === 'POST' && url.pathname === '/content/temp') {
    if (scenario === 'disabled') return json(409, { error: 'El reconocimiento de texto no está activado en esta instalación. Pide a un administrador que lo active en Configuración > Archivos y OCR.', code: 'OCR_DISABLED' })
    polls = 0
    return json(202, { data: { id: '01a24900-d477-7849-ba91-47f83e06bb3d', name: 'x', state: 'pending', progress: 0 } })
  }
  if (req.method() === 'GET') {
    polls += 1
    if (scenario === 'expired') return json(404, { error: 'El archivo ya no está disponible. Vuelve a adjuntarlo.' })
    if (scenario === 'slow' || polls < 3) return json(200, { data: { id: 'x', state: polls < 2 ? 'pending' : 'processing', progress: polls < 2 ? 0 : 45, totalUnits: 1, completedUnits: 0 } })
    return json(200, { data: { id: 'x', state: 'done', progress: 100, pages: OCR_PAGES } })
  }
  return json(200, { data: { ok: true } })
})

await page.goto(`${WEB}/`)
await page.locator('#identifier').fill(env.E2E_USER_EMAIL)
await page.locator('input[type="password"]').fill(env.E2E_USER_PASSWORD)
await page.locator('button[type="submit"]').click()
await page.waitForSelector('h1', { timeout: 40000 })
await page.waitForTimeout(1500)

const shot = async (name) => { if (shotsDir) await page.screenshot({ path: `${shotsDir}/${name}.png` }) }
async function attach(...paths) {
  await page.locator('input[type="file"]').first().setInputFiles(paths)
  await page.getByRole('button', { name: 'Procesar', exact: true }).click()
}
async function home() {
  const back = page.getByRole('button', { name: 'Volver a Inicio' })
  if (await back.count()) await back.click()
  await page.waitForSelector('h1', { timeout: 15000 })
}

// 1. A digital two-column PDF is read in column order, with its kind and page count, and is searchable.
await attach(files.columnas[0])
await page.getByText('PDF con texto digital').waitFor({ timeout: 30000 })
const text = await page.locator('section[aria-label="Página 1"]').innerText()
check('two columns: left column is read before the right one', text.indexOf('Izquierda 14') >= 0 && text.indexOf('Izquierda 14') < text.indexOf('Derecha 1 '), text.slice(0, 120))
check('two columns: the page count is stated', await page.getByText('1 de 1 página leída').count() > 0)
await page.getByLabel('Buscar en el texto').fill('derecha 7')
check('search finds a match ignoring case', await page.locator('mark').count() === 1)
check('search says how many matches', await page.getByText('1 coincidencia en 1 página').count() > 0)
await page.getByLabel('Buscar en el texto').fill('zzzz')
check('search with no match says so', await page.getByText('Sin coincidencias.').count() > 0)
await page.getByLabel('Buscar en el texto').fill('')
await page.getByRole('button', { name: 'Copiar' }).click()
const copied = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '')
check('copy puts the text with page references on the clipboard', copied.includes('--- Página 1 ---') && copied.includes('Izquierda 1 '), copied.slice(0, 40))
await shot('docs-columns-desktop')
await home()

// 2. More pages than the Home reads: the limit is said out loud.
await attach(files.largo[0])
await page.getByText('100 de 120 páginas leídas').waitFor({ timeout: 40000 })
check('long PDF: reads 100 of 120 and warns', await page.getByText('Solo se leyeron las primeras 100 páginas de 120').count() > 0)
await shot('docs-limit-desktop')
await home()

// 3. A mixed PDF offers recognition of the whole document without saving it; progress, then the recognized text.
scenario = 'ok'
await attach(files.mixto[0])
await page.getByText('PDF mixto').waitFor({ timeout: 30000 }).catch(async (e) => { await page.screenshot({ path: '.e2e/shots/u4c/mixed-fail.png' }); console.log((await page.locator('main').innerText()).slice(0, 600)); throw e })
check('mixed PDF: names the page without digital text', await page.getByText(/Las páginas 2 no tienen texto digital/).count() > 0)
await page.getByRole('button', { name: 'Reconocer el documento completo' }).click()
await page.getByText(/En cola|Reconociendo/).first().waitFor({ timeout: 10000 })
check('recognition shows a cancel control while it runs', await page.getByRole('button', { name: 'Cancelar' }).count() > 0)
await shot('docs-mixed-progress')
await page.getByText('Reconocido por OCR').first().waitFor({ timeout: 20000 })
check('recognized text is shown with its method and the OCR confidence', await page.getByText('confianza del OCR 91%').count() > 0)
check('identifier candidates come from the recognized text', await page.getByRole('button', { name: 'ABC123XYZ' }).count() > 0)
check('every recognition call carried the work session', calls.length > 0 && calls.every((c) => c.endsWith('session=yes')), calls.join(' | '))
await shot('docs-mixed-result')
await home()
check('leaving the Home work discards the temporary job', calls.some((c) => c.startsWith('DELETE /content/temp/')), calls.slice(-2).join(' | '))

// 4. An image, with recognition switched off: a clear explanation and no AI fallback.
scenario = 'disabled'
await attach(pngPath)
await page.getByRole('button', { name: 'Reconocer texto' }).click()
await page.getByText('no está activado en esta instalación').waitFor({ timeout: 15000 })
check('OCR off: the explanation names where it is enabled', await page.getByText(/Archivos y OCR/).count() > 0)
await shot('docs-ocr-off')
await home()

// 5. An image, cancelled while running.
scenario = 'slow'
await attach(pngPath)
await page.getByRole('button', { name: 'Reconocer texto' }).click()
await page.getByText(/En cola|Reconociendo/).first().waitFor({ timeout: 10000 })
await page.getByRole('button', { name: 'Cancelar' }).click()
check('cancel is sent to the server', calls.some((c) => c.startsWith('POST /content/temp/') && c.includes('/cancel')))
await page.getByText('El reconocimiento se canceló.').waitFor({ timeout: 5000 }).catch(() => {})
check('after cancelling the person is told so', await page.getByText('El reconocimiento se canceló.').count() > 0)
await home()

// 6. An expired result offers to start again.
scenario = 'expired'
await attach(pngPath)
await page.getByRole('button', { name: 'Reconocer texto' }).click()
await page.getByText('El resultado temporal expiró.').waitFor({ timeout: 15000 })
check('expired: offers to recognize again', await page.getByRole('button', { name: 'Reconocer de nuevo' }).count() > 0)
await home()

// 7. Phone: the same document on 390 px, no sideways scroll.
await page.setViewportSize({ width: 390, height: 844 })
await page.waitForTimeout(600)
await attach(files.columnas[0])
await page.getByText('PDF con texto digital').waitFor({ timeout: 30000 })
check('phone: no horizontal scroll with a document open', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
await shot('docs-columns-phone')

await browser.close()
console.log(`\n${checks - failures.length}/${checks} document checks passed (emulated Chromium; real PDF reading, mocked temporary-recognition endpoints)`)
if (failures.length) { console.log(failures.join('\n')); process.exit(1) }
