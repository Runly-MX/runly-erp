// Browser verification of Punto de venta > Administración > Cajeros (HR employees as POS staff) on a disposable full stack:
// real Supabase, every migration + seed, API and web of the working tree. Nothing touches 4010/5173 or the regular database.
//   node scripts/verify-pos-staff.mjs [shotsDir]
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { bootBookingsStack } from './fixtures/bookings/bookings-stack.mjs'

const shots = resolve(process.argv[2] ?? '.artifacts/pos-staff'); mkdirSync(shots, { recursive: true })
const s = await bootBookingsStack()
let failed = false
const errors = []
const ok = (name, cond, detail = '') => { if (!cond) failed = true; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`) }
let last
const watch = (page) => { last = page; page.setDefaultTimeout(15000); page.on('pageerror', (e) => errors.push(e.message)); page.on('response', (r) => { if (r.status() >= 500) errors.push(`${r.status()} ${r.url()}`) }); return page }
const seen = (l) => l.first().waitFor({ timeout: 15000 }).then(() => true, () => false)
try {
  const A = await s.createCompany('Tienda Verificacion'), PW = `St-${s.run}-Aa1!x`
  const adminRole = (await s.q(`INSERT INTO role(id,company_id,key,name,updated_at) VALUES(uuidv7(),$1,'runly.admin','Administrador',now()) RETURNING id`, [A])).rows[0].id
  const admin = await s.createUser(`staff-admin-${s.run}@example.test`, PW, A, adminRole, 'Admin POS')
  const viewer = await s.createUser(`staff-viewer-${s.run}@example.test`, PW, A, await s.createRole(A, 'staff-viewer', ['pos.access', 'pos.admin.read', 'pos.caja.read']), 'Solo Lectura')
  const api = s.client(await s.login(admin), A), readOnly = s.client(await s.login(viewer), A)
  for (const [f, l] of [['Mariana', 'López Hernández'], ['Diego', 'Ruiz Campos']]) await s.q(`INSERT INTO hr_employee(id,company_id,first_name,last_name,job_title,updated_at) VALUES(uuidv7(),$1,$2,$3,'Ventas',now())`, [A, f, l])
  const users = async () => (await s.q(`SELECT count(*)::int n FROM user_profile`)).rows[0].n
  const before = await users()

  const page = watch(await s.loginPage(admin, A))
  const url = `${s.urls.web}/app/m/runly.pos/pos/admin?s=cajeros`
  const dialog = page.getByRole('dialog')
  const shot = (p, n) => p.screenshot({ path: join(shots, `${n}.png`) })
  await page.goto(url)
  ok('empty section offers to add', await seen(page.getByText('Sin cajeros'))); await shot(page, '1-vacio')

  await page.getByRole('button', { name: 'Agregar' }).first().click()
  await dialog.getByText('Buscar por nombre...').click(); await page.keyboard.type('maria')
  await page.getByRole('option', { name: /Mariana López/ }).click(); await page.waitForTimeout(400); await shot(page, '2-desde-rh')
  await dialog.getByRole('button', { name: 'Agregar', exact: true }).click(); await dialog.waitFor({ state: 'hidden' })
  ok('someone from HR is added and the next step is explained', await seen(page.getByText('Mariana López Hernández')) && await seen(page.getByText(/Más > Cajeros > Agregar cajero/)))

  await page.getByRole('button', { name: 'Agregar', exact: true }).click()
  await dialog.getByText('Crear persona nueva').click()
  await dialog.getByLabel(/^Nombre/).fill('Sofía'); await dialog.getByLabel(/^Apellidos/).fill('Méndez Ortiz'); await dialog.getByText('Supervisor', { exact: true }).click(); await shot(page, '3-nueva')
  await dialog.getByRole('button', { name: 'Agregar', exact: true }).click(); await dialog.waitFor({ state: 'hidden' })
  const hr = (await s.q(`SELECT count(*)::int n FROM hr_employee WHERE company_id=$1 AND first_name='Sofía' AND enabled`, [A])).rows[0].n
  ok('a new person is created once in HR and no user is created', await seen(page.getByText('Sofía Méndez Ortiz')) && hr === 1 && (await users()) === before, `hr=${hr}`)
  await shot(page, '4-lista')

  await page.getByRole('button', { name: /^Editar Mariana/ }).click(); await dialog.getByText('Supervisor', { exact: true }).click(); await shot(page, '5-editar')
  await dialog.getByRole('button', { name: 'Guardar cambios' }).click(); await dialog.waitFor({ state: 'hidden' })
  ok('the type changes', (await api('GET', '/pos/staff')).body.data.staff.every((p) => p.role === 'SUPERVISOR'))

  await page.getByRole('button', { name: /^Quitar Mariana/ }).click()
  const confirm = page.getByRole('alertdialog').or(dialog).last(); await page.waitForTimeout(300); await shot(page, '6-quitar')
  await confirm.getByRole('button', { name: 'Quitar', exact: true }).click()
  await seen(page.getByText('Se quitó del punto de venta'))
  const kept = (await s.q(`SELECT enabled FROM hr_employee WHERE company_id=$1 AND first_name='Mariana'`, [A])).rows[0].enabled
  ok('taking someone out keeps the HR record', kept && (await api('GET', '/pos/staff/candidates?q=mariana')).body.data.employees.length === 1)

  const denied = await readOnly('POST', '/pos/staff', { role: 'SUPERVISOR', firstName: 'X', lastName: 'Y' }), hidden = await readOnly('GET', '/pos/staff/candidates')
  ok('without permission: reads the list, cannot add nor browse HR', (await readOnly('GET', '/pos/staff')).status === 200 && denied.status === 403 && hidden.status === 403, `${denied.status} ${hidden.status}`)

  const phone = watch(await s.loginPage(admin, A, { phone: true, dark: true }))
  await phone.goto(url); await seen(phone.getByText('Sofía Méndez Ortiz')); await shot(phone, '7-tel')
  await phone.getByRole('button', { name: 'Agregar', exact: true }).click(); await phone.waitForTimeout(500); await shot(phone, '8-tel-agregar')
  const over = await phone.evaluate(() => document.scrollingElement.scrollWidth - innerWidth)
  ok('fits a phone', over <= 0, `overflow=${over}`)
  ok('no page or server errors', errors.length === 0, errors.join(' | '))
} catch (e) { failed = true; console.error(e); await last?.screenshot({ path: join(shots, 'error.png') }).catch(() => {}) } finally { await s.close() }
console.log(failed ? 'POS STAFF FAILED' : 'POS STAFF OK')
process.exit(failed ? 1 : 0)
