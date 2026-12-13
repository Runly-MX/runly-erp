// F03-D checkpoint 3: backup format. Round trip, and every refusal happens before anything is decrypted or written.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { initEdge, loadEdge } from '../edge-runtime.js'
import { createBackup, openBackup, pruneBackups, generateRecoveryKey } from '../edge-backup.js'
import { createFileKeyStore } from '../edge-keystore.js'

async function edgeAt(root) {
  const cfg = new Map()
  const prisma = {
    instanceConfig: { findUnique: async ({ where }) => (cfg.has(where.key) ? { value: cfg.get(where.key) } : null), upsert: async ({ where, create }) => cfg.set(where.key, create.value) },
    $queryRaw: async () => [{ id: randomUUID() }],
  }
  const dataDir = join(root, 'data'), custodyFile = join(root, 'custody.json')
  await initEdge({ dataDir, custodyFile, prisma, companyId: randomUUID(), outletId: randomUUID(), name: 'Lab', mode: 'HYBRID' })
  return { edge: await loadEdge({ dataDir, prisma }), dataDir, custody: JSON.parse(readFileSync(custodyFile, 'utf8')) }
}

test('backup round trip; damaged, foreign, wrong recovery key and retention', async t => {
  const root = mkdtempSync(join(tmpdir(), 'edge-backup-')), out = join(root, 'backups')
  t.after(() => { assert.equal(dirname(root), tmpdir()); rmSync(root, { recursive: true }) })
  const a = await edgeAt(join(root, 'a')), other = await edgeAt(join(root, 'b'))
  const rk = generateRecoveryKey(), wrong = generateRecoveryKey()
  const dump = Buffer.from('PGDMP synthetic database bytes')
  const b = await createBackup({ outDir: out, edge: a.edge, keyStore: createFileKeyStore(a.dataDir), dump, recipient: rk.public, schema: 'h1', now: 1000 })
  assert.ok(!readFileSync(b.file, 'utf8').includes('PGDMP'), 'database bytes are not in clear')

  const opened = await openBackup({ file: b.file, custody: a.custody, recovery: rk.private })
  assert.deepEqual(opened.dump, dump)
  assert.deepEqual(opened.files['secrets/signing.key'], readFileSync(join(a.dataDir, 'secrets', 'signing.key')))

  const code = (p) => p.then(() => 'OPENED', (e) => e.code)
  assert.equal(await code(openBackup({ file: b.file, custody: other.custody, recovery: rk.private })), 'BACKUP_OTHER_EDGE')
  assert.equal(await code(openBackup({ file: b.file, custody: a.custody, recovery: wrong.private })), 'RECOVERY_KEY_MISMATCH')
  await assert.rejects(createBackup({ outDir: out, edge: a.edge, keyStore: createFileKeyStore(a.dataDir), dump, recipient: rk.private, schema: 'h1' }), { code: 'RECOVERY_KEY_INVALID' })

  const doc = JSON.parse(readFileSync(b.file, 'utf8'))
  const flip = (s) => (s[10] === 'A' ? 'B' : 'A')
  const damaged = join(root, 'damaged.rbk'), forged = join(root, 'forged.rbk')
  writeFileSync(damaged, JSON.stringify({ ...doc, ct: doc.ct.slice(0, 10) + flip(doc.ct) + doc.ct.slice(11) }))
  writeFileSync(forged, JSON.stringify({ ...doc, manifest: doc.manifest.replace('"createdAt":1000', '"createdAt":2000') }))
  assert.equal(await code(openBackup({ file: damaged, custody: a.custody, recovery: rk.private })), 'BACKUP_DAMAGED')
  assert.equal(await code(openBackup({ file: forged, custody: a.custody, recovery: rk.private })), 'BACKUP_SIGNATURE_INVALID')
  writeFileSync(join(root, 'truncated.rbk'), readFileSync(b.file, 'utf8').slice(0, 500))
  assert.equal(await code(openBackup({ file: join(root, 'truncated.rbk'), custody: a.custody, recovery: rk.private })), 'BACKUP_DAMAGED')

  for (const at of [2000, 3000]) await createBackup({ outDir: out, edge: a.edge, keyStore: createFileKeyStore(a.dataDir), dump, recipient: rk.public, schema: 'h1', now: at })
  await createBackup({ outDir: out, edge: other.edge, keyStore: createFileKeyStore(other.dataDir), dump, recipient: rk.public, schema: 'h1', now: 500 })
  const r = pruneBackups({ dir: out, edgeId: a.edge.identity.edgeId, keep: 2 })
  assert.equal(r.removed.length, 1)
  assert.equal(readdirSync(out).length, 3, "two of this Edge's newest backups plus the other Edge's backup, untouched")
})
