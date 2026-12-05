import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import { RunlyOfflineDatabase } from '../db.js'
import { createOfflineTransport, parseMutationRoute } from '../offline-transport.js'

let dbCounter = 0
function makeDb() {
  return new RunlyOfflineDatabase(`test-transport-${++dbCounter}`)
}

const SESSION = {
  companyId: 'co-1',
  userProfile: { id: 'u-1' },
  accessToken: 'tok',
}

describe('offline company scope', () => {
  it('rejects a request for another company before storing any mutation', async () => {
    const transport = createOfflineTransport({ db: {}, getSession: async () => SESSION })
    await assert.rejects(transport.queue('/contacts', {
      method: 'POST', headers: { 'X-Runly-Company-Id': 'other-company' }, body: JSON.stringify({ name: 'Example' }),
    }), /no coincide/)
  })
})

describe('parseMutationRoute', () => {
  it('maps POST /contacts to runly.contacts CREATE', () => {
    const result = parseMutationRoute('/contacts', 'POST')
    assert.deepEqual(result, { moduleKey: 'runly.contacts', entityType: 'contact', operation: 'CREATE', recordId: null })
  })

  it('maps PUT /contacts/:id to runly.contacts UPDATE', () => {
    const result = parseMutationRoute('/contacts/abc-123', 'PUT')
    assert.deepEqual(result, { moduleKey: 'runly.contacts', entityType: 'contact', operation: 'UPDATE', recordId: 'abc-123' })
  })

  it('returns null for unmapped paths', () => {
    const result = parseMutationRoute('/finance/accounts', 'POST')
    assert.equal(result, null)
  })

  it('does not queue modules without an OFFLINE_WRITE declaration (F01-B)', () => {
    for (const [path, method] of [['/fleet/vehicles', 'POST'], ['/catalog/products', 'POST'], ['/catalog/products/p1', 'PATCH'],
      ['/catalog/categories', 'POST'], ['/hr/employees', 'POST'], ['/hr/departments/d1', 'PUT'], ['/contacts/c1/enabled', 'PATCH']]) {
      assert.equal(parseMutationRoute(path, method), null, `${method} ${path}`)
    }
  })
})

