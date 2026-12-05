import { createContactsService, contactSyncRecord, CONTACT_SYNC_INCLUDE } from './contacts-service.js'
import { decideUpdate, versionOf } from './sync-conflict.js'

export class SyncPushServiceError extends Error {
  constructor(message, status = 500, code = 'sync_push_error') {
    super(message)
    this.name = 'SyncPushServiceError'
    this.status = status
    this.code = code
  }
}

// How long an applied idempotency key is remembered. Clients may safely resend an operation whose
// response was lost only while its key is still here (they read this value from /sync/push).
export const MUTATION_EXPIRY_HOURS = 30 * 24

// Never writable through sync, whatever the entity: identity, tenancy and bookkeeping columns.
const FORBIDDEN_FIELDS = ['id', 'companyId', 'company_id', 'createdAt', 'updatedAt', 'userProfileId', 'user_profile_id']

function makePushHandler(entityType, prismaKey) {
  return {
    entityType,
    async findById({ prisma, id }) {
      return prisma[prismaKey].findUnique({ where: { id } })
    },
    async create({ prisma, companyId, recordId, payload }) {
      const data = { ...payload, companyId }
      if (recordId) data.id = recordId
      return prisma[prismaKey].create({ data })
    },
    async update({ prisma, recordId, payload }) {
      return prisma[prismaKey].update({ where: { id: recordId }, data: payload })
    },
  }
}

