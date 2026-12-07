import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Hono } from 'hono'
import { createOfflinePosCompat, OFFLINE_POS_SCHEMA } from '../pos-offline-compat.js'

// Fake information_schema answer: every sentinel table, with or without the F02-E2 column.
const rows = (withRefundSource) => OFFLINE_POS_SCHEMA.map((s) => ({ table_name: s.table, column_name: s.column && !withRefundSource ? 'id' : s.column ?? 'id' }))
// Answers each of the checker's queries: schema sentinels, migration history presence, failed migrations.
const fakeDb = (schemaRows, failed = []) => async (s) => {
  const sql = s.join('?')
  if (sql.includes('to_regclass')) return [{ history: true }]
  if (sql.includes('_prisma_migrations')) return failed.map((migration_name) => ({ migration_name }))
  return schemaRows()
}

test('missing migration: POS routes answer 503 SCHEMA_INCOMPATIBLE with its name; re-checked after the window, cached once complete', async () => {
  let complete = false, queries = 0, clock = 0
  const db = fakeDb(() => rows(complete))
  const compat = createOfflinePosCompat({ prisma: { $queryRaw: async (s) => { queries++; return db(s) } }, now: () => clock })
  const app = new Hono(); app.use('/pos/*', compat.guard); app.get('/pos/x', (c) => c.json({ ok: true })); app.get('/contacts', (c) => c.json({ ok: true }))
  let r = await app.request('/pos/x')
  assert.equal(r.status, 503)
  const body = await r.json()
  assert.equal(body.code, 'SCHEMA_INCOMPATIBLE'); assert.deepEqual(body.missing, ['20270203000000_pos_offline_refunds'])
  assert.equal((await app.request('/contacts')).status, 200, 'other modules keep working')
  complete = true
  assert.equal((await app.request('/pos/x')).status, 503, 'within the recheck window the last answer stands')
  clock += 31_000
  assert.equal((await app.request('/pos/x')).status, 200, 'applying the migration needs no restart')
  const n = queries; await app.request('/pos/x'); await app.request('/pos/x')
  assert.equal(queries, n, 'a complete schema is not queried again')
})

test('a failing check is a 503 SCHEMA_CHECK_FAILED, never a silent pass', async () => {
  const compat = createOfflinePosCompat({ prisma: { $queryRaw: async () => { throw new Error('db down') } } })
  const app = new Hono(); app.use('/pos/*', compat.guard); app.get('/pos/x', (c) => c.json({ ok: true }))
  const r = await app.request('/pos/x')
  assert.equal(r.status, 503); assert.equal((await r.json()).code, 'SCHEMA_CHECK_FAILED')
})

test('F03-A: a failed, unresolved migration blocks the POS routes even when every sentinel exists (partial application)', async () => {
  const failed = ['20270210000000_some_partial_migration']
  const compat = createOfflinePosCompat({ prisma: { $queryRaw: fakeDb(() => rows(true), failed) }, now: () => 0 })
  const app = new Hono(); app.use('/pos/*', compat.guard); app.get('/pos/x', (c) => c.json({ ok: true }))
  const r = await app.request('/pos/x')
  assert.equal(r.status, 503)
  const body = await r.json()
  assert.equal(body.code, 'SCHEMA_INCOMPATIBLE'); assert.deepEqual(body.failed, failed); assert.deepEqual(body.missing, [])
  failed.length = 0
  assert.equal((await compat.check()).ok, false, 'not cached as complete while it was failing (re-checked after the window)')
})
