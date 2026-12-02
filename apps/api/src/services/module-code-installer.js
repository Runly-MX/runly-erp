// The install authority for module code (RUNLY_MODULE_CODE_ISOLATION=installer). Runs in its own container as
// uid 10002, the only identity that can write the ACTIVE tree; it never imports module code.
//
// For a request { v: 1, id, key } it:
//   1. reads WORK/<key> (read-only mount, owned by the API) with lstat only: regular files and directories, no
//      symlinks, devices or other entries, bounded count and size, a module.manifest.js at the root;
//   2. hashes exactly the bytes it copies into ACTIVE/.artifacts/<key>/.tmp-<id> (one read: what is written is
//      what is checked, so a rewrite of WORK during the copy cannot slip in);
//   3. accepts the hash only if the database trust record says it is trusted for that key and no artifact with it
//      is revoked. The API cannot ask for a hash: it can only point at a module whose trusted bytes it wrote;
//   4. makes the copy immutable (0444/0555, owned by the installer), renames it to .artifacts/<key>/<hash>, and
//      switches ACTIVE/<key> (a relative symlink) with one rename(2);
//   5. WORK/<key> absent means removal: the link goes, artifacts stay for rollback.
// Same hashing scheme as the execution gate (module-trust.js), so what it activates is what the gate verifies.
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { MODULE_KEY_PATTERN, REQUESTS_DIR, RESULTS_DIR } from '../lib/module-code-isolation.js'

export const ARTIFACTS_DIR = '.artifacts'
const SKIPPED_DIRS = new Set(['.bundle', '.git'])
export const INSTALLER_LIMITS = Object.freeze({ files: 20_000, bytes: 300 * 1024 * 1024, depth: 32, keepPerModule: 6, resultTtlMs: 60 * 60 * 1000 })
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const HEX64 = /^[0-9a-f]{64}$/

const refuse = (reason, detail = null) => Object.assign(new Error(reason), { refusal: reason, detail })
const inside = (root, target) => target === root || target.startsWith(root + path.sep)

// Regular files only, discovered with lstat (never following links); returns sorted relative paths.
async function listPackage(root) {
  const files = []
  let count = 0
  async function walk(current, depth) {
    if (depth > INSTALLER_LIMITS.depth) throw refuse('PACKAGE_TOO_DEEP')
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const absolute = path.join(current, entry.name)
      const stat = await fs.lstat(absolute)
      if (stat.isSymbolicLink()) throw refuse('SYMLINK_IN_PACKAGE', path.relative(root, absolute))
      if (stat.isDirectory()) { if (!SKIPPED_DIRS.has(entry.name)) await walk(absolute, depth + 1) } else if (stat.isFile()) {
        if (++count > INSTALLER_LIMITS.files) throw refuse('PACKAGE_TOO_MANY_FILES')
        files.push(absolute)
      } else throw refuse('UNSUPPORTED_FILE_IN_PACKAGE', path.relative(root, absolute))
    }
  }
  await walk(root, 0)
  return files.sort()
}

// Copies the listed files and returns the gate's directory hash of exactly the copied bytes.
async function copyAndHash(root, files, target) {
  const hash = createHash('sha256')
  let total = 0
  for (const file of files) {
    const bytes = await fs.readFile(file)
    total += bytes.length
    if (total > INSTALLER_LIMITS.bytes) throw refuse('PACKAGE_TOO_LARGE')
    const relative = path.relative(root, file)
    hash.update(`/${relative.split(path.sep).join('/')}`)
    hash.update(bytes)
    const out = path.join(target, relative)
    if (!inside(target, path.resolve(out))) throw refuse('PATH_ESCAPE', relative)
    await fs.mkdir(path.dirname(out), { recursive: true, mode: 0o755 })
    await fs.writeFile(out, bytes, { flag: 'wx', mode: 0o444 })
  }
  return hash.digest('hex')
}

async function hashTree(root) {
  const files = await listPackage(root)
  const hash = createHash('sha256')
  for (const file of files) {
    hash.update(`/${path.relative(root, file).split(path.sep).join('/')}`)
    hash.update(await fs.readFile(file))
  }
  return hash.digest('hex')
}

async function lockDown(dir) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name)
    if (entry.isDirectory()) await lockDown(target)
    else await fs.chmod(target, 0o444)
  }
  await fs.chmod(dir, 0o555)
}

async function unlockForRemoval(dir) {
  await fs.chmod(dir, 0o755).catch(() => {})
  for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) if (entry.isDirectory()) await unlockForRemoval(path.join(dir, entry.name))
}

