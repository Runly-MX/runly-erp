import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createWebsiteService } from '../website-service.js'
import { A, A1, USER, id, ALL, accessFor, memoryPrisma, websiteApp, request } from './security-fixtures.js'

const context = () => ({ companyId: A, siteId: A1, pageId: id(101), actorId: USER, access: accessFor(ALL) })
for (const document of [{}, { schemaVersion: 99, blocks: { future: { payload: 'keep' } }, unknown: true }]) {
  test(`W2 metadata-only save preserves schema ${document.schemaVersion ?? 'empty'} and revision conflicts`, async () => {
    const prisma = memoryPrisma(), service = createWebsiteService({ prisma })
    prisma._tables.websitePage[0].draftBuilderData = structuredClone(document)
    const args = { ...context(), strictDocument: true, expectedRevision: 0, metadata: { title: 'Inicio revisado', routePath: '/', visibility: 'private' }, seo: { title: 'SEO', description: 'Descripción' } }
    const saved = await service.saveDraft(args)
    assert.deepEqual(saved.draftBuilderData, document)
    assert.equal(saved.revision, 1)
    assert.equal(saved.draftMetadata.title, 'Inicio revisado')
    assert.equal(saved.draftSeo.description, 'Descripción')
    await assert.rejects(service.saveDraft(args), e => e.status === 409 && e.code === 'revision_conflict')
    await assert.rejects(service.saveDraft({ ...args, expectedRevision: 1, access: accessFor(['website.pages.read']) }), e => e.status === 403)
    assert.deepEqual((await prisma.websitePage.findFirst({ where: { id: id(101) } })).draftBuilderData, document)
  })
}
test('W2 revisioned HTTP endpoint accepts metadata without a document and rejects an empty write', async () => {
  const prisma = memoryPrisma(), app = websiteApp(prisma)
  const path = `/website/sites/${A1}/pages/${id(101)}/draft`
  const saved = await request(app, path, 'PUT', { metadata: { title: 'Sin abrir el editor' }, expectedRevision: 0 })
  assert.equal(saved.status, 200)
  assert.deepEqual((await saved.json()).data.document, {})
  const empty = await request(app, path, 'PUT', { expectedRevision: 1 })
  assert.equal(empty.status, 422)
})
test('W2 creating a homepage never displaces the occupied root', async () => {
  const prisma = memoryPrisma(), service = createWebsiteService({ prisma })
  await assert.rejects(service.createPage({ ...context(), data: { title: 'Nueva portada', slug: 'nueva-portada', routePath: '/' } }), e => e.status === 409)
  assert.equal(prisma._tables.websitePage[0].title, 'A')
})
test('W2 new page has a valid empty document with internal slug independent of root route', async () => {
  const prisma = memoryPrisma(), service = createWebsiteService({ prisma })
  const page = await service.createPage({ ...context(), pageId: undefined, siteId: id(12), data: { title: 'Inicio', slug: 'inicio-interno', routePath: '/home' } })
  assert.equal(page.slug, 'inicio-interno')
  assert.equal(page.draftBuilderData.slug, '/home')
  assert.equal(page.draftBuilderData.schemaVersion, 1)
  assert.deepEqual(page.draftBuilderData.blocks, {})
})
test('W2 reserved new routes return 404 before a site lookup', async () => {
  const app = websiteApp(memoryPrisma())
  for (const path of ['/website/sites/new', '/website/sites/new/state']) assert.equal((await request(app, path)).status, 404)
})
