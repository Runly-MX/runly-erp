import { Hono } from 'hono'
import { z } from 'zod'
import { createProyectoSchema, updateProyectoSchema } from '../validators/index.js'
import { createProyectoService } from './proyecto-service.js'
import { ProyectosDemoServiceError } from './service-helpers.js'

const enabledSchema = z.object({ enabled: z.boolean() })

const ROLLUP_READ = {"horas_reales":["proyectos_demo.tarea.read"],"tareas":["proyectos_demo.tarea.read"],"mayor_tarea":["proyectos_demo.tarea.read"],"avance":["proyectos_demo.tarea.read"]}

function hiddenRollups(c) {
  const tenant = c.get('tenantContext')
  if (tenant?.isAdmin) return []
  return Object.keys(ROLLUP_READ).filter((field) => !ROLLUP_READ[field].every((key) => tenant?.permissionSet?.has(key)))
}

function maskRollups(c, rows) {
  const hidden = hiddenRollups(c)
  for (const row of rows) if (row) for (const field of hidden) row[field] = null
}

function getValidationErrorMessage(error) {
  const issue = error?.issues?.[0]
  if (!issue) return 'Datos invalidos.'
  const path = Array.isArray(issue.path) && issue.path.length > 0 ? issue.path.join('.') : null
  return path ? `Datos invalidos en ${path}: ${issue.message}` : `Datos invalidos: ${issue.message}`
}

// The request's active company (set by requirePermission). memberships[0] is
// only a fallback for hosts that predate c.get('companyId').
function getCompanyIdFromContext(c) {
  const companyId = c.get('companyId') ?? c.get('userContext')?.memberships?.[0]?.companyId
  return typeof companyId === 'string' && companyId.trim() ? companyId.trim() : null
}

function getActorIdFromContext(c) {
  const actorId = c.get('userContext')?.profile?.id
  return typeof actorId === 'string' && actorId.trim() ? actorId.trim() : null
}

function handleRouteError(c, err, { fallbackError, route, moduleKey, operation }) {
  if (err instanceof ProyectosDemoServiceError) return c.json({ error: err.message }, err.status)
  if (process.env.NODE_ENV !== 'production') {
    console.error('[custom.proyectos_demo] route error', { route, moduleKey, operation, error: { name: err?.name, message: err?.message, stack: err?.stack } })
  }
  return c.json({ error: fallbackError }, 500)
}

export function createProyectoRouter({ prisma, requirePermission, moduleContext }) {
  const app = new Hono()
  const service = createProyectoService({ prisma })
  const moduleKey = moduleContext?.moduleKey ?? 'custom.proyectos_demo'

  app.get('/proyectos_demo/proyectos', requirePermission('proyectos_demo.proyecto.read'), async (c) => {
    try {
      const companyId = getCompanyIdFromContext(c)
      const result = await service.listProyectos({ companyId, page: c.req.query('page'), pageSize: c.req.query('pageSize'), search: c.req.query('search'), sortBy: hiddenRollups(c).includes(c.req.query('sortBy')) ? null : (c.req.query('sortBy') ?? null), sortDir: c.req.query('sortDir') ?? 'asc' })
      maskRollups(c, result.data)
      return c.json(result)
    } catch (err) {
      return handleRouteError(c, err, { fallbackError: 'No se pudieron listar los registros.', route: '/proyectos_demo/proyectos', moduleKey, operation: 'listProyectos' })
    }
  })

  app.get('/proyectos_demo/proyectos/:id', requirePermission('proyectos_demo.proyecto.read'), async (c) => {
    try {
      const companyId = getCompanyIdFromContext(c)
      const row = await service.getProyectoById({ companyId, id: c.req.param('id') })
      maskRollups(c, [row])
      return c.json({ data: row })
    } catch (err) {
      return handleRouteError(c, err, { fallbackError: 'No se pudo obtener el registro.', route: '/proyectos_demo/proyectos/:id', moduleKey, operation: 'getProyectoById' })
    }
  })

  app.post('/proyectos_demo/proyectos', requirePermission('proyectos_demo.proyecto.create'), async (c) => {
    try {
      const companyId = getCompanyIdFromContext(c)
      const actorId = getActorIdFromContext(c)
      const body = await c.req.json()
      const parsed = createProyectoSchema.safeParse(body)
      if (!parsed.success) return c.json({ error: getValidationErrorMessage(parsed.error) }, 400)
      const created = await service.createProyecto({ companyId, data: parsed.data, actorId })
      maskRollups(c, [created])
      return c.json({ data: created }, 201)
    } catch (err) {
      return handleRouteError(c, err, { fallbackError: 'No se pudo crear el registro.', route: '/proyectos_demo/proyectos', moduleKey, operation: 'createProyecto' })
    }
  })

  app.patch('/proyectos_demo/proyectos/:id', requirePermission('proyectos_demo.proyecto.update'), async (c) => {
    try {
      const companyId = getCompanyIdFromContext(c)
      const actorId = getActorIdFromContext(c)
      const body = await c.req.json()
      const parsed = updateProyectoSchema.safeParse(body)
      if (!parsed.success) return c.json({ error: getValidationErrorMessage(parsed.error) }, 400)
      const updated = await service.updateProyecto({ companyId, id: c.req.param('id'), data: parsed.data, actorId })
      maskRollups(c, [updated])
      return c.json({ data: updated })
    } catch (err) {
      return handleRouteError(c, err, { fallbackError: 'No se pudo actualizar el registro.', route: '/proyectos_demo/proyectos/:id', moduleKey, operation: 'updateProyecto' })
    }
  })

  app.patch('/proyectos_demo/proyectos/:id/enabled', requirePermission('proyectos_demo.proyecto.delete'), async (c) => {
    try {
      const companyId = getCompanyIdFromContext(c)
      const actorId = getActorIdFromContext(c)
      const body = await c.req.json()
      const parsed = enabledSchema.safeParse(body)
      if (!parsed.success) return c.json({ error: getValidationErrorMessage(parsed.error) }, 400)
      const updated = await service.setProyectoEnabled({ companyId, id: c.req.param('id'), enabled: parsed.data.enabled, actorId })
      return c.json({ data: updated })
    } catch (err) {
      return handleRouteError(c, err, { fallbackError: 'No se pudo actualizar el estado del registro.', route: '/proyectos_demo/proyectos/:id/enabled', moduleKey, operation: 'setProyectoEnabled' })
    }
  })

  return app
}
