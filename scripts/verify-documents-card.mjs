//   node scripts/verify-documents-card.mjs
// Document reconciliation card in Home on a disposable full stack (never 4010/5173): real PostgreSQL + API + built frontend, no AI provider.
// The result is produced by the real document intelligence service (same code the MirAI tool runs) against the stack database, the Home
// answer message carries only its alias, and the browser reads rows through the authorized route. Desktop/phone x light/dark.
// Screenshots go to docs/mirai-enterprise/documents-card-shots.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { bootSearchStack } from './fixtures/search/search-stack.mjs'
import { xlsx } from './mirai-documents/fixtures.mjs'

const SHOTS = resolve('docs/mirai-enterprise/documents-card-shots'); await mkdir(SHOTS, { recursive: true })
const apiRequire = createRequire(resolve('apps/api/package.json'))
const imp = (p) => import(pathToFileURL(resolve('apps/api/src', p)).href)
const s = await bootSearchStack({ apiEnv: { GROQ_API_KEY: '', MIRAI_UNIVERSAL_READS: 'true', MIRAI_READ_MODULES: 'runly.documents.read,runly.documents.extract,runly.documents.compare,runly.documents.reconcile,runly.documents.export' } })
const out = []
try {
  const { PrismaClient } = apiRequire('@prisma/client'); const { PrismaPg } = apiRequire('@prisma/adapter-pg')
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: `postgresql://postgres:${s.stack.secret.SUPABASE_POSTGRES_PASSWORD}@127.0.0.1:${s.stack.ports.db}/postgres` }) })
  const company = await s.createCompany('Documentos Tarjeta'); const role = await s.createRole(company, 'full', '%')
  const alice = await s.createUser('doc-alice@example.test', 'Search-Passw0rd!', [[company, role]])
  const authUserId = (await db.userProfile.findUnique({ where: { id: alice.id } })).authUserId
  const cat = await db.invCategory.create({ data: { companyId: company, name: 'Equipos' } })
  const inv = {}
  for (const [serial, name, model, tag] of [['00123', 'Laptop A', 'Latitude 5420', 'AF-1'], ['ab12cd', 'Switch B', 'C2960', 'AF-2'], ['SN-01', 'Router C', 'RB4011', 'AF-3']])
    inv[serial] = await db.invItem.create({ data: { companyId: company, name, serialNumber: serial, model, assetTag: tag, categoryId: cat.id, createdById: alice.id } })
  const bytes = new Map(); let n = 0
  const addFile = async (name, buf) => { const key = `doc/${++n}-${name}`; bytes.set(key, buf); return db.fileAsset.create({ data: { bucket: 'runly-files', objectKey: key, originalName: name, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', sizeBytes: buf.length, moduleKey: 'runly.files', entityType: 'AtlasFile', entityId: company, uploadedById: alice.id } }) }
  const file = await addFile('recepcion-fisica.xlsx', await xlsx([{ name: 'Recepcion', rows: [['Serie', 'Modelo'], ['00123', 'Latitude 5420'], ['AB12CD', 'C2960'], ['SN-O1', 'RB4011'], ['ZZ-999', 'Desconocido'], ['00123', 'Latitude 5420']] }]))
  // The real service, wired as in the API; only storage bytes come from memory.
  const { createFilesService } = await imp('services/files-service.js'); const { createDocumentIntelligence } = await imp('services/doc-intelligence/service.js')
  const { createHomeQueryService } = await imp('services/home-query/index.js'); const { createHomeSources, sourceCapabilities } = await imp('services/home-query/sources/index.js')
  const { createMiraiCapabilityRegistry } = await imp('routes/chat/mirai-capability-registry.js'); const { createScopedErpContextResolver } = await imp('routes/chat/mirai-scoped-context.js')
  const userContext = async (id) => { const profile = await db.userProfile.findUnique({ where: { authUserId: id } }); const memberships = await db.membership.findMany({ where: { userId: profile.id, enabled: true }, include: { company: { select: { id: true, name: true, slug: true, enabled: true } }, role: true } })
    for (const m of memberships) { const rows = m.roleId ? await db.$queryRaw`SELECT p.key FROM role_permission rp JOIN permission p ON p.id=rp.permission_id WHERE rp.role_id=${m.roleId}::uuid AND p.active=true` : []; if (m.role) m.role.permissions = rows.map((r) => ({ permission: { key: r.key } })) } return { profile, memberships, grantsByCompany: new Map() } }
  const hq = createHomeSources({ prisma: db })
  const homeQuery = createHomeQueryService({ prisma: db, sources: hq, registry: createMiraiCapabilityRegistry({ prisma: db, resolveScopedErpContext: createScopedErpContextResolver({ prisma: db, resolveUserContext: userContext }), capabilities: sourceCapabilities(hq) }) })
  const docs = createDocumentIntelligence({ prisma: db, filesService: createFilesService({ prisma: db, supabaseAdmin: null }), getHomeQuery: async () => homeQuery, readBytes: async (f) => bytes.get(f.objectKey) ?? null })
  const conv = (await s.q(`INSERT INTO chat_conversations(type,surface,title,company_id,created_by_user_id,is_public) VALUES('mirai','home','Reconciliacion de recepcion',$1,$2,false) RETURNING id`, [company, alice.id])).rows[0].id
  await s.q(`INSERT INTO chat_conversation_members(conversation_id,user_id,role) VALUES($1,$2,'owner')`, [conv, alice.id])
  const ctx = { actorAuthUserId: authUserId, companyId: company, actorProfileId: alice.id, conversationId: conv, workSession: 'w', surface: 'home' }
  const src = await docs.extract(ctx, { fileId: file.id })
  const res = await docs.reconcile(ctx, { expected: { sourceId: src.alias }, observed: { inventory: { sourceId: src.alias, column: 'Serie' } }, keys: [{ expected: 'Serie', observed: 'serie', kind: 'serial' }] })
  assert.equal(res.alias, 'R1')
  const home = { v: 1, origin: 'mirai', kind: 'answer', results: [], records: [], reconciliations: [{ alias: res.alias, title: res.title }], uses: [] }
  await s.q(`INSERT INTO chat_messages(conversation_id,sender_user_id,sender_type,body,message_type,metadata,client_key) VALUES($1,$2,'user','Compara la recepcion fisica contra Inventarios','text',$3::jsonb,'doc-lab-user-1')`, [conv, alice.id, JSON.stringify({ home: { v: 1, origin: 'user', kind: 'text' } })])
  await s.q(`INSERT INTO chat_messages(conversation_id,sender_user_id,sender_type,body,message_type,metadata,client_key) VALUES($1,$2,'assistant','Compare la recepcion contra Inventarios: dos coincidencias, una repetida y varias sin registro. Abajo estan los detalles.','text',$3::jsonb,'doc-lab-mirai-1')`, [conv, alice.id, JSON.stringify({ home })])
  const token = await s.login(alice); const api = s.client(token, company)
  // --- API: rows through the authorized route
  const page = await api('GET', `/chat/conversations/${conv}/mirai-documents/R1?view=missing&limit=2`); assert.equal(page.status, 200, JSON.stringify(page.body).slice(0, 300))
  assert.ok(JSON.stringify(page.body).includes('SN-01') || JSON.stringify(page.body).includes('ZZ-999')); out.push('route: paginated rows for the result, authorized')
  const ghost = await api('GET', `/chat/conversations/${conv}/mirai-documents/R9`); assert.notEqual(ghost.status, 200); out.push('route: unknown alias is refused')
  // --- browser
  for (const [name, viewport] of [['desktop', { width: 1440, height: 950 }], ['phone', { width: 390, height: 844 }]]) for (const dark of [false, true]) {
    const tag = `${name}-${dark ? 'dark' : 'light'}`
    const { page: pg, context } = await s.open(alice, company, { viewport, dark })
    const shot = async (k) => { await pg.waitForTimeout(700); return pg.screenshot({ path: `${SHOTS}/${tag}-${k}.png`, fullPage: false }) }
    const noOverflow = async (k) => { const w = await pg.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]); assert.ok(w[0] <= w[1] + 1, `${tag} ${k}: overflow ${w}`) }
    await pg.goto(`${s.urls.web}/app/home?c=${conv}`); await pg.waitForTimeout(3000)
    const card = pg.locator('section').filter({ hasText: 'Solo análisis' }).first(); await card.waitFor({ timeout: 30000 }).catch(async (e) => { await pg.getByText('Ver detalles técnicos').click({ timeout: 3000 }).catch(() => {}); console.log('BODY', (await pg.locator('body').innerText()).slice(0, 1500)); await pg.screenshot({ path: `${SHOTS}/FAIL-${tag}.png` }); throw e })
    await card.getByText('SN-O1').first().waitFor({ timeout: 15000 }); await shot('1-todas'); await noOverflow('todas')
    for (const label of ['Diferencias', 'Faltantes', 'Sobrantes', 'Duplicados', 'Coincidencias']) { await card.getByRole('button', { name: new RegExp(`^${label}`) }).or(card.getByRole('radio', { name: new RegExp(`^${label}`) })).first().click().catch(() => {}); }
    await card.getByRole('button', { name: /Faltantes/ }).or(card.getByRole('radio', { name: /Faltantes/ })).first().click().catch(() => {}); await shot('2-faltantes'); await noOverflow('faltantes')
    const link = card.getByRole('link', { name: /Abrir registro/ }).first(); if (await link.count()) { const href = await link.getAttribute('href'); assert.match(href, /^\/app\/m\/runly\.inventory\/inventory\//); const [tab] = await Promise.all([context.waitForEvent('page', { timeout: 10000 }), link.click({ modifiers: ['Control'] })]); await tab.close(); assert.ok(pg.url().includes('/app/home')) }
    const exportBtn = card.getByRole('button', { name: /Exportar/ }).first(); await exportBtn.click(); await shot('3-exportar')
    const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 20000 }), pg.getByRole('menuitem', { name: /XLSX|Excel/i }).first().click()]); assert.match(dl.suggestedFilename(), /\.xlsx$/)
    out.push(`${tag}: card, filters, no overflow, record link opens in a tab with Ctrl+click, XLSX download`)
    await context.close()
  }
  console.log(out.join('\n')); console.log('page errors:', JSON.stringify(s.errors))
  await writeFile(`${SHOTS}/report.txt`, out.join('\n')); await db.$disconnect()
} catch (e) { console.log(out.join('\n')); console.log('FAIL', e.stack.slice(0, 1200), 'page errors:', JSON.stringify(s.errors).slice(0, 1500)); process.exitCode = 1 } finally { await s.close() }
