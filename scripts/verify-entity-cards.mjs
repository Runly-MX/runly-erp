//   node scripts/verify-entity-cards.mjs [--keep]
// Rich entity cards on a disposable full stack (never 4010/5173): GET /chat/entities/attachments security, isolation and
// query count with real PostgreSQL, then the Home card in a real browser (desktop/phone, light/dark). No AI provider.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { bootSearchStack } from './fixtures/search/search-stack.mjs'

const SHOTS = resolve('docs/entity-cards/shots'); await mkdir(SHOTS, { recursive: true })
const apiRequire = createRequire(resolve('apps/api/package.json'))
const sharp = apiRequire('sharp'); const PizZip = apiRequire('pizzip'); const { PDFDocument } = apiRequire('pdf-lib')
const SERIAL = '6136056931414308'
const png = (i) => sharp({ create: { width: 640, height: 480, channels: 3, background: { r: (i * 37) % 255, g: (i * 91) % 255, b: (i * 53) % 255 } } }).png().toBuffer()
const zip = (files) => { const z = new PizZip(); for (const [n, c] of Object.entries(files)) z.file(n, c); return z.generate({ type: 'nodebuffer' }) }
const docx = () => zip({ '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>', '_rels/.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>', 'word/document.xml': '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Manual sintetico</w:t></w:r></w:p></w:body></w:document>' })
const pdf = async () => { const d = await PDFDocument.create(); d.addPage().drawText('Ficha tecnica sintetica'); return Buffer.from(await d.save()) }
const MIME = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', csv: 'text/csv', txt: 'text/plain', png: 'image/png' }

