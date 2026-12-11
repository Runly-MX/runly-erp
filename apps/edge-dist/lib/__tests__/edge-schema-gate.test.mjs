// F04-A (carry-over of F03-E): the Edge host must refuse to run on a database whose schema is NEWER than its binary
// (SCHEMA_TOO_NEW) instead of "repairing" it, and must tell a newer schema apart from a partial one and from pending work.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrationState } from '../edge-migrations.mjs'

const dir = mkdtempSync(join(tmpdir(), 'edge-gate-'))
const file = (n) => ({ file: `prisma/migrations/${n}/migration.sql` })
writeFileSync(join(dir, 'migrations.manifest.json'), JSON.stringify({ files: [file('20260101_a'), file('20260102_b'), { file: 'prisma/migrations/migration_lock.toml' }] }))
const db = (rows) => async (sql) => (/to_regclass/.test(sql) ? [{ e: true }] : rows)
const done = (n) => ({ migration_name: n, finished_at: '2026-01-01', rolled_back_at: null })

test('a database that applied a migration this binary does not know is newerThanBinary and not compatible', async () => {
  const st = await migrationState({ query: db([done('20260101_a'), done('20260102_b'), done('20270301_from_a_newer_release')]), dir })
  assert.deepEqual(st.newerThanBinary, ['20270301_from_a_newer_release'])
  assert.equal(st.compatible, false)
  assert.deepEqual(st.pending, [])
})

test('older schema is only "pending" and a half-applied one is "failed": neither is reported as newer', async () => {
  const older = await migrationState({ query: db([done('20260101_a')]), dir })
  assert.deepEqual([older.pending, older.newerThanBinary.length, older.failed.length], [['20260102_b'], 0, 0])
  const partial = await migrationState({ query: db([done('20260101_a'), { migration_name: '20260102_b', finished_at: null, rolled_back_at: null }]), dir })
  assert.deepEqual([partial.failed, partial.newerThanBinary.length], [['20260102_b'], 0])
  const same = await migrationState({ query: db([done('20260101_a'), done('20260102_b')]), dir })
  assert.equal(same.compatible, true)
})
