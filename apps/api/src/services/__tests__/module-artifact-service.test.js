import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { manifestDrift } from '../module-artifact-service.js'
import { manifestModuleDirectory, hashModuleDirectory, configureModuleTrust, trustModulePackage, assertModuleCodeTrusted } from '../../lib/module-trust.js'

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'artifact-'))
  const dir = path.join(root, 'custom.demo')
  await fs.mkdir(path.join(dir, 'api'), { recursive: true })
  await fs.writeFile(path.join(dir, 'module.manifest.js'), 'export default {}\n')
  await fs.writeFile(path.join(dir, 'api', 'index.js'), 'export const a = 1\n')
  return { root, dir }
}

test('the manifest hash equals the trust hash and lists every file with its digest', async () => {
  const { root, dir } = await fixture()
  const manifest = await manifestModuleDirectory(dir)
  assert.equal(manifest.hash, await hashModuleDirectory(dir))
  assert.deepEqual(manifest.files.map((f) => f.path), ['/api/index.js', '/module.manifest.js'])
  assert.ok(manifest.files.every((f) => /^[0-9a-f]{64}$/.test(f.sha256) && f.size > 0))
  await fs.rm(root, { recursive: true, force: true })
})

test('drift names missing, changed and extra files by path', async () => {
  const { root, dir } = await fixture()
  const before = await manifestModuleDirectory(dir)
  await fs.writeFile(path.join(dir, 'api', 'index.js'), 'export const a = 2\n')
  await fs.writeFile(path.join(dir, 'extra.js'), 'x')
  await fs.rm(path.join(dir, 'module.manifest.js'))
  const after = await manifestModuleDirectory(dir)
  assert.deepEqual(manifestDrift(before.files, after.files), { missing: ['/module.manifest.js'], changed: ['/api/index.js'], extra: ['/extra.js'] })
  await fs.rm(root, { recursive: true, force: true })
})

test('execution is gated on a hash computed from the bytes: a same-size rewrite with restored timestamps is refused at once', async () => {
  const { root, dir } = await fixture()
  const store = new Map()
  const prisma = { instanceConfig: { findUnique: async ({ where }) => (store.has(where.key) ? { value: store.get(where.key) } : null), upsert: async ({ where, create }) => { store.set(where.key, create.value); return create } } }
  configureModuleTrust({ prisma, modulesDir: root })
  await trustModulePackage({ key: 'custom.demo', moduleDir: dir, authority: 'test' })
  await assertModuleCodeTrusted(path.join(dir, 'api', 'index.js'))
  const file = path.join(dir, 'api', 'index.js')
  const stat = await fs.stat(file)
  await fs.writeFile(file, 'export const a = 9\n')
  await fs.utimes(file, stat.atime, stat.mtime)
  // The cheap memo of the first call may still answer for a moment; a new process view (configure) must refuse.
  configureModuleTrust({ prisma, modulesDir: root })
  await assert.rejects(assertModuleCodeTrusted(file), { code: 'MODULE_QUARANTINED' })
  await fs.rm(root, { recursive: true, force: true })
})

test('a revoked artifact quarantines the module even though its bytes were trusted', async () => {
  const { root, dir } = await fixture()
  const store = new Map()
  const { hash } = await manifestModuleDirectory(dir)
  let revoked = false
  const prisma = {
    instanceConfig: { findUnique: async ({ where }) => (store.has(where.key) ? { value: store.get(where.key) } : null), upsert: async ({ where, create }) => { store.set(where.key, create.value); return create } },
    moduleBuilderArtifact: { findFirst: async ({ where }) => (revoked && where.contentHash === hash && where.status === 'REVOKED' ? { id: 'a1' } : null) },
  }
  configureModuleTrust({ prisma, modulesDir: root })
  await trustModulePackage({ key: 'custom.demo', moduleDir: dir, authority: 'test' })
  await assertModuleCodeTrusted(path.join(dir, 'api', 'index.js'))
  revoked = true
  configureModuleTrust({ prisma, modulesDir: root })
  await assert.rejects(assertModuleCodeTrusted(path.join(dir, 'api', 'index.js')), (e) => e.code === 'MODULE_QUARANTINED' && e.reason === 'ARTIFACT_REVOKED')
  await fs.rm(root, { recursive: true, force: true })
})
