import { recordVersion } from './offline-capabilities.js'
// Persistent states: PENDING (waiting, safe to send), SYNCING (claimed by one engine with a lease),
// DONE (acknowledged by the server), FAILED (needs a person: permanent error or retries exhausted),
// CONFLICT (server rejected on version), RECONCILE (was in flight and the server may already have
// applied it, but its idempotency key is older than the server keeps: resending could duplicate).
// DISCARDED (a person chose not to send it, or kept the server version of a conflict): kept with its
// payload and resolution for traceability, pruned after DISCARDED_RETENTION_MS.
// Nothing leaves the queue unless the server acknowledged it or a person discards it.
export const LEASE_MS = 90_000
// Used when the server never told us how long it remembers keys (older API: 72 h).
export const DEFAULT_DEDUPE_WINDOW_MS = 60 * 60 * 60 * 1000
const DONE_RETENTION_MS = 24 * 60 * 60 * 1000
const DISCARDED_RETENTION_MS = 30 * 24 * 60 * 60 * 1000
export const ATTENTION_STATUSES = ['FAILED', 'CONFLICT', 'RECONCILE']

export class MutationQueue {
  #db

  constructor({ db }) {
    this.#db = db
  }

  // base: the values this change started from (fields it sends, plus `enabled`); clientUpdatedAt: the
  // record version they belong to. Together they let the server refuse to overwrite a newer record.
  async enqueue({ id, idempotencyKey, moduleKey, entityType, recordId, operation, payload, companyId, userId, clientUpdatedAt, base = null, origin = 'offline' }) {
    await this.#db.mutation_queue.put({
      id,
      idempotencyKey,
      moduleKey,
      entityType,
      recordId: recordId ?? null,
      operation,
      payload,
      status: 'PENDING',
      queuedAt: new Date().toISOString(),
      attempts: 0,
      lastError: null,
      companyId: companyId ?? null,
      userId: userId ?? null,
      clientUpdatedAt: clientUpdatedAt ?? null,
      // 'unconfirmed-online': sent online, answer lost; same key, so the resend is settled by the server log.
      origin,
      base,
      resolutions: [],
    })
  }

  async getPending({ limit = 50 } = {}) {
    return this.#db.mutation_queue.where('status').equals('PENDING').limit(limit).sortBy('queuedAt')
  }

  async markSyncing(id) {
    await this.#db.mutation_queue.update(id, { status: 'SYNCING' })
  }

  // Atomically moves up to `limit` PENDING items to SYNCING under this owner's lease. IndexedDB
  // transactions are serialized across tabs, so two engines never claim the same item.
  async claim({ owner, limit = 50, now = Date.now(), leaseMs = LEASE_MS } = {}) {
    const table = this.#db.mutation_queue
    return this.#db.transaction('rw', table, async () => {
      const items = (await table.where('status').equals('PENDING').sortBy('queuedAt')).slice(0, limit)
      const sentAt = new Date(now).toISOString()
      for (const item of items) {
        Object.assign(item, { status: 'SYNCING', leaseOwner: owner, leaseUntil: now + leaseMs, firstSentAt: item.firstSentAt ?? sentAt, lastSentAt: sentAt })
        await table.put(item)
      }
      return items
    })
  }

  // The request never got an answer we can trust (network drop, abort, 401): back to PENDING with the
  // same idempotency key, without spending a retry. The server deduplicates the resend.
  async release(ids, lastError = null) {
    const table = this.#db.mutation_queue
    await this.#db.transaction('rw', table, async () => {
      for (const id of ids) {
        const item = await table.get(id)
        if (item?.status === 'SYNCING') await table.put({ ...item, status: 'PENDING', leaseOwner: null, leaseUntil: null, lastError })
      }
    })
  }

  // Run at engine start and before every push. A SYNCING item whose lease expired belongs to a
  // crashed tab, a closed app or an aborted request. It is resent with the same key only while the
  // server still remembers that key; otherwise a person decides (RECONCILE). Live leases of other
  // tabs are never touched. Also prunes acknowledged items after a day.
  async recover({ now = Date.now(), dedupeWindowMs = DEFAULT_DEDUPE_WINDOW_MS } = {}) {
    const table = this.#db.mutation_queue
    return this.#db.transaction('rw', table, async () => {
      let resent = 0, reconcile = 0
      for (const item of await table.where('status').equals('SYNCING').toArray()) {
        if ((item.leaseUntil ?? 0) > now) continue
        const sentAt = Date.parse(item.firstSentAt ?? item.queuedAt)
        const safe = Number.isFinite(sentAt) && now - sentAt < dedupeWindowMs
        await table.put({ ...item, status: safe ? 'PENDING' : 'RECONCILE', leaseOwner: null, leaseUntil: null,
          lastError: safe ? item.lastError ?? null : 'Sin confirmación del servidor; revisa si el cambio ya se aplicó antes de reenviarlo.' })
        if (safe) resent++; else reconcile++
      }
      const pruned = await table.where('status').equals('DONE').filter((i) => !i.doneAt || now - Date.parse(i.doneAt) > DONE_RETENTION_MS).delete()
        + await table.where('status').equals('DISCARDED').filter((i) => now - Date.parse(i.discardedAt ?? 0) > DISCARDED_RETENTION_MS).delete()
      return { resent, reconcile, pruned }
    })
  }

  async markDone(id) {
    await this.#db.mutation_queue.update(id, { status: 'DONE', doneAt: new Date().toISOString(), leaseOwner: null, leaseUntil: null, payload: null })
  }

  // Permanent rejection (permission, not found, invalid): retrying cannot help, a person must see it.
  async markPermanent(id, lastError) {
    const item = await this.#db.mutation_queue.get(id)
    if (!item) return
    await this.#db.mutation_queue.update(id, { status: 'FAILED', attempts: (item.attempts ?? 0) + 1, lastError: lastError ?? null, leaseOwner: null, leaseUntil: null })
  }

  async markFailed(id, lastError) {
    const item = await this.#db.mutation_queue.get(id)
    if (!item) return
    const attempts = (item.attempts ?? 0) + 1
    const status = attempts >= 3 ? 'FAILED' : 'PENDING'
    await this.#db.mutation_queue.update(id, { status, attempts, lastError: lastError ?? null, leaseOwner: null, leaseUntil: null })
  }

  async markConflict(id, lastError) {
    await this.#db.mutation_queue.update(id, { status: 'CONFLICT', lastError: lastError ?? null, leaseOwner: null, leaseUntil: null })
  }

  // pending: waiting or in flight (the engine handles them). attention: a person must act.
  async getCounts() {
    if (typeof this.#db.isOpen === 'function' && !this.#db.isOpen()) return { pending: 0, attention: 0 }
    const count = (status) => this.#db.mutation_queue.where('status').equals(status).count()
    const [pending, syncing, ...attention] = await Promise.allSettled([count('PENDING'), count('SYNCING'), ...ATTENTION_STATUSES.map(count)])
    const value = (r) => (r.status === 'fulfilled' ? r.value : 0)
    return { pending: value(pending) + value(syncing), attention: attention.reduce((sum, r) => sum + value(r), 0) }
  }

  async getPendingCount() {
    // The DB can be closed mid-poll (HMR, tab teardown, version upgrade).
    // Bail early, and use allSettled so a rejection never leaves sibling
    // promises unhandled.
    if (typeof this.#db.isOpen === 'function' && !this.#db.isOpen()) return 0
    const results = await Promise.allSettled([
      this.#db.mutation_queue.where('status').equals('PENDING').count(),
      this.#db.mutation_queue.where('status').equals('SYNCING').count(),
      this.#db.mutation_queue.where('status').equals('CONFLICT').count(),
      this.#db.mutation_queue.where('status').equals('FAILED').count(),
      this.#db.mutation_queue.where('status').equals('RECONCILE').count(),
    ])
    return results.reduce(
      (sum, r) => sum + (r.status === 'fulfilled' ? r.value : 0),
      0,
    )
  }

  async getAll({ statuses } = {}) {
    if (!statuses || statuses.length === 0) {
      return this.#db.mutation_queue.orderBy('queuedAt').toArray()
    }
    return this.#db.mutation_queue.where('status').anyOf(statuses).sortBy('queuedAt')
  }

  // A person decided not to send this change (FAILED, RECONCILE, or a conflict resolved in favour of the
  // server). The row stays as DISCARDED with who and why; the local copy drops the unsent values.
  async discard(id, { actorId = null, reason = 'discarded', serverData = null } = {}) {
    const db = this.#db
    await db.transaction('rw', [db.mutation_queue, db.offline_records, db.conflicts], async () => {
      const item = await db.mutation_queue.get(id)
      if (!item || !['FAILED', 'CONFLICT', 'RECONCILE'].includes(item.status)) return
      const at = new Date().toISOString()
      await db.mutation_queue.put({ ...item, status: 'DISCARDED', discardedAt: at, leaseOwner: null, leaseUntil: null,
        resolutions: [...(item.resolutions ?? []), { action: reason, at, by: actorId }] })
      const key = [item.moduleKey, item.entityType, item.recordId ?? item.id]
      const local = await db.offline_records.get(key)
      if (item.operation === 'CREATE' && !item.recordId) await db.offline_records.delete(key)
      else if (local && serverData) await db.offline_records.put({ ...local, data: serverData, version: serverData.updatedAt ?? local.version, dirty: false })
      else if (local) await db.offline_records.put({ ...local, data: { ...local.data, ...(item.base ?? {}) }, dirty: false })
      const conflict = await db.conflicts.get(id)
      if (conflict) await db.conflicts.put({ ...conflict, status: 'RESOLVED', resolution: reason, resolvedAt: at, resolvedBy: actorId })
    })
  }

  // A person asked to resend (FAILED, RECONCILE). The idempotency key is kept. A CONFLICT is not resent
  // as is (the server would refuse it again): it is resolved with rebase() or discard().
  async resetToRetry(id) {
    const item = await this.#db.mutation_queue.get(id)
    if (!item || item.status === 'CONFLICT') return
    await this.#db.mutation_queue.update(id, { status: 'PENDING', attempts: 0, lastError: null, leaseOwner: null, leaseUntil: null })
  }

  // Conflict resolved by applying this change on top of the server's current version: same operation
  // (same idempotency key, never applied by the server), new base. The server checks version and
  // permission again, so a further concurrent change is a new conflict, never an overwrite.
  async rebase(id, { serverData, actorId = null }) {
    const db = this.#db
    await db.transaction('rw', [db.mutation_queue, db.conflicts], async () => {
      const item = await db.mutation_queue.get(id)
      if (!item || item.status !== 'CONFLICT' || !serverData?.updatedAt) return
      const at = new Date().toISOString()
      const base = Object.fromEntries([...Object.keys(item.payload ?? {}), 'enabled'].map((key) => [key, serverData[key] ?? null]))
      await db.mutation_queue.put({ ...item, status: 'PENDING', attempts: 0, lastError: null, base, clientUpdatedAt: recordVersion(serverData),
        resolutions: [...(item.resolutions ?? []), { action: 'apply-mine', at, by: actorId, serverVersion: serverData.updatedAt }] })
      const conflict = await db.conflicts.get(id)
      if (conflict) await db.conflicts.put({ ...conflict, status: 'RESOLVED', resolution: 'apply-mine', resolvedAt: at, resolvedBy: actorId })
    })
  }
}
