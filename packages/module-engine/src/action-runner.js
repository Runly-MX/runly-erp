// Server-side executor of declarative business actions. Generated code (api/<entity>-actions.js)
// supplies data only: the compiled actions, the entity's metadata and factories for the generated
// entity services. Every mutation goes through those services, so formulas, rollups, unique
// constraints, check rules, relation integrity and audit run exactly as for a normal save, and
// nothing here can reach Prisma models or SQL other than the row lock and the idempotency claim.
//
// Guarantees:
//  - Authorization: the caller needs the permission of EVERY operation the action performs (plus the
//    action's own, if declared). A button never grants a permission. Re-checked per request.
//  - Scope: only the caller's company; each record is re-read under a row lock and its visibleWhen /
//    enabledWhen conditions are re-evaluated on the server before anything is written.
//  - Bulk: at most `bulk.max` (hard cap 100) distinct ids; partial mode commits each record in its own
//    transaction and reports every failure; atomic mode is all-or-nothing.
//  - Idempotency: an idempotencyKey is claimed under an advisory lock; a retry returns the stored
//    result instead of running twice.
//  - Audit: one AuditLog row per execution (who, company, action, affected ids, outcome, execution id);
//    parameter VALUES are never stored, only their keys.
import { actionContext, actionFieldTypes, evaluateCondition, renderTemplate, uuidv7, validateActionParams } from './action-runtime.js'
import { coerceResult, evaluateExpression } from './expressions.js'

export class ActionError extends Error {
  constructor(status, code, message, details = null) { super(message); this.name = 'ActionError'; this.status = status; this.code = code; this.details = details }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const HARD_BULK_LIMIT = 100
export const MAX_EMITS_PER_EXECUTION = 200
const STALE_CLAIM_MS = 5 * 60 * 1000

async function digest(text) {
  const bytes = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function canonicalRecord(value) {
  if (Array.isArray(value)) return value.map(canonicalRecord)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalRecord(value[key])]))
  return value
}

