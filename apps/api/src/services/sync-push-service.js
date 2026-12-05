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

const PUSH_MODULE_REGISTRY = {
  'runly.contacts': {
    strategy: 'last-write-wins',
    handlers: {
      contact: makePushHandler('contact', 'contact'),
    },
  },
  'runly.hr': {
    strategy: 'last-write-wins',
    handlers: {
      employee: makePushHandler('employee', 'hrEmployee'),
      department: makePushHandler('department', 'hrDepartment'),
      job_title: makePushHandler('job_title', 'hrJobTitle'),
    },
  },
  'custom.fleet': {
    strategy: 'last-write-wins',
    handlers: {
      vehicle: makePushHandler('vehicle', 'fleetVehicle'),
      driver: makePushHandler('driver', 'fleetDriver'),
    },
  },
  'runly.catalog': {
    strategy: 'last-write-wins',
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

  async function applyOne(tx, mutation, companyId, userId) {
    const { idempotencyKey, moduleKey, entityType, operation, recordId, payload, clientUpdatedAt } = mutation
    const result = (status, record = null) => ({ idempotencyKey, status, record })

    // 1. Idempotency check — if already applied, return OK with the current record
    const existingLog = await tx.syncMutationLog.findUnique({ where: { idempotencyKey } })
    if (existingLog) {
      const canonicalModule = (key) => String(key ?? '').replace(/^atlas\./, 'runly.')
      if (existingLog.companyId !== companyId || canonicalModule(existingLog.moduleKey) !== canonicalModule(moduleKey)
        || existingLog.entityType !== entityType || existingLog.operation !== operation
        || (recordId && existingLog.recordId !== recordId)) {
        return result('PERMISSION_DENIED')
      }
      const handler = moduleRegistry[moduleKey]?.handlers[entityType]
      const lookupId = existingLog.recordId ?? recordId
      const record = handler && lookupId ? await handler.findById({ prisma: tx, id: lookupId }).catch(() => null) : null
      return record && record.companyId !== companyId ? result('PERMISSION_DENIED') : result('OK', record)
    }

    // 2. Resolve module + handler
    const mod = moduleRegistry[moduleKey]
    const handler = mod?.handlers[entityType]
    if (!handler) return result('ERROR')

    // 3. Apply mutation
    let record = null
    if (operation === 'CREATE') {
      record = await handler.create({ prisma: tx, companyId, recordId: recordId ?? null, payload: payload ?? {} })
    } else if (operation === 'UPDATE') {
      const existing = await handler.findById({ prisma: tx, id: recordId })
      if (!existing) return result('NOT_FOUND')
      if (existing.companyId !== companyId) return result('PERMISSION_DENIED')
      // Conflict detection for conflict-ui modules
      if (mod.strategy === 'conflict-ui' && clientUpdatedAt != null && existing.updatedAt != null) {
        const serverTs = existing.updatedAt instanceof Date ? existing.updatedAt.toISOString() : String(existing.updatedAt)
        if (serverTs !== clientUpdatedAt) return result('CONFLICT', existing)
      }
      record = await handler.update({ prisma: tx, recordId, payload: payload ?? {} })
    } else {
      return result('ERROR')
    }

    // 4. Write idempotency log (same transaction as the change)
    await tx.syncMutationLog.create({
      data: {
        idempotencyKey, companyId, userId, moduleKey, entityType, operation,
        recordId: record?.id ?? recordId ?? null,
        expiresAt: new Date(Date.now() + MUTATION_EXPIRY_HOURS * 60 * 60 * 1000),
      },
    })
    return result('OK', record)
  }

  async function push({ authUserId, companyId: activeCompanyId, mutations }) {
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
        return applyOne(tx, mutation, companyId, userId)
      }).catch(() => ({ idempotencyKey: mutation.idempotencyKey, status: 'ERROR', record: null }))
      results.push(result)
    }

    return { results }
  }

  return { push }
}
