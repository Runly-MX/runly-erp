import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Hono } from 'hono'
import { createOfflinePosCompat, OFFLINE_POS_SCHEMA } from '../pos-offline-compat.js'

// Fake information_schema answer: every sentinel table, with or without the F02-E2 column.
const rows = (withRefundSource) => OFFLINE_POS_SCHEMA.map((s) => ({ table_name: s.table, column_name: s.column && !withRefundSource ? 'id' : s.column ?? 'id' }))

test('missing migration: POS routes answer 503 SCHEMA_INCOMPATIBLE with its name; re-checked after the window, cached once complete', async () => {
  let complete = false, queries = 0, clock = 0
  const compat = createOfflinePosCompat({ prisma: { $queryRaw: async () => { queries++; return rows(complete) } }, now: () => clock })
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
