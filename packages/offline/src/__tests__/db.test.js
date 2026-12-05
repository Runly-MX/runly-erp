import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import { RunlyOfflineDatabase } from '../db.js'

let db

before(async () => {
  db = new RunlyOfflineDatabase('test-runly-offline')
  await db.open()
})

after(async () => {
  await db.delete()
})

test('db - opens without error', async () => {
  assert.equal(db.isOpen(), true)
})

test('db - has offline_records table', () => {
  assert.ok(db.offline_records, 'offline_records table must exist')
})

test('db - has mutation_queue table', () => {
  assert.ok(db.mutation_queue, 'mutation_queue table must exist')
})

test('db - has sync_state table', () => {
  assert.ok(db.sync_state, 'sync_state table must exist')
})

test('db - session_vault table no longer exists', () => {
  assert.equal(db.session_vault, undefined)
})

test('db - has conflicts table', () => {
  assert.ok(db.conflicts, 'conflicts table must exist')
})

test('db - has _query_cache table', () => {
  assert.ok(db._query_cache, '_query_cache table must exist')
})

test('offline_records - can put and get a record', async () => {
  await db.offline_records.put({
    moduleKey: 'runly.contacts',
    entityType: 'contact',
    id: 'test-id-1',
    data: { name: 'Raul' },
    version: new Date().toISOString(),
    pulledAt: new Date().toISOString(),
    companyId: 'company-1',
    dirty: false,
  })
  const row = await db.offline_records.get(['runly.contacts', 'contact', 'test-id-1'])
  assert.equal(row.data.name, 'Raul')
})

test('mutation_queue - can put and get a mutation', async () => {
  await db.mutation_queue.put({
    id: 'mut-1',
    idempotencyKey: 'idem-1',
    moduleKey: 'runly.contacts',
    entityType: 'contact',
    recordId: null,
    operation: 'CREATE',
    payload: { name: 'New Contact' },
    status: 'PENDING',
    queuedAt: new Date().toISOString(),
    attempts: 0,
    lastError: null,
    companyId: 'company-1',
    userId: 'user-1',
  })
  const row = await db.mutation_queue.get('mut-1')
  assert.equal(row.operation, 'CREATE')
  assert.equal(row.status, 'PENDING')
})

test('sync_state - can put and get cursor', async () => {
  await db.sync_state.put({
    moduleKey: 'runly.contacts',
    entityType: 'contact',
    lastPullAt: new Date().toISOString(),
    serverCursor: '2026-06-06T00:00:00Z',
    schemaVersion: '0.1.0',
  })
  const row = await db.sync_state.get(['runly.contacts', 'contact'])
  assert.equal(row.schemaVersion, '0.1.0')
})

test('upgrade to v3 deletes stored tokens and keeps pending work and conflicts', async () => {
  const Dexie = (await import('dexie')).default
  const name = 'test-vault-upgrade'
  const legacy = new Dexie(name)
  legacy.version(2).stores({
    offline_records: '[moduleKey+entityType+id], moduleKey, entityType, companyId, dirty, pulledAt',
    mutation_queue: 'id, status, moduleKey, entityType, queuedAt, companyId, userId',
    sync_state: '[moduleKey+entityType]', session_vault: 'id',
    conflicts: 'id, status, moduleKey, entityType, recordId, detectedAt, mutationId', _query_cache: 'id',
  })
  await legacy.session_vault.put({ id: 'current', accessToken: 'tok', refreshToken: 'ref' })
  await legacy.mutation_queue.put({ id: 'm1', status: 'PENDING', queuedAt: 1 })
  await legacy.conflicts.put({ id: 'c1', status: 'PENDING' })
  legacy.close()
  const upgraded = new RunlyOfflineDatabase(name)
  await upgraded.open()
  assert.ok(!upgraded.tables.some((t) => t.name === 'session_vault'))
  assert.equal(await upgraded.mutation_queue.count(), 1)
  assert.equal(await upgraded.conflicts.count(), 1)
  await upgraded.delete()
})

test('conflicts - can put and get a conflict', async () => {
  await db.conflicts.put({
    id: 'conflict-1',
    status: 'PENDING',
    moduleKey: 'runly.contacts',
    entityType: 'contact',
    recordId: 'rec-1',
    localData: { name: 'Local' },
    serverData: { name: 'Server' },
    detectedAt: new Date().toISOString(),
  })
  const row = await db.conflicts.get('conflict-1')
  assert.equal(row.status, 'PENDING')
  assert.equal(row.moduleKey, 'runly.contacts')
})

test('_query_cache - can put and get cached client', async () => {
  await db._query_cache.put({
    id: 'persisted',
    data: { buster: 'v1', timestamp: Date.now(), clientState: { queries: [] } },
  })
  const row = await db._query_cache.get('persisted')
  assert.equal(row.data.buster, 'v1')
})
