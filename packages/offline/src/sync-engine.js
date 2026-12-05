import { MutationQueue, DEFAULT_DEDUPE_WINDOW_MS } from './mutation-queue.js'
import { OFFLINE_RESOURCES } from './offline-capabilities.js'

const PUSH_TIMEOUT_MS = 60_000 // below LEASE_MS, so an abandoned request expires before its lease
// Per-item answers that retrying can never fix: a person must see them.
const PERMANENT_RESULTS = new Set(['PERMISSION_DENIED', 'NOT_FOUND', 'VALIDATION_ERROR'])
const META_KEY = ['_meta', 'push']

const MAX_PULL_PAGES = 20
const PULL_META = ['_meta', 'pull']
const FULL_RESYNC_MS = 24 * 60 * 60 * 1000

export class SyncEngine {
  #db
  #apiBaseUrl
  #getToken
  #companyId
  #fetchImpl
  #pulling = false
  #pushing = false
  #mutationQueue
  #owner

  #abortController = new AbortController()

  abort() { this.#abortController.abort() }

  constructor({ db, apiBaseUrl, getToken, companyId, fetchImpl }) {
    this.#db = db
    this.#getToken = getToken
    this.#companyId = companyId
    // fetchImpl is injected for testing; in production globalThis.fetch is used
    // Production requests share one signal so abort() cancels everything in flight (logout, identity change).
    this.#fetchImpl = fetchImpl ?? ((url, options = {}) => globalThis.fetch(url, { ...options, signal: AbortSignal.any
      ? AbortSignal.any([this.#abortController.signal, AbortSignal.timeout(PUSH_TIMEOUT_MS)]) : this.#abortController.signal }))
    this.#owner = globalThis.crypto.randomUUID()
    this.#apiBaseUrl = (apiBaseUrl ?? '').replace(/\/$/, '')
    this.#mutationQueue = new MutationQueue({ db })
  }

  // Coverage of the local copy: when the last complete download finished and whether the copy is
  // complete. Read by the local responder before answering anything from this device.
  async coverage({ moduleKey, entityType }) {
    const meta = await this.#db.sync_state.get(PULL_META).catch(() => null)
    if (!meta || !meta.modules?.includes(moduleKey)) return null
    if (Array.isArray(meta.readable) && !meta.readable.includes(`${moduleKey}/${entityType}`)) return null
    const syncedAt = meta.completeAt ?? meta.partialAt ?? null
    return syncedAt ? { syncedAt, complete: Boolean(meta.completeAt) } : null
  }

  // Incremental pull from one persisted cursor; every FULL_RESYNC_MS (or when the module set changes) a
  // full pull re-reads everything and then removes local rows it did not see (rows deleted on the server,
  // or no longer visible to this user). An interrupted pull resumes from its last saved page.
  async pull({ modules, now = Date.now() }) {
    if (this.#pulling) return { pulled: 0, nextCursor: null, complete: false }
    this.#pulling = true
    try {
      // No session or no selected company: nothing to ask for (never an invalid request).
      if (!this.#companyId || !(await this.#getToken())) return { pulled: 0, nextCursor: null, complete: false }
      const signature = [...modules].sort().join(',')
      const meta = (await this.#db.sync_state.get(PULL_META)) ?? null
      const sameSet = meta?.signature === signature
      const resuming = sameSet && Boolean(meta?.fullGeneration)
      const full = resuming || !sameSet || !meta?.fullSyncAt || now - Date.parse(meta.fullSyncAt) > FULL_RESYNC_MS
      // Stamped with the wall clock rows are written with (`now` only decides whether a full pull is due).
      const generation = resuming ? meta.fullGeneration : full ? new Date().toISOString() : null
      let cursor = full ? (resuming ? meta.serverCursor ?? null : null) : meta?.serverCursor ?? null
      let state = { ...(sameSet ? meta : {}), moduleKey: PULL_META[0], entityType: PULL_META[1], signature, modules, fullGeneration: generation }
      await this.#db.sync_state.put(state)
      let pulled = 0, complete = false
      for (let page = 0; page < MAX_PULL_PAGES; page++) {
        const result = await this.#pullPage({ modules, cursor })
        if (!result) return { pulled, nextCursor: cursor, complete: false }
        pulled += result.pulled
        const advanced = result.nextCursor !== cursor
        cursor = result.nextCursor
        state = { ...state, serverCursor: cursor, ...(result.readable ? { readable: result.readable } : {}) }
        await this.#db.sync_state.put(state)
        if (!result.hasMore) { complete = true; break }
        if (!cursor || !advanced) break
      }
      const at = new Date().toISOString()
      if (complete) {
        if (generation) {
          await this.#db.offline_records.where('moduleKey').anyOf(modules)
            .filter((r) => !r.dirty && (r.pulledAt ?? '') < generation).delete()
        }
        state = { ...state, completeAt: at, partialAt: null, fullGeneration: null, ...(generation ? { fullSyncAt: at } : {}) }
      } else if (!state.completeAt) {
        state = { ...state, partialAt: at }
      }
      await this.#db.sync_state.put(state)
      return { pulled, nextCursor: cursor, complete }
    } finally {
      this.#pulling = false
    }
  }

  async #pullPage({ modules, cursor }) {
    const token = await this.#getToken()
    if (!token || !this.#companyId) return null

    const url = new URL(`${this.#apiBaseUrl}/sync/pull`)
    url.searchParams.set('modules', modules.join(','))
    if (cursor) url.searchParams.set('cursor', cursor)

    const response = await this.#fetchImpl(url.toString(), {
      headers: { Authorization: `Bearer ${token}`, 'X-Runly-Company-Id': this.#companyId },
    })
    if (!response.ok) throw Object.assign(new Error(`Pull failed: ${response.status}`), { status: response.status })

    const { records, nextCursor, hasMore, readable } = await response.json()
    const now = new Date().toISOString()

    await this.#db.transaction('rw', [this.#db.offline_records], async () => {
      // Permission withdrawn: the server no longer serves an entity, so the device drops its copy.
      if (Array.isArray(readable)) {
        for (const resource of OFFLINE_RESOURCES) {
          if (!modules.includes(resource.moduleKey) || readable.includes(`${resource.moduleKey}/${resource.entityType}`)) continue
          await this.#db.offline_records.where('[moduleKey+entityType+id]')
            .between([resource.moduleKey, resource.entityType, ''], [resource.moduleKey, resource.entityType, '\uffff']).delete()
        }
      }
      for (const rec of records) {
        if (rec.deleted) {
          await this.#db.offline_records.delete([rec.moduleKey, rec.entityType, rec.id])
          continue
        }
        // A record with a local change still waiting to be pushed keeps the local copy (only its
        // pulledAt is refreshed so a full resync does not sweep it); the server version arrives later.
        const local = await this.#db.offline_records.get([rec.moduleKey, rec.entityType, rec.id])
        if (local?.dirty) { await this.#db.offline_records.put({ ...local, pulledAt: now }); continue }
        await this.#db.offline_records.put({
          moduleKey: rec.moduleKey, entityType: rec.entityType, id: rec.id, data: rec.data,
          version: rec.version, pulledAt: now, companyId: rec.data?.companyId ?? null, dirty: false,
        })
      }
    })

    return { pulled: records.length, nextCursor: nextCursor ?? cursor ?? null, hasMore: hasMore === true, readable: Array.isArray(readable) ? readable : null }
  }

  // How long the server remembers idempotency keys (announced by /sync/push; older servers: default).
  async #dedupeWindowMs() {
    const meta = await this.#db.sync_state.get(META_KEY).catch(() => null)
    return meta?.dedupeWindowHours ? meta.dedupeWindowHours * 3_600_000 * 0.9 : DEFAULT_DEDUPE_WINDOW_MS
  }

  // Returns items stranded in SYNCING (crash, closed tab, dropped request) to a safe state.
  async recover({ now = Date.now() } = {}) {
    return this.#mutationQueue.recover({ now, dedupeWindowMs: await this.#dedupeWindowMs() })
  }

  async push() {
    if (this.#pushing) return { pushed: 0, failed: 0 }
    this.#pushing = true
    try {
      const token = await this.#getToken()
      if (!token || !this.#companyId) return { pushed: 0, failed: 0 }

      await this.recover()
      const pending = await this.#mutationQueue.claim({ owner: this.#owner, limit: 50 })
      if (pending.length === 0) return { pushed: 0, failed: 0 }
      const ids = pending.map((item) => item.id)

      const mutations = pending.map((item) => ({
        idempotencyKey: item.idempotencyKey,
        moduleKey: item.moduleKey,
        entityType: item.entityType,
        operation: item.operation,
        recordId: item.recordId ?? null,
        payload: item.payload,
        queuedAt: item.queuedAt,
        clientUpdatedAt: item.clientUpdatedAt ?? null,
        base: item.base ?? null,
      }))

      let response
      try {
        response = await this.#fetchImpl(`${this.#apiBaseUrl}/sync/push`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'X-Runly-Company-Id': this.#companyId,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ mutations }),
        })
      } catch (err) {
        // The server may or may not have applied the batch: resend later with the same keys.
        await this.#mutationQueue.release(ids, 'Sin respuesta del servidor; se reintentará.')
        throw err
      }

      if (!response.ok) {
        if ([401, 403, 408, 429].includes(response.status)) {
          // Session expired, company access changing or throttled: not the operation's fault.
          await this.#mutationQueue.release(ids, `Push failed: ${response.status}`)
        } else {
          for (const id of ids) await this.#mutationQueue.markFailed(id, `Push failed: ${response.status}`)
        }
        throw Object.assign(new Error(`Push failed: ${response.status}`), { status: response.status })
      }

      let body
      try { body = await response.json() } catch (err) {
        await this.#mutationQueue.release(ids, 'Respuesta incompleta del servidor; se reintentará.')
        throw err
      }
      const { results = [], dedupeWindowHours } = body ?? {}
      if (Number.isFinite(dedupeWindowHours) && dedupeWindowHours > 0) {
        await this.#db.sync_state.put({ moduleKey: META_KEY[0], entityType: META_KEY[1], dedupeWindowHours }).catch(() => {})
      }
      let pushed = 0
      let failed = 0
      const answered = new Set()

      await this.#db.transaction(
        'rw',
        [this.#db.mutation_queue, this.#db.offline_records, this.#db.conflicts],
        async () => {
          for (const result of results) {
            const item = pending.find((p) => p.idempotencyKey === result.idempotencyKey)
            if (!item) continue
            answered.add(item.id)

            if (result.status === 'OK') {
              await this.#mutationQueue.markDone(item.id)
              // An offline CREATE was stored under a provisional local id; the server assigns the real one.
              const localId = item.recordId ?? (item.operation === 'CREATE' ? item.id : null)
              if (localId && localId !== result.record?.id) {
                await this.#db.offline_records.delete([item.moduleKey, item.entityType, localId])
              }
              if (result.record) {
                await this.#db.offline_records.put({
                  moduleKey: item.moduleKey,
                  entityType: item.entityType,
                  id: result.record.id,
                  data: result.record,
                  version: result.record.updatedAt ?? new Date().toISOString(),
                  pulledAt: new Date().toISOString(),
                  companyId: result.record.companyId ?? item.companyId ?? null,
                  dirty: false,
                })
              }
              pushed++
            } else if (result.status === 'CONFLICT') {
              // One conflict row per operation (its id): what it started from, what it wanted, what the
              // server has now and why. The operation keeps its identity until a person resolves it.
              await this.#db.conflicts.put({
                id: item.id,
                mutationId: item.id,
                moduleKey: item.moduleKey,
                entityType: item.entityType,
                recordId: item.recordId,
                baseData: item.base ?? null,
                localData: item.payload,
                serverData: result.record ?? null,
                reason: result.conflict?.reason ?? 'CHANGED',
                fields: result.conflict?.fields ?? Object.keys(item.payload ?? {}),
                serverVersion: result.conflict?.serverVersion ?? result.record?.updatedAt ?? null,
                detectedAt: new Date().toISOString(),
                status: 'PENDING',
              })
              await this.#mutationQueue.markConflict(item.id, 'Conflicto detectado en el servidor')
              failed++
            } else if (PERMANENT_RESULTS.has(result.status) || PERMANENT_RESULTS.has(result.code)) {
              await this.#mutationQueue.markPermanent(item.id, result.code ?? result.status)
              failed++
            } else {
              await this.#mutationQueue.markFailed(item.id, result.code ?? result.status ?? 'Error')
              failed++
            }
          }
        },
      )
      // Items the server did not answer go back with their keys intact.
      const unanswered = ids.filter((id) => !answered.has(id))
      if (unanswered.length) await this.#mutationQueue.release(unanswered, 'Sin respuesta para este cambio; se reintentará.')

      return { pushed, failed }
    } finally {
      this.#pushing = false
    }
  }

  async getLocalCount({ moduleKey, entityType }) {
    return this.#db.offline_records.where({ moduleKey, entityType }).count()
  }
}
