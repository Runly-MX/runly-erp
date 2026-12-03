import { createCatalogWriteService } from './catalog-write-service.js'
import { createCatalogProductService } from './catalog-product-service.js'
import { getActorId } from '../pos/service-helpers.js'
// apps/api/src/routes/catalog/products-routes.js
import { Hono } from 'hono'
import { createProductSchema, updateProductSchema } from './validators.js'
import { id } from './commerce-contracts.js'
import { parse, fail } from '../pos/pos-contracts.js'
import { IMAGE_VARIANTS } from '../../lib/image-variants.js'
import {
  publishActivityFromContext,
  getActivityContext,
} from '../../services/activity-publisher.js'

export function createProductsRouter({ productSvc, prisma, requirePermission }) {
  const app = new Hono()
  const writes = createCatalogWriteService({prisma})
  const context = (c) => ({companyId:c.get('companyId'),actorId:getActorId(c)})

  async function imageUrls(c, single) {
    try {
      const body = single ? { fileIds: [c.req.param('id')], variant: c.req.query('variant') } : await c.req.json()
      if (!Array.isArray(body.fileIds) || body.fileIds.length < 1 || body.fileIds.length > 50) fail('VALIDATION_ERROR', 'Se requieren entre 1 y 50 imágenes.', 400)
      const fileIds = [...new Set(body.fileIds.map(value => parse(id, value)))]
      const variant = body.variant ?? 'full'
      if (!Object.hasOwn(IMAGE_VARIANTS, variant)) fail('VALIDATION_ERROR', 'Tamaño de imagen inválido.', 400)
      const data = await productSvc.resolveProductImageUrls({ companyId: c.get('companyId'), identity: getActorId(c), fileIds, variant })
      if (single && !data[fileIds[0]]) return c.json({ error: 'Not found' }, 404)
      return c.json({ data: single ? { signedUrl: data[fileIds[0]] } : data })
    } catch (err) {
      return c.json({ error: err?.status && err.status < 500 ? err.message : 'Internal error' }, err?.status && err.status < 500 ? err.status : 500)
    }
  }
  app.post('/catalog/products/image-urls', requirePermission('catalog.products.read'), c => imageUrls(c, false))
  app.get('/catalog/products/image-urls/:id', requirePermission('catalog.products.read'), c => imageUrls(c, true))

  app.get('/catalog/products', requirePermission('catalog.products.read'), async (c) => {
    try {
      const companyId = c.get('companyId')
      const { categoryId, type, published, stockStatus, search, page, pageSize, limit, offset, outletId, posAvailable } = c.req.query()
      if(outletId)parse(id,outletId)
      if(posAvailable!==undefined && !['true','false'].includes(posAvailable))fail('VALIDATION_ERROR','Disponibilidad inválida.',400)
      // RunlyTable (packages/ui) always sends page/pageSize; limit/offset are
      // kept as a fallback for direct API callers.
      const safePageSize = Math.min(Math.max(Number.parseInt(pageSize ?? limit, 10) || 50, 1), 500)
      const safeOffset = page !== undefined
        ? (Math.max(Number.parseInt(page, 10) || 1, 1) - 1) * safePageSize
        : (offset ? Number(offset) : 0)
      const result = await productSvc.listProducts({
        companyId,
        outletId: outletId || undefined,
        posAvailable: posAvailable === undefined ? undefined : posAvailable === 'true',
        categoryId:  categoryId || c.req.query('category_id') || undefined,
        type:        type        || undefined,
        published:   published   !== undefined ? published === 'true' : undefined,
        stockStatus: stockStatus || undefined,
        search:      search      || undefined,
        limit:       safePageSize,
        offset:      safeOffset,
      })
      return c.json({
        data: result.data,
        pagination: {
          page: Math.floor(safeOffset / safePageSize) + 1,
          pageSize: safePageSize,
          total: result.total,
        },
      })
    } catch (err) {
      if (err?.status && err.status < 500) return c.json({ error: err.message, code:err.code }, err.status)
      console.error('[GET /catalog/products]', err?.message)
      return c.json({ error: 'Internal error' }, 500)
    }
  })

  app.get('/catalog/products/stats', requirePermission('catalog.products.read'), async (c) => {
    try {
      const companyId = c.get('companyId')
      const stats = await productSvc.getProductStats({ companyId })
      return c.json({ data: stats })
    } catch (err) {
      if (err?.status && err.status < 500) return c.json({ error: err.message, code:err.code }, err.status)
      console.error('[GET /catalog/products/stats]', err?.message)
      return c.json({ error: 'Internal error' }, 500)
    }
  })

  app.get('/catalog/products/:id', requirePermission('catalog.products.read'), async (c) => {
    try {
      const companyId = c.get('companyId')
      const row = await productSvc.getFullProductById({ companyId, id: c.req.param('id') })
      if (!row) return c.json({ error: 'Not found' }, 404)
      return c.json({ data: row })
    } catch (err) {
      if (err?.status && err.status < 500) return c.json({ error: err.message, code:err.code }, err.status)
      console.error('[GET /catalog/products/:id]', err?.message)
      return c.json({ error: 'Internal error' }, 500)
    }
  })

  app.post('/catalog/products', requirePermission('catalog.products.create'), async (c) => {
    try {
      const companyId = c.get('companyId')
      const parsed = createProductSchema.safeParse(await c.req.json())
      if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message }, 400)
      const row = await writes.create(context(c),'catalog.product.create',parsed.data,c.req.header('Idempotency-Key'),(tx)=>createCatalogProductService({prisma:tx}).createProduct({companyId,data:parsed.data}))
      const { actorName } = getActivityContext(c)
      await publishActivityFromContext(prisma, c, {
        type: 'catalog.product.create',
        severity: 'success',
        entityType: 'CatalogProduct',
        entityId: row.id,
        summary: `${actorName} creó el producto "${row.name}"`,
        link: `/m/runly.catalog/${row.id}`,
      })
      return c.json({ data: row }, 201)
    } catch (err) {
      if (err?.status && err.status < 500) return c.json({ error: err.message, code:err.code }, err.status)
      if (err?.code === '23505' || err?.meta?.code === '23505') return c.json({ error: 'El slug ya existe' }, 409)
      console.error('[POST /catalog/products]', err?.message)
      return c.json({ error: 'Internal error' }, 500)
    }
  })

  app.patch('/catalog/products/:id', requirePermission('catalog.products.update'), async (c) => {
    try {
      const companyId = c.get('companyId')
      const parsed = updateProductSchema.safeParse(await c.req.json())
      if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message }, 400)
      const {expectedVersion,...data}=parsed.data
      const row = await writes.patch(context(c),{productId:c.req.param('id'),data,expectedVersion},(tx)=>createCatalogProductService({prisma:tx}).updateProduct({companyId,id:c.req.param('id'),data}))
      if (!row) return c.json({ error: 'Not found' }, 404)
      const { actorName } = getActivityContext(c)
      await publishActivityFromContext(prisma, c, {
        type: 'catalog.product.update',
        severity: 'info',
        entityType: 'CatalogProduct',
        entityId: row.id,
        summary: `${actorName} actualizó el producto "${row.name}"`,
        link: `/m/runly.catalog/${row.id}`,
      })
      return c.json({ data: row })
    } catch (err) {
      if (err?.status && err.status < 500) return c.json({ error: err.message, code:err.code }, err.status)
      if (err?.code === '23505' || err?.meta?.code === '23505') return c.json({ error: 'El slug ya existe' }, 409)
      console.error('[PATCH /catalog/products/:id]', err?.message)
      return c.json({ error: 'Internal error' }, 500)
    }
  })

  app.post('/catalog/products/:id/publish', requirePermission('catalog.products.update'), async (c) => {
    try {
      const companyId = c.get('companyId')
      const row = await productSvc.publishProduct({ companyId, id: c.req.param('id'), published: true })
      if (!row) return c.json({ error: 'Not found' }, 404)
      const { actorName } = getActivityContext(c)
      await publishActivityFromContext(prisma, c, {
        type: 'catalog.product.publish',
        severity: 'success',
        entityType: 'CatalogProduct',
        entityId: row.id,
        summary: `${actorName} publicó el producto "${row.name}"`,
        link: `/m/runly.catalog/${row.id}`,
      })
      return c.json({ data: row })
    } catch (err) {
      if (err?.status && err.status < 500) return c.json({ error: err.message, code:err.code }, err.status)
      console.error('[POST /catalog/products/:id/publish]', err?.message)
      return c.json({ error: 'Internal error' }, 500)
    }
  })

  app.post('/catalog/products/:id/unpublish', requirePermission('catalog.products.update'), async (c) => {
    try {
      const companyId = c.get('companyId')
      const row = await productSvc.publishProduct({ companyId, id: c.req.param('id'), published: false })
      if (!row) return c.json({ error: 'Not found' }, 404)
      const { actorName } = getActivityContext(c)
      await publishActivityFromContext(prisma, c, {
        type: 'catalog.product.unpublish',
        severity: 'warning',
        entityType: 'CatalogProduct',
        entityId: row.id,
        summary: `${actorName} despublicó el producto "${row.name}"`,
        link: `/m/runly.catalog/${row.id}`,
      })
      return c.json({ data: row })
    } catch (err) {
      if (err?.status && err.status < 500) return c.json({ error: err.message, code:err.code }, err.status)
      console.error('[POST /catalog/products/:id/unpublish]', err?.message)
      return c.json({ error: 'Internal error' }, 500)
    }
  })

  app.delete('/catalog/products/:id', requirePermission('catalog.products.delete'), async (c) => {
    try {
      const companyId = c.get('companyId')
      const existing = await productSvc.getProductById({ companyId, id: c.req.param('id') })
      await productSvc.deleteProduct({ companyId, id: c.req.param('id') })
      const { actorName } = getActivityContext(c)
      await publishActivityFromContext(prisma, c, {
        type: 'catalog.product.delete',
        severity: 'warning',
        entityType: 'CatalogProduct',
        entityId: c.req.param('id'),
        summary: `${actorName} eliminó el producto "${existing?.name ?? c.req.param('id')}"`,
      })
      return c.json({ ok: true })
    } catch (err) {
      if (err?.status && err.status < 500) return c.json({ error: err.message, code:err.code }, err.status)
      console.error('[DELETE /catalog/products/:id]', err?.message)
      return c.json({ error: 'Internal error' }, 500)
    }
  })

  return app
}
