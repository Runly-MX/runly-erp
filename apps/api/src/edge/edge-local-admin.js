// F03-D checkpoint 1: local administration of a PERMANENT Edge (no central instance exists). Operators and supervisors
// (profile + membership + POS role), terminals, products with price and tax, and stock by ledger adjustment through the
// catalog's own idempotent command (MANUAL_ADJUSTMENT), never by writing balances. Every route is gated by the authority
// matrix: a hybrid Edge receives all of this from its central instance and is refused here. F05-B adds receipt designs.
import { Hono } from 'hono'
import { edgeMay } from '@runly/local-identity'
import { createCatalogCommerceStock } from '../routes/catalog/catalog-commerce-stock.js'
import { EDGE_ROLES } from './edge-bootstrap.js'
import { createPosReceiptTemplateService } from '../routes/pos/pos-receipt-template-service.js'

const UUID = /^[0-9a-f-]{36}$/i
const bad = (c, error, code = 'VALIDATION_ERROR', status = 400) => c.json({ error, code }, status)

export function createEdgeLocalAdminRouter({ prisma, admin, scope, topology, delegation, audit }) {
  const app = new Hono()
  const stock = createCatalogCommerceStock({ prisma })
  const uuid = async () => (await prisma.$queryRaw`SELECT uuidv7()::text AS id`)[0].id
  const may = (...needs) => async (c, next) => {
    for (const [resource, op] of needs) {
      const m = edgeMay({ topology, resource, op, delegation: delegation() })
      if (!m.ok) return c.json({ error: 'Este Edge no administra esto localmente.', code: m.code, resource, op }, 409)
    }
    return next()
  }
  const body = (c) => c.req.json().catch(() => ({}))
  const templates = createPosReceiptTemplateService({ prisma })

  app.get('/edge/admin/operators', admin, may(['identity', 'read']), async (c) => {
    const rows = await prisma.membership.findMany({ where: { companyId: scope.companyId }, include: { user: { select: { id: true, displayName: true, email: true } }, role: { select: { key: true, name: true } } } })
    return c.json({ data: rows.map((m) => ({ id: m.user.id, name: m.user.displayName, email: m.user.email, role: m.role?.key ?? null, roleName: m.role?.name ?? null })) })
  })
  app.post('/edge/admin/operators', admin, may(['identity', 'configure']), async (c) => {
    const b = await body(c)
    const name = String(b.name ?? '').trim(), kind = EDGE_ROLES[b.role] ? b.role : null
    if (name.length < 2 || name.length > 120) return bad(c, 'Nombre inválido.')
    if (!kind) return bad(c, 'Rol inválido (cashier, supervisor o admin).')
    const role = await prisma.role.findFirst({ where: { companyId: scope.companyId, key: EDGE_ROLES[kind].key } })
    if (!role) return bad(c, 'El rol no existe en esta empresa.', 'ROLE_NOT_FOUND', 409)
    // Local operators sign in at the terminal with the PIN set there; the email is only a contact label.
    const id = await uuid()
    const email = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(b.email ?? '')) ? String(b.email).toLowerCase() : `${id}@edge.local`
    await prisma.$transaction(async (tx) => {
      await tx.userProfile.create({ data: { id, authUserId: await uuid(), email, displayName: name } })
      await tx.membership.create({ data: { companyId: scope.companyId, userId: id, roleId: role.id } })
    })
    await audit('edge.operator.created', c.get('actorId'), { operatorId: id, role: kind })
    return c.json({ data: { id, name, role: role.key } }, 201)
  })

  app.post('/edge/admin/terminals', admin, may(['identity', 'configure']), async (c) => {
    const name = String((await body(c)).name ?? '').trim()
    if (name.length < 2 || name.length > 80) return bad(c, 'Nombre inválido.')
    const t = await prisma.posTerminal.create({ data: { id: await uuid(), companyId: scope.companyId, outletId: scope.outletId, name } })
    await audit('edge.terminal.created', c.get('actorId'), { terminalId: t.id })
    return c.json({ data: { id: t.id, name: t.name, outletId: t.outletId } }, 201)
  })

  app.get('/edge/admin/products', admin, may(['catalog', 'read']), async (c) => {
    const rows = await prisma.catalogProduct.findMany({ where: { companyId: scope.companyId }, orderBy: { name: 'asc' }, take: 500, select: { id: true, name: true, sku: true, barcode: true, price: true, enabled: true, trackStock: true, commercialTaxRate: true } })
    return c.json({ data: rows.map((p) => ({ ...p, price: String(p.price), commercialTaxRate: p.commercialTaxRate == null ? null : String(p.commercialTaxRate) })) })
  })
  app.post('/edge/admin/products', admin, may(['catalog', 'configure'], ['prices', 'configure'], ['taxes', 'configure']), async (c) => {
    const b = await body(c)
    const name = String(b.name ?? '').trim()
    if (name.length < 2 || name.length > 160) return bad(c, 'Nombre inválido.')
    if (!/^\d{1,8}(\.\d{1,4})?$/.test(String(b.price ?? ''))) return bad(c, 'Precio inválido.', 'INVALID_PRICE')
    const tax = b.taxRate === undefined || b.taxRate === null ? null : Number(b.taxRate)
    if (tax !== null && (!Number.isFinite(tax) || tax < 0 || tax > 100)) return bad(c, 'Tasa de impuesto inválida.')
    const settings = await prisma.posSettings.findUnique({ where: { companyId: scope.companyId } })
    const id = await uuid()
    const p = await prisma.$transaction(async (tx) => {
      const row = await tx.catalogProduct.create({ data: { id, companyId: scope.companyId, name, slug: `p-${id}`, sku: b.sku ? String(b.sku).slice(0, 64) : null, barcode: b.barcode ? String(b.barcode).slice(0, 64) : null,
        price: String(b.price), currency: settings?.currency ?? 'MXN', productType: 'SIMPLE', trackStock: b.trackStock !== false, stock: 0,
        ...(tax !== null ? { commercialTaxRate: tax, commercialTaxIncluded: b.taxIncluded !== false } : {}) } })
      // The ledger starts at zero at this outlet; stock only enters by adjustment.
      await tx.catalogStockBalance.create({ data: { companyId: scope.companyId, productId: id, outletId: scope.outletId, scope: 'OUTLET', quantity: 0 } })
      return row
    })
    await audit('edge.product.created', c.get('actorId'), { productId: id, price: String(p.price), taxRate: tax })
    return c.json({ data: { id, name: p.name, price: String(p.price), taxRate: tax } }, 201)
  })
  app.post('/edge/admin/products/:id/stock', admin, may(['inventory', 'configure']), async (c) => {
    const b = await body(c), productId = c.req.param('id')
    const delta = Number(b.quantityDelta)
    if (!UUID.test(productId)) return bad(c, 'Producto inválido.')
    if (!Number.isSafeInteger(delta) || delta === 0) return bad(c, 'Cantidad entera distinta de cero requerida.')
    if (String(b.reason ?? '').trim().length < 3) return bad(c, 'Motivo requerido.')
    if (!/^[\x21-\x7e]{16,128}$/.test(String(b.requestId ?? ''))) return bad(c, 'Falta una clave de solicitud válida.', 'IDEMPOTENCY_REQUIRED', 428)
    try {
      const r = await stock.write({ companyId: scope.companyId, actorId: c.get('actorId') }, productId, { outletId: scope.outletId, variantId: null, quantityDelta: delta, reason: String(b.reason).trim().slice(0, 200), note: b.note ? String(b.note).slice(0, 500) : null }, String(b.requestId))
      const balance = (r.balances ?? []).find((x) => x.outletId === scope.outletId)
      await audit('edge.stock.adjusted', c.get('actorId'), { productId, delta })
      return c.json({ data: { productId, quantity: balance ? Number(balance.quantity) : null } })
    } catch (err) {
      if (err?.code && err.status && err.status < 500) return c.json({ error: err.message, code: err.code }, err.status)
      throw err
    }
  })

  // F05-B: receipt designs of a PERMANENT Edge (documentConfig/configure). Same service, validator and immutable versions as
  // the central instance; the terminals receive them through the Edge's receipt-profile sync. A hybrid Edge only reads
  // what its central instance published (the delegation never names documentConfig/configure).
  const T = '/edge/admin/receipt-templates'
  const tpl = (fn, event) => async (c) => {
    const x = { companyId: scope.companyId, actorId: c.get('actorId') ?? null }
    try {
      const data = await fn(c, x)
      if (event) await audit(event, x.actorId, { templateId: data?.id ?? c.req.param('id') ?? null, version: data?.published?.version ?? null, documentType: data?.documentType ?? null })
      return c.json({ data: JSON.parse(JSON.stringify(data)) })
    } catch (err) {
      if (err?.code && err.status && err.status < 500) return c.json({ error: err.message, code: err.code }, err.status)
      throw err
    }
  }
  const id = (c) => c.req.param('id')
  app.get(T, admin, may(['documentConfig', 'read']), tpl((c, x) => templates.list(x)))
  app.get(`${T}/:id`, admin, may(['documentConfig', 'read']), tpl((c, x) => templates.get({ ...x, id: id(c) })))
  app.post(T, admin, may(['documentConfig', 'configure']), tpl(async (c, x) => templates.create({ ...x, input: await body(c) }), 'edge.receipt-template.created'))
  app.put(`${T}/:id`, admin, may(['documentConfig', 'configure']), tpl(async (c, x) => templates.update({ ...x, id: id(c), input: await body(c) })))
  app.post(`${T}/:id/publish`, admin, may(['documentConfig', 'configure']), tpl(async (c, x) => templates.publish({ ...x, id: id(c), draftRevision: (await body(c)).draftRevision }), 'edge.receipt-template.published'))
  app.post(`${T}/:id/archive`, admin, may(['documentConfig', 'configure']), tpl((c, x) => templates.archive({ ...x, id: id(c) }), 'edge.receipt-template.archived'))
  app.put(`${T}-assignments`, admin, may(['documentConfig', 'configure']), tpl(async (c, x) => templates.assign({ ...x, input: await body(c) }), 'edge.receipt-template.assigned'))
  return app
}
