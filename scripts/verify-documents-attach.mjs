//   node scripts/verify-documents-attach.mjs
// Direct attachments in Home for MirAI (XLSX + CSV attached in the browser, no save to Archivos), then the reconciliation card, on a disposable full stack (never 4010/5173): real PostgreSQL + API + built frontend, no AI provider.
// The result is produced by the real document intelligence service (same code the MirAI tool runs) against the stack database, the Home
// answer message carries only its alias, and the browser reads rows through the authorized route. Desktop/phone x light/dark.
// Screenshots go to docs/mirai-enterprise/documents-attach-shots.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { bootSearchStack } from './fixtures/search/search-stack.mjs'
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { xlsx, csv } from './mirai-documents/fixtures.mjs'

const SHOTS = resolve('docs/mirai-enterprise/documents-attach-shots'); await mkdir(SHOTS, { recursive: true })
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
  const dir = mkdtempSync(join(tmpdir(), 'doc-attach-'))
  const f1 = join(dir, 'recepcion-fisica.xlsx'), f2 = join(dir, 'esperado.csv')
  writeFileSync(f1, await xlsx([{ name: 'Recepcion', rows: [['Serie', 'Modelo'], ['00123', 'Latitude 5420'], ['AB12CD', 'C2960'], ['ZZ-999', 'Desconocido'], ['00123', 'Latitude 5420']] }]))
  writeFileSync(f2, csv([['serie', 'modelo'], ['00123', 'Latitude 5420'], ['AB12CD', 'C2960'], ['SN-01', 'RB4011']]))
  const { createFilesService } = await imp('services/files-service.js'); const { createDocumentIntelligence } = await imp('services/doc-intelligence/service.js')
  const docs = createDocumentIntelligence({ prisma: db, filesService: createFilesService({ prisma: db, supabaseAdmin: null }), readBytes: async () => null })
  const filesBefore = Number((await s.q('SELECT count(*) AS n FROM file_asset')).rows[0].n)
  for (const [name, viewport] of [['desktop', { width: 1440, height: 950 }], ['phone', { width: 390, height: 844 }]]) for (const dark of [false, true]) {
    const tag = `${name}-${dark ? 'dark' : 'light'}`
    const { page: pg, context } = await s.open(alice, company, { viewport, dark })
    const shot = async (k) => { await pg.waitForTimeout(700); return pg.screenshot({ path: `${SHOTS}/${tag}-${k}.png` }) }
    const noOverflow = async (k) => { const w = await pg.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]); assert.ok(w[0] <= w[1] + 1, `${tag} ${k}: overflow ${w}`) }
    await pg.goto(`${s.urls.web}/app/home`); await pg.waitForTimeout(3000)
    await pg.locator('input[type="file"]').first().setInputFiles([f1, f2])
    const button = pg.getByRole('button', { name: /Analizar con MirAI/ }); await button.waitFor({ timeout: 40000 }).catch(async (e) => { await pg.screenshot({ path: `${SHOTS}/FAIL-${tag}.png` }); throw e })
    await shot('1-adjuntos'); await noOverflow('adjuntos')
    await button.click()
    await pg.getByText(/disponible como F1/).first().waitFor({ timeout: 30000 }); await pg.getByText(/disponible como F2/).first().waitFor({ timeout: 30000 }); await shot('2-disponibles'); await noOverflow('disponibles')
    const conv = new URL(pg.url()).searchParams.get('c'); assert.ok(conv, 'conversation id in the URL')
    // the model's part is simulated: the same service call the tool makes, over the sources the browser just attached
    const ctx = { actorAuthUserId: authUserId, companyId: company, actorProfileId: alice.id, conversationId: conv, surface: 'home' }
    const list = await docs.list(ctx); assert.deepEqual(list.fuentes.filter((x) => x.temporary).map((x) => x.name).sort(), ['esperado.csv', 'recepcion-fisica.xlsx'])
    const res = await docs.reconcile(ctx, { expected: { sourceId: 'F2' }, observed: { sourceId: 'F1' }, keys: [{ expected: 'serie', observed: 'Serie', kind: 'serial' }] }); assert.equal(res.alias, 'R1')
    assert.equal(res.summary.missing, 1); assert.equal(res.summary.extra, 1)
    await s.q(`INSERT INTO chat_messages(conversation_id,sender_user_id,sender_type,body,message_type,metadata,client_key) VALUES($1,$2,'assistant','Compare el esperado contra lo recibido: una serie falta y otra sobra.','text',$3::jsonb,$4)`, [conv, alice.id, JSON.stringify({ home: { v: 1, origin: 'mirai', kind: 'answer', results: [], records: [], reconciliations: [{ alias: res.alias, title: res.title }], uses: [] } }), `att-doc-lab-${tag}`])
    await pg.goto(`${s.urls.web}/app/home?c=${conv}`)
    const card = pg.locator('section').filter({ hasText: 'Solo análisis' }).first(); await card.waitFor({ timeout: 30000 }); await card.getByText('SN-01').first().waitFor({ timeout: 15000 })
    await shot('3-comparacion'); await noOverflow('comparacion')
    out.push(`${tag}: two files attached in the browser (XLSX + CSV), prepared for MirAI as F1/F2, compared, card shown`)
    await context.close()
  }
  assert.equal(Number((await s.q('SELECT count(*) AS n FROM file_asset')).rows[0].n), filesBefore, 'nothing was saved in Archivos'); out.push('file_asset unchanged: the attachments were never stored')
  console.log(out.join('\n')); console.log('page errors:', JSON.stringify(s.errors))
  await writeFile(`${SHOTS}/report.txt`, out.join('\n')); await db.$disconnect()
} catch (e) { console.log(out.join('\n')); console.log('FAIL', e.stack.slice(0, 1200), 'page errors:', JSON.stringify(s.errors).slice(0, 1500)); process.exitCode = 1 } finally { await s.close() }
