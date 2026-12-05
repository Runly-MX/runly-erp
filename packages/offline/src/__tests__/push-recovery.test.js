// F01-A: pending operations are never stranded, duplicated or silently dropped.
import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import { RunlyOfflineDatabase } from '../db.js'
import { SyncEngine } from '../sync-engine.js'
import { MutationQueue, LEASE_MS } from '../mutation-queue.js'

const COMPANY = '01900000-0000-7000-8000-000000000001'
let n = 0

// Minimal server with the real contract: one application per idempotency key.
function fakeServer({ dedupeWindowHours = 720 } = {}) {
  const applied = new Map()
  const requests = []
  return {
    applied, requests,
    handle(body, status = 'OK') {
      requests.push(body.mutations.map((m) => m.idempotencyKey))
      const results = body.mutations.map((m) => {
        if (!applied.has(m.idempotencyKey)) applied.set(m.idempotencyKey, { id: `srv-${applied.size + 1}`, companyId: COMPANY, ...m.payload })
        return { idempotencyKey: m.idempotencyKey, status, record: applied.get(m.idempotencyKey) }
      })
      return { ok: true, status: 200, json: async () => ({ results, dedupeWindowHours }) }
    },
  }
}

async function enqueue(db, i, extra = {}) {
  const id = `m-${i}`
  await new MutationQueue({ db }).enqueue({ id, idempotencyKey: `k-${i}`, moduleKey: 'runly.contacts', entityType: 'contact',
    operation: 'CREATE', payload: { name: `C${i}` }, companyId: COMPANY, userId: 'u1', ...extra })
  return id
}

const engine = (db, fetchImpl) => new SyncEngine({ db, apiBaseUrl: 'http://api.test', getToken: async () => 'tok', companyId: COMPANY, fetchImpl })

