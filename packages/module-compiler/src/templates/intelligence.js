import { createHash } from 'node:crypto';
import { moduleSlug, permKey } from './helpers.js';
import { hasFileSupport } from './layout-views.js';
import { recordAutomationsFor } from './automations.js';

export function intelligenceDefinition(config, entity) {
  const slug = moduleSlug(config.key);
  const fields = entity.fields.map(f => ({ ...Object.fromEntries(['name', 'label', 'type', 'required', 'readonly', 'resultType', 'options', 'default', 'min', 'max', 'minLength', 'maxLength', 'pattern', 'relation', 'relatedEntity', 'relatedModule', 'targetEntity', 'targetModule', 'targetExternal'].filter(k => f[k] !== undefined).map(k => [k, f[k]])), ...(['formula', 'rollup'].includes(f.type) ? { readonly: true } : {}) }));
  const definition = { moduleKey: config.key, entity: entity.name, table: `${slug}_${entity.name}`, companyScoped: entity.companyScoped !== false, softDelete: entity.softDelete !== false,
    fields, permissions: Object.fromEntries(['read', 'create', 'update', 'delete'].map(a => [a, permKey(slug, entity.name, a)])), attachments: hasFileSupport(entity),
    safeWrites: entity.companyScoped !== false && !recordAutomationsFor(config, entity.name).length && !entity.fields.some(f => f.type === 'file'), version: config.version };
  return { ...definition, installedRevision: createHash('sha256').update(JSON.stringify(definition)).digest('hex') };
}

export function generateIntelligenceRoutes(config, entity, { base, pascal, rollups }) {
  const definition = intelligenceDefinition(config, entity);
  return `
  if (intelligenceEnabled) {
    const intelligence = createEntityIntelligence({ prisma, definition: ${JSON.stringify(definition)}, createSchema: create${pascal}Schema, updateSchema: update${pascal}Schema })
    const context = c => ({ companyId: getCompanyIdFromContext(c), actorId: getActorIdFromContext(c), can: key => Boolean(c.get('tenantContext')?.isAdmin || c.get('tenantContext')?.permissionSet?.has(key)), hidden: ${rollups ? 'hiddenRollups(c)' : '[]'} })
    const guarded = handler => async c => { try { return c.json({ data: await handler(c) }) } catch (err) { return c.json({ error: err.status ? err.message : 'No se pudo completar la operación de entidad.', code: err.code ?? 'ENTITY_OPERATION_FAILED' }, Number.isInteger(err.status) ? err.status : err.name === 'ZodError' ? 422 : 500) } }
    app.get('${base}/intelligence/schema', requirePermission('${definition.permissions.read}'), guarded(async c => ({ ...await intelligence.describe(context(c)), installedRevision: '${definition.installedRevision}', createSchema: z.toJSONSchema(create${pascal}Schema, { io: 'input' }), updateSchema: z.toJSONSchema(update${pascal}Schema, { io: 'input' }) })))
    app.post('${base}/intelligence/query', requirePermission('${definition.permissions.read}'), guarded(async c => intelligence.query({ ...context(c), input: await c.req.json() })))
    app.post('${base}/intelligence/validate', requirePermission('${definition.permissions.read}'), guarded(async c => { const body = await c.req.json(); return intelligence.validate({ ...context(c), action: body.action, values: body.values }) }))
    app.post('${base}/intelligence/operate', requirePermission('${definition.permissions.read}'), guarded(async c => {
      const body = await c.req.json()
      return intelligence.operate({ ...context(c), operationId: body.operationId, action: body.action, rows: body.rows, schemaRevision: body.schemaRevision,
        invoke: async (tx, action, id, values) => {
          // Recreate the actual generated router with the shared transaction.
          // Existing permissions, validators, conditions and relation guards run.
          const inner = create${pascal}Router({ prisma: tx, requirePermission, moduleContext, intelligenceEnabled: false })
          const wrapper = new Hono()
          wrapper.use('*', async (nested, next) => { for (const [key, value] of Object.entries(c.var)) nested.set(key, value); await next() })
          wrapper.route('/', inner)
          const path = action === 'create' ? '${base}' : action === 'archive' ? '${base}/' + id + '/enabled' : action === 'attach' ? '${base}/' + id + '/files/link' : '${base}/' + id
          const response = await wrapper.request(path, { method: ['create', 'attach'].includes(action) ? 'POST' : 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action === 'archive' ? { enabled: false } : values) })
          const result = await response.json()
          // Native enabled routes return ok instead of the disabled record.
          if (action === 'archive' && response.ok && !result.data) result.data = { id }
          if (action === 'attach' && response.ok) result.data = { id }
          return { status: response.status, body: result }
        } })
    }))
  }
`;
}
