// Capacidades panel on a disposable full stack (never 4010/5173), real browser, real API and PostgreSQL. No AI provider.
//   node scripts/verify-mirai-capabilities-ui.mjs [--keep]
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { bootSearchStack, contrastScan } from './fixtures/search/search-stack.mjs'

const SHOTS = resolve('docs/mirai-enterprise/shots'); await mkdir(SHOTS, { recursive: true })
const KEY = 'files.folder.create'
const s = await bootSearchStack({ apiEnv: { GROQ_API_KEY: '', MIRAI_UNIVERSAL_WRITES: 'true', MIRAI_UNIVERSAL_READS: 'true', MIRAI_WRITE_ACTIONS: '', MIRAI_READ_MODULES: '' } })
const report = { checks: [], contrast: [] }
const ok = (n) => { report.checks.push(n); console.error('ok  ', n) }
try {
  const A = await s.createCompany('Alfa'); const B = await s.createCompany('Beta')
  const full = await s.createRole(A, 'full', '%'); const fullB = await s.createRole(B, 'full', '%')
  const alice = await s.createUser('cap-owner@example.test', 'Search-Passw0rd!', [[A, full], [B, fullB]])
  const plain = await s.createRole(A, 'plain', ['core.module.read', 'chat.conversations.create'])
  const bob = await s.createUser('cap-bob@example.test', 'Search-Passw0rd!', [[A, plain]])
  await s.q(`INSERT INTO instance_config(key,value,updated_at) VALUES('platform_owner_profile_id',$1,now()) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [alice.id])
  const token = await s.login(alice); const api = s.client(token, A)
  const caps = async (p = '/ai/admin/capabilities') => (await api('GET', p)).body.data
  const item = (v, id) => v.modules.flatMap((m) => m.items).find((i) => i.id === id)

  // API-level: unauthorized user is refused, owner sees the catalog, restricted items have no switch.
  const bobApi = s.client(await s.login(bob), A)
  assert.equal((await bobApi('GET', '/ai/admin/capabilities')).status, 403); assert.equal((await bobApi('PUT', '/ai/company/capabilities', { disabled: [] })).status, 403); ok('API: user without permissions gets 403 on read and write')
  let v = await caps(); assert.equal(item(v, KEY).state.blockedBy, 'not-enabled'); assert.equal(v.summary.availableWrites >= 6, true)
  assert.equal(v.modules.flatMap((m) => m.items).filter((i) => !i.configurable).length > 0, true); ok('API: catalog from the server, restricted entries not configurable')

  const route = `${s.urls.web}/app/m/runly.core/settings/ai`
  const COMBOS = [['desktop-light', { width: 1440, height: 950 }, false], ['desktop-dark', { width: 1440, height: 950 }, true], ['phone-light', { width: 390, height: 844 }, false], ['phone-dark', { width: 390, height: 844 }, true]]
  for (const [tag, viewport, dark] of COMBOS) {
    // Every combination starts from the same saved state.
    const cur = await caps(); await api('PUT', '/ai/admin/capabilities', { enabled: [], disabled: [], revision: cur.revision })
    const ccur = await caps('/ai/company/capabilities'); await api('PUT', '/ai/company/capabilities', { disabled: [], revision: ccur.revision })
    const { page, context } = await s.open(alice, A, { viewport, dark })
    const flat = async (n) => { const w = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]); assert.ok(w[0] <= w[1] + 1, `${tag} ${n}: overflow ${w}`)
      const boxes = await page.evaluate(() => [...document.querySelectorAll('main *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > window.innerWidth + 2 && getComputedStyle(e).position !== 'fixed' && !e.closest('[role="radiogroup"]') && !e.closest('[class*="overflow-x"]') }).length); assert.equal(boxes, 0, `${tag} ${n}: ${boxes} elements beyond the viewport`) }
    const shot = async (n) => { await page.waitForTimeout(600); await page.screenshot({ path: `${SHOTS}/${tag}-${n}.png`, fullPage: false }) }
    const contrast = async (n) => { const raw = await page.evaluate(contrastScan, 'main'); const bad = raw.failures; report.contrast.push({ tag, n, scanned: raw.scanned, failures: bad.length }); assert.equal(bad.length, 0, `${tag} ${n} contrast: ${JSON.stringify(bad.slice(0, 3))}`) }
    await page.goto(route); await page.getByRole('radio', { name: 'Capacidades' }).click({ timeout: 40000 })
    await page.getByText('Capacidades de MirAI').waitFor({ timeout: 20000 })
    await flat('overview'); await shot('1-instance'); await contrast('instance')
    // search + filter + collapsible group
    await page.getByPlaceholder(/Buscar módulo u operación/).fill('carpeta'); await page.getByRole('radio', { name: 'Escritura' }).click()
    const sw = page.getByRole('switch', { name: /Activar .*carpeta/i }).first(); await sw.waitFor({ timeout: 10000 })
    assert.equal(await page.getByRole('switch').count() >= 1, true); await flat('search'); await shot('2-search')
    // restricted items are visible and locked
    await page.getByPlaceholder(/Buscar módulo u operación/).fill('Eliminar'); await page.waitForTimeout(400)
    const lockedSw = page.getByRole('switch', { name: /Activar Eliminar/ }).first(); await lockedSw.waitFor(); assert.equal(await lockedSw.isDisabled(), true, 'restricted/blocked switch must be locked'); assert.equal(await lockedSw.isChecked(), false); await flat('restricted'); await shot('3-restricted')
    await page.getByPlaceholder(/Buscar módulo u operación/).fill(''); await page.getByRole('radio', { name: 'Todas' }).click()
    // individual toggle + pending bar + confirm + save
    await page.getByPlaceholder(/Buscar módulo u operación/).fill('carpeta'); await page.getByRole('radio', { name: 'Escritura' }).click()
    await sw.click(); await page.getByText(/por activar/).waitFor(); await flat('pending'); await shot('4-pending')
    await page.getByRole('button', { name: 'Guardar cambios' }).click(); await page.getByRole('alertdialog').or(page.getByRole('dialog')).first().waitFor(); await shot('5-confirm')
    await page.getByRole('button', { name: 'Aplicar', exact: true }).click(); await page.getByText(/por activar/).waitFor({ state: 'detached', timeout: 15000 })
    assert.equal(item(await caps(), KEY).state.available, true); await shot('6-saved')
    // quick profile (Solo lectura) -> pending -> discard
    await page.getByPlaceholder(/Buscar módulo u operación/).fill(''); await page.getByRole('radio', { name: 'Todas' }).click()
    await page.getByRole('button', { name: 'Solo lectura' }).click(); await page.getByText(/por desactivar/).waitFor(); await shot('7-profile'); await flat('profile')
    await page.getByRole('button', { name: 'Descartar cambios' }).click()
    // grouped per module and type
    await page.getByRole('button', { name: /^Quitar lecturas$/ }).first().click().catch(() => {}); await page.getByRole('button', { name: 'Descartar cambios' }).click().catch(() => {})
    // company scope: inherits the instance policy and can only restrict
    await page.getByRole('button', { name: 'Esta empresa' }).click(); await page.getByRole('radio', { name: 'Capacidades' }).click(); await page.getByText('Capacidades de MirAI').waitFor()
    await page.getByPlaceholder(/Buscar módulo u operación/).fill('carpeta'); await page.getByRole('radio', { name: 'Escritura' }).click()
    const csw = page.getByRole('switch', { name: /Activar .*carpeta/i }).first(); await csw.waitFor(); assert.equal(await csw.isChecked(), true)
    await flat('company'); await shot('8-company'); await contrast('company')
    await csw.click(); await page.getByRole('button', { name: 'Guardar cambios' }).click(); await page.getByRole('button', { name: 'Aplicar', exact: true }).click(); await page.getByText(/por desactivar/).waitFor({ state: 'detached', timeout: 15000 })
    const cv = await caps('/ai/company/capabilities'); assert.equal(item(cv, KEY).state.blockedBy, 'company-disabled'); assert.equal(item(await caps(), KEY).state.available, true, 'instance unchanged by a company restriction')
    await shot('9-company-saved')
    await context.close(); ok(`${tag}: instance + company flows, no overflow, contrast clean`)
  }

  // company that the instance did not enable: locked with a reason
  { const cur = await caps(); await api('PUT', '/ai/admin/capabilities', { enabled: [], disabled: [], revision: cur.revision }); const cc = await caps('/ai/company/capabilities'); await api('PUT', '/ai/company/capabilities', { disabled: [], revision: cc.revision })
    const { page, context } = await s.open(alice, A); await page.goto(route); await page.getByRole('button', { name: 'Esta empresa' }).click(); await page.getByRole('radio', { name: 'Capacidades' }).click()
    await page.getByPlaceholder(/Buscar módulo u operación/).fill('carpeta'); await page.getByRole('radio', { name: 'Escritura' }).click()
    const x = page.getByRole('switch', { name: /Activar .*carpeta/i }).first(); await x.waitFor(); assert.equal(await x.isDisabled(), true); await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/desktop-light-10-company-locked.png` }); await context.close(); ok('company cannot switch on what the instance has not enabled (disabled switch with reason)') }

  // infrastructure block: explicit list in the environment
  await s.restartApi({ MIRAI_WRITE_ACTIONS: 'contacts.contact.create' })
  { const t2 = await s.login(alice); const a2 = s.client(t2, A); const cur = (await a2('GET', '/ai/admin/capabilities')).body.data; assert.equal(item(cur, KEY).state.blockedBy, 'infrastructure')
    const put = await a2('PUT', '/ai/admin/capabilities', { enabled: [KEY], disabled: [], revision: cur.revision }); assert.equal(put.status, 200); assert.equal(item(put.body.data, KEY).state.available, false, 'panel enable did not widen the env ceiling')
    const { page, context } = await s.open(alice, A, { viewport: { width: 390, height: 844 }, dark: true }); await page.goto(route); await page.getByRole('radio', { name: 'Capacidades' }).click()
    await page.getByText(/El servidor limita las acciones/).waitFor(); await page.getByPlaceholder(/Buscar módulo u operación/).fill('carpeta'); await page.getByRole('radio', { name: 'Escritura' }).click()
    const y = page.getByRole('switch', { name: /Activar .*carpeta/i }).first(); await y.waitFor(); assert.equal(await y.isDisabled(), true); await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/phone-dark-11-infrastructure.png` }); await context.close(); ok('infrastructure block: notice + locked switch, panel enable does not widen it') }

  // authorization error in the browser
  { const { page, context } = await s.open(bob, A); await page.goto(route); await page.waitForTimeout(3500); await page.screenshot({ path: `${SHOTS}/desktop-light-12-unauthorized.png` })
    assert.equal(await page.getByText('Capacidades de MirAI').count(), 0); await context.close(); ok('user without permission never sees the Capacidades section') }

  assert.deepEqual(s.errors, [], `page/API errors: ${s.errors.join(' | ')}`)
  await writeFile(resolve('docs/mirai-enterprise/ui-report.json'), JSON.stringify(report, null, 1)); console.log(JSON.stringify({ checks: report.checks.length }))
} finally { await s.close() }