describe('createOfflineTransport.queue', () => {
  let db
  let transport

  beforeEach(async () => {
    db = makeDb()
    await db.open()
    transport = createOfflineTransport({ db, getSession: async () => SESSION })
  })

  afterEach(async () => {
    await db.delete().catch(() => {})
  })

  it('queue enqueues mutation with PENDING status for a CREATE', async () => {
    const result = await transport.queue('/contacts', {
      method: 'POST',
      body: JSON.stringify({ name: 'Ana', type: 'person' }),
    })
    assert.ok(result?.queued)
    const items = await db.mutation_queue.toArray()
    assert.equal(items.length, 1)
    assert.equal(items[0].status, 'PENDING')
    assert.equal(items[0].moduleKey, 'runly.contacts')
    assert.equal(items[0].operation, 'CREATE')
  })

  it('queue returns null for non-mutation methods (GET)', async () => {
    const result = await transport.queue('/contacts', { method: 'GET' })
    assert.equal(result, null)
    const items = await db.mutation_queue.toArray()
    assert.equal(items.length, 0)
  })

  it('CREATE enqueues mutation AND inserts optimistic record into offline_records with dirty: true', async () => {
    await transport.queue('/contacts', {
      method: 'POST',
      body: JSON.stringify({ name: 'Bob', type: 'company' }),
    })
    const items = await db.mutation_queue.toArray()
    assert.equal(items.length, 1)
    const queuedId = items[0].id
    const localRecord = await db.offline_records.where('[moduleKey+entityType+id]').equals(['runly.contacts', 'contact', queuedId]).first()
    assert.ok(localRecord)
    assert.equal(localRecord.dirty, true)
    assert.equal(localRecord.data.name, 'Bob')
  })

  it('UPDATE patches existing offline_record with dirty: true', async () => {
    const existingId = 'existing-c1'
    await db.offline_records.put({
      moduleKey: 'runly.contacts',
      entityType: 'contact',
      id: existingId,
      data: { id: existingId, name: 'Old Name', companyId: 'co-1' },
      version: '2026-06-06T00:00:00Z',
      pulledAt: '2026-06-06T00:00:00Z',
      companyId: 'co-1',
      dirty: false,
    })
    await transport.queue(`/contacts/${existingId}`, {
      method: 'PUT',
      body: JSON.stringify({ name: 'New Name' }),
    })
    const updated = await db.offline_records.where('[moduleKey+entityType+id]').equals(['runly.contacts', 'contact', existingId]).first()
    assert.ok(updated)
    assert.equal(updated.dirty, true)
    assert.equal(updated.data.name, 'New Name')
  })

  it('UPDATE mutation stores clientUpdatedAt from existing offline record', async () => {
    const existingUpdatedAt = '2026-06-06T09:00:00.000Z'
    await db.offline_records.put({
      moduleKey: 'runly.contacts',
      entityType: 'contact',
      id: 'c-existing',
      data: { id: 'c-existing', name: 'Old Name', companyId: 'co-1', updatedAt: existingUpdatedAt },
      version: existingUpdatedAt,
      pulledAt: existingUpdatedAt,
      companyId: 'co-1',
      dirty: false,
    })

    await transport.queue('/contacts/c-existing', {
      method: 'PUT',
      body: JSON.stringify({ name: 'New Name' }),
    })

    const items = await db.mutation_queue.toArray()
    assert.equal(items.length, 1)
    assert.equal(items[0].clientUpdatedAt, existingUpdatedAt)
  })

  it('CREATE mutation stores clientUpdatedAt as null', async () => {
    await transport.queue('/contacts', {
      method: 'POST',
      body: JSON.stringify({ name: 'Brand New' }),
    })

    const items = await db.mutation_queue.toArray()
    assert.equal(items.length, 1)
    assert.equal(items[0].clientUpdatedAt, null)
  })

  it('an UPDATE of a record never downloaded is refused: there is no version to base it on', async () => {
    await assert.rejects(transport.queue('/contacts/nonexistent-id', { method: 'PUT', body: JSON.stringify({ name: 'X' }) }),
      (err) => err.code === 'OFFLINE_RECORD_UNAVAILABLE')
    assert.equal(await db.mutation_queue.count(), 0)
    assert.equal(await db.offline_records.count(), 0)
  })

  it('an UPDATE keeps the values it started from as its base, plus the record state', async () => {
    await db.offline_records.put({ moduleKey: 'runly.contacts', entityType: 'contact', id: 'c2',
      data: { id: 'c2', name: 'Old', email: 'a@x.mx', enabled: true, updatedAt: '2026-06-06T09:00:00.000Z' }, companyId: 'co-1', dirty: false })
    await transport.queue('/contacts/c2', { method: 'PUT', body: JSON.stringify({ name: 'New' }) })
    const [item] = await db.mutation_queue.toArray()
    assert.deepEqual(item.base, { name: 'Old', enabled: true })
  })

  it('two offline edits of one record become one operation that keeps the original base', async () => {
    await db.offline_records.put({ moduleKey: 'runly.contacts', entityType: 'contact', id: 'c3',
      data: { id: 'c3', name: 'Old', phone: '1', updatedAt: '2026-06-06T09:00:00.000Z' }, companyId: 'co-1', dirty: false })
    await transport.queue('/contacts/c3', { method: 'PUT', body: JSON.stringify({ name: 'A' }) })
    await transport.queue('/contacts/c3', { method: 'PUT', body: JSON.stringify({ name: 'B', phone: '2' }) })
    const items = await db.mutation_queue.toArray()
    assert.equal(items.length, 1)
    assert.deepEqual(items[0].payload, { name: 'B', phone: '2' })
    assert.deepEqual(items[0].base, { name: 'Old', phone: '1', enabled: null })
  })

  it('editing a record created offline and not yet sent folds the edit into the creation', async () => {
    const { id } = await transport.queue('/contacts', { method: 'POST', body: JSON.stringify({ name: 'Nuevo', type: 'person' }) })
    await transport.queue(`/contacts/${id}`, { method: 'PUT', body: JSON.stringify({ name: 'Nuevo editado' }) })
    const items = await db.mutation_queue.toArray()
    assert.equal(items.length, 1)
    assert.equal(items[0].operation, 'CREATE')
    assert.equal(items[0].payload.name, 'Nuevo editado')
  })
})
