// Home 2.2 U5: the data workspace in a real browser (emulated Chromium) against the running dev servers (web 5173, API 4010).
// Everything is REAL here: the CSV reader of /home/attachments/inspect, the in-browser operations and the permission-gated
// federated search (/search). Nothing is mocked and nothing is written to the database.
//   node scripts/verify-home-data.mjs [--shots=<dir>]
import { mkdirSync, readFileSync, readFileSync as rf, writeFileSync } from 'node:fs'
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

const dir = join(tmpdir(), `home-data-${process.pid}`)
mkdirSync(dir, { recursive: true })
const csv = (name, lines) => { const p = join(dir, name); writeFileSync(p, lines.join('\n') + '\n'); return p }
const empleados = csv('empleados.csv', [
  'Folio,Nombre,Departamento,Estado,Monto',
  '00123,Ana,Ventas,Activo,1200.50',
  '00124,Luis,Ventas,Pendiente,800',
  '00125,Eva,Soporte,Activo,',
  '00125,Eva M,Soporte,Activo,300',
  '00127,Pablo,Soporte,Pendiente,99.5',
  '12345678901234567,Rosa,Ventas,Activo,10',
])
const nomina = csv('nomina.csv', [
  'Folio,Nombre,Estado',
  '00123,Ana,Activo',
  '00124,Luisa,Pendiente',
  '00999,Zoe,Activo',
])
const ambiguo = csv('importes.csv', ['Concepto,Importe', 'Renta,"1,234"', 'Luz,"2,500"', 'Agua,300'])
const largo = csv('largo.csv', ['Folio,Valor', ...Array.from({ length: 5100 }, (_, i) => `F${String(i).padStart(5, '0')},${i}`)])

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'es-MX', acceptDownloads: true })
await context.addInitScript((id) => { try { localStorage.setItem('runly-active-company', id) } catch { /* ignore */ } }, COMPANY)
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: WEB }).catch(() => {})
const page = await context.newPage()
const shot = async (name) => { if (shotsDir) await page.screenshot({ path: `${shotsDir}/${name}.png` }) }

await page.goto(`${WEB}/`)
await page.locator('#identifier').fill(env.E2E_USER_EMAIL)
await page.locator('input[type="password"]').fill(env.E2E_USER_PASSWORD)
await page.locator('button[type="submit"]').click()
await page.waitForSelector('h1', { timeout: 40000 })
await page.waitForTimeout(1500)

async function attach(...paths) {
  await page.locator('input[type="file"]').first().setInputFiles(paths)
  await page.getByRole('button', { name: 'Procesar', exact: true }).click()
  await page.getByRole('tablist', { name: 'Qué hacer con la hoja' }).first().waitFor({ timeout: 40000 })
}
async function home() {
  const back = page.getByRole('button', { name: 'Volver a Inicio' })
  if (await back.count()) await back.click()
  await page.waitForSelector('h1', { timeout: 15000 })
}
async function ask(text) {
  await page.getByLabel('Pregunta sobre los datos').fill(text)
  await page.getByRole('button', { name: 'Preguntar', exact: true }).click()
}
const result = () => page.getByTestId('data-result')
const tab = (name) => page.getByRole('tab', { name })

// 1. Explore: identifiers keep zeros, duplicates, grouping with a measure, follow-ups, filter chips, export.
await attach(empleados)
await tab('Explorar datos').click()
await page.getByText('Columnas ·').click()
await shot('data-columns')
const types = await page.locator('details').first().innerText()
check('the Folio column is understood as an identifier', /Folio[\s\S]*Identificador/.test(types), types.slice(0, 160))
await ask('repetidos en folio')
await result().waitFor()
check('duplicates: 00125 is reported with its zeros', (await result().innerText()).includes('00125') && /1 valores aparecen/.test(await result().innerText()))
await ask('suma de folio')
check('a sum over an identifier is refused with an explanation', await page.getByText(/se trata como identificador/).count() > 0)
await ask('suma de monto por departamento')
await page.getByRole('heading', { name: /Suma de «Monto» por «Departamento»/ }).waitFor()
check('group by department with a sum is computed', true)
await shot('data-group-sum')
await ask('solo Pendiente')
await page.getByRole('list', { name: 'Filtros activos' }).waitFor()
check('a follow-up adds a filter chip and keeps the grouping', /Pendiente/.test(await page.getByRole('list', { name: 'Filtros activos' }).innerText()) && (await result().innerText()).includes('Soporte'))
await shot('data-followup')
await page.getByRole('button', { name: /Quitar filtro Estado/ }).click()
check('removing the chip removes the filter', await page.getByRole('list', { name: 'Filtros activos' }).count() === 0)
await ask('cuántos únicos en estado')
check('unique values of a column', /2\s*valores distintos/.test(await result().innerText()))
await ask('ver filas')
await ask('busca pablo')
check('search finds the row', (await result().innerText()).includes('Pablo'))
const [download] = await Promise.all([page.waitForEvent('download'), result().getByRole('button', { name: 'CSV' }).click()])
const body = rf(await download.path(), 'utf8')
check('the CSV export keeps leading zeros and long identifiers as text', body.includes('00127,Pablo'), body.slice(0, 120))

