// Install authority vs execution authority for module code
// (docs/superpowers/specs/2026-12-02-module-code-install-isolation-design.md).
//
// RUNLY_MODULE_CODE_ISOLATION=installer:
//   - RUNLY_MODULES_DIR is the ACTIVE tree. The API and the worker execute from it and mount it read-only;
//     it is owned by the installer (uid 10002), so they cannot write, chmod or chown it.
//   - RUNLY_MODULES_WORK_DIR is the API's own tree. Every existing write path (staging, packages, backups,
//     locks, artifact records) keeps working there, unchanged.
//   - After the API trusts a package (code authority passed), it asks the installer to make the active code
//     equal to the work copy. The installer re-hashes the bytes itself, accepts only a hash recorded as trusted
//     in the database, copies them to an immutable .artifacts/<key>/<hash> directory and switches the
//     <key> symlink atomically.
// Off (the default): one tree, today's behavior, nothing here runs.
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

export const REQUESTS_DIR = '.install-requests'
export const RESULTS_DIR = '.install-results'
// Same shape the trust gate accepts for installed custom code (module-trust.js isQuarantinedCustomModule).
export const MODULE_KEY_PATTERN = /^(custom|community)\.[\w-]{1,64}$/

export function codeIsolationEnabled(env = process.env) {
  return env.RUNLY_MODULE_CODE_ISOLATION === 'installer'
}

// The API's writable tree in isolated mode; null when isolation is off.
export function workModulesDir(env = process.env) {
  if (!codeIsolationEnabled(env)) return null
  const dir = typeof env.RUNLY_MODULES_WORK_DIR === 'string' ? env.RUNLY_MODULES_WORK_DIR.trim() : ''
  if (!dir) throw new Error('RUNLY_MODULES_WORK_DIR is required when RUNLY_MODULE_CODE_ISOLATION=installer')
  return path.resolve(dir)
}

export class ModuleCodeInstallError extends Error {
  constructor(message, details = {}) {
    super(message)
    this.name = 'ModuleCodeInstallError'
    this.code = details.code ?? 'MODULE_CODE_INSTALL_FAILED'
    this.statusCode = details.statusCode ?? 503
    this.details = details
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Asks the installer to make ACTIVE/<key> equal to WORK/<key> (or to remove it when WORK/<key> is absent)
// and waits for its verdict. The request names only the module: the installer reads the bytes and the trust
// record itself, so nothing the API says can make it activate an untrusted hash.
export async function syncModuleCode(key, { env = process.env, activeDir = env.RUNLY_MODULES_DIR, timeoutMs = 60_000, pollMs = 150 } = {}) {
  if (!codeIsolationEnabled(env)) return { status: 'SKIPPED', reason: 'ISOLATION_OFF' }
  if (!MODULE_KEY_PATTERN.test(String(key))) throw new ModuleCodeInstallError('Clave de módulo no válida para instalar código.', { code: 'MODULE_KEY_INVALID', statusCode: 400 })
  const work = workModulesDir(env)
  const active = path.resolve(activeDir)
  const id = randomUUID()
  const requests = path.join(work, REQUESTS_DIR)
  await fs.mkdir(requests, { recursive: true })
  const request = path.join(requests, `${id}.json`)
  await fs.writeFile(`${request}.tmp`, JSON.stringify({ v: 1, id, key, requestedAt: new Date().toISOString() }))
  await fs.rename(`${request}.tmp`, request)
  const result = path.join(active, RESULTS_DIR, `${id}.json`)
  const deadline = Date.now() + timeoutMs
  try {
    while (Date.now() < deadline) {
      const raw = await fs.readFile(result, 'utf8').catch(() => null)
      if (raw) {
        const verdict = JSON.parse(raw)
        if (verdict.id !== id || verdict.key !== key) throw new ModuleCodeInstallError('Respuesta del instalador inesperada.', { code: 'MODULE_INSTALLER_BAD_RESULT' })
        if (verdict.status !== 'DONE') throw new ModuleCodeInstallError(`El instalador rechazó el código de ${key}: ${verdict.reason ?? 'sin motivo'}.`, { code: verdict.reason ?? 'MODULE_CODE_INSTALL_REFUSED', statusCode: 409, verdict })
        return verdict
      }
      await sleep(pollMs)
    }
    throw new ModuleCodeInstallError('El instalador de módulos no respondió a tiempo.', { code: 'MODULE_INSTALLER_TIMEOUT' })
  } finally {
    await fs.rm(request, { force: true }).catch(() => {})
  }
}

// First boot in isolated mode: the work tree starts as a copy of the code that is already active, so the first
// publish after the switch is an update (with its rollback) rather than a fresh install.
export async function seedWorkFromActive({ env = process.env, activeDir = env.RUNLY_MODULES_DIR } = {}) {
  if (!codeIsolationEnabled(env)) return []
  const work = workModulesDir(env)
  const active = path.resolve(activeDir)
  await fs.mkdir(work, { recursive: true })
  const seeded = []
  for (const entry of await fs.readdir(active, { withFileTypes: true }).catch(() => [])) {
    if (entry.name.startsWith('.') || !MODULE_KEY_PATTERN.test(entry.name)) continue
    const target = path.join(work, entry.name)
    if (await fs.lstat(target).catch(() => null)) continue
    const source = path.join(active, entry.name)
    if (!(await fs.stat(source).then((s) => s.isDirectory(), () => false))) continue
    const temporary = `${target}.seed-${randomUUID().slice(0, 8)}`
    await copyRegularTree(source, temporary)
    await fs.rename(temporary, target)
    seeded.push(entry.name)
  }
  return seeded
}

async function copyRegularTree(from, to) {
  await fs.mkdir(to, { recursive: true, mode: 0o755 })
  for (const entry of await fs.readdir(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name), target = path.join(to, entry.name)
    if (entry.isDirectory()) await copyRegularTree(source, target)
    else if (entry.isFile()) { await fs.copyFile(source, target); await fs.chmod(target, 0o644) }
  }
}
