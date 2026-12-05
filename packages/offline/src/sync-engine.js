import { MutationQueue, DEFAULT_DEDUPE_WINDOW_MS } from './mutation-queue.js'

const PUSH_TIMEOUT_MS = 60_000 // below LEASE_MS, so an abandoned request expires before its lease
// Per-item answers that retrying can never fix: a person must see them.
const PERMANENT_RESULTS = new Set(['PERMISSION_DENIED', 'NOT_FOUND', 'VALIDATION_ERROR'])
const META_KEY = ['_meta', 'push']

const MAX_PULL_PAGES = 20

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

  async pull({ modules }) {
    if (this.#pulling) return { pulled: 0, nextCursor: null }
    this.#pulling = true
    try {
      // The server truncates each entity at a page limit and says so with hasMore; keep pulling until
      // it is drained. Stop if the cursor stops advancing (cannot loop forever on a pathological tie).
      // The cursor of every page is persisted, so an interrupted or capped pull resumes where it stopped.
      // `complete` is false while the server still has rows (page cap hit, or a cursor that did not advance).
      let pulled = 0, nextCursor = null, previous, complete = true
      for (let page = 0; page < MAX_PULL_PAGES; page++) {
        const result = await this.#pullPage({ modules })
        pulled += result.pulled
        nextCursor = result.nextCursor
        complete = !result.hasMore
        if (complete || !nextCursor || nextCursor === previous) break
        previous = nextCursor
      }
      return { pulled, nextCursor, complete }
    } finally {
      this.#pulling = false
    }
  }

  async #pullPage({ modules }) {
    const token = await this.#getToken()
    if (!token || !this.#companyId) return { pulled: 0, nextCursor: null, hasMore: false }

    // Find the oldest stored cursor across requested modules so we don't
    // miss records changed before a newer module's cursor.
    const allStates = await this.#db.sync_state.toArray()
    const relevantStates = allStates.filter((s) => modules.includes(s.moduleKey))
    const oldestCursor = relevantStates.reduce((min, s) => {
      if (!s.serverCursor) return min
      if (min === null || s.serverCursor < min) return s.serverCursor
      return min
    }, null)

    const url = new URL(`${this.#apiBaseUrl}/sync/pull`)
    url.searchParams.set('modules', modules.join(','))
    if (oldestCursor) url.searchParams.set('cursor', oldestCursor)

    const response = await this.#fetchImpl(url.toString(), {
      headers: { Authorization: `Bearer ${token}`, 'X-Runly-Company-Id': this.#companyId },
    })
    if (!response.ok) {
      throw new Error(`Pull failed: ${response.status}`)
    }

    const { records, nextCursor, hasMore } = await response.json()
    const now = new Date().toISOString()

    await this.#db.transaction(
      'rw',
      [this.#db.offline_records, this.#db.sync_state],
      async () => {
        for (const rec of records) {
          if (rec.deleted) {
            await this.#db.offline_records
              .where('[moduleKey+entityType+id]')
              .equals([rec.moduleKey, rec.entityType, rec.id])
              .delete()
          } else {
            // A record with a local change still waiting to be pushed keeps the local copy; the server
            // version is applied by a later pull once the queued mutation has been sent.
            const local = await this.#db.offline_records.get([rec.moduleKey, rec.entityType, rec.id])
            if (local?.dirty) continue
            await this.#db.offline_records.put({
              moduleKey: rec.moduleKey,
              entityType: rec.entityType,
              id: rec.id,
              data: rec.data,
              version: rec.version,
              pulledAt: now,
              companyId: rec.data?.companyId ?? null,
              dirty: false,
            })
          }
        }

        // Update sync_state for each (moduleKey, entityType) seen in the response
        const seen = new Map()
        for (const rec of records) {
          const key = `${rec.moduleKey}/${rec.entityType}`
          if (!seen.has(key)) seen.set(key, { moduleKey: rec.moduleKey, entityType: rec.entityType })
        }
        for (const { moduleKey, entityType } of seen.values()) {
          await this.#db.sync_state.put({
            moduleKey,
            entityType,
            lastPullAt: now,
            serverCursor: nextCursor,
            schemaVersion: null,
          })
        }
      },
    )

    return { pulled: records.length, nextCursor, hasMore: hasMore === true }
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
        throw new Error(`Push failed: ${response.status}`)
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
              const localRecord = await this.#db.offline_records.get(
                [item.moduleKey, item.entityType, item.recordId]
              )
              await this.#db.conflicts.put({
                id: crypto.randomUUID(),
                mutationId: item.id,
                moduleKey: item.moduleKey,
                entityType: item.entityType,
                recordId: item.recordId,
                localData: localRecord?.data ?? item.payload,
                serverData: result.record ?? null,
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
