// Saved designs of a site ("Mis diseños" in the Atlas editor): /website/sites/:siteId/compositions*.
import { Hono } from 'hono'
import { websiteAccessFromRequest, websiteErrorHandler } from '../../services/website-authorization-service.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const invalid = c => c.json({ error: 'Datos inválidos.', code: 'validation_failed' }, 422)
const revisionOk = value => value === undefined || (Number.isSafeInteger(value) && value > 0)

export function createWebsiteCompositionsRouter({ compositions, requirePermission }) {
  const app = new Hono()
  app.onError(websiteErrorHandler)
  const args = (c, extra = {}) => ({ access: websiteAccessFromRequest(c), companyId: c.get('companyId'), actorId: c.get('userId') ?? null, siteId: c.req.param('siteId'), ...extra })
  const ids = async (c, next) => {
    const { siteId, id } = c.req.param()
    if (!UUID.test(siteId) || (id !== undefined && !UUID.test(id))) return c.json({ error: 'Recurso no encontrado.', code: 'resource_not_found' }, 404)
    return next()
  }
  const body = async (c, allowed) => {
    const value = await c.req.json().catch(() => null)
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key)) || !revisionOk(value.expectedRevision)) return null
    return value
  }
  const base = '/sites/:siteId/compositions'
  const read = requirePermission('website.pages.read'), write = requirePermission('website.pages.update')

  app.get(base, read, ids, async c => c.json({ data: await compositions.list(args(c)) }))
  app.get(`${base}/:id`, read, ids, async c => c.json({ data: await compositions.get(args(c, { id: c.req.param('id') })) }))
  app.post(base, write, ids, async c => {
    const value = await body(c, ['name', 'kind', 'fragment'])
    if (!value) return invalid(c)
    return c.json({ data: await compositions.save(args(c, value)) }, 201)
  })
  app.put(`${base}/:id`, write, ids, async c => {
    const value = await body(c, ['name', 'kind', 'fragment', 'expectedRevision'])
    if (!value) return invalid(c)
    return c.json({ data: await compositions.save(args(c, { ...value, id: c.req.param('id') })) })
  })
  app.patch(`${base}/:id`, write, ids, async c => {
    const value = await body(c, ['name', 'expectedRevision'])
    if (!value) return invalid(c)
    return c.json({ data: await compositions.rename(args(c, { ...value, id: c.req.param('id') })) })
  })
  app.post(`${base}/:id/duplicate`, write, ids, async c => c.json({ data: await compositions.duplicate(args(c, { id: c.req.param('id') })) }, 201))
  app.delete(`${base}/:id`, write, ids, async c => {
    const revision = c.req.query('expectedRevision')
    const expectedRevision = revision === undefined ? undefined : Number(revision)
    if (!revisionOk(expectedRevision)) return invalid(c)
    return c.json({ data: await compositions.remove(args(c, { id: c.req.param('id'), expectedRevision })) })
  })
  return app
}
