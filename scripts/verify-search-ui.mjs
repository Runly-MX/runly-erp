// Usage: node scripts/verify-search-ui.mjs. Unified search visual check on a disposable full stack (never 4010/5173): Ctrl+K exact serial result with its matching field,
// empty state, and the hand-off to a MirAI conversation in Home. Desktop + phone, light + dark. Synthetic data only.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { bootSearchStack } from './fixtures/search/search-stack.mjs'

const SHOTS = resolve('docs/mirai-3/evidence/search-shots'); await mkdir(SHOTS, { recursive: true })
const SERIAL = '7XK9-QR52NT-884'
// Phone width: the compact label must fit on one line (no ellipsis) for the exact serial.
const LABEL = 'Coincide en: Serie exacta'
const s = await bootSearchStack({ apiEnv: { GROQ_API_KEY: 'unused-lab-key', MIRAI_UNIVERSAL_READS: 'false' } })
const out = []
try {
  const apiRequire = createRequire(resolve('apps/api/package.json'))
  const { PrismaClient } = apiRequire('@prisma/client'); const { PrismaPg } = apiRequire('@prisma/adapter-pg')
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: `postgresql://postgres:${s.stack.secret.SUPABASE_POSTGRES_PASSWORD}@127.0.0.1:${s.stack.ports.db}/postgres` }) })
  const company = await s.createCompany('Search UI')
  const role = await s.createRole(company, 'full', '%')
  const alice = await s.createUser('search-alice@example.test', 'Search-Passw0rd!', [[company, role]])
  const brand = await db.invBrand.create({ data: { companyId: company, name: 'Dell' } })
  const profile = await db.userProfile.findFirst({ where: { email: 'search-alice@example.test' } })
  const base = { companyId: company, createdById: profile.id, brandId: brand.id }
  await db.invItem.createMany({ data: Array.from({ length: 40 }, (_, i) => ({ ...base, name: `Dell Latitude ${i}`, model: 'Latitude 5420', serialNumber: `FILL-884-${i}`, notes: `reemplaza a ${SERIAL}` })) })
  await db.invItem.create({ data: { ...base, name: 'Laptop Latitude', model: 'Latitude 5420', serialNumber: SERIAL, assetTag: 'AST-0042' } })

  for (const [name, viewport] of [['desktop', { width: 1440, height: 950 }], ['phone', { width: 390, height: 844 }]]) {
    for (const dark of [false, true]) {
      const tag = `${name}-${dark ? 'dark' : 'light'}`
      const { page, context } = await s.open(alice, company, { viewport, dark })
      const shot = async (n) => { await page.waitForTimeout(800); return page.screenshot({ path: `${SHOTS}/${tag}-${n}.png` }) }
      const noOverflow = async (n) => { const w = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]); assert.ok(w[0] <= w[1] + 1, `${tag} ${n}: horizontal overflow ${w}`) }
      page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 200)) })
      await page.goto(`${s.urls.web}/app/m/runly.inventory/inventory`); await page.waitForTimeout(3500)
      await page.keyboard.press('Control+K')
      const input = page.locator('.glass-overlay input').first(); await input.waitFor({ timeout: 30000 })
      await input.fill(SERIAL)
      const t0 = Date.now()
      await page.getByText('Coincide en: Serie exacta').first().waitFor({ timeout: 30000 })
      const ms = Date.now() - t0
      const fits = await page.getByText(LABEL).first().evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
      assert.ok(fits, `${tag}: the matched-field label is truncated`)
      assert.equal(await page.getByText('Laptop Latitude').first().isVisible(), true)
      await shot('1-serial'); await noOverflow('serial')
      await input.fill('ZZZ-NO-EXISTE-1'); await page.waitForTimeout(1500); await shot('2-empty'); await noOverflow('empty')
      await input.fill(`S/N: ${SERIAL}`); await page.getByText('Coincide en: Serie exacta').first().waitFor({ timeout: 30000 })
      const ask = page.getByText('Continuar con MirAI en Inicio').first(); await ask.waitFor({ timeout: 15000 })
      await ask.click()
      await page.waitForURL(/\/app\/home(\?.*)?$/, { timeout: 30000 })
      await page.waitForFunction(() => !location.search.includes('ask='), null, { timeout: 30000 })
      await page.locator('.glass-overlay input').first().waitFor({ state: 'detached', timeout: 15000 })
      await page.getByText(`S/N: ${SERIAL}`).first().waitFor({ timeout: 30000 })
      await shot('3-mirai-handoff')
      out.push(`${tag}: serial exact result in ${ms} ms, empty state, S/N prefix, hand-off to a Home MirAI turn ok`)
      await context.close()
    }
  }
  console.log(out.join('\n')); console.log('page errors:', JSON.stringify(s.errors))
  await db.$disconnect()
} catch (e) { console.log('FAIL', e.stack.slice(0, 1800)); process.exitCode = 1 } finally { await s.close() }
