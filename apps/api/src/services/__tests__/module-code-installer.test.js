import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createModuleCodeInstaller } from '../module-code-installer.js'
import { hashModuleDirectory } from '../../lib/module-trust.js'
import { REQUESTS_DIR, RESULTS_DIR, seedWorkFromActive, syncModuleCode } from '../../lib/module-code-isolation.js'

// The installer runs on Linux (its own container); Windows without Developer Mode cannot create symlinks.
const skip = process.platform === 'win32' && 'symlinks need Linux (the installer container)'
const KEY = 'custom.activos'

async function lab() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mci-'))
  const work = path.join(root, 'work'), active = path.join(root, 'active')
  await fs.mkdir(work); await fs.mkdir(active)
  const trust = new Map(), revoked = new Set()
  const installer = createModuleCodeInstaller({ workDir: work, activeDir: active, readTrust: async (key) => trust.get(key) ?? null, isRevoked: async (key, hash) => revoked.has(`${key}:${hash}`) })
  const write = async (files) => {
    await fs.rm(path.join(work, KEY), { recursive: true, force: true })
    for (const [file, content] of Object.entries(files)) { await fs.mkdir(path.dirname(path.join(work, KEY, file)), { recursive: true }); await fs.writeFile(path.join(work, KEY, file), content) }
    return hashModuleDirectory(path.join(work, KEY))
  }
  const trustHash = (hash) => trust.set(KEY, { v: 1, state: 'trusted', trustedHashes: [hash, ...(trust.get(KEY)?.trustedHashes ?? [])] })
  const cleanup = async () => { await fs.chmod(root, 0o755); await import('node:child_process').then(({ execFileSync }) => execFileSync('chmod', ['-R', 'u+w', root])); await fs.rm(root, { recursive: true, force: true }) }
  return { root, work, active, installer, write, trustHash, trust, revoked, cleanup }
}

test('installs only trusted bytes into an immutable content-addressed directory behind an atomic link; update, rollback and removal', { skip }, async () => {
  const l = await lab()
  try {
    const v1 = await l.write({ 'module.manifest.js': 'export default {}', 'api/index.js': 'export default 1' })
    await assert.rejects(l.installer.sync(KEY), { refusal: 'NOT_TRUSTED' }, 'bytes without a trust record never become active')
    assert.equal(await fs.lstat(path.join(l.active, KEY)).catch(() => null), null)
    l.trustHash(v1)
    assert.deepEqual(await l.installer.sync(KEY), { action: 'ACTIVATED', hash: v1 })
    const link = path.join(l.active, KEY)
    assert.ok((await fs.lstat(link)).isSymbolicLink())
    assert.equal(await fs.readlink(link), path.join('.artifacts', KEY, v1))
    assert.equal(await hashModuleDirectory(link), v1, 'the execution gate hashes the same bytes through the link')
    const stat = await fs.stat(path.join(link, 'api/index.js'))
    assert.equal(stat.mode & 0o777, 0o444)
    assert.equal((await fs.stat(link)).mode & 0o777, 0o555)

    const v2 = await l.write({ 'module.manifest.js': 'export default {}', 'api/index.js': 'export default 2' })
    l.trustHash(v2)
    assert.equal((await l.installer.sync(KEY)).hash, v2)
    assert.equal(await hashModuleDirectory(link), v2)
    assert.equal(await hashModuleDirectory(path.join(l.active, '.artifacts', KEY, v1)), v1, 'the previous version is kept for rollback')

    await l.write({ 'module.manifest.js': 'export default {}', 'api/index.js': 'export default 1' })
    assert.equal((await l.installer.sync(KEY)).hash, v1, 'rollback to a still-trusted hash reuses its artifact')
    l.revoked.add(`${KEY}:${v1}`)
    await assert.rejects(l.installer.sync(KEY), { refusal: 'ARTIFACT_REVOKED' })
    assert.equal(await hashModuleDirectory(link), v1, 'a refused request leaves the active code as it was')

    await fs.rm(path.join(l.work, KEY), { recursive: true })
    assert.deepEqual(await l.installer.sync(KEY), { action: 'REMOVED', hash: null })
    assert.equal(await fs.lstat(link).catch(() => null), null)
  } finally { await l.cleanup() }
})

