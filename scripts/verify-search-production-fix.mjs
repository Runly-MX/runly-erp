//   node scripts/verify-search-production-fix.mjs [--keep]
// Search production fix on a disposable full stack (never 4010/5173): a 16-digit numeric serial on an inventory item with a
// photo whose OCR holds the same serial. Checks classification, owner link, thumbnail, real links, isolation. No AI provider.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { bootSearchStack } from './fixtures/search/search-stack.mjs'

const SHOTS = resolve('docs/mirai-3/evidence/search-fix-shots'); await mkdir(SHOTS, { recursive: true })
const SERIAL = '6136056931414308'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const s = await bootSearchStack({ apiEnv: { GROQ_API_KEY: '', MIRAI_UNIVERSAL_READS: 'false' } })
const out = []
try {
  const apiRequire = createRequire(resolve('apps/api/package.json'))
  const { PrismaClient } = apiRequire('@prisma/client'); const { PrismaPg } = apiRequire('@prisma/adapter-pg')
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: `postgresql://postgres:${s.stack.secret.SUPABASE_POSTGRES_PASSWORD}@127.0.0.1:${s.stack.ports.db}/postgres` }) })
  const company = await s.createCompany('Search Fix'); const other = await s.createCompany('Otra empresa')
  const role = await s.createRole(company, 'full', '%'); const otherRole = await s.createRole(other, 'full', '%')
  const alice = await s.createUser('fix-alice@example.test', 'Search-Passw0rd!', [[company, role]])
  // Bob is scoped to one area: a role without the all-areas permission (a '%' role would bypass the scope).
  const limited = await s.createRole(company, 'limited', ['inventory.item.read', 'files.assets.read', 'core.module.read'])
  const bob = await s.createUser('fix-bob@example.test', 'Search-Passw0rd!', [[company, limited]])
  const mallory = await s.createUser('fix-mallory@example.test', 'Search-Passw0rd!', [[other, otherRole]])
  const mk = (companyId) => ({ companyId, createdById: alice.id })
  const areaA = await db.invArea.create({ data: { companyId: company, name: 'Administración' } })
  const areaB = await db.invArea.create({ data: { companyId: company, name: 'Otra área' } })
  await db.invAreaMember.create({ data: { areaId: areaB.id, userId: bob.id, role: 'viewer' } })
  await db.instanceConfig.createMany({ data: [{ key: `inventory.areas.enabled:${company}`, value: 'true' }, { key: `inventory.areas.includeOwn:${company}`, value: 'false' }] })
  const item = await db.invItem.create({ data: { ...mk(company), name: 'Milesight EM300-DI-915M', serialNumber: SERIAL, areaId: areaA.id } })
  // Partial lookalikes and the same serial in another company.
  await db.invItem.createMany({ data: [1, 2, 3].map((i) => ({ ...mk(company), name: `Sensor parcial ${i}`, serialNumber: `${SERIAL}${i}`, areaId: areaA.id })) })
  await db.invItem.create({ data: { companyId: other, createdById: mallory.id, name: 'Equipo ajeno', serialNumber: SERIAL } })

  // The photo, attached to the item through the inventory attachment join (no metadata link), shared with the company.
  const aliceToken = await s.login(alice); const api = s.client(aliceToken, company)
  const form = new FormData(); form.append('file', new Blob([PNG], { type: 'image/png' }), 'IMG_20261129_145801.png'); form.append('moduleKey', 'runly.inventory'); form.append('entityType', 'InvItem'); form.append('shareWithCompany', 'true')
  const up = await (await fetch(`${s.urls.api}/files/upload`, { method: 'POST', headers: { Authorization: `Bearer ${aliceToken}`, 'X-Runly-Company-Id': company }, body: form })).json()
  const fileId = up.data?.id ?? up.id; assert.ok(fileId, JSON.stringify(up).slice(0, 300))
  await db.invItemFile.create({ data: { itemId: item.id, fileAssetId: fileId } })
  const f = await db.fileAsset.findUnique({ where: { id: fileId } })
  const job = (await s.q(`INSERT INTO runly_content.job(company_id,file_id,revision,object_key,state,quality,published_at,published_state) VALUES ($1,$2,$3,$4,'done','balanced',now(),'done') RETURNING id`, [company, fileId, f.contentRevision, f.objectKey])).rows[0]
  await s.q(`INSERT INTO runly_content.page(job_id,unit,source,reference,text,normalized,engine) VALUES ($1,1,'ocr','Imagen 1',$2,$2,'{}'::jsonb)`, [job.id, `Etiqueta S/N ${SERIAL} Milesight`])

  // 1-2: the same search plan for Navbar and Home (GET /search), with the identifier classified.
  const search = await api('GET', `/search?q=${SERIAL}&limit=8`)
  const inv = search.body.groups.find((g) => g.source === 'inventory')
  assert.equal(inv.items[0].id, item.id); assert.equal(inv.items[0].matchedIn, 'Serie exacta')
  assert.ok(!JSON.stringify(search.body).includes('Equipo ajeno'), 'another company leaked')
  out.push(`API /search: ${inv.items.length} items, first is the exact serial, matchedIn "${inv.items[0].matchedIn}"`)
  // 5, 7: OCR hit keeps its match and now names the owning item.
  const content = await api('GET', `/content/search?q=${SERIAL}&searchIn=all&limit=10`)
  const hit = content.body.data.find((d) => d.id === fileId)
  assert.ok(hit?.contentMatch?.snippet?.includes(SERIAL)); assert.equal(content.body.data.filter((d) => d.id === fileId).length, 1, 'duplicated file')
  assert.deepEqual(hit.owners?.map((o) => o.id), [item.id]); assert.equal(hit.owners[0].path, `/app/m/runly.inventory/inventory/${item.id}`)
  out.push('API /content/search: OCR match kept, one owner = the item')
  // 9: an area-restricted user (area B) and the other company never receive the item or the owner.
  const bobApi = s.client(await s.login(bob), company)
  const bobSearch = await bobApi('GET', `/search?q=${SERIAL}&limit=8`)
  assert.ok(!(bobSearch.body.groups.find((g) => g.source === 'inventory')?.items ?? []).length, 'area restriction leaked the item')
  const bobHit = (await bobApi('GET', `/content/search?q=${SERIAL}&searchIn=all&limit=10`)).body.data.find((d) => d.id === fileId)
  assert.ok(!bobHit?.owners?.length, 'area restriction leaked the owner')
  const malloryApi = s.client(await s.login(mallory), other)
  const m = await malloryApi('GET', `/content/search?q=${SERIAL}&searchIn=all&limit=10`)
  assert.ok(!m.body.data.some((d) => d.id === fileId), 'cross-company file')
  out.push('isolation: area-B user gets no item and no owner; other company gets no file')
  // Build stamp
  const health = await (await fetch(`${s.urls.api}/health`)).json(); assert.ok(health.build)
  out.push(`/health build = ${health.build}`)
  // Performance: median latency over repeated calls; owners add two queries per page whatever the page size (see file-owners.test.js).
  const median = async (fn, n = 15) => { const t = []; for (let i = 0; i < n; i++) { const t0 = performance.now(); await fn(); t.push(performance.now() - t0) } return Math.round(t.sort((x, y) => x - y)[Math.floor(n / 2)]) }
  await api('GET', `/search?q=${SERIAL}&limit=8`)
  const msSearch = await median(() => api('GET', `/search?q=${SERIAL}&limit=8`))
  const msSuggest = await median(() => api('GET', `/search?q=${SERIAL}&limit=5`))
  const msContent = await median(() => api('GET', `/content/search?q=${SERIAL}&searchIn=all&limit=10`))
  out.push(`perf (median of 15, local stack, ~ms): /search ${msSearch}, suggestions ${msSuggest}, /content/search with owners ${msContent}`)

  for (const [name, viewport] of [['desktop', { width: 1440, height: 950 }], ['phone', { width: 390, height: 844 }]]) {
    for (const dark of [false, true]) {
      const tag = `${name}-${dark ? 'dark' : 'light'}`
      const { page, context } = await s.open(alice, company, { viewport, dark })
      const thumbCalls = []; page.on('request', (r) => { if (/\/files\/(batch|signed)/.test(r.url())) thumbCalls.push(r.url()) })
      const noOverflow = async (n) => { const w = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]); assert.ok(w[0] <= w[1] + 1, `${tag} ${n}: overflow ${w}`) }
      const shot = async (n) => { await page.waitForTimeout(800); return page.screenshot({ path: `${SHOTS}/${tag}-${n}.png` }) }
      // Navbar / Ctrl+K: the exact serial finds the item (a bare digit run is no longer narrowed to people) and is a real link.
      await page.goto(`${s.urls.web}/app/m/runly.inventory/inventory`); await page.waitForTimeout(3500)
      await page.keyboard.press('Control+K')
      const input = page.locator('.glass-overlay input').first(); await input.waitFor({ timeout: 30000 })
      await input.fill(SERIAL)
      await page.getByText('Coincide en: Serie exacta').first().waitFor({ timeout: 30000 })
      const row = page.locator(`a[href="/app/m/runly.inventory/inventory/${item.id}"]`).first(); await row.waitFor({ timeout: 10000 })
      await shot('1-palette'); await noOverflow('palette')
      await page.keyboard.press('Escape')
      // Home composer: suggestions show the record; the no-AI search labels it "Serie exacta" and offers the owner link.
      await page.goto(`${s.urls.web}/app/home`); await page.waitForTimeout(3500)
      const composer = page.getByRole('combobox').first(); await composer.click(); await composer.fill(SERIAL)
      await page.locator(`a[href="/app/m/runly.inventory/inventory/${item.id}"]`).first().waitFor({ timeout: 30000 })
      await shot('2-home-suggestions'); await noOverflow('suggestions')
      await page.getByText(/^Buscar «/).first().click()
      await page.getByText('Serie exacta').first().waitFor({ timeout: 30000 })
      assert.equal(await page.getByText('Nombre o datos').count(), 0, 'generic label shown for a known field')
      await page.getByText('Abrir el equipo').first().waitFor({ timeout: 30000 })
      const thumb = page.locator('button[aria-label^="Vista rápida de"] img').first(); await thumb.waitFor({ timeout: 30000 })
      await shot('3-home-results'); await noOverflow('results')
      // Home result cards are real links: the record row, the owner action and "Abrir en Archivos" keep the browser's own behaviour.
      const cardLinks = [page.locator(`a[href="/app/m/runly.inventory/inventory/${item.id}"]`).first(), page.getByRole('link', { name: /Abrir en Archivos/ }).first()]
      for (const link of cardLinks) {
        const target = await link.getAttribute('href'); assert.ok(target?.startsWith('/app/'), `card link without href: ${target}`)
        // Cmd+click and Shift+click: the click handler must not cancel the browser default (synthetic events report it).
        // A window listener (after React's) records whether the handlers cancelled the click, then blocks the navigation itself.
        const cancelled = await link.evaluate((el) => ['metaKey', 'ctrlKey', 'shiftKey'].map((k) => {
          let seen = null; const spy = (e) => { seen = e.defaultPrevented; e.preventDefault() }
          window.addEventListener('click', spy, { once: true })
          el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, [k]: true })); window.removeEventListener('click', spy)
          return seen }))
        assert.deepEqual(cancelled, [false, false, false], `modified click cancelled on ${target}`)
        for (const opts of [{ modifiers: ['Control'] }, { button: 'middle' }]) {
          const [tab] = await Promise.all([context.waitForEvent('page', { timeout: 10000 }), link.click(opts)])
          await tab.close(); assert.ok(page.url().includes('/app/home'), `${JSON.stringify(opts)} navigated the current tab`)
        }
      }
      const thumbReqs = thumbCalls.length
      assert.ok(thumbReqs >= 1 && thumbReqs <= 2, `thumbnail resolution requests: ${thumbReqs}`)
      const href = await page.getByRole('link', { name: /Abrir el equipo/ }).first().getAttribute('href')
      assert.equal(href, `/app/m/runly.inventory/inventory/${item.id}`)
      const [popup] = await Promise.all([context.waitForEvent('page', { timeout: 10000 }), page.getByRole('link', { name: /Abrir el equipo/ }).first().click({ modifiers: ['Control'] })])
      await popup.close(); assert.ok(page.url().includes('/app/home'), 'ctrl+click navigated the current tab')
      // The thumbnail opens the existing viewer.
      await thumb.click(); await page.locator('img[alt="IMG_20261129_145801.png"]').last().waitFor({ timeout: 15000 })
      await shot('4-viewer')
      // The owner link works from the results (the viewer overlay is dismissed by leaving through the link's route).
      await page.goto(`${s.urls.web}${href}`); await page.waitForURL(new RegExp(`/inventory/${item.id}`), { timeout: 30000 })
      out.push(`${tag}: palette link, composer suggestion, "Serie exacta", owner link, thumbnail, ctrl+click ok`)
      await context.close()
    }
  }
  console.log(out.join('\n')); console.log('page errors:', JSON.stringify(s.errors))
  await db.$disconnect()
} catch (e) { console.log(out.join('\n')); console.log('FAIL', e.stack.slice(0, 2000)); process.exitCode = 1 } finally { await s.close() }
