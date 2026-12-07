// F02-F app/schema compatibility on a disposable full stack (bookings-stack: real Supabase, every migration, API and
// web of this tree). An instance whose database lacks one offline POS migration is simulated by renaming the
// sentinel column of 20270203000000_pos_offline_refunds BEFORE any POS request (the check is lazy). Expected: POS and
// device routes answer 503 SCHEMA_INCOMPATIBLE naming the missing migration, every other module keeps working, the
// ERP devices screen explains it, and once the schema is complete again the API recovers without a restart.
// Nothing touches 4010/5173 or a real database. Also exercises the shared fixture's loginPage.
//   node scripts/verify-pos-compat-erp.mjs [--keep]
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { bootBookingsStack } from './fixtures/bookings/bookings-stack.mjs'

const results = []
const ok = (name, cond, detail = '') => { results.push(Boolean(cond)); console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 300)}` : ''}`) }
const s = await bootBookingsStack({ keep: process.argv.includes('--keep') })
const shots = process.env.LAB_SHOTS ?? join(s.stack.directory, 'shots')
await mkdir(shots, { recursive: true })
const MISSING = '20270203000000_pos_offline_refunds'

try {
  await s.q('ALTER TABLE pos_refund RENAME COLUMN source TO source_f02f_hidden')
  const A = await s.createCompany('Tienda Compatibilidad F02-F')
  const adminRole = (await s.q(`INSERT INTO role(id,company_id,key,name,updated_at) VALUES(uuidv7(),$1,'runly.admin','Administrador',now()) RETURNING id`, [A])).rows[0].id
  const admin = await s.createUser(`f02f-admin-${s.run}@example.test`, `Cp-${s.run}-Aa1!x`, A, adminRole, 'Administradora')
  const api = s.client(await s.login(admin), A)

  const compat = await api('GET', '/pos-compat')
  ok('C1. GET /pos-compat reports the instance incompatible and names the missing migration', compat.status === 200 && compat.body?.data?.ok === false && compat.body?.data?.missing?.includes(MISSING), JSON.stringify(compat.body)?.slice(0, 200))
  const devices = await api('GET', '/offline-devices')
  const pos = await api('GET', '/pos/outlets')
  ok('C2. device and POS routes answer 503 SCHEMA_INCOMPATIBLE with the missing migration (not 500)', devices.status === 503 && devices.body?.code === 'SCHEMA_INCOMPATIBLE' && devices.body?.missing?.includes(MISSING) && pos.status === 503 && pos.body?.code === 'SCHEMA_INCOMPATIBLE', `${devices.status} ${pos.status}`)
  const others = await Promise.all(['/contacts', '/files', '/contacts/tags'].map((p) => api('GET', p)))
  ok('C3. other modules keep working (contacts, files, contact tags)', others.every((r) => r.status < 500 && r.status !== 503), others.map((r) => r.status).join(','))

  const page = await s.loginPage(admin, A)
  ok('C4. the shared fixture loginPage signs in with the current login button', !page.url().includes('/login'), page.url())
  await page.goto(`${s.urls.web}/app/m/runly.identity/identity/devices`)
  const shown = await page.getByText('La instancia necesita actualizarse').first().waitFor({ timeout: 40000 }).then(() => true, () => false)
  const named = shown && (await page.getByText(MISSING, { exact: false }).count()) > 0
  await page.screenshot({ path: join(shots, 'f02f-erp-schema-incompatible.png'), fullPage: true })
  ok('C5. ERP devices screen: "La instancia necesita actualizarse" with the pending migration', shown && named)
  await page.context().close()

  await s.q('ALTER TABLE pos_refund RENAME COLUMN source_f02f_hidden TO source')
  await new Promise((r) => setTimeout(r, 31_000)) // an incomplete result is re-checked after 30 s
  const [d2, c2] = [await api('GET', '/offline-devices'), await api('GET', '/pos-compat')]
  ok('C6. once the migration is present the API recovers without a restart (device routes 200, compat ok)', d2.status === 200 && c2.body?.data?.ok === true, `${d2.status} ${JSON.stringify(c2.body)?.slice(0, 120)}`)
} catch (err) {
  ok('verification aborted', false, err?.stack ?? err)
} finally {
  await s.close()
  const passed = results.filter(Boolean).length
  console.log(`RESULT: ${passed}/${results.length} ${passed === results.length ? 'PASS' : 'FAIL'}`)
  process.exit(passed === results.length ? 0 : 1)
}
