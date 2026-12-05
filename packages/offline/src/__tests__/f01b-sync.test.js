// F01-B: the local copy follows the server (deletions, withdrawn permission, schema upgrade) and a
// conflict is resolved by a person without losing or duplicating the operation.
import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import { RunlyOfflineDatabase } from '../db.js'
import { SyncEngine } from '../sync-engine.js'
import { createOfflineTransport } from '../offline-transport.js'
import { offlineDatabaseName } from '../offline-scope.js'

const CO = '01900000-0000-7000-8000-0000000000c1'
const SESSION = { companyId: CO, userProfile: { id: 'u1', permissions: ['contacts.contacts.update'] } }
let n = 0
const rec = (id, extra = {}) => ({ moduleKey: 'runly.contacts', entityType: 'contact', id, data: { id, companyId: CO, name: id, updatedAt: '2026-06-01T00:00:00.000Z', ...extra }, version: '2026-06-01T00:00:00.000Z', deleted: false })
const pullResponse = (records, extra = {}) => ({ ok: true, json: async () => ({ records, nextCursor: '2026-06-02T00:00:00.000Z', hasMore: false, readable: ['runly.contacts/contact'], ...extra }) })
const engine = (db, fetchImpl) => new SyncEngine({ db, apiBaseUrl: 'http://api.test', getToken: async () => 'tok', companyId: CO, fetchImpl })

