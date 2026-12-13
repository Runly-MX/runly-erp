// F05-B: Ticket Designer server verification on a disposable PostgreSQL (startRealBackend; synthetic data, no .env).
// Drafts, publication, immutable versions (database trigger), assignment precedence, rollback by pin, optimistic
// concurrency, company isolation, per-action permissions, import/export hygiene, the device view and the Edge bundle.
// Run: node apps/api/scripts/verify-receipt-templates.mjs
import { Hono } from 'hono'
import { startRealBackend } from './offline-real-backend.mjs'
import { createPosReceiptTemplateRouter, RECEIPT_DESIGN_PERMISSIONS } from '../src/routes/pos/pos-receipt-template-routes.js'
import { createPosReceiptProfileService } from '../src/routes/pos/pos-receipt-profile-service.js'
import { templateSha } from '../src/routes/pos/pos-receipt-template-service.js'

const results = []
const step = async (name, fn) => {
  try { const note = await fn(); results.push({ name, ok: true, note }); console.log(`OK   ${name}${note ? ` - ${note}` : ''}`) }
  catch (e) { results.push({ name, ok: false, note: e.message }); console.log(`FAIL ${name} - ${e.message}`) }
}
const assert = (c, m) => { if (!c) throw new Error(m) }

const be = await startRealBackend({ products: 5 })
try {
  const { db } = be
  const B = await be.addCompany('Beta', 2)
  const companyA = be.company.id
  const tA = await db.posTerminal.create({ data: { id: await be.uuid(), companyId: companyA, outletId: be.outletA, name: 'Caja A1' } })
  // Router as production mounts it, with a permission gate that reads the caller's grants from a header.
  const app = new Hono()
  app.use('*', async (c, next) => { c.set('companyId', c.req.header('x-company')); c.set('userId', be.users.admin.id); await next() })
  const requirePermission = (key) => async (c, next) => ((c.req.header('x-perms') ?? '').split(',').includes(key) ? next() : c.json({ error: 'Sin permiso', code: 'FORBIDDEN' }, 403))
  app.route('', createPosReceiptTemplateRouter({ prisma: db, requirePermission }))
  const ALL = RECEIPT_DESIGN_PERMISSIONS.join(',')
  const call = async (method, path, body, { company = companyA, perms = ALL } = {}) => {
    const r = await app.request(`/pos/commercial/receipt-templates${path}`, { method, headers: { 'content-type': 'application/json', 'x-company': company, 'x-perms': perms }, body: body ? JSON.stringify(body) : undefined })
    return { status: r.status, ...(await r.json()) }
  }
  let tpl, v1sha

  await step('S1 create from a starter: draft, valid, never published', async () => {
    const r = await call('POST', '', { design: 'moderno', documentType: 'SALE', paper: 58 })
    assert(r.status === 200 && r.data.status === 'DRAFT' && r.data.validation.ok, JSON.stringify(r))
    tpl = r.data
    return `${tpl.name} (${tpl.draftBody.blocks.length} bloques)`
  })
  await step('S2 edit draft with optimistic revision; a stale revision is refused', async () => {
    const body = { ...tpl.draftBody, blocks: [...tpl.draftBody.blocks, { id: 'msg', type: 'text', props: { text: 'Gracias por elegirnos' } }] }
    const ok = await call('PUT', `/${tpl.id}`, { draftBody: body, draftRevision: tpl.draftRevision })
    assert(ok.status === 200 && ok.data.draftRevision === tpl.draftRevision + 1, JSON.stringify(ok))
    const stale = await call('PUT', `/${tpl.id}`, { name: 'otro', draftRevision: tpl.draftRevision })
    assert(stale.status === 409 && stale.code === 'VERSION_CONFLICT', JSON.stringify(stale))
    tpl = ok.data
  })
  await step('S3 an invalid draft saves with errors but cannot be published', async () => {
    const bad = { ...tpl.draftBody, blocks: tpl.draftBody.blocks.filter((b) => b.type !== 'total') }
    const saved = await call('PUT', `/${tpl.id}`, { draftBody: bad, draftRevision: tpl.draftRevision })
    assert(saved.status === 200 && !saved.data.validation.ok, 'saved')
    const pub = await call('POST', `/${tpl.id}/publish`, { draftRevision: saved.data.draftRevision })
    assert(pub.status === 400 && pub.code === 'TEMPLATE_INVALID', JSON.stringify(pub))
    const fixed = await call('PUT', `/${tpl.id}`, { draftBody: tpl.draftBody, draftRevision: saved.data.draftRevision })
    tpl = fixed.data
  })
  await step('S4 publish V1: immutable version with the canonical hash; nothing to publish twice', async () => {
    const r = await call('POST', `/${tpl.id}/publish`, { draftRevision: tpl.draftRevision })
    assert(r.status === 200 && r.data.published.version === 1, JSON.stringify(r))
    v1sha = r.data.published.sha256
    assert(v1sha === templateSha(tpl.draftBody), 'hash')
    const again = await call('POST', `/${tpl.id}/publish`, { draftRevision: tpl.draftRevision })
    assert(again.code === 'NOTHING_TO_PUBLISH', JSON.stringify(again))
    let refused = false
    try { await db.$executeRawUnsafe(`UPDATE pos_receipt_template_version SET body='{}'::jsonb WHERE sha256='${v1sha}'`) } catch (e) { refused = String(e.message).includes('RECEIPT_TEMPLATE_VERSION_IMMUTABLE') }
    assert(refused, 'a published version must not be writable even with SQL')
    let undeletable = false
    try { await db.$executeRawUnsafe(`DELETE FROM pos_receipt_template_version WHERE sha256='${v1sha}'`) } catch (e) { undeletable = String(e.message).includes('RECEIPT_TEMPLATE_VERSION_IMMUTABLE') }
    assert(undeletable, 'delete refused')
    return `v1 ${v1sha.slice(0, 12)}`
  })
  await step('S5 assignment precedence terminal > outlet > company > layout v1, separate from printers', async () => {
    const printersBefore = await db.posTerminal.findUnique({ where: { id: tA.id } })
    const none = await createPosReceiptProfileService({ prisma: db }).forDevice({ companyId: companyA, outletId: be.outletA, terminalId: tA.id })
    assert(none.profile.templates.SALE === null, 'no assignment = layout v1')
    const company = await call('PUT', '/assignments', { documentType: 'SALE', scope: 'COMPANY', templateId: tpl.id, revision: 0 })
    assert(company.status === 200, JSON.stringify(company))
    const t2 = (await call('POST', '', { design: 'minimalista', documentType: 'SALE', paper: 80 })).data
    await call('POST', `/${t2.id}/publish`, { draftRevision: t2.draftRevision })
    await call('PUT', '/assignments', { documentType: 'SALE', scope: 'TERMINAL', scopeId: tA.id, templateId: t2.id, revision: 0 })
    const dev = await createPosReceiptProfileService({ prisma: db }).forDevice({ companyId: companyA, outletId: be.outletA, terminalId: tA.id })
    const other = await createPosReceiptProfileService({ prisma: db }).forDevice({ companyId: companyA, outletId: be.outletB, terminalId: null })
    assert(dev.profile.templates.SALE.templateId === t2.id && dev.profile.templates.SALE.scope === 'TERMINAL', 'terminal wins')
    assert(other.profile.templates.SALE.templateId === tpl.id && other.profile.templates.SALE.sha256 === v1sha, 'company default elsewhere')
    assert(dev.profile.templates.REFUND === null && dev.profile.templates.CASH_CLOSE === null, 'other types untouched')
    const printersAfter = await db.posTerminal.findUnique({ where: { id: tA.id } })
    assert(JSON.stringify(printersBefore) === JSON.stringify(printersAfter), 'terminal row unchanged')
  })
  await step('S6 publish V2 and roll back by pinning V1; archive refused while assigned', async () => {
    const t = (await call('GET', `/${tpl.id}`)).data
    const body = { ...t.draftBody, blocks: t.draftBody.blocks.map((b) => (b.type === 'total' ? { ...b, props: { size: 'N' } } : b)) }
    const saved = (await call('PUT', `/${tpl.id}`, { draftBody: body, draftRevision: t.draftRevision })).data
    const p2 = await call('POST', `/${tpl.id}/publish`, { draftRevision: saved.draftRevision })
    assert(p2.data.published.version === 2, JSON.stringify(p2))
    const versions = (await call('GET', `/${tpl.id}`)).data.versions
    assert(versions.find((v) => v.version === 1).state === 'SUPERSEDED' && versions.find((v) => v.version === 2).state === 'PUBLISHED', 'states')
    const follow = await createPosReceiptProfileService({ prisma: db }).forDevice({ companyId: companyA, outletId: be.outletB })
    assert(follow.profile.templates.SALE.version === 2, 'follows latest')
    const a = (await db.posReceiptTemplateAssignment.findFirst({ where: { companyId: companyA, scope: 'COMPANY', documentType: 'SALE' } }))
    const pin = await call('PUT', '/assignments', { documentType: 'SALE', scope: 'COMPANY', templateId: tpl.id, pinnedVersion: 1, revision: a.revision })
    assert(pin.status === 200, JSON.stringify(pin))
    const pinned = await createPosReceiptProfileService({ prisma: db }).forDevice({ companyId: companyA, outletId: be.outletB })
    assert(pinned.profile.templates.SALE.version === 1 && pinned.profile.templates.SALE.sha256 === v1sha, 'rollback to V1')
    const stale = await call('PUT', '/assignments', { documentType: 'SALE', scope: 'COMPANY', templateId: tpl.id, revision: a.revision })
    assert(stale.code === 'VERSION_CONFLICT', 'assignment concurrency')
    const arch = await call('POST', `/${tpl.id}/archive`)
    assert(arch.code === 'TEMPLATE_ASSIGNED', JSON.stringify(arch))
  })
  await step('S7 company B cannot read, edit, publish, assign, export or resolve company A templates', async () => {
    const asB = { company: B.company.id }
    for (const [m, p, b] of [['GET', `/${tpl.id}`], ['PUT', `/${tpl.id}`, { name: 'x', draftRevision: 1 }], ['POST', `/${tpl.id}/publish`, { draftRevision: 1 }], ['GET', `/${tpl.id}/export`], ['GET', `/${tpl.id}/versions/1`], ['POST', `/${tpl.id}/archive`]]) {
      const r = await call(m, p, b, asB)
      assert(r.status === 404, `${m} ${p} -> ${r.status}`)
    }
    const assign = await call('PUT', '/assignments', { documentType: 'SALE', scope: 'COMPANY', templateId: tpl.id, revision: 0 }, asB)
    assert(assign.status === 404, `assign ${assign.status}`)
    const outlet = await call('PUT', '/assignments', { documentType: 'SALE', scope: 'OUTLET', scopeId: be.outletA, templateId: null, revision: 0 }, asB)
    assert(outlet.status === 404, 'foreign outlet')
    const list = await call('GET', '', null, asB)
    assert(list.data.templates.length === 0, 'B lists nothing of A')
    const dev = await createPosReceiptProfileService({ prisma: db }).forDevice({ companyId: B.company.id, outletId: B.outlet })
    assert(dev.profile.templates.SALE === null, 'B resolves nothing of A')
  })
  await step('S8 every action needs its own permission; a cashier (none) is refused everywhere', async () => {
    const routes = [['GET', '', null, 'view'], ['POST', '', { design: 'clasico', documentType: 'SALE', paper: 58 }, 'create'], ['PUT', `/${tpl.id}`, { name: 'x', draftRevision: 1 }, 'edit'], ['POST', `/${tpl.id}/publish`, {}, 'publish'],
      ['PUT', '/assignments', {}, 'assign'], ['POST', `/${tpl.id}/archive`, null, 'archive'], ['POST', '/import', {}, 'import'], ['GET', `/${tpl.id}/export`, null, 'export']]
    for (const [m, p, b, action] of routes) {
      const cashier = await call(m, p, b, { perms: 'pos.terminal.use,pos.caja.operate,pos.admin.read' })
      assert(cashier.status === 403, `cashier ${action}`)
      const others = await call(m, p, b, { perms: RECEIPT_DESIGN_PERMISSIONS.filter((k) => k !== `pos.receiptDesign.${action}`).join(',') })
      assert(others.status === 403, `${action} granted by another permission`)
    }
    return `${routes.length} acciones`
  })
  await step('S9 export carries no ids, printers or permissions; import refuses extras and starts as draft', async () => {
    const ex = (await call('GET', `/${tpl.id}/export?version=1`)).data
    assert(JSON.stringify(Object.keys(ex).sort()) === JSON.stringify(['body', 'description', 'format', 'name']), Object.keys(ex).join(','))
    assert(!JSON.stringify(ex).includes(companyA) && !JSON.stringify(ex).includes(tA.id), 'no ids')
    const smuggled = await call('POST', '/import', { file: { ...ex, printer: { host: '192.0.2.9', port: 9100 }, permissions: ['pos.receiptDesign.publish'] } })
    assert(smuggled.code === 'IMPORT_INVALID', JSON.stringify(smuggled))
    const evil = await call('POST', '/import', { file: { ...ex, body: { ...ex.body, blocks: [...ex.body.blocks, { id: 'x', type: 'text', props: { text: '\u001b@\u001dV' } }] } } })
    assert(evil.code === 'IMPORT_INVALID', 'control chars')
    const big = await call('POST', '/import', { file: { ...ex, body: { ...ex.body, blocks: [...ex.body.blocks, ...Array.from({ length: 50 }, (_, i) => ({ id: `s${i}`, type: 'spacer' }))] } } })
    assert(big.code === 'IMPORT_INVALID', 'oversized')
    const ok = await call('POST', '/import', { file: ex, name: 'Importada' }, { company: B.company.id })
    assert(ok.status === 200 && ok.data.status === 'DRAFT' && ok.data.origin === 'IMPORT', JSON.stringify(ok))
  })
  await step('S10 reserved document types and starter variants', async () => {
    const q = await call('POST', '', { design: 'clasico', documentType: 'QUOTE', paper: 80 })
    assert(q.status === 400, 'QUOTE refused')
    for (const d of ['clasico', 'moderno', 'minimalista', 'detallado']) for (const t of ['SALE', 'REFUND', 'CASH_CLOSE']) for (const p of [58, 80]) {
      const r = await call('POST', '', { design: d, documentType: t, paper: p }, { company: B.company.id })
      assert(r.status === 200 && r.data.validation.ok, `${d}/${t}/${p}`)
    }
    return '24 variantes'
  })
} finally {
  await be.stop()
}
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} OK`)
process.exit(failed.length ? 1 : 0)