export function createActionRunner(config) {
  const { moduleKey, slug, entity, actions, events = {}, services, schemas = {}, names = {}, restricted = {}, prisma, automations = null } = config
  const byKey = new Map(actions.map((action) => [action.key, action]))
  const can = (tenant, key) => Boolean(tenant?.isAdmin || tenant?.permissionSet?.has(key))
  const typesFor = (action) => actionFieldTypes(entity.fields, action.params)
  const hiddenFor = (tenant) => Object.entries(restricted).filter(([, keys]) => !keys.every((key) => can(tenant, `${slug}.${key}.read`))).map(([name]) => name)
  // Restricted derived values never travel back in a result the caller may not read.
  const strip = (record, hidden) => (record ? Object.fromEntries(Object.entries(record).map(([key, value]) => [key, hidden.includes(key) ? null : value])) : record)
  const today = () => new Date().toLocaleDateString('en-CA')

  // What the browser needs to render and (for presentation actions) run the actions the caller may use.
  function describe({ tenant }) {
    return {
      entity: entity.key,
      fields: entity.fields.map((f) => ({ name: f.name, type: f.type, ...(f.resultType ? { resultType: f.resultType } : {}) })),
      actions: actions.filter((action) => action.requires.every((key) => can(tenant, key))).map((action) => ({
        version: action.version, key: action.key, label: action.label, description: action.description, icon: action.icon, variant: action.variant,
        placements: action.placements, kind: action.kind, visibleWhen: action.visibleWhen, enabledWhen: action.enabledWhen, disabledReason: action.disabledReason,
        params: action.params, confirm: action.confirm, success: action.success, after: action.after, bulk: action.bulk,
        steps: action.kind === 'presentation' ? action.steps : undefined,
      })),
    }
  }

  const fail = (code, message) => { throw new ActionError(422, code, message) }

  function evalSet(set, context, types) {
    const data = {}
    for (const [name, tree] of Object.entries(set ?? {})) {
      try { data[name] = evaluateExpression(tree, context, { fieldTypes: types }) } catch { fail('ACTION_EXPRESSION', `No se pudo calcular el valor de «${name}».`) }
    }
    return data
  }

  function parseData(schema, data, label) {
    if (!schema) return data
    // Fields the expression left empty are not written (an update must not blank them by accident).
    const cleaned = Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined && value !== null))
    const parsed = schema.safeParse(cleaned)
    if (parsed.success) return parsed.data
    const issue = parsed.error.issues[0]
    fail('INVALID_VALUE', `${label}: ${(issue?.path ?? []).join('.') || 'valor'} — ${issue?.message ?? 'inválido'}.`)
  }

  async function runStep({ step, action, params, record, ctx, db, svc, afterCommit, executionId, c, tenant, user, companyId }) {
    const P = names[entity.key]
    const types = ctx.types
    const context = () => actionContext({ ...ctx.base, record })
    if (step.when && evaluateCondition(step.when, context(), types) !== true) return { op: step.op, skipped: true, record }
    switch (step.op) {
      case 'update':
      case 'transition': {
        let data
        if (step.op === 'transition') {
          if (step.from?.length && !step.from.includes(record[step.field])) fail('INVALID_STATE', `El registro no está en un estado desde el que se pueda hacer este cambio.`)
          data = { [step.field]: step.to }
        } else data = evalSet(step.set, context(), types)
        const next = await svc[entity.key][`update${P}`]({ companyId, id: record.id, data: parseData(schemas[entity.key]?.update, data, 'Actualización'), actorId: user.id, inTransaction: true })
        afterCommit.push({ kind: 'write', entity: entity.key, on: 'update', record: next, previous: record })
        return { op: step.op, record: next }
      }
      case 'setEnabled':
      case 'delete': {
        const enabled = step.op === 'setEnabled' ? step.enabled : false
        const next = await svc[entity.key][`set${P}Enabled`]({ companyId, id: record.id, enabled, actorId: user.id, inTransaction: true })
        return { op: step.op, record: next ?? record }
      }
      case 'create': {
        const Q = names[step.entity]
        const data = evalSet(step.set, context(), types)
        const created = await svc[step.entity][`create${Q}`]({ companyId, data: parseData(schemas[step.entity]?.create, data, 'Creación'), actorId: user.id, inTransaction: true })
        afterCommit.push({ kind: 'write', entity: step.entity, on: 'create', record: created, previous: null })
        return { op: 'create', entity: step.entity, createdId: created?.id ?? null, record }
      }
      case 'automation': {
        if (!automations?.byKey) fail('AUTOMATION_UNAVAILABLE', 'La automatización no está disponible en esta instancia.')
        afterCommit.push({ kind: 'automation', key: step.key, record, action: action.key, input: params, selectedCount: ctx.base.selectedCount })
        return { op: 'automation', key: step.key, record }
      }
      case 'emit': {
        // Written to the outbox inside this transaction: a change that rolls back emits nothing.
        const declared = events[step.event]
        if (!declared) fail('EVENT_NOT_DECLARED', 'El evento no está declarado por el módulo.')
        if (++ctx.emitted > MAX_EMITS_PER_EXECUTION) fail('EVENT_LIMIT', `Una ejecución emite como máximo ${MAX_EMITS_PER_EXECUTION} eventos.`)
        const values = {}
        for (const [name, type] of Object.entries(declared.payload)) {
          const raw = evalSet({ [name]: step.payload?.[name] }, context(), types)[name]
          const value = coerceResult(raw, type)
          values[name] = value
        }
        await db.domainEventOutbox.create({ data: { companyId, event: declared.name, payload: { ...values, _event: { version: declared.version, module: moduleKey, action: action.key, executionId, recordId: record.id ?? null } } } })
        return { op: 'emit', event: declared.name, record }
      }
      default: fail('INVALID_STEP', 'Paso no ejecutable en el servidor.')
    }
  }

  // Re-enabling must find the record even though disabled records are invisible to the normal getter.
  async function lockAndLoad(db, svc, id, companyId, includeDisabled) {
    const scoped = entity.companyScoped ? ' AND company_id = $2::uuid' : ''
    const args = entity.companyScoped ? [id, companyId] : [id]
    if (includeDisabled) {
      const [row] = await db.$queryRawUnsafe(`SELECT * FROM "${entity.table}" WHERE id = $1::uuid${scoped} FOR UPDATE`, ...args)
      if (!row) throw new ActionError(404, 'NOT_FOUND', 'El registro no existe.')
      return row
    }
    await db.$queryRawUnsafe(`SELECT id FROM "${entity.table}" WHERE id = $1::uuid${scoped} FOR UPDATE`, ...args)
    return svc[entity.key][`get${names[entity.key]}ById`]({ companyId, id })
  }

  function describeError(error) {
    if (error instanceof ActionError) return { code: error.code, message: error.message }
    if (error?.status && error?.message) return { code: 'REJECTED', message: error.message }
    return { code: 'ACTION_FAILED', message: 'No se pudo completar la acción para este registro.' }
  }

  async function claim({ companyId, scope, fingerprint, entry }) {
    return prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))::text AS locked', scope)
      const existing = await tx.auditLog.findFirst({ where: { moduleKey, companyId, entityType: 'ActionExecution', metadata: { path: ['scope'], equals: scope } }, orderBy: { createdAt: 'desc' } })
      if (existing) {
        const meta = existing.metadata ?? {}
        // The same key with another request (other records or data) is a client bug, never a replay.
        if (meta.fingerprint && meta.fingerprint !== fingerprint) throw new ActionError(422, 'IDEMPOTENCY_KEY_REUSED', 'Esa clave de idempotencia ya se usó con otra solicitud. Usa una clave nueva para cada operación distinta.')
        if (meta.status === 'done' && existing.after) return { replay: existing.after }
        if (Date.now() - new Date(existing.createdAt).getTime() < STALE_CLAIM_MS) throw new ActionError(409, 'ACTION_IN_PROGRESS', 'Esta acción ya se está ejecutando. Espera un momento y vuelve a intentar.')
        // A stale claim may already have committed one or more records. Time
        // passing is not evidence of rollback; replaying could duplicate creates,
        // notifications or automations. Preserve the execution for reconciliation.
        throw new ActionError(409, 'ACTION_RECONCILIATION_REQUIRED', 'El resultado de esta ejecución es incierto. Revisa su identificador antes de iniciar otra operación.', { executionId: meta.executionId ?? existing.entityId })
      }
      const row = await tx.auditLog.create({ data: entry })
      return { row }
    })
  }

  async function run({ c, tenant, user, companyId, key, ids = [], params = {}, idempotencyKey = null }) {
    const action = byKey.get(key)
    if (!action) throw new ActionError(404, 'ACTION_NOT_FOUND', 'La acción no existe.')
    if (action.kind !== 'business') throw new ActionError(400, 'ACTION_NOT_EXECUTABLE', 'Las acciones de presentación se ejecutan en la pantalla, no en el servidor.')
    if (!action.requires.every((required) => can(tenant, required))) throw new ActionError(403, 'FORBIDDEN', 'No tienes permiso para ejecutar esta acción.')
    if (!companyId) throw new ActionError(400, 'COMPANY_REQUIRED', 'Falta la empresa activa.')
    if (idempotencyKey !== null && !/^[A-Za-z0-9._:-]{8,100}$/.test(String(idempotencyKey))) throw new ActionError(400, 'INVALID_IDEMPOTENCY_KEY', 'La clave de idempotencia debe tener de 8 a 100 caracteres simples.')
    const noRecord = action.placements.includes('toolbar') && action.steps.every((step) => step.op === 'create')
    if (!Array.isArray(ids)) throw new ActionError(400, 'INVALID_IDS', 'ids debe ser una lista.')
    const distinct = [...new Set(ids.map((id) => String(id).toLowerCase()))]
    if (distinct.some((id) => !UUID.test(id))) throw new ActionError(400, 'INVALID_IDS', 'Hay identificadores de registro no válidos.')
    const limit = Math.min(action.bulk?.max ?? 50, HARD_BULK_LIMIT)
    if (distinct.length > limit) throw new ActionError(400, 'BULK_LIMIT', `Esta acción admite hasta ${limit} registros a la vez; seleccionaste ${distinct.length}.`)
    if (distinct.length > 1 && !action.placements.includes('bulk')) throw new ActionError(400, 'BULK_NOT_ALLOWED', 'Esta acción no se puede ejecutar sobre varios registros.')
    if (!distinct.length && !noRecord) throw new ActionError(400, 'INVALID_IDS', 'Indica al menos un registro.')
    const checked = validateActionParams(action.params, params)
    if (!checked.ok) throw new ActionError(400, 'INVALID_PARAMS', 'Revisa los datos solicitados.', checked.errors)

    const executionId = uuidv7()
    const mode = distinct.length > 1 ? action.bulk?.mode ?? 'partial' : 'atomic'
    // Scoped to the company, the person, the action and the key; the content of the request is fingerprinted.
    const scope = idempotencyKey ? `${companyId}:${user.id ?? 'anon'}:${entity.key}:${key}:${idempotencyKey}` : null
    // Only a digest is stored: parameter values never reach the audit trail.
    const fingerprint = idempotencyKey ? await digest(JSON.stringify([[...distinct].sort(), Object.keys(checked.values).sort().map((name) => [name, checked.values[name]])])) : null
    const base = { moduleKey, companyId, actorId: user.id ?? null, entityType: 'ActionExecution', entityId: executionId, action: `${entity.key}.action.${key}` }
    let claimRow = null
    if (scope) {
      const claimed = await claim({ companyId, scope, fingerprint, entry: { ...base, before: null, after: null, metadata: { scope, fingerprint, executionId, status: 'running', mode, total: distinct.length } } })
      if (claimed.replay) return { ...claimed.replay, replayed: true }
      claimRow = claimed.row
    }

    const types = typesFor(action)
    const ctxBase = { user: { id: user.id, name: user.name, isAdmin: Boolean(tenant?.isAdmin) }, companyId, params: checked.values, selectedCount: Math.max(distinct.length, 1), today: today(), hidden: hiddenFor(tenant) }
    const ctx = { base: ctxBase, types, emitted: 0 }
    const afterCommit = []

    async function processRecord(db, id) {
      const svc = services(db)
      const record = noRecord ? {} : await lockAndLoad(db, svc, id, companyId, action.steps[0]?.op === 'setEnabled' && action.steps[0].enabled === true).catch((error) => { if (error?.status === 404) fail('NOT_FOUND', 'El registro ya no existe o no es accesible.'); throw error })
      const mcp = c?.get?.('mcpExecution')
      if (mcp && !noRecord) {
        const actual = await digest(JSON.stringify(canonicalRecord(JSON.parse(JSON.stringify(record)))))
        if (!mcp.recordFingerprints?.[id] || mcp.recordFingerprints[id] !== actual) fail('RECORD_CHANGED', 'El registro cambió después de preparar la operación. Revisa una propuesta nueva.')
      }
      const context = actionContext({ ...ctxBase, record })
      if (!noRecord) {
        if (evaluateCondition(action.visibleWhen, context, types) !== true) fail('NOT_AVAILABLE', 'La acción no aplica a este registro.')
        if (evaluateCondition(action.enabledWhen, context, types) !== true) fail('NOT_AVAILABLE', renderTemplate(action.disabledReason, context, types) || 'La acción no está disponible para este registro.')
      }
      let current = record
      const steps = []
      for (const step of action.steps) {
        const result = await runStep({ step, action, params: checked.values, record: current, ctx, db, svc, afterCommit, executionId, c, tenant, user, companyId })
        current = result.record ?? current
        steps.push({ op: result.op, ...(result.skipped ? { skipped: true } : {}), ...(result.createdId ? { createdId: result.createdId } : {}) })
      }
      return { id: current?.id ?? id ?? null, ok: true, record: current, steps }
    }

    const results = []
    if (mode === 'atomic' || distinct.length <= 1) {
      try {
        const done = await prisma.$transaction(async (tx) => {
          const out = []
          for (const id of (noRecord ? [null] : distinct)) {
            try { out.push(await processRecord(tx, id)) } catch (error) { error.recordId = id; throw error }
          }
          return out
        }, { timeout: 30000, maxWait: 5000 })
        results.push(...done)
      } catch (error) {
        const info = describeError(error)
        if (!(error instanceof ActionError) && !error?.status) console.error(`[${moduleKey}] action ${key} failed`, error?.message)
        for (const id of distinct.length ? distinct : [null]) results.push({ id, ok: false, ...(id === error.recordId || distinct.length <= 1 ? info : { code: 'ROLLED_BACK', message: 'No se aplicó porque otro registro de la selección falló (todo o nada).' }) })
        afterCommit.length = 0
      }
    } else {
      for (const id of distinct) {
        const pending = afterCommit.length
        try { results.push(await prisma.$transaction((tx) => processRecord(tx, id), { timeout: 30000, maxWait: 5000 })) } catch (error) {
          if (!(error instanceof ActionError) && !error?.status) console.error(`[${moduleKey}] action ${key} failed`, error?.message)
          afterCommit.length = pending
          results.push({ id, ok: false, ...describeError(error) })
        }
      }
    }

    // Side effects of committed writes: Builder automations of the entities written (the same ones a normal save runs).
    // An explicit "start automation" step does not run again when the write it follows already triggered it.
    const triggered = []
    const ran = new Set()
    for (const effect of [...afterCommit.filter((e) => e.kind === 'write'), ...afterCommit.filter((e) => e.kind === 'automation')]) {
      try {
        if (effect.kind === 'write' && automations?.onWrite) {
          const outcome = await automations.onWrite({ c, entity: effect.entity, on: effect.on, record: effect.record, previous: effect.previous })
          for (const r of outcome) { ran.add(`${r.key}:${effect.record?.id}`); triggered.push({ ...r, entity: effect.entity }) }
        }
        if (effect.kind === 'automation' && !ran.has(`${effect.key}:${effect.record?.id}`)) triggered.push(...(await automations.byKey({ c, key: effect.key, record: effect.record, executionId, action: effect.action, input: effect.input, selectedCount: effect.selectedCount })))
      } catch (error) { triggered.push({ key: effect.key ?? effect.entity, ok: false, error: 'No se pudo iniciar la automatización.' }); console.error(`[${moduleKey}] action ${key} automation failed`, error?.message) }
    }

    const succeeded = results.filter((r) => r.ok).length
    const failed = results.length - succeeded
    const first = results.find((r) => r.ok)
    const context = actionContext({ ...ctxBase, record: first?.record ?? {} })
    const message = failed === 0 ? (renderTemplate(action.success, context, types) || (results.length > 1 ? `${succeeded} registros actualizados.` : 'Listo.'))
      : succeeded === 0 ? (renderTemplate(action.failure, context, types) || results[0]?.message || 'No se pudo completar la acción.')
        : `${succeeded} de ${results.length} registros completados; ${failed} con error.`
    const body = {
      executionId, action: key, entity: entity.key, mode, total: results.length, succeeded, failed, message,
      results: results.map(({ id, ok, code, message: reason, steps, record }) => ({ id, ok, ...(ok ? { steps, record: strip(record, ctxBase.hidden) } : { code, message: reason }) })),
      ...(triggered.length ? { automations: triggered } : {}),
    }

    const summary = { ...body, results: body.results.map(({ id, ok, code }) => ({ id, ok, ...(code ? { code } : {}) })) }
    const metadata = { scope, fingerprint, executionId, idempotencyKey: idempotencyKey ?? undefined, status: 'done', mode, total: body.total, succeeded, failed, paramKeys: Object.keys(checked.values), ids: results.map((r) => r.id).filter(Boolean).slice(0, HARD_BULK_LIMIT) }
    try {
      if (claimRow) await prisma.auditLog.update({ where: { id: claimRow.id }, data: { metadata, after: body } })
      else await prisma.auditLog.create({ data: { ...base, before: null, after: summary, metadata } })
    } catch (error) { console.error(`[${moduleKey}] action ${key} audit failed`, error?.message) }
    return body
  }

  return { describe, run, actions: byKey }
}