describe('F01-B sync', () => {
  let db
  beforeEach(async () => { db = new RunlyOfflineDatabase(`f01b-${++n}`); await db.open() })
  afterEach(async () => { await db.delete().catch(() => {}) })

  it('the periodic full pull removes records deleted on the server; incremental pulls keep them', async () => {
    await engine(db, async () => pullResponse([rec('a'), rec('b')])).pull({ modules: ['runly.contacts'] })
    let urls = []
    await engine(db, async (url) => { urls.push(url); return pullResponse([rec('a')]) }).pull({ modules: ['runly.contacts'] })
    assert.ok(urls[0].includes('cursor='), 'second pull is incremental')
    assert.equal(await db.offline_records.count(), 2)
    urls = []
    await engine(db, async (url) => { urls.push(url); return pullResponse([rec('a')]) }).pull({ modules: ['runly.contacts'], now: Date.now() + 25 * 3_600_000 })
    assert.ok(!urls[0].includes('cursor='), 'after 24 h the pull starts over')
    assert.deepEqual((await db.offline_records.toArray()).map((r) => r.id), ['a'])
  })

  it('a local change still waiting to be sent survives the sweep', async () => {
    await engine(db, async () => pullResponse([rec('a')])).pull({ modules: ['runly.contacts'] })
    await db.offline_records.put({ ...(await db.offline_records.get(['runly.contacts', 'contact', 'a'])), dirty: true, pulledAt: '2000-01-01' })
    await engine(db, async () => pullResponse([])).pull({ modules: ['runly.contacts'], now: Date.now() + 25 * 3_600_000 })
    assert.ok(await db.offline_records.get(['runly.contacts', 'contact', 'a']))
  })

  it('withdrawn permission: the server stops listing the entity and the device drops its copy and coverage', async () => {
    const e = engine(db, async () => pullResponse([rec('a')]))
    await e.pull({ modules: ['runly.contacts'] })
    await engine(db, async () => pullResponse([], { readable: [] })).pull({ modules: ['runly.contacts'] })
    assert.equal(await db.offline_records.count(), 0)
    assert.equal(await e.coverage({ moduleKey: 'runly.contacts', entityType: 'contact' }), null)
  })

  it('scenario 23: a database from F01-A (per-entity cursors, no pull metadata) gets a full pull and sweep', async () => {
    await db.sync_state.put({ moduleKey: 'runly.contacts', entityType: 'contact', serverCursor: '2026-01-01T00:00:00Z', lastPullAt: '2026-01-01T00:00:00Z' })
    await db.offline_records.put({ ...rec('stale'), pulledAt: '2026-01-01T00:00:00Z', dirty: false })
    let url
    await engine(db, async (u) => { url = u; return pullResponse([rec('a')]) }).pull({ modules: ['runly.contacts'] })
    assert.ok(!url.includes('cursor='))
    assert.deepEqual((await db.offline_records.toArray()).map((r) => r.id), ['a'])
  })

  it('an interrupted first download is partial, and resumes from its last page', async () => {
    const e = engine(db, async () => ({ ok: true, json: async () => ({ records: [rec('a')], nextCursor: 'c1', hasMore: true, readable: ['runly.contacts/contact'] }) }))
    // Page cap reached on every call: the copy never completes, coverage says so.
    const first = await e.pull({ modules: ['runly.contacts'] })
    assert.equal(first.complete, false)
    assert.equal((await e.coverage({ moduleKey: 'runly.contacts', entityType: 'contact' })).complete, false)
    let url
    await engine(db, async (u) => { url = u; return pullResponse([rec('b')]) }).pull({ modules: ['runly.contacts'] })
    assert.ok(url.includes('cursor=c1'), 'resumes the interrupted full pull')
    assert.equal((await e.coverage({ moduleKey: 'runly.contacts', entityType: 'contact' })).complete, true)
  })

  it('scenario 15: a conflict resolved by applying the local change resends the same operation on the new base', async () => {
    const transport = createOfflineTransport({ db, getSession: async () => SESSION })
    await db.offline_records.put({ ...rec('c', { phone: '1', enabled: true }), companyId: CO, dirty: false })
    await transport.queue('/contacts/c', { method: 'PUT', body: JSON.stringify({ phone: '2' }) })
    const server = { id: 'c', companyId: CO, name: 'c', phone: '9', enabled: true, updatedAt: '2026-06-03T00:00:00.000Z' }
    const sent = []
    const answer = (status, extra = {}) => async (_u, o) => {
      const body = JSON.parse(o.body); sent.push(body.mutations[0])
      return { ok: true, json: async () => ({ results: [{ idempotencyKey: body.mutations[0].idempotencyKey, status, record: server, ...extra }] }) }
    }
    await engine(db, answer('CONFLICT', { conflict: { reason: 'CHANGED', fields: ['phone'] } })).push()
    const [item] = await db.mutation_queue.toArray()
    const conflict = await db.conflicts.get(item.id)
    assert.deepEqual([conflict.baseData.phone, conflict.localData.phone, conflict.serverData.phone, conflict.fields], ['1', '2', '9', ['phone']])

    await transport.mutationQueue.rebase(item.id, { serverData: conflict.serverData, actorId: 'u1' })
    await engine(db, answer('OK')).push()
    assert.equal(sent[1].idempotencyKey, sent[0].idempotencyKey, 'same operation identity')
    assert.equal(sent[1].clientUpdatedAt, server.updatedAt)
    assert.equal(sent[1].base.phone, '9')
    const done = await db.mutation_queue.get(item.id)
    assert.equal(done.status, 'DONE')
    assert.equal(done.resolutions[0].action, 'apply-mine')
    assert.equal((await db.conflicts.get(item.id)).status, 'RESOLVED')
  })

  it('a conflict resolved in favour of the server keeps the attempt on record and shows the server version', async () => {
    const transport = createOfflineTransport({ db, getSession: async () => SESSION })
    await db.offline_records.put({ ...rec('d', { phone: '1' }), companyId: CO, dirty: false })
    await transport.queue('/contacts/d', { method: 'PUT', body: JSON.stringify({ phone: '2' }) })
    const [item] = await db.mutation_queue.toArray()
    await db.mutation_queue.update(item.id, { status: 'CONFLICT' })
    await transport.mutationQueue.discard(item.id, { actorId: 'u1', reason: 'keep-server', serverData: { id: 'd', phone: '9', updatedAt: 'x' } })
    const kept = await db.mutation_queue.get(item.id)
    assert.equal(kept.status, 'DISCARDED')
    assert.equal(kept.payload.phone, '2')
    const local = await db.offline_records.get(['runly.contacts', 'contact', 'd'])
    assert.equal(local.data.phone, '9')
    assert.equal(local.dirty, false)
  })

  it('scenario 22: two tabs editing one record offline at the same time produce one operation', async () => {
    await db.offline_records.put({ ...rec('e', { phone: '1', email: 'a' }), companyId: CO, dirty: false })
    const other = new RunlyOfflineDatabase(db.name)
    await other.open()
    const t1 = createOfflineTransport({ db, getSession: async () => SESSION })
    const t2 = createOfflineTransport({ db: other, getSession: async () => SESSION })
    await Promise.all([
      t1.queue('/contacts/e', { method: 'PUT', body: JSON.stringify({ phone: '2' }) }),
      t2.queue('/contacts/e', { method: 'PUT', body: JSON.stringify({ email: 'b' }) }),
    ])
    other.close()
    const items = await db.mutation_queue.toArray()
    assert.equal(items.length, 1)
    assert.deepEqual(items[0].payload, { phone: '2', email: 'b' })
    assert.deepEqual({ phone: items[0].base.phone, email: items[0].base.email }, { phone: '1', email: 'a' })
  })

  it('scenarios 16-18: company, user and instance each get their own database', () => {
    const names = new Set([
      offlineDatabaseName({ apiBaseUrl: 'http://a.test', userId: 'u1', companyId: 'c1' }),
      offlineDatabaseName({ apiBaseUrl: 'http://a.test', userId: 'u1', companyId: 'c2' }),
      offlineDatabaseName({ apiBaseUrl: 'http://a.test', userId: 'u2', companyId: 'c1' }),
      offlineDatabaseName({ apiBaseUrl: 'http://b.test', userId: 'u1', companyId: 'c1' }),
    ])
    assert.equal(names.size, 4)
  })
})
