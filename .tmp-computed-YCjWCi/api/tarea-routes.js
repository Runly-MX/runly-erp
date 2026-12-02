import { Hono } from 'hono'
import { z } from 'zod'
import { createTareaSchema, updateTareaSchema } from '../validators/index.js'
import { createTareaService } from './tarea-service.js'
import { ProyectosDemoServiceError } from './service-helpers.js'

const enabledSchema = z.object({ enabled: z.boolean() })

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

export function createTareaRouter({ prisma, requirePermission, moduleContext }) {
  const app = new Hono()
  const service = createTareaService({ prisma })
  const moduleKey = moduleContext?.moduleKey ?? 'custom.proyectos_demo'

  app.get('/proyectos_demo/tareas', requirePermission('proyectos_demo.tarea.read'), async (c) => {
    try {
      const companyId = getCompanyIdFromContext(c)
    const proyecto = c.req.query('proyecto')
      const result = await service.listTareas({ companyId, page: c.req.query('page'), pageSize: c.req.query('pageSize'), search: c.req.query('search'), sortBy: c.req.query('sortBy') ?? null, sortDir: c.req.query('sortDir') ?? 'asc', proyecto: proyecto })
      return c.json(result)
    } catch (err) {
      return handleRouteError(c, err, { fallbackError: 'No se pudieron listar los registros.', route: '/proyectos_demo/tareas', moduleKey, operation: 'listTareas' })
    }
  })

  app.get('/proyectos_demo/tareas/:id', requirePermission('proyectos_demo.tarea.read'), async (c) => {
    try {
      const companyId = getCompanyIdFromContext(c)
      const row = await service.getTareaById({ companyId, id: c.req.param('id') })
      return c.json({ data: row })
    } catch (err) {
      return handleRouteError(c, err, { fallbackError: 'No se pudo obtener el registro.', route: '/proyectos_demo/tareas/:id', moduleKey, operation: 'getTareaById' })
    }
  })

  app.post('/proyectos_demo/tareas', requirePermission('proyectos_demo.tarea.create'), async (c) => {
    try {
      const companyId = getCompanyIdFromContext(c)
      const actorId = getActorIdFromContext(c)
      const body = await c.req.json()
      const parsed = createTareaSchema.safeParse(body)
      if (!parsed.success) return c.json({ error: getValidationErrorMessage(parsed.error) }, 400)
      const created = await service.createTarea({ companyId, data: parsed.data, actorId })
      return c.json({ data: created }, 201)
    } catch (err) {
      return handleRouteError(c, err, { fallbackError: 'No se pudo crear el registro.', route: '/proyectos_demo/tareas', moduleKey, operation: 'createTarea' })
    }
  })

  app.patch('/proyectos_demo/tareas/:id', requirePermission('proyectos_demo.tarea.update'), async (c) => {
    try {
      const companyId = getCompanyIdFromContext(c)
      const actorId = getActorIdFromContext(c)
      const body = await c.req.json()
      const parsed = updateTareaSchema.safeParse(body)
      if (!parsed.success) return c.json({ error: getValidationErrorMessage(parsed.error) }, 400)
      const updated = await service.updateTarea({ companyId, id: c.req.param('id'), data: parsed.data, actorId })
      return c.json({ data: updated })
    } catch (err) {
      return handleRouteError(c, err, { fallbackError: 'No se pudo actualizar el registro.', route: '/proyectos_demo/tareas/:id', moduleKey, operation: 'updateTarea' })
    }
  })

  app.patch('/proyectos_demo/tareas/:id/enabled', requirePermission('proyectos_demo.tarea.delete'), async (c) => {
    try {
      const companyId = getCompanyIdFromContext(c)
      const actorId = getActorIdFromContext(c)
      const body = await c.req.json()
      const parsed = enabledSchema.safeParse(body)
      if (!parsed.success) return c.json({ error: getValidationErrorMessage(parsed.error) }, 400)
      const updated = await service.setTareaEnabled({ companyId, id: c.req.param('id'), enabled: parsed.data.enabled, actorId })
      return c.json({ data: updated })
    } catch (err) {
      return handleRouteError(c, err, { fallbackError: 'No se pudo actualizar el estado del registro.', route: '/proyectos_demo/tareas/:id/enabled', moduleKey, operation: 'setTareaEnabled' })
    }
  })

  return app
}