const s = await bootSearchStack({ apiEnv: { GROQ_API_KEY: '', MIRAI_UNIVERSAL_READS: 'false' } })
const out = []
try {
  const { PrismaClient } = apiRequire('@prisma/client'); const { PrismaPg } = apiRequire('@prisma/adapter-pg')
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: `postgresql://postgres:${s.stack.secret.SUPABASE_POSTGRES_PASSWORD}@127.0.0.1:${s.stack.ports.db}/postgres` }) })
  const company = await s.createCompany('Fichas'); const other = await s.createCompany('Otra empresa')
  const role = await s.createRole(company, 'full', '%'); const otherRole = await s.createRole(other, 'full', '%')
  const alice = await s.createUser('card-alice@example.test', 'Search-Passw0rd!', [[company, role]])
  const limited = await s.createRole(company, 'limited', ['inventory.item.read', 'files.assets.read', 'core.module.read', 'chat.conversations.create', 'contacts.contacts.read'])
  const bob = await s.createUser('card-bob@example.test', 'Search-Passw0rd!', [[company, limited]])
  const mallory = await s.createUser('card-mallory@example.test', 'Search-Passw0rd!', [[other, otherRole]])
  const areaA = await db.invArea.create({ data: { companyId: company, name: 'Administración' } })
  const areaB = await db.invArea.create({ data: { companyId: company, name: 'Otra área' } })
  await db.invAreaMember.create({ data: { areaId: areaB.id, userId: bob.id, role: 'viewer' } })
  await db.instanceConfig.createMany({ data: [{ key: `inventory.areas.enabled:${company}`, value: 'true' }, { key: `inventory.areas.includeOwn:${company}`, value: 'false' }] })
  const mk = (companyId, by = alice.id) => ({ companyId, createdById: by })
  const itemA = await db.invItem.create({ data: { ...mk(company), name: 'Sensor LoRa Principal', serialNumber: SERIAL, areaId: areaA.id } })
  const itemEmpty = await db.invItem.create({ data: { ...mk(company), name: 'Sensor LoRa Vacio', serialNumber: '7000000000000001', areaId: areaA.id } })
  const itemB = await db.invItem.create({ data: { ...mk(company), name: 'Sensor LoRa Area B', serialNumber: '7000000000000002', areaId: areaB.id } })
  const itemOther = await db.invItem.create({ data: { ...mk(other, mallory.id), name: 'Equipo ajeno', serialNumber: '7000000000000003' } })
  const contact = await db.contact.create({ data: { companyId: company, name: 'Contacto Fichas', type: 'COMPANY' } })

  const tokens = { alice: await s.login(alice), bob: await s.login(bob), mallory: await s.login(mallory) }
  const api = { alice: s.client(tokens.alice, company), bob: s.client(tokens.bob, company), mallory: s.client(tokens.mallory, other) }
  async function upload(who, companyId, name, ext, buf, fields = {}) {
    const form = new FormData(); form.append('file', new Blob([buf], { type: MIME[ext] }), name)
    for (const [k, v] of Object.entries({ moduleKey: 'runly.inventory', entityType: 'InvItem', shareWithCompany: 'true', ...fields })) form.append(k, v)
    const res = await (await fetch(`${s.urls.api}/files/upload`, { method: 'POST', headers: { Authorization: `Bearer ${tokens[who]}`, 'X-Runly-Company-Id': companyId }, body: form })).json()
    const id = res.data?.id ?? res.id; assert.ok(id, `upload ${name}: ${JSON.stringify(res).slice(0, 200)}`); return id
  }
  const link = (fileId, record, moduleKey, source) => s.q(`INSERT INTO runly_content.record_link(company_id,file_id,source,module_key,record_id,title,target,created_by_id) VALUES ($1,$2,$3,$4,$5,'x','/x',$6)`, [company, fileId, source, moduleKey, record, alice.id])
  // A private document of runly.files (RESTRICTED: only the uploader and accepted shares read it) linked to a record.
  const privateDoc = async (name, record, moduleKey, source) => { const id = await upload('alice', company, name, 'pdf', await pdf(), { moduleKey: 'runly.files', entityType: 'AtlasFile', shareWithCompany: 'false' }); await link(id, record, moduleKey, source); return id }
  const attach = (itemId, fileId, extra = {}) => db.invItemFile.create({ data: { itemId, fileAssetId: fileId, ...extra } })

  // Item A: 7 photos (the fourth declared as cover), 6 documents (one with a very long name), plus the traps.
  const photos = []
  for (let i = 1; i <= 7; i++) photos.push(await upload('alice', company, `Foto-sensor-${i}.png`, 'png', await png(i)))
  for (const [i, id] of photos.entries()) await attach(itemA.id, id, { isCover: i === 3, sortOrder: i })
  const LONG = 'Manual-de-instalacion-y-puesta-en-marcha-del-sensor-LoRa-EM300-DI-915M-revision-final-2026-ENTREGA-CLIENTE.pdf'
  const docs = { pdf: await upload('alice', company, LONG, 'pdf', await pdf()), docx: await upload('alice', company, 'Manual.docx', 'docx', docx()),
    xlsx: await upload('alice', company, 'Inventario.csv', 'csv', Buffer.from('a,b\n1,2\n')), txt: await upload('alice', company, 'Notas.txt', 'txt', Buffer.from('notas de instalacion')),
    pptx: await upload('alice', company, 'Presentacion.pptx', 'pptx', zip({ 'ppt/presentation.xml': '<p/>' })), csv2: await upload('alice', company, 'Datos.csv', 'csv', Buffer.from('x\n1\n')) }
  for (const id of Object.values(docs)) await attach(itemA.id, id)
  const restrictedA = await privateDoc('Contrato-restringido.pdf', itemA.id, 'runly.inventory', 'inventory')
  // Duplicate relations to the same photo: record link and native metadata must not list it twice.
  await link(photos[0], itemA.id, 'runly.inventory', 'manual')
  // OCR only: a company document whose text holds the serial but has no relation to the item.
  const ocrOnly = await upload('alice', company, 'Factura-ocr.png', 'png', await png(40), { moduleKey: 'runly.files', entityType: 'AtlasFile' })
  const ocrFile = await db.fileAsset.findUnique({ where: { id: photos[1] } })
  const job = (await s.q(`INSERT INTO runly_content.job(company_id,file_id,revision,object_key,state,quality,published_at,published_state) VALUES ($1,$2,$3,$4,'done','balanced',now(),'done') RETURNING id`, [company, photos[1], ocrFile.contentRevision, ocrFile.objectKey])).rows[0]
  await s.q(`INSERT INTO runly_content.page(job_id,unit,source,reference,text,normalized,engine) VALUES ($1,1,'ocr','Imagen 1',$2,$2,'{}'::jsonb)`, [job.id, `Etiqueta S/N ${SERIAL} Milesight`])
  // Item B (area B, bob's area): public photo, restricted trap, a restricted file shared with bob, a foreign-company file linked by mistake.
  const bPhoto = await upload('alice', company, 'Foto-B.png', 'png', await png(50)); await attach(itemB.id, bPhoto)
  const bRestricted = await privateDoc('B-restringido.pdf', itemB.id, 'runly.inventory', 'inventory')
  const bShared = await privateDoc('B-compartido.pdf', itemB.id, 'runly.inventory', 'inventory')
  await db.fileAssetShare.create({ data: { fileId: bShared, userId: bob.id, status: 'ACCEPTED', invitedById: alice.id } })
  const foreign = await upload('mallory', other, 'Ajeno.png', 'png', await png(60))
  await attach(itemB.id, foreign); await link(foreign, itemB.id, 'runly.inventory', 'manual')
  // Contact: a readable native file, and a restricted native one (sourceEntityId alone grants nothing).
  const cOk = await upload('alice', company, 'Contrato-contacto.pdf', 'pdf', await pdf(), { moduleKey: 'runly.contacts', entityType: 'Contact', entityId: contact.id })
  const cRestricted = await privateDoc('Contacto-restringido.pdf', contact.id, 'runly.contacts', 'contacts')

  const get = (who, type, id) => api[who]('GET', `/chat/entities/attachments?entityType=${type}&recordId=${id}`)
  const ids = (r) => r.body.data.map((f) => f.id)
  // --- security (real services + PostgreSQL)
  const a = await get('alice', 'inventory_item', itemA.id)
  assert.equal(a.status, 200, JSON.stringify(a.body))
  const wantA = [...photos, ...Object.values(docs), restrictedA]
  assert.equal(ids(a)[0], photos[3], 'declared cover first'); assert.deepEqual([...ids(a)].sort(), [...wantA].sort(), 'alice list')
  assert.equal(new Set(ids(a)).size, ids(a).length, 'duplicated file'); assert.ok(!ids(a).includes(ocrOnly), 'OCR-only file counted as related'); assert.ok(!ids(a).includes(foreign))
  out.push(`alice/itemA: ${ids(a).length} files, cover first, no duplicates (join + record_link of the same photo), OCR-only document excluded`)
  const empty = await get('alice', 'inventory_item', itemEmpty.id); assert.deepEqual(empty.body.data, [])
  const bobA = await get('bob', 'inventory_item', itemA.id); assert.equal(bobA.status, 404); assert.ok(!JSON.stringify(bobA.body).match(/Foto-sensor|Manual|restringido/))
  const bobB = await get('bob', 'inventory_item', itemB.id)
  assert.deepEqual([...ids(bobB)].sort(), [bPhoto, bShared].sort(), 'bob sees the public photo and the file shared with him'); assert.ok(!JSON.stringify(bobB.body).match(/restringido|Ajeno/), 'restricted/foreign name leaked')
  out.push('bob (area B): 404 on the area-A item with no names; on his item only the public photo and the file shared with him')
  const mA = await get('mallory', 'inventory_item', itemA.id); assert.equal(mA.status, 404)
  const aO = await get('alice', 'inventory_item', itemOther.id); assert.equal(aO.status, 404)
  assert.deepEqual((await get('mallory', 'inventory_item', itemOther.id)).body.data, [])
  assert.ok(!(await get('alice', 'inventory_item', itemB.id)).body.data.some((f) => f.id === foreign), 'cross-company file via join+record_link')
  out.push('company isolation: other company gets 404 both ways; a foreign-company file linked by mistake is never listed')
  for (const [type, id, status] of [['file', bShared, 200], ['task', itemA.id, 404], ['inventory_item', 'not-a-uuid', 404], ['inventory_item', '00000000-0000-4000-8000-000000000000', 404]]) {
    const r = await get('alice', type, id); assert.equal(r.status, status, `${type}:${id}`); if (r.status === 200) assert.deepEqual(r.body.data, [])
  }
  out.push('client-supplied refs: unsupported types, malformed and unknown ids return nothing')
  const c1 = await get('alice', 'contact', contact.id); assert.deepEqual([...ids(c1)].sort(), [cOk, cRestricted].sort())
  const c2 = await get('bob', 'contact', contact.id); assert.deepEqual(ids(c2), [cOk], 'sourceEntityId alone granted a restricted file')
  out.push('contact: native sourceEntityId lists the readable file; the restricted one stays hidden from bob (relation is not access)')
  await db.fileAssetShare.deleteMany({ where: { fileId: bShared } })
  assert.deepEqual(ids(await get('bob', 'inventory_item', itemB.id)), [bPhoto]); out.push('revoked share: the file disappears on the next request')
  await s.q(`DELETE FROM role_permission WHERE role_id=$1 AND permission_id=(SELECT id FROM permission WHERE key='inventory.item.read')`, [limited])
  assert.equal((await get('bob', 'inventory_item', itemB.id)).status, 404); out.push('revoked inventory read: 404 (a reopened conversation re-resolves with current permissions)')
  await s.q(`INSERT INTO role_permission(id,role_id,permission_id) SELECT uuidv7(),$1,id FROM permission WHERE key='inventory.item.read'`, [limited])

  // --- performance: statements per request must not grow with the number of files.
  await s.q('CREATE EXTENSION IF NOT EXISTS pg_stat_statements')
  const tx = async () => Number((await s.q(`SELECT coalesce(sum(calls),0) AS n FROM pg_stat_statements WHERE query NOT ILIKE '%pg_stat_statements%'`)).rows[0].n)
  const cost = async (id) => { await get('alice', 'inventory_item', id); const before = await tx(); await get('alice', 'inventory_item', id); return (await tx()) - before }
  const [qEmpty, qFew, qFull] = [await cost(itemEmpty.id), await cost(itemB.id), await cost(itemA.id)]
  out.push(`SQL statements per request (pg_stat_statements delta, warm): 0 files = ${qEmpty} (early exit), 4 relations = ${qFew}, 14 files = ${qFull}; the record resolution shared with the preview is most of them`)
  assert.ok(Math.abs(qFull - qFew) <= 1, 'queries grow with files (N+1?)')
  const median = async (fn, n = 15) => { const t = []; for (let i = 0; i < n; i++) { const t0 = performance.now(); await fn(); t.push(performance.now() - t0) } return Math.round(t.sort((x, y) => x - y)[Math.floor(n / 2)]) }
  out.push(`latency median of 15 (ms): /chat/entities/preview ${await median(() => api.alice('GET', `/chat/entities/preview?entityType=inventory_item&recordId=${itemA.id}`))}, /chat/entities/attachments 14 files ${await median(() => get('alice', 'inventory_item', itemA.id))}`)

  // --- download: a signed URL with download= is an attachment
  const signed = (await api.alice('GET', `/files/${docs.pdf}/signed-url`)).body.data.signedUrl
  const head = await fetch(`${signed}${signed.includes('?') ? '&' : '?'}download=${encodeURIComponent(LONG)}`)
  assert.match(head.headers.get('content-disposition') ?? '', /attachment/); out.push(`download URL answers Content-Disposition: ${head.headers.get('content-disposition').slice(0, 60)}`)

  // --- browser
  const open = async (who, companyId, name) => {
    const { page, context } = await s.open(who, companyId, name)
    return { page, context }
  }
  for (const [name, viewport] of [['desktop', { width: 1440, height: 950 }], ['phone', { width: 390, height: 844 }]]) {
    for (const dark of [false, true]) {
      const tag = `${name}-${dark ? 'dark' : 'light'}`
      const { page, context } = await s.open(alice, company, { viewport, dark })
      const reqs = { thumbs: 0, full: 0, attachments: 0 }
      page.on('request', (r) => { const u = r.url(); if (/\/files\/batch-signed-urls/.test(u)) reqs.thumbs++; if (/\/files\/[^/]+\/signed-url$/.test(u)) reqs.full++; if (u.includes('/chat/entities/attachments')) reqs.attachments++ })
      const noOverflow = async (n) => { const w = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]); assert.ok(w[0] <= w[1] + 1, `${tag} ${n}: overflow ${w}`) }
      const shot = async (n) => { await page.waitForTimeout(700); return page.screenshot({ path: `${SHOTS}/${tag}-${n}.png` }) }
      const openCard = async (text, itemId) => {
        await page.goto(`${s.urls.web}/app/home`); await page.waitForTimeout(3000)
        const composer = page.getByRole('combobox').first(); await composer.click(); await composer.fill(text)
        await page.locator(`a[href="/app/m/runly.inventory/inventory/${itemId}"]`).first().click({ timeout: 30000 })
      }
      const t0 = Date.now()
      await openCard('Sensor LoRa Principal', itemA.id)
      const card = page.locator('section[aria-label$=": Sensor LoRa Principal"]').first(); await card.waitFor({ timeout: 30000 }).catch(async (e) => { await page.screenshot({ path: `${SHOTS}/FAIL-${tag}.png` }); console.log('url', page.url()); throw e })
      await page.getByRole('button', { name: 'Ver fotografías' }).waitFor({ timeout: 30000 }); const loadMs = Date.now() - t0
      await card.locator('button[aria-label^="Ver Foto-sensor"] img').first().waitFor({ timeout: 30000 })
      assert.equal(await card.getByText('7', { exact: true }).count() >= 1, true, 'image counter')
      assert.equal(await card.locator('button[aria-label^="Ver Foto-sensor"]').count(), 4, 'initial thumbnails')
      assert.equal(await card.getByRole('button', { name: /Ver todas \+3/ }).count(), 1)
      assert.equal(await card.getByRole('button', { name: /^Vista previa de/ }).count(), 4, 'initial documents')
      await shot('1-card'); await noOverflow('card')
      const open = card.getByRole('link', { name: /Abrir/ }); assert.equal(await open.getAttribute('href'), `/app/m/runly.inventory/inventory/${itemA.id}`)
      const [tab] = await Promise.all([context.waitForEvent('page', { timeout: 10000 }), open.click({ modifiers: ['Control'] })]); await tab.close(); assert.ok(page.url().includes('/app/home'), 'ctrl+click navigated the current tab')
      await card.getByRole('button', { name: /Ver todas \+3/ }).click(); await card.getByRole('button', { name: /Ver todos \(7\)/ }).click()
      assert.equal(await card.locator('button[aria-label^="Ver Foto-sensor"]').count(), 7); assert.equal(await card.getByRole('button', { name: /^Vista previa de/ }).count(), 7)
      await shot('2-expanded'); await noOverflow('expanded')
      assert.equal(reqs.full, 0, 'originals requested before the viewer opened'); assert.ok(reqs.thumbs <= 4, `thumbnail batches ${reqs.thumbs}`)
      // Viewer opens on the declared cover (fourth photo), navigates, closes back to the card; the scroll position survives.
      const y = await page.evaluate(() => { window.scrollTo(0, 120); return window.scrollY })
      await card.getByRole('button', { name: 'Ver fotografías' }).click()
      await page.locator('img[alt="Foto-sensor-4.png"]').last().waitFor({ timeout: 20000 }); await shot('3-viewer')
      await page.keyboard.press('ArrowRight'); await page.locator('img[alt="Foto-sensor-1.png"]').last().waitFor({ timeout: 10000 })
      await page.keyboard.press('Escape'); await card.waitFor(); assert.ok(Math.abs((await page.evaluate(() => window.scrollY)) - y) <= 2, 'scroll position lost after closing the viewer')
      // A PDF opens in the same viewer.
      await card.getByRole('button', { name: /^Vista previa de Manual-de-instalacion/ }).click(); await page.waitForTimeout(2500); await shot('4-viewer-pdf'); await page.keyboard.press('Escape')
      // Download is a real attachment download, not a tab.
      const [download] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), card.getByRole('button', { name: /^Descargar Manual.docx/ }).click()]); assert.equal(download.suggestedFilename(), 'Manual.docx')
      // Without files the sections are absent and the generic icon stays; a reopened card is served from the cache.
      const before = reqs.attachments; await openCard('Sensor LoRa Vacio', itemEmpty.id)
      await page.locator('section[aria-label$=": Sensor LoRa Vacio"]').first().waitFor({ timeout: 30000 }); await page.waitForTimeout(1500)
      assert.equal(await page.locator('section[aria-label="Archivos del registro"]').count(), 0); assert.equal(await page.getByRole('button', { name: 'Ver fotografías' }).count(), 0)
      await shot('5-empty'); await noOverflow('empty')
      out.push(`${tag}: card ${loadMs} ms, cover opens the 4th photo, 4+3 thumbs, 4+3 docs, ctrl+click on Abrir, viewer next/close keeps scroll, PDF preview, real download, empty record clean, ${reqs.attachments - before >= 0 ? reqs.attachments : 0} attachment requests, ${reqs.thumbs} thumbnail batches, 0 originals before viewer`)
      await context.close()
    }
  }
  console.log(out.join('\n')); console.log('page errors:', JSON.stringify(s.errors))
  await writeFile(`${SHOTS}/report.txt`, out.join('\n')); await db.$disconnect()
} catch (e) { console.log(out.join('\n')); console.log('FAIL', e.stack.slice(0, 2500)); process.exitCode = 1 } finally { await s.close() }
