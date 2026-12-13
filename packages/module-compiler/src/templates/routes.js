import { toPascal, moduleSlug, permKey } from './helpers.js'
import { hasFileSupport } from './layout-views.js'
import { hasConditionalRequired } from './visibility.js'
import { externalRelations } from './relations.js'
import { isSameModuleRelation } from '../relations.js'
import { recordAutomationsFor } from './automations.js'
import { restrictedFields } from '../computed.js'
import { hasActions } from './actions-module.js'
import { generateIntelligenceRoutes } from './intelligence.js'

export function generateRoutes(config, entity) {
  const slug = moduleSlug(config.key)
  const pascal = toPascal(entity.name)
  const errorClass = toPascal(slug) + 'ServiceError'
  const base = `/${slug}/${entity.name}s`
  const softDelete = entity.softDelete !== false
  const companyScoped = entity.companyScoped !== false
  const withFiles = hasFileSupport(entity)
  const withVisibility = hasConditionalRequired(entity)
  const withExternal = externalRelations(entity).length > 0
  // Builder automations triggered by this entity (templates/automations.js).
  const automations = recordAutomationsFor(config, entity.name)
  const onCreate = automations.some((a) => a.trigger.on !== 'update')
  const onUpdate = automations.some((a) => a.trigger.on !== 'create')
  const withActions = hasActions(entity)
  const externalAssert = withExternal ? '      await assertExternalTargets(c, moduleContext, parsed.data)\n' : ''
  const missingCheck = (values) => withVisibility
    ? `      const missing = findMissingConditionalRequired(${values})\n      if (missing) return c.json({ error: \`El campo \${missing.label} es requerido.\` }, 400)\n`
    : ''

  // List filters: select values and same-module relation ids (?cliente=<uuid>).
  const selectFields = entity.fields.filter((f) => f.type === 'select' || isSameModuleRelation(f))
  const filterQueryParams = selectFields.map((f) => '    const ' + f.name + ' = c.req.query(\'' + f.name + '\')').join('\n')
  const filterServiceParams = selectFields.map((f) => ' ' + f.name + ': ' + f.name + ',').join('')

  // A rollup (or a formula reading one) shows data of another entity: hidden and not sortable without that entity's read permission.
  const restricted = restrictedFields(entity)
  const rollups = [...restricted.keys()]
  const rollupMap = Object.fromEntries([...restricted].map(([name, keys]) => [name, [...keys].map((key) => permKey(slug, key, 'read'))]))
  const rollupHelpers = rollups.length ? `
const ROLLUP_READ = ${JSON.stringify(rollupMap)}

function hiddenRollups(c) {
  const tenant = c.get('tenantContext')
  if (tenant?.isAdmin) return []
  return Object.keys(ROLLUP_READ).filter((field) => !ROLLUP_READ[field].every((key) => tenant?.permissionSet?.has(key)))
}

function maskRollups(c, rows) {
  const hidden = hiddenRollups(c)
  for (const row of rows) if (row) for (const field of hidden) row[field] = null
}
` : ''
  const maskRows = (expr) => rollups.length ? `      maskRollups(c, ${expr})\n` : ''

  const listParams = ['page: c.req.query(\'page\')', 'pageSize: c.req.query(\'pageSize\')', 'search: c.req.query(\'search\')']
  listParams.push(rollups.length ? "sortBy: hiddenRollups(c).includes(c.req.query('sortBy')) ? null : (c.req.query('sortBy') ?? null)" : "sortBy: c.req.query('sortBy') ?? null", "sortDir: c.req.query('sortDir') ?? 'asc'")
  if (filterServiceParams) listParams.push(filterServiceParams.trim().replace(/,$/, ''))

  return `import { Hono } from 'hono'
import { createEntityIntelligence } from '@runly/module-engine'
import { z } from 'zod'
import { create${pascal}Schema, update${pascal}Schema } from '../validators/index.js'
import { create${pascal}Service } from './${entity.name}-service.js'
import { ${errorClass} } from './service-helpers.js'
${withFiles ? `import { create${pascal}FileRouter, link${pascal}FileFields } from './${entity.name}-file-routes.js'
` : ''}${withVisibility ? `import { findMissingConditionalRequired } from './${entity.name}-visibility.js'
` : ''}${withExternal ? `import { assertExternalTargets, withExternalLabels } from './${entity.name}-relations.js'
` : ''}${automations.length ? `import { runRecordAutomations } from './automations.js'
` : ''}${withActions ? `import { create${pascal}Actions } from './${entity.name}-actions.js'
import { ActionError } from '@runly/module-engine'
` : ''}
const enabledSchema = z.object({ enabled: z.boolean() })
${rollupHelpers}
function getValidationErrorMessage(error) {
  const issue = error?.issues?.[0]
  if (!issue) return 'Datos invalidos.'
  const path = Array.isArray(issue.path) && issue.path.length > 0 ? issue.path.join('.') : null
  return path ? \`Datos invalidos en \${path}: \${issue.message}\` : \`Datos invalidos: \${issue.message}\`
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
  if (err instanceof ${errorClass}) return c.json({ error: err.message }, err.status)
  if (process.env.NODE_ENV !== 'production') {
    console.error('[${config.key}] route error', { route, moduleKey, operation, error: { name: err?.name, message: err?.message, stack: err?.stack } })
  }
  return c.json({ error: fallbackError }, 500)
}

export function create${pascal}Router({ prisma, requirePermission, moduleContext, intelligenceEnabled = true }) {
  const app = new Hono()
  const service = create${pascal}Service({ prisma })
${withActions ? `  const actions = create${pascal}Actions({ prisma, moduleContext })
` : ''}  const moduleKey = moduleContext?.moduleKey ?? '${config.key}'
${generateIntelligenceRoutes(config, entity, { base, pascal, rollups: rollups.length > 0 })}
${withFiles ? `  app.route('', create${pascal}FileRouter({ prisma, requirePermission, moduleContext, getRecord: (companyId, id) => service.get${pascal}ById({ companyId, id }) }))
` : ''}
  app.get('${base}', requirePermission('${permKey(slug, entity.name, 'read')}'), async (c) => {
    try {
      const companyId = getCompanyIdFromContext(c)
${filterQueryParams ? filterQueryParams + '\n' : ''}      const result = await service.list${pascal}s({ companyId, ${listParams.join(', ')} })
${withExternal ? `      await withExternalLabels(c, moduleContext, result.data)
` : ''}${maskRows('result.data')}      return c.json(result)
    } catch (err) {
      return handleRouteError(c, err, { fallbackError: 'No se pudieron listar los registros.', route: '${base}', moduleKey, operation: 'list${pascal}s' })
    }
  })

${withActions ? `  // Declarative actions: what the caller may run, and the executor (permissions re-checked on the server).
  app.get('${base}/actions', requirePermission('${permKey(slug, entity.name, 'read')}'), (c) => c.json({ data: actions.describe({ tenant: c.get('tenantContext') }) }))

  app.post('${base}/actions/:key', requirePermission('${permKey(slug, entity.name, 'read')}'), async (c) => {
    try {
      const body = await c.req.json().catch(() => ({}))
      const profile = c.get('userContext')?.profile ?? {}
      const data = await actions.run({
        c, tenant: c.get('tenantContext'), companyId: getCompanyIdFromContext(c), key: c.req.param('key'),
        user: { id: profile.id ?? null, name: profile.displayName ?? profile.email ?? null },
        ids: body?.ids ?? [], params: body?.params ?? {}, idempotencyKey: body?.idempotencyKey ?? c.req.header('Idempotency-Key') ?? null,
      })
      if (data.total > 0 && data.succeeded === 0) return c.json({ error: data.message, data }, 422)
      return c.json({ data })
    } catch (err) {
      if (err instanceof ActionError) return c.json({ error: err.message, code: err.code, ...(err.details ? { details: err.details } : {}) }, err.status)
      return handleRouteError(c, err, { fallbackError: 'No se pudo ejecutar la acción.', route: '${base}/actions/:key', moduleKey, operation: 'runAction' })
    }
  })

` : ''}  app.get('${base}/:id', requirePermission('${permKey(slug, entity.name, 'read')}'), async (c) => {
    try {
      const companyId = getCompanyIdFromContext(c)
      const row = await service.get${pascal}ById({ companyId, id: c.req.param('id') })
${withExternal ? `      await withExternalLabels(c, moduleContext, [row])
` : ''}${maskRows('[row]')}      return c.json({ data: row })
    } catch (err) {
      return handleRouteError(c, err, { fallbackError: 'No se pudo obtener el registro.', route: '${base}/:id', moduleKey, operation: 'get${pascal}ById' })
    }
  })

  app.post('${base}', requirePermission('${permKey(slug, entity.name, 'create')}'), async (c) => {
    try {
      const companyId = getCompanyIdFromContext(c)
      const actorId = getActorIdFromContext(c)
      const body = await c.req.json()
      const parsed = create${pascal}Schema.safeParse(body)
      if (!parsed.success) return c.json({ error: getValidationErrorMessage(parsed.error) }, 400)
${missingCheck('parsed.data')}${externalAssert}      const created = await service.create${pascal}({ companyId, data: parsed.data, actorId })
${withFiles ? `      await link${pascal}FileFields(c, moduleContext, created)
` : ''}${maskRows('[created]')}${onCreate ? `      const automations = await runRecordAutomations({ c, moduleContext, entity: '${entity.name}', on: 'create', record: created })
      return c.json({ data: created, ...(automations.length ? { automations } : {}) }, 201)` : '      return c.json({ data: created }, 201)'}
    } catch (err) {
      return handleRouteError(c, err, { fallbackError: 'No se pudo crear el registro.', route: '${base}', moduleKey, operation: 'create${pascal}' })
    }
  })

  app.patch('${base}/:id', requirePermission('${permKey(slug, entity.name, 'update')}'), async (c) => {
    try {
      const companyId = getCompanyIdFromContext(c)
      const actorId = getActorIdFromContext(c)
      const body = await c.req.json()
      const parsed = update${pascal}Schema.safeParse(body)
      if (!parsed.success) return c.json({ error: getValidationErrorMessage(parsed.error) }, 400)
${withVisibility ? `      const existing = await service.get${pascal}ById({ companyId, id: c.req.param('id') })
` : ''}${onUpdate ? `      const previous = ${withVisibility ? 'existing' : `await service.get${pascal}ById({ companyId, id: c.req.param('id') })`}
` : ''}${missingCheck('{ ...existing, ...parsed.data }')}${externalAssert}      const updated = await service.update${pascal}({ companyId, id: c.req.param('id'), data: parsed.data, actorId })
${withFiles ? `      await link${pascal}FileFields(c, moduleContext, updated)
` : ''}${maskRows('[updated]')}${onUpdate ? `      const automations = await runRecordAutomations({ c, moduleContext, entity: '${entity.name}', on: 'update', record: updated, previous })
      return c.json({ data: updated, ...(automations.length ? { automations } : {}) })` : '      return c.json({ data: updated })'}
    } catch (err) {
      return handleRouteError(c, err, { fallbackError: 'No se pudo actualizar el registro.', route: '${base}/:id', moduleKey, operation: 'update${pascal}' })
    }
  })
${softDelete ? `
  app.patch('${base}/:id/enabled', requirePermission('${permKey(slug, entity.name, 'delete')}'), async (c) => {
    try {
      const companyId = getCompanyIdFromContext(c)
      const actorId = getActorIdFromContext(c)
      const body = await c.req.json()
      const parsed = enabledSchema.safeParse(body)
      if (!parsed.success) return c.json({ error: getValidationErrorMessage(parsed.error) }, 400)
      const updated = await service.set${pascal}Enabled({ companyId, id: c.req.param('id'), enabled: parsed.data.enabled, actorId })
      return c.json({ data: updated })
    } catch (err) {
      return handleRouteError(c, err, { fallbackError: 'No se pudo actualizar el estado del registro.', route: '${base}/:id/enabled', moduleKey, operation: 'set${pascal}Enabled' })
    }
  })
` : ''}
  return app
}
`
}
