import { MutationQueue } from './mutation-queue.js'
import { matchWriteRoute, recordVersion } from './offline-capabilities.js'

// Kept for callers and tests that only need the route classification.
export function parseMutationRoute(path, method) {
  const match = matchWriteRoute(path, method)
  if (!match) return null
  return { moduleKey: match.resource.moduleKey, entityType: match.resource.entityType, operation: match.operation, recordId: match.recordId }
}

const offlineError = (code, message) => Object.assign(new Error(message), { code, status: 409 })

// isReachable(): the instance answered recently (OnlineDetector). Writes are queued only for operations
// declared OFFLINE_WRITE in offline-capabilities.js.
export function createOfflineTransport({ db, getSession, isReachable = () => true }) {
  const mutationQueue = new MutationQueue({ db })

  // Queues `path` as an offline operation. Returns { queued, id, data } (data: the local record shown
  // until the server confirms) or null when this request is not an offline operation.
  async function queue(path, options, extra = {}) {
    const method = (options?.method ?? 'GET').toUpperCase()
    const match = matchWriteRoute(path, method)
    if (!match) return null
    const { resource, operation, recordId } = match
    const { moduleKey, entityType } = resource

    const session = await getSession()
    if (!session?.companyId || !session?.userProfile?.id) throw new Error('Selecciona una empresa y una sesión válida antes de guardar sin conexión.')
    const requestedCompanyId = new Headers(options?.headers).get('X-Runly-Company-Id')
    if (requestedCompanyId && requestedCompanyId !== session.companyId) {
      throw new Error('La empresa de la solicitud no coincide con la sesión sin conexión.')
    }

    let payload = {}
    if (options?.body) {
      try {
        payload = typeof options.body === 'string' ? JSON.parse(options.body) : options.body
      } catch {
        payload = {}
      }
    }
    const now = new Date().toISOString()
    const common = { moduleKey, entityType, companyId: session.companyId, userId: session.userProfile.id }

    return db.transaction('rw', [db.mutation_queue, db.offline_records], async () => {
      if (operation === 'CREATE') {
        const id = crypto.randomUUID()
        await mutationQueue.enqueue({ ...common, id, idempotencyKey: extra.idempotencyKey ?? crypto.randomUUID(), recordId: null, operation, payload,
          origin: extra.unconfirmed ? 'unconfirmed-online' : 'offline' })
        const data = { id, companyId: session.companyId, enabled: true, createdAt: now, updatedAt: null, ...payload }
        await db.offline_records.put({ moduleKey, entityType, id, data, version: null, pulledAt: now, companyId: session.companyId, dirty: true })
        return { queued: true, id, data }
      }

      // UPDATE needs the version it is based on: a record never downloaded cannot be edited offline.
      const existing = await db.offline_records.get([moduleKey, entityType, recordId])
      if (!existing) throw offlineError('OFFLINE_RECORD_UNAVAILABLE', 'Este registro no está guardado en el dispositivo; no se puede editar sin conexión.')
      const data = { ...existing.data, ...payload }
      const sameRecord = (m) => m.moduleKey === moduleKey && m.entityType === entityType
      const others = await db.mutation_queue.where('status').anyOf(['PENDING', 'SYNCING']).filter(sameRecord).toArray()

      // Still an unsent offline CREATE: the edit becomes part of the creation.
      const create = others.find((m) => m.id === recordId && m.operation === 'CREATE')
      if (create) {
        if (create.status !== 'PENDING') throw offlineError('OFFLINE_RECORD_SENDING', 'Este registro se está enviando; intenta de nuevo en un momento.')
        await db.mutation_queue.put({ ...create, payload: { ...create.payload, ...payload } })
      } else {
        // An unsent edit of the same record absorbs this one: one operation per record, original base kept.
        const pending = others.find((m) => m.recordId === recordId && m.operation === 'UPDATE' && m.status === 'PENDING')
        if (pending) {
          const base = { ...pending.base }
          for (const key of Object.keys(payload)) if (!(key in base)) base[key] = existing.data?.[key] ?? null
          await db.mutation_queue.put({ ...pending, payload: { ...pending.payload, ...payload }, base })
        } else {
          const base = Object.fromEntries([...Object.keys(payload), 'enabled'].map((key) => [key, existing.data?.[key] ?? null]))
          await mutationQueue.enqueue({ ...common, id: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(), recordId, operation, payload,
            base, clientUpdatedAt: recordVersion(existing.data) })
        }
      }
      await db.offline_records.put({ ...existing, data, dirty: true })
      return { queued: true, id: recordId, data }
    })
  }

  return {
    queue,
    mutationQueue,
    isReachable,
    canQueue: (path, method) => Boolean(matchWriteRoute(path, method)),
    // After a request was sent and no answer came back, only an UPDATE may be queued: its version check
    // turns a resend of an already applied change into "already applied". A CREATE could duplicate.
    canQueueUncertain: (path, method) => matchWriteRoute(path, method)?.operation === 'UPDATE',
  }
}