export function createModuleCodeInstaller({ workDir, activeDir, readTrust, isRevoked, log = () => {}, now = () => Date.now() }) {
  const work = path.resolve(workDir), active = path.resolve(activeDir)
  const artifacts = path.join(active, ARTIFACTS_DIR)

  async function switchLink(key, hash) {
    const link = path.join(active, key)
    const current = await fs.lstat(link).catch(() => null)
    // A real directory here is a legacy install (before isolation): keep its bytes as an artifact, then link.
    if (current?.isDirectory()) await adoptDirectory(key)
    const temporary = path.join(active, `.${key}.${randomUUID().slice(0, 8)}.link`)
    await fs.symlink(path.join(ARTIFACTS_DIR, key, hash), temporary, 'dir')
    await fs.rename(temporary, link)
  }

  async function prune(key, keep) {
    const dir = path.join(artifacts, key)
    const entries = []
    for (const name of await fs.readdir(dir).catch(() => [])) {
      if (!HEX64.test(name) || name === keep) continue
      const stat = await fs.stat(path.join(dir, name)).catch(() => null)
      if (stat) entries.push({ name, at: stat.mtimeMs })
    }
    entries.sort((a, b) => b.at - a.at)
    for (const { name } of entries.slice(INSTALLER_LIMITS.keepPerModule - 1)) {
      const target = path.join(dir, name)
      await unlockForRemoval(target)
      await fs.rm(target, { recursive: true, force: true })
    }
  }

  async function sync(key) {
    if (!MODULE_KEY_PATTERN.test(key)) throw refuse('MODULE_KEY_INVALID')
    const source = path.join(work, key)
    const stat = await fs.lstat(source).catch(() => null)
    if (!stat) {
      await fs.rm(path.join(active, key), { force: true })
      return { action: 'REMOVED', hash: null }
    }
    if (!stat.isDirectory()) throw refuse('WORK_NOT_A_DIRECTORY')
    if (!inside(work, await fs.realpath(source))) throw refuse('PATH_ESCAPE')
    const files = await listPackage(source)
    if (!files.includes(path.join(source, 'module.manifest.js'))) throw refuse('MANIFEST_MISSING')
    await fs.mkdir(path.join(artifacts, key), { recursive: true, mode: 0o755 })
    const temporary = path.join(artifacts, key, `.tmp-${randomUUID()}`)
    try {
      const hash = await copyAndHash(source, files, temporary)
      const trust = await readTrust(key)
      if (trust?.state !== 'trusted' || !Array.isArray(trust.trustedHashes) || !trust.trustedHashes.includes(hash)) throw refuse('NOT_TRUSTED', hash)
      if (await isRevoked(key, hash)) throw refuse('ARTIFACT_REVOKED', hash)
      const target = path.join(artifacts, key, hash)
      if (await fs.lstat(target).catch(() => null)) {
        // Content-addressed: an existing directory must still hold exactly these bytes.
        if ((await hashTree(target).catch(() => null)) !== hash) {
          await unlockForRemoval(target)
          await fs.rename(target, path.join(artifacts, key, `.corrupt-${hash}-${randomUUID().slice(0, 8)}`))
        }
      }
      if (!(await fs.lstat(target).catch(() => null))) {
        await lockDown(temporary)
        await fs.rename(temporary, target)
      }
      if ((await hashTree(target)) !== hash) throw refuse('ARTIFACT_VERIFICATION_FAILED', hash)
      await switchLink(key, hash)
      await prune(key, hash).catch((error) => log('prune', key, error.message))
      return { action: 'ACTIVATED', hash }
    } finally {
      await unlockForRemoval(temporary)
      await fs.rm(temporary, { recursive: true, force: true }).catch(() => {})
    }
  }

  // A pre-isolation directory becomes an artifact named by its own hash (trusted or not: the execution gate still
  // decides whether it runs), and the module path becomes a link to it.
  async function adoptDirectory(key) {
    const dir = path.join(active, key)
    const hash = await hashTree(dir)
    await fs.mkdir(path.join(artifacts, key), { recursive: true, mode: 0o755 })
    const target = path.join(artifacts, key, hash)
    if (await fs.lstat(target).catch(() => null)) {
      await fs.rename(dir, path.join(artifacts, key, `.adopted-duplicate-${randomUUID().slice(0, 8)}`))
    } else {
      await fs.rename(dir, target)
      await lockDown(target)
    }
    const temporary = path.join(active, `.${key}.${randomUUID().slice(0, 8)}.link`)
    await fs.symlink(path.join(ARTIFACTS_DIR, key, hash), temporary, 'dir')
    await fs.rename(temporary, dir)
    return hash
  }

  // Boot: adopt legacy directories; report links whose artifact no longer matches its name (the gate keeps
  // refusing them; restoring is a new sync from WORK).
  async function adoptAndVerify() {
    await fs.mkdir(path.join(active, RESULTS_DIR), { recursive: true, mode: 0o755 })
    const report = { adopted: [], verified: [], mismatched: [] }
    for (const entry of await fs.readdir(active, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || !MODULE_KEY_PATTERN.test(entry.name)) continue
      const link = path.join(active, entry.name)
      const stat = await fs.lstat(link)
      if (stat.isDirectory()) { report.adopted.push({ key: entry.name, hash: await adoptDirectory(entry.name) }); continue }
      if (!stat.isSymbolicLink()) continue
      const target = await fs.readlink(link)
      const hash = path.basename(target)
      const ok = HEX64.test(hash) && path.normalize(target) === path.join(ARTIFACTS_DIR, entry.name, hash) && (await hashTree(link).catch(() => null)) === hash
      ;(ok ? report.verified : report.mismatched).push({ key: entry.name, hash })
    }
    return report
  }

  async function writeResult(result) {
    const dir = path.join(active, RESULTS_DIR)
    await fs.mkdir(dir, { recursive: true, mode: 0o755 })
    const file = path.join(dir, `${result.id}.json`)
    await fs.writeFile(`${file}.tmp`, JSON.stringify(result), { mode: 0o644 })
    await fs.rename(`${file}.tmp`, file)
  }

  // One pass over the request queue. Requests are processed in name order, one at a time; a request whose result
  // exists is skipped (the API deletes its request after reading the result).
  async function processPending() {
    const handled = []
    const dir = path.join(work, REQUESTS_DIR)
    for (const name of (await fs.readdir(dir).catch(() => [])).filter((n) => n.endsWith('.json')).sort()) {
      const id = name.slice(0, -5)
      if (!REQUEST_ID.test(id) || await fs.lstat(path.join(active, RESULTS_DIR, name)).catch(() => null)) continue
      let request = null
      try {
        const file = path.join(dir, name)
        const stat = await fs.lstat(file)
        if (!stat.isFile() || stat.size > 4096) throw refuse('REQUEST_INVALID')
        request = JSON.parse(await fs.readFile(file, 'utf8'))
        if (request?.v !== 1 || request.id !== id || typeof request.key !== 'string' || Object.keys(request).some((k) => !['v', 'id', 'key', 'requestedAt'].includes(k))) throw refuse('REQUEST_INVALID')
        const outcome = await sync(request.key)
        await writeResult({ id, key: request.key, status: 'DONE', ...outcome, at: new Date(now()).toISOString() })
        log('done', request.key, outcome.action, outcome.hash)
      } catch (error) {
        const reason = error.refusal ?? 'INSTALLER_ERROR'
        await writeResult({ id, key: request?.key ?? null, status: 'FAILED', reason, detail: error.refusal ? error.detail : String(error.message).slice(0, 200), at: new Date(now()).toISOString() })
        log('failed', request?.key ?? id, reason)
      }
      handled.push(id)
    }
    await expireResults()
    return handled
  }

  async function expireResults() {
    const dir = path.join(active, RESULTS_DIR)
    for (const name of await fs.readdir(dir).catch(() => [])) {
      const stat = await fs.stat(path.join(dir, name)).catch(() => null)
      if (stat && now() - stat.mtimeMs > INSTALLER_LIMITS.resultTtlMs) await fs.rm(path.join(dir, name), { force: true })
    }
  }

  return { sync, adoptAndVerify, adoptDirectory, processPending }
}

// Database reads through plain SQL so the installer depends on no generated client: the trust record the API
// writes after a code authority (module-trust.js) and the revocation state of Phase 6 artifacts.
export function createInstallerDatabase(pool) {
  return {
    async readTrust(key) {
      const { rows } = await pool.query('SELECT value FROM instance_config WHERE key = $1', [`module.trust.${key}`])
      try { const record = JSON.parse(rows[0]?.value ?? 'null'); return record?.v === 1 ? record : null } catch { return null }
    },
    async isRevoked(key, hash) {
      const { rows } = await pool.query("SELECT 1 FROM module_builder_artifact WHERE module_key = $1 AND content_hash = $2 AND status = 'REVOKED' LIMIT 1", [key, hash])
      return rows.length > 0
    },
  }
}