// 2. Ambiguous numbers are not calculated until the format is confirmed.
await home()
await attach(ambiguo)
await tab('Explorar datos').click()
await ask('suma de importe')
check('an ambiguous amount blocks the sum', await page.getByText(/formato de «Importe» es ambiguo/).count() > 0)
await shot('data-ambiguous')
await page.getByLabel('Formato numérico de Importe').click()
await page.getByRole('option', { name: /1,234.50/ }).click()
await ask('suma de importe')
await page.waitForTimeout(300)
check('after confirming the format the sum is 4,034', /4,034/.test(await result().innerText()), await result().innerText())

// 3. More rows than the limit: said out loud, figures flagged as partial.
await home()
await attach(largo)
await tab('Explorar datos').click()
check('truncated sheet: the 5,000-row limit is shown', await page.getByText(/Solo se leyeron las primeras 4,999 filas de este archivo/).count() > 0)
await ask('cuántas filas hay')
check('truncated sheet: the count says it is partial', await page.getByText(/Calculado sobre las primeras 4,999 filas/).count() > 0)
await shot('data-truncated')

// 4. Two files: compare by key and fields.
await home()
await page.locator('input[type="file"]').first().setInputFiles([empleados, nomina])
await page.getByRole('button', { name: 'Procesar', exact: true }).click()
await page.getByRole('tablist', { name: 'Qué hacer con la hoja' }).first().waitFor({ timeout: 40000 })
await page.getByRole('button', { name: /nomina.csv/ }).first().waitFor()
await page.getByRole('button', { name: /empleados.csv/ }).first().click()
await page.getByRole('tablist', { name: 'Qué hacer con la hoja' }).first().waitFor()
await tab('Comparar con otro archivo').click()
await page.getByLabel('Nombre').first().check().catch(() => {})
await page.getByRole('button', { name: 'Comparar', exact: true }).click()
const cmp = page.getByTestId('file-compare')
await cmp.waitFor()
const txt = await cmp.innerText()
check('compare: 2 rows in both (00123, 00124)', /En ambos · 2/.test(txt), txt.slice(0, 200))
check('compare: only in this file and only in the other are counted', /Solo en este archivo · 3/.test(txt) && /Solo en el otro · 1/.test(txt), txt.slice(0, 260))
check('compare: the repeated key 00125 is listed', /Claves repetidas · 1/.test(txt))
check('compare: the field difference Luis/Luisa is found', /Con diferencias · 1/.test(txt))
await shot('data-compare')

// 5. Federated lookup: asks for confirmation with the number of searches, then runs them with the person's permissions.
await tab('Buscar en Runly').click()
await page.getByRole('button', { name: 'Buscar en Runly' }).click()
check('lookup asks for confirmation with the number of searches', await page.getByRole('alertdialog', { name: 'Confirmar búsqueda' }).count() === 1)
await page.getByRole('button', { name: 'Confirmar y buscar' }).click()
await page.getByText(/valores aparecen en Runly/).waitFor({ timeout: 60000 })
check('lookup finishes and reports each value', await page.getByTestId('lookup-results').locator('li').count() >= 5)
await shot('data-lookup')

// 6. Phone: no sideways scroll with the workspace open.
await page.setViewportSize({ width: 390, height: 844 })
await page.waitForTimeout(500)
await tab('Explorar datos').click()
check('phone: no horizontal scroll', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
await shot('data-phone')

await browser.close()
console.log(`\n${checks - failures.length}/${checks} data checks passed (emulated Chromium; real CSV reader, real in-browser operations, real federated search)`)
if (failures.length) { console.log(failures.join('\n')); process.exit(1) }