test('the installer is not a path to arbitrary code: untrusted, linked, special, escaping or malformed requests are refused', { skip }, async () => {
  const l = await lab()
  try {
    const good = await l.write({ 'module.manifest.js': 'export default {}' })
    l.trustHash(good)
    await l.write({ 'module.manifest.js': 'export default {}', 'evil.js': 'x' })
    await assert.rejects(l.installer.sync(KEY), { refusal: 'NOT_TRUSTED' }, 'a trusted record for other bytes does not cover these')
    await l.write({ 'module.manifest.js': 'export default {}' })
    await fs.symlink('/etc', path.join(l.work, KEY, 'escape'))
    await assert.rejects(l.installer.sync(KEY), { refusal: 'SYMLINK_IN_PACKAGE' })
    await l.write({ 'api/index.js': 'x' })
    await assert.rejects(l.installer.sync(KEY), { refusal: 'MANIFEST_MISSING' })
    await fs.rm(path.join(l.work, KEY), { recursive: true })
    await fs.symlink(path.join(l.root, 'active'), path.join(l.work, KEY))
    await assert.rejects(l.installer.sync(KEY), { refusal: 'WORK_NOT_A_DIRECTORY' })
    for (const key of ['../etc', 'custom.a/../../x', 'official.core', '.artifacts']) await assert.rejects(l.installer.sync(key), { refusal: 'MODULE_KEY_INVALID' })

    // Queue: a malformed request gets a FAILED verdict; extra fields (a client-chosen hash) are refused.
    const requests = path.join(l.work, REQUESTS_DIR)
    await fs.mkdir(requests)
    const id = '00000000-0000-4000-8000-000000000001', id2 = '00000000-0000-4000-8000-000000000002'
    await fs.writeFile(path.join(requests, `${id}.json`), JSON.stringify({ v: 1, id, key: KEY, hash: good }))
    await fs.writeFile(path.join(requests, `${id2}.json`), JSON.stringify({ v: 1, id: id2, key: '../../tmp' }))
    await fs.writeFile(path.join(requests, 'not-an-id.json'), '{}')
    assert.deepEqual(await l.installer.processPending(), [id, id2])
    const verdict = JSON.parse(await fs.readFile(path.join(l.active, RESULTS_DIR, `${id}.json`), 'utf8'))
    assert.deepEqual([verdict.status, verdict.reason], ['FAILED', 'REQUEST_INVALID'])
    assert.equal(JSON.parse(await fs.readFile(path.join(l.active, RESULTS_DIR, `${id2}.json`), 'utf8')).reason, 'MODULE_KEY_INVALID')
    assert.deepEqual(await l.installer.processPending(), [], 'a request with a verdict is not processed again')
  } finally { await l.cleanup() }
})

test('legacy directories are adopted as artifacts behind links; the API client waits for the verdict and seeds its work tree', { skip }, async () => {
  const l = await lab()
  try {
    await fs.mkdir(path.join(l.active, KEY, 'api'), { recursive: true })
    await fs.writeFile(path.join(l.active, KEY, 'module.manifest.js'), 'export default {}')
    await fs.writeFile(path.join(l.active, KEY, 'api/index.js'), 'legacy')
    const hash = await hashModuleDirectory(path.join(l.active, KEY))
    const report = await l.installer.adoptAndVerify()
    assert.deepEqual(report.adopted, [{ key: KEY, hash }])
    assert.ok((await fs.lstat(path.join(l.active, KEY))).isSymbolicLink())
    assert.deepEqual((await l.installer.adoptAndVerify()).verified, [{ key: KEY, hash }])

    const env = { RUNLY_MODULE_CODE_ISOLATION: 'installer', RUNLY_MODULES_WORK_DIR: l.work, RUNLY_MODULES_DIR: l.active }
    assert.deepEqual(await seedWorkFromActive({ env }), [KEY])
    assert.equal(await hashModuleDirectory(path.join(l.work, KEY)), hash)
    l.trustHash(hash)
    const pending = syncModuleCode(KEY, { env, pollMs: 20, timeoutMs: 5000 })
    let verdict = null
    for (let i = 0; i < 50 && !verdict; i++) { await l.installer.processPending(); verdict = await Promise.race([pending, new Promise((r) => setTimeout(() => r(null), 20))]) }
    assert.equal(verdict.status, 'DONE')
    assert.equal(verdict.hash, hash)
    assert.deepEqual(await fs.readdir(path.join(l.work, REQUESTS_DIR)), [], 'the API removes its request once answered')
    l.trust.delete(KEY)
    await fs.writeFile(path.join(l.work, KEY, 'api/index.js'), 'changed')
    const refused = syncModuleCode(KEY, { env, pollMs: 20, timeoutMs: 5000 }).catch((error) => error)
    await new Promise((r) => setTimeout(r, 50)); await l.installer.processPending()
    assert.equal((await refused).code, 'NOT_TRUSTED')
    assert.deepEqual(await syncModuleCode(KEY, { env: {} }), { status: 'SKIPPED', reason: 'ISOLATION_OFF' })
  } finally { await l.cleanup() }
})