describe('push recovery', () => {
  let db
  beforeEach(async () => { db = new RunlyOfflineDatabase(`push-recovery-${++n}`); await db.open() })
  afterEach(async () => { await db.delete().catch(() => {}) })

  it('a network drop during the request leaves the operation pending with the same key and no spent retry', async () => {
    const id = await enqueue(db, 1)
    await assert.rejects(() => engine(db, async () => { throw new TypeError('Failed to fetch') }).push())
    const row = await db.mutation_queue.get(id)
    assert.equal(row.status, 'PENDING')
    assert.equal(row.idempotencyKey, 'k-1')
    assert.equal(row.attempts, 0)
  })

  it('a lost response is resent with the same identity and the server applies it once', async () => {
    const server = fakeServer()
    const id = await enqueue(db, 2)
    // Server applies, then the connection dies before the answer arrives.
    await assert.rejects(() => engine(db, async (_u, o) => { server.handle(JSON.parse(o.body)); throw new TypeError('reset') }).push())
    const result = await engine(db, async (_u, o) => server.handle(JSON.parse(o.body))).push()
    assert.deepEqual(result, { pushed: 1, failed: 0 })
    assert.deepEqual(server.requests, [['k-2'], ['k-2']])
    assert.equal(server.applied.size, 1)
    assert.equal((await db.mutation_queue.get(id)).status, 'DONE')
  })

  it('an engine restart recovers operations stranded in flight, but never steals a live lease', async () => {
    const stale = await enqueue(db, 3)
    const live = await enqueue(db, 4)
    const now = Date.now()
    await db.mutation_queue.update(stale, { status: 'SYNCING', leaseUntil: now - 1, firstSentAt: new Date(now - 60_000).toISOString() })
    await db.mutation_queue.update(live, { status: 'SYNCING', leaseUntil: now + LEASE_MS, firstSentAt: new Date(now).toISOString() })
    // Pre-fix rows stuck in SYNCING have no lease at all: also recovered.
    const legacy = await enqueue(db, 5)
    await db.mutation_queue.update(legacy, { status: 'SYNCING' })
    const server = fakeServer()
    await engine(db, async (_u, o) => server.handle(JSON.parse(o.body))).push()
    assert.equal((await db.mutation_queue.get(stale)).status, 'DONE')
    assert.equal((await db.mutation_queue.get(legacy)).status, 'DONE')
    assert.equal((await db.mutation_queue.get(live)).status, 'SYNCING')
  })

  it('an operation in flight longer than the server remembers keys asks for a person instead of resending', async () => {
    const id = await enqueue(db, 6)
    await db.sync_state.put({ moduleKey: '_meta', entityType: 'push', dedupeWindowHours: 72 })
    await db.mutation_queue.update(id, { status: 'SYNCING', leaseUntil: 1, firstSentAt: new Date(Date.now() - 80 * 3_600_000).toISOString() })
    const fetched = []
    await engine(db, async (_u, o) => { fetched.push(o); return fakeServer().handle(JSON.parse(o.body)) }).push()
    assert.equal(fetched.length, 0)
    const row = await db.mutation_queue.get(id)
    assert.equal(row.status, 'RECONCILE')
    assert.ok(row.lastError)
    assert.deepEqual(await new MutationQueue({ db }).getCounts(), { pending: 0, attention: 1 })
    // A person may resend: the identity is kept.
    await new MutationQueue({ db }).resetToRetry(id)
    assert.equal((await db.mutation_queue.get(id)).idempotencyKey, 'k-6')
  })

  it('permanent rejections are visible at once, retryable errors keep retrying, nothing is deleted', async () => {
    const denied = await enqueue(db, 7)
    const transient = await enqueue(db, 8)
    const statuses = { 'k-7': 'PERMISSION_DENIED', 'k-8': 'ERROR' }
    await engine(db, async (_u, o) => ({ ok: true, json: async () => ({ results: JSON.parse(o.body).mutations.map((m) => ({ idempotencyKey: m.idempotencyKey, status: statuses[m.idempotencyKey] })) }) })).push()
    assert.equal((await db.mutation_queue.get(denied)).status, 'FAILED')
    assert.equal((await db.mutation_queue.get(transient)).status, 'PENDING')
    assert.deepEqual(await new MutationQueue({ db }).getCounts(), { pending: 1, attention: 1 })
  })

  it('an expired session releases the batch without spending retries', async () => {
    const id = await enqueue(db, 9)
    await assert.rejects(() => engine(db, async () => ({ ok: false, status: 401, json: async () => ({}) })).push(), /401/)
    const row = await db.mutation_queue.get(id)
    assert.equal(row.status, 'PENDING')
    assert.equal(row.attempts, 0)
  })

  it('items the server did not answer go back to pending', async () => {
    const a = await enqueue(db, 10)
    const b = await enqueue(db, 11)
    await engine(db, async () => ({ ok: true, json: async () => ({ results: [{ idempotencyKey: 'k-10', status: 'OK', record: { id: 'x', companyId: COMPANY } }] }) })).push()
    assert.equal((await db.mutation_queue.get(a)).status, 'DONE')
    assert.equal((await db.mutation_queue.get(b)).status, 'PENDING')
  })

  it('two tabs pushing at once send every operation exactly once', async () => {
    for (let i = 20; i < 30; i++) await enqueue(db, i)
    const server = fakeServer()
    const slow = async (_u, o) => { await new Promise((r) => setTimeout(r, 20)); return server.handle(JSON.parse(o.body)) }
    const other = new RunlyOfflineDatabase(db.name)
    await other.open()
    await Promise.all([engine(db, slow).push(), engine(other, slow).push()])
    other.close()
    const sent = server.requests.flat()
    assert.equal(sent.length, 10)
    assert.equal(new Set(sent).size, 10)
    assert.equal(await db.mutation_queue.where('status').equals('DONE').count(), 10)
  })

  it('a confirmed CREATE replaces its provisional local record with the server one', async () => {
    const id = await enqueue(db, 40)
    await db.offline_records.put({ moduleKey: 'runly.contacts', entityType: 'contact', id, data: { id, name: 'C40' }, dirty: true })
    await engine(db, async (_u, o) => fakeServer().handle(JSON.parse(o.body))).push()
    assert.equal(await db.offline_records.get(['runly.contacts', 'contact', id]), undefined)
    assert.equal((await db.offline_records.get(['runly.contacts', 'contact', 'srv-1'])).dirty, false)
  })
})
