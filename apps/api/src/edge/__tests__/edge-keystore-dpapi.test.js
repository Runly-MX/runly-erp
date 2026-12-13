// F03-E checkpoint 0: Edge private keys under Windows DPAPI (CurrentUser of the service account). Windows only.
// Cross-account refusal needs a second Windows account (not created here: see the F03-E report, blocked evidence).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { initEdge, loadEdge } from '../edge-runtime.js'
import { createKeyStore, createFileKeyStore } from '../edge-keystore.js'
import { createBackup, openBackup, generateRecoveryKey } from '../edge-backup.js'

const win = process.platform === 'win32'

test('DPAPI store: keys protected at rest, bound to their entry, and backups stay recoverable without DPAPI', { skip: !win && 'Windows only' }, async context => {
  const root = mkdtempSync(join(tmpdir(), 'edge-dpapi-'))
  context.after(() => { assert.equal(dirname(root), tmpdir()); rmSync(root, { recursive: true }) })
  const cfg = new Map()
  const prisma = { instanceConfig: { findUnique: async ({ where }) => (cfg.has(where.key) ? { value: cfg.get(where.key) } : null), upsert: async ({ where, create }) => cfg.set(where.key, create.value) }, $queryRaw: async () => [{ id: randomUUID() }] }
  const dataDir = join(root, 'data'), custodyFile = join(root, 'custody.json')
  process.env.RUNLY_EDGE_KEYSTORE = 'dpapi'
  try { await initEdge({ dataDir, custodyFile, prisma, companyId: randomUUID(), outletId: randomUUID(), name: 'Lab', mode: 'HYBRID' }) } finally { delete process.env.RUNLY_EDGE_KEYSTORE }
  const ks = createKeyStore(dataDir)
  for (const f of ['secrets/signing.key', 'secrets/ca.key']) {
    const raw = readFileSync(join(dataDir, f), 'utf8')
    assert.ok(raw.startsWith('RUNLY-DPAPI/1\n') && !raw.includes('PRIVATE KEY') && !raw.includes('MC4CAQAw'), `${f} is not readable as a key on disk`)
    assert.ok(ks.protectedEntry(f))
  }
  const edge = await loadEdge({ dataDir, prisma })
  assert.equal(edge.identity.mode, 'HYBRID', 'the service account opens its own keys')
  // A protected entry copied over another one does not open (per-entry entropy).
  const swapped = join(root, 'swap')
  for (const f of ['edge.json', 'secrets/signing.key', 'secrets/ca.key']) { createFileKeyStore(swapped).write(f, Buffer.from('x')) ; copyFileSync(join(dataDir, f), join(swapped, f)) }
  copyFileSync(join(dataDir, 'secrets/ca.key'), join(swapped, 'secrets/signing.key'))
  assert.throws(() => createKeyStore(swapped).read('secrets/signing.key'), { code: 'KEYSTORE_DPAPI_FAILED' })
  // Tampered blob: refused, never a wrong key.
  const t = readFileSync(join(dataDir, 'secrets/ca.key'), 'latin1'); writeFileSync(join(swapped, 'secrets/ca.key'), t.slice(0, -8) + 'AAAAAAA=', 'latin1')
  assert.throws(() => createKeyStore(swapped).read('secrets/ca.key'), { code: 'KEYSTORE_DPAPI_FAILED' })
  // The backup holds the keys encrypted to the independent recovery key: openable on a machine without these DPAPI keys.
  const rk = generateRecoveryKey()
  const b = await createBackup({ outDir: join(root, 'b'), edge, keyStore: ks, dump: Buffer.from('PGDMP x'), recipient: rk.public, schema: 'h' })
  const opened = await openBackup({ file: b.file, custody: JSON.parse(readFileSync(custodyFile, 'utf8')), recovery: rk.private })
  assert.ok(opened.files['secrets/signing.key'].toString().trim() === edge.signingPkcs8, 'backup carries the plain key under the recovery key, not the DPAPI blob')
})