// The transaction client stands in for the root client: a service's own $transaction joins this one,
// so the change, its children, its domain event and the idempotency key commit or roll back together.
export function joinTransaction(tx) {
  return new Proxy(tx, {
    get(target, key) {
      if (key === '$transaction') return (fn) => fn(target)
      const value = target[key]
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

// Contacts go through the contacts service: same validation, collections and domain events as online.
const contactHandler = {
  entityType: 'contact',
  async findById({ prisma, id }) {
    return prisma.contact.findUnique({ where: { id } })
  },
  async snapshot({ prisma, id }) {
    const row = await prisma.contact.findUnique({ where: { id }, include: CONTACT_SYNC_INCLUDE })
    return row ? contactSyncRecord(row) : null
  },
  async create({ prisma, companyId, payload }) {
    const created = await createContactsService({ prisma: joinTransaction(prisma) }).create({ companyId, payload })
    return contactHandler.snapshot({ prisma, id: created.id })
  },
  async update({ prisma, companyId, recordId, payload }) {
    await createContactsService({ prisma: joinTransaction(prisma) }).update({ companyId, id: recordId, payload })
    return contactHandler.snapshot({ prisma, id: recordId })
  },
}

// strategy: 'version' (any concurrent change is a conflict) or 'version-merge' (changes to disjoint
// fields are combined). Contacts carry no financial, permission or stock invariants.
const PUSH_MODULE_REGISTRY = {
  'runly.contacts': {
    strategy: 'version-merge',
    handlers: { contact: contactHandler },
  },
  // HR, fleet and catalog are no longer queued by the client (F01-B); these handlers only drain
  // operations queued by older clients, now with a version check instead of last-write-wins.
  'runly.hr': {
    strategy: 'version',
    handlers: {
      employee: makePushHandler('employee', 'hrEmployee'),
      department: makePushHandler('department', 'hrDepartment'),
      job_title: makePushHandler('job_title', 'hrJobTitle'),
    },
  },
  'custom.fleet': {
    strategy: 'version',
    handlers: {
      vehicle: makePushHandler('vehicle', 'fleetVehicle'),
      driver: makePushHandler('driver', 'fleetDriver'),
    },
  },
  'runly.catalog': {
    strategy: 'version',
    handlers: {
      product: makePushHandler('product', 'catalogProduct'),
      category: makePushHandler('category', 'catalogCategory'),
    },
  },
}

// Atlas-spelled keys alias the same handler config: existing installs still
// report their module key as "atlas.*", fresh installs report "runly.*".
PUSH_MODULE_REGISTRY['atlas.contacts'] = PUSH_MODULE_REGISTRY['runly.contacts']
PUSH_MODULE_REGISTRY['atlas.hr'] = PUSH_MODULE_REGISTRY['runly.hr']
PUSH_MODULE_REGISTRY['atlas.catalog'] = PUSH_MODULE_REGISTRY['runly.catalog']

// Answers that resending can never change are reported as such; anything else stays retryable.
function failureResult(idempotencyKey, err) {
  const status = err?.name === 'ZodError' || [400, 409, 422].includes(err?.status) ? 'VALIDATION_ERROR'
    : err?.status === 404 ? 'NOT_FOUND' : 'ERROR'
  return { idempotencyKey, status, record: null, ...(status === 'ERROR' ? {} : { code: status, message: err?.message ?? null }) }
}

// F01-C: an online create sent with X-Runly-Idempotency-Key is applied at most once, under the same lock and
// log as /sync/push. If its answer is lost, the device resends it later through /sync/push with the same key:
// the log tells whether it was applied, never a guess. apply(tx) runs inside the transaction.
export const IDEMPOTENCY_HEADER = 'x-runly-idempotency-key'
export async function applyOnce({ prisma, key, companyId, userId, moduleKey, entityType, apply }) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`sync:${key}`}, 0))::text AS locked`
    const log = await tx.syncMutationLog.findUnique({ where: { idempotencyKey: key } })
    if (log) {
      if (log.companyId !== companyId || log.moduleKey !== moduleKey || log.entityType !== entityType || log.operation !== 'CREATE') {
        throw Object.assign(new Error('Esa clave de idempotencia ya se usó para otra operación.'), { status: 409 })
      }
      return { replayed: true, recordId: log.recordId }
    }
    const record = await apply(joinTransaction(tx))
    await tx.syncMutationLog.create({ data: { idempotencyKey: key, companyId, userId, moduleKey, entityType, operation: 'CREATE', recordId: record?.id ?? null,
      expiresAt: new Date(Date.now() + MUTATION_EXPIRY_HOURS * 60 * 60 * 1000) } })
    return { replayed: false, record }
  })
}

export function createSyncPushService({ prisma, registry }) {
  const moduleRegistry = registry ?? PUSH_MODULE_REGISTRY
  // activeCompanyId: the caller's validated active company, resolved by the
  // API's tenant middleware and threaded down from routes/sync.js — never
  // re-derived here. See
  // docs/superpowers/specs/2026-09-10-multi-tenant-architecture-design.md §5.
  async function resolveContext(authUserId, activeCompanyId) {
    const profile = await prisma.userProfile.findUnique({
      where: { authUserId },
      select: { id: true },
    })
    if (!profile) {
      throw new SyncPushServiceError('Perfil de usuario no encontrado.', 404, 'profile_not_found')
    }
    if (activeCompanyId) {
      return { companyId: activeCompanyId, userId: profile.id }
    }
    const membership = await prisma.membership.findFirst({
      where: { userId: profile.id, enabled: true },
      orderBy: { createdAt: 'desc' },
      select: { companyId: true },
    })
    if (!membership?.companyId) {
      throw new SyncPushServiceError('No tienes una empresa activa.', 403, 'no_active_company')
    }
    return { companyId: membership.companyId, userId: profile.id }
  }

  async function logKey(tx, mutation, companyId, userId, recordId) {
    const { idempotencyKey, moduleKey, entityType, operation } = mutation
    await tx.syncMutationLog.create({
      data: {
        idempotencyKey, companyId, userId, moduleKey, entityType, operation, recordId,
        expiresAt: new Date(Date.now() + MUTATION_EXPIRY_HOURS * 60 * 60 * 1000),
      },
    })
  }

  async function applyOne(tx, mutation, companyId, userId) {
    const { idempotencyKey, moduleKey, entityType, operation, recordId, payload, clientUpdatedAt, base } = mutation
    const result = (status, record = null, extra = {}) => ({ idempotencyKey, status, record, ...extra })
    const mod = moduleRegistry[moduleKey]
    const handler = mod?.handlers[entityType]
    const view = async (row) => (row && handler?.snapshot ? handler.snapshot({ prisma: tx, id: row.id }) : row)

    // 1. Idempotency check — if already applied, return OK with the current record
    const existingLog = await tx.syncMutationLog.findUnique({ where: { idempotencyKey } })
    if (existingLog) {
      const canonicalModule = (key) => String(key ?? '').replace(/^atlas\./, 'runly.')
      if (existingLog.companyId !== companyId || canonicalModule(existingLog.moduleKey) !== canonicalModule(moduleKey)
        || existingLog.entityType !== entityType || existingLog.operation !== operation
        || (recordId && existingLog.recordId !== recordId)) {
        return result('PERMISSION_DENIED')
      }
      const lookupId = existingLog.recordId ?? recordId
      const record = handler && lookupId ? await handler.findById({ prisma: tx, id: lookupId }).catch(() => null) : null
      return record && record.companyId !== companyId ? result('PERMISSION_DENIED') : result('OK', await view(record), { replayed: true })
    }

    // 2. Resolve module + handler; tenancy and identity columns are never writable
    if (!handler) return result('ERROR')
    if (FORBIDDEN_FIELDS.some((key) => Object.hasOwn(payload ?? {}, key))) return result('PERMISSION_DENIED')

    // 3. Apply mutation
    let record = null
    let merged = false
    if (operation === 'CREATE') {
      record = await handler.create({ prisma: tx, companyId, recordId: recordId ?? null, payload: payload ?? {} })
    } else if (operation === 'UPDATE') {
      const existing = await handler.findById({ prisma: tx, id: recordId })
      if (!existing) return result('NOT_FOUND')
      if (existing.companyId !== companyId) return result('PERMISSION_DENIED')
      const current = handler.snapshot ? await handler.snapshot({ prisma: tx, id: recordId }) : existing
      const decision = decideUpdate({ payload: payload ?? {}, base, baseVersion: clientUpdatedAt, current,
        mergeable: mod.strategy === 'version-merge' })
      if (decision.action === 'conflict') {
        return result('CONFLICT', current, { conflict: { reason: decision.reason, fields: decision.fields, serverVersion: versionOf(existing) } })
      }
      if (decision.action === 'already-applied') {
        await logKey(tx, mutation, companyId, userId, recordId)
        return result('OK', current, { replayed: true })
      } else {
        merged = Boolean(decision.merged)
        record = await handler.update({ prisma: tx, companyId, recordId, payload: decision.payload })
      }
    } else {
      return result('ERROR')
    }

    // 4. Write idempotency log (same transaction as the change)
    await logKey(tx, mutation, companyId, userId, record?.id ?? recordId ?? null)
    return result('OK', record, merged ? { merged: true } : {})
  }

  // onApplied(mutation, record): runs after the change committed (activity entries need the request).
  async function push({ authUserId, companyId: activeCompanyId, mutations, onApplied }) {
    if (!mutations || mutations.length === 0) {
      return { results: [] }
    }

    const { companyId, userId } = await resolveContext(authUserId, activeCompanyId)
    const results = []

    for (const mutation of mutations) {
      // Lock, replay check, apply and idempotency log commit together: a crash or a concurrent
      // resend of the same key (two tabs, lost response) can never apply the change twice.
      const result = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`sync:${mutation.idempotencyKey}`}, 0))::text AS locked`
        // Two offline edits of one record (different keys) check the version one after the other, never
        // both against the same old version. Always taken after the key lock, so no lock cycle.
        if (mutation.operation === 'UPDATE' && mutation.recordId) {
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`sync-record:${mutation.moduleKey}:${mutation.entityType}:${mutation.recordId}`}, 0))::text AS locked`
        }
        return applyOne(tx, mutation, companyId, userId)
      }).catch((err) => failureResult(mutation.idempotencyKey, err))
      if (result.status === 'OK' && !result.replayed && onApplied) await onApplied(mutation, result.record).catch(() => {})
      results.push(result)
    }

    return { results }
  }

  return { push }
}
