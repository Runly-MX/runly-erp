//   node scripts/verify-purchases-card.mjs
// Purchases order card on a disposable full stack (never 4010/5173): real PostgreSQL, API and built frontend, no AI provider.
// Checks the order summary (supplier, currency, lines, reception, pending per unit), the attached documents (explicit purchase_file join,
// restricted ones hidden, other company 404), then the Home card in a real browser (desktop/phone x light/dark): deep link, Ctrl+click,
// PDF preview in the existing viewer, real download. Screenshots go to docs/mirai-enterprise/purchases-card-shots.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { bootSearchStack } from './fixtures/search/search-stack.mjs'

const SHOTS = resolve('docs/mirai-enterprise/purchases-card-shots'); await mkdir(SHOTS, { recursive: true })
const apiRequire = createRequire(resolve('apps/api/package.json'))
const { PDFDocument } = apiRequire('pdf-lib')
const pdf = async (t) => { const d = await PDFDocument.create(); d.addPage().drawText(t); return Buffer.from(await d.save()) }
const s = await bootSearchStack({ apiEnv: { GROQ_API_KEY: '', MIRAI_UNIVERSAL_READS: 'false' } })
const out = []
try {
  const { PrismaClient } = apiRequire('@prisma/client'); const { PrismaPg } = apiRequire('@prisma/adapter-pg')
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: `postgresql://postgres:${s.stack.secret.SUPABASE_POSTGRES_PASSWORD}@127.0.0.1:${s.stack.ports.db}/postgres` }) })
  const company = await s.createCompany('Compras Fichas'); const other = await s.createCompany('Otra empresa')
  const role = await s.createRole(company, 'full', '%'); const otherRole = await s.createRole(other, 'full', '%')
  const alice = await s.createUser('pc-alice@example.test', 'Search-Passw0rd!', [[company, role]])
  const limited = await s.createRole(company, 'limited', ['purchases.access', 'purchases.order.read', 'files.assets.read', 'core.module.read', 'chat.conversations.create', 'contacts.contacts.read'])
  const bob = await s.createUser('pc-bob@example.test', 'Search-Passw0rd!', [[company, limited]])
  const mallory = await s.createUser('pc-mallory@example.test', 'Search-Passw0rd!', [[other, otherRole]])
  const supplier = await db.contact.create({ data: { companyId: company, name: 'Proveedor Sintetico SA', type: 'COMPANY' } })
  const kase = await db.purchaseCase.create({ data: { companyId: company, title: 'Caso ficha', number: 'EXP-CARD-1', sequence: 1 } })
  const order = await db.purchaseOrder.create({ data: { companyId: company, caseId: kase.id, supplierId: supplier.id, number: 'OC-CARD-1', sequence: 1, status: 'PARTIALLY_RECEIVED', currency: 'USD', issueDate: new Date('2026-11-10T00:00:00Z'), subtotal: 1300, tax: 0, total: 1300 } })
  for (const [i, l] of [['Switch 24 puertos', 5, 200, 'pza', 2], ['Cable bobina', 100, 3, 'm', 40], ['Licencia', 1, 0, 'pza', 1]].entries()) await db.purchaseLine.create({ data: { companyId: company, ownerType: 'PURCHASE_ORDER', ownerId: order.id, description: l[0], quantity: l[1], unitAmount: l[2], total: l[1] * l[2], unit: l[3], receivedQuantity: l[4], sortOrder: i, itemKind: 'GOODS' } })
  const tokens = { alice: await s.login(alice), bob: await s.login(bob), mallory: await s.login(mallory) }
  const api = { alice: s.client(tokens.alice, company), bob: s.client(tokens.bob, company), mallory: s.client(tokens.mallory, other) }
  async function upload(who, companyId, name, buf, fields = {}) {
    const form = new FormData(); form.append('file', new Blob([buf], { type: 'application/pdf' }), name)
    for (const [k, v] of Object.entries({ moduleKey: 'runly.files', entityType: 'AtlasFile', shareWithCompany: 'true', ...fields })) form.append(k, v)
    const res = await (await fetch(`${s.urls.api}/files/upload`, { method: 'POST', headers: { Authorization: `Bearer ${tokens[who]}`, 'X-Runly-Company-Id': companyId }, body: form })).json()
    const id = res.data?.id ?? res.id; assert.ok(id, `upload ${name}: ${JSON.stringify(res).slice(0, 200)}`); return id
  }
  const join = (fileId) => db.purchaseFile.create({ data: { companyId: company, ownerType: 'PURCHASE_ORDER', ownerId: order.id, fileAssetId: fileId, label: 'OC' } })
  const pub = await upload('alice', company, 'Orden-de-compra-OC-CARD-1.pdf', await pdf('Orden OC-CARD-1 sintetica')); await join(pub)
  const restricted = await upload('alice', company, 'Cotizacion-restringida.pdf', await pdf('privado'), { shareWithCompany: 'false' }); await join(restricted)
  const mentions = await upload('alice', company, 'Menciona-OC-CARD-1.pdf', await pdf('OC-CARD-1')) // no join: must not appear
  const get = (who, id) => api[who]('GET', `/chat/entities/attachments?entityType=purchase_order&recordId=${id}`)
  const ids = (r) => r.body.data.map((f) => f.id)
  // --- API
  const prev = await api.alice('GET', `/chat/entities/preview?entityType=purchase_order&recordId=${order.id}`)
  assert.equal(prev.status, 200, JSON.stringify(prev.body).slice(0, 300)); const txt = JSON.stringify(prev.body)
  for (const want of ['Proveedor Sintetico SA', 'USD', '1 de 3', '3 pza', '60 m']) assert.ok(txt.includes(want), `preview lacks ${want}: ${txt.slice(0, 500)}`)
  assert.ok(txt.includes(`/app/m/runly.purchases/purchases/orders/${order.id}`)); out.push('preview: supplier, currency, reception summary and pending per unit (3 pza, 60 m kept apart), real deep link')
  assert.deepEqual([...ids(await get('alice', order.id))].sort(), [pub, restricted].sort()); out.push('alice: documents joined to the order only (the file that merely mentions it is absent)')
  assert.deepEqual(ids(await get('bob', order.id)), [pub]); assert.ok(!JSON.stringify((await get('bob', order.id)).body).includes('restringida')); out.push('bob: restricted document hidden and never named')
  assert.equal((await get('mallory', order.id)).status, 404); out.push('other company: 404')
  assert.ok(!ids(await get('alice', order.id)).includes(mentions))
  // --- browser
  for (const [name, viewport] of [['desktop', { width: 1440, height: 950 }], ['phone', { width: 390, height: 844 }]]) for (const dark of [false, true]) {
    const tag = `${name}-${dark ? 'dark' : 'light'}`
    const { page, context } = await s.open(alice, company, { viewport, dark })
    const shot = async (n) => { await page.waitForTimeout(700); return page.screenshot({ path: `${SHOTS}/${tag}-${n}.png` }) }
    const noOverflow = async (n) => { const w = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]); assert.ok(w[0] <= w[1] + 1, `${tag} ${n}: overflow ${w}`) }
    await page.goto(`${s.urls.web}/app/home`); await page.waitForTimeout(3000)
    const composer = page.getByRole('combobox').first(); await composer.click(); await composer.fill('OC-CARD-1')
    await page.locator(`a[href="/app/m/runly.purchases/purchases/orders/${order.id}"]`).first().click({ timeout: 30000 })
    const card = page.locator('section[aria-label$="Orden OC-CARD-1"]').first(); await card.waitFor({ timeout: 30000 }).catch(async (e) => { await page.screenshot({ path: `${SHOTS}/FAIL-${tag}.png` }); throw e })
    for (const want of ['Proveedor Sintetico SA', 'USD', '3 pza', '60 m']) await page.getByText(want, { exact: false }).first().waitFor({ timeout: 15000 })
    await card.getByRole('button', { name: /^Vista previa de Orden-de-compra/ }).waitFor({ timeout: 20000 })
    await shot('1-card'); await noOverflow('card')
    const open = card.getByRole('link', { name: /Abrir/ }); assert.equal(await open.getAttribute('href'), `/app/m/runly.purchases/purchases/orders/${order.id}`)
    const [tab] = await Promise.all([context.waitForEvent('page', { timeout: 10000 }), open.click({ modifiers: ['Control'] })]); await tab.close(); assert.ok(page.url().includes('/app/home'))
    await card.getByRole('button', { name: /^Vista previa de Orden-de-compra/ }).click(); await page.waitForTimeout(2500); await shot('2-viewer-pdf'); await page.keyboard.press('Escape')
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), card.getByRole('button', { name: /^Descargar Orden-de-compra/ }).click()]); assert.equal(download.suggestedFilename(), 'Orden-de-compra-OC-CARD-1.pdf')
    await open.click(); await page.waitForURL(new RegExp(`/app/m/runly.purchases/purchases/orders/${order.id}`), { timeout: 20000 }); await shot('3-deep-link')
    out.push(`${tag}: summary visible, authorized documents shown (restricted ones hidden for others, checked via API), ctrl+click opens a tab, PDF in the Media Viewer, real download, deep link navigates`)
    await context.close()
  }
  console.log(out.join('\n')); console.log('page errors:', JSON.stringify(s.errors))
  await writeFile(`${SHOTS}/report.txt`, out.join('\n')); await db.$disconnect()
} catch (e) { console.log(out.join('\n')); console.log('FAIL', e.stack.slice(0, 2500)); process.exitCode = 1 } finally { await s.close() }
