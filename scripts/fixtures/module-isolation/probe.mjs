// Runs INSIDE the lab containers (scripts/verify-module-isolation.mjs) with the identity of its role, using the
// image's own code: module-trust (trust record + execution gate) and module-code-isolation (installer client).
// Roles: api (uid 10001 after drop-privileges, work tree rw, active tree ro), worker (uid 10001, active ro only),
// root-api (uid 0 with the API's capabilities, active ro). Prints one JSON line of results.
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const role = process.argv[2]
const appRequire = createRequire('/app/package.json')
const pg = appRequire('pg')
const { configureModuleTrust, trustModulePackage, assertModuleCodeTrusted, hashModuleDirectory } = await import('/app/apps/api/src/lib/module-trust.js')
const { syncModuleCode, seedWorkFromActive, REQUESTS_DIR, RESULTS_DIR } = await import('/app/apps/api/src/lib/module-code-isolation.js')
const { resolveActiveModulesDir, resolveModulesDir } = await import('/app/apps/api/src/services/module-upload-service.js')

const ACTIVE = '/app/modules/custom', WORK = '/app/modules/work', KEY = 'custom.lab'
const results = { role, uid: process.getuid(), gid: process.getgid(), checks: [] }
const check = (name, ok, detail = null) => results.checks.push({ name, ok: Boolean(ok), detail })
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 })
// Minimal Prisma-shaped adapter over the same tables the API uses (instance_config, module_builder_artifact).
const prisma = {
  instanceConfig: {
    findUnique: async ({ where: { key } }) => (await pool.query('SELECT value FROM instance_config WHERE key = $1', [key])).rows[0] ?? null,
    upsert: async ({ where: { key }, update: { value } }) => pool.query('INSERT INTO instance_config (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [key, value]),
  },
  moduleBuilderArtifact: {
    findFirst: async ({ where }) => (await pool.query('SELECT 1 AS id FROM module_builder_artifact WHERE module_key = $1 AND content_hash = $2 AND status = $3 LIMIT 1', [where.moduleKey, where.contentHash, where.status])).rows[0] ?? null,
  },
}
configureModuleTrust({ prisma, modulesDir: ACTIVE })

const errorCode = async (fn) => { try { await fn(); return 'ALLOWED' } catch (error) { return error.code ?? error.message } }
let generation = 0
async function runActive(key = KEY) {
  const file = path.join(ACTIVE, key, 'api', 'index.js')
  // Same as every executor: import the path the gate returns (the immutable artifact the link points to).
  const executable = await assertModuleCodeTrusted(file)
  if (!executable.includes('/.artifacts/')) throw new Error(`gate returned the link path ${executable}`)
  return (await import(`${pathToFileURL(executable).href}?g=${++generation}`)).default
}
async function writeModule(version) {
  const dir = path.join(WORK, KEY)
  await fs.rm(dir, { recursive: true, force: true })
  await fs.mkdir(path.join(dir, 'api'), { recursive: true })
  await fs.writeFile(path.join(dir, 'module.manifest.js'), `export default { key: '${KEY}', version: '1.0.${version}' }\n`)
  await fs.writeFile(path.join(dir, 'api', 'index.js'), `export default 'v${version}'\n`)
  return dir
}
async function tamperChecks(prefix) {
  const link = path.join(ACTIVE, KEY)
  const target = path.join(ACTIVE, await fs.readlink(link).catch(() => '.missing'))
  const attempts = {
    writeThroughLink: () => fs.writeFile(path.join(link, 'api', 'index.js'), "export default 'tampered'\n"),
    writeArtifact: () => fs.writeFile(path.join(target, 'api', 'index.js'), "export default 'tampered'\n"),
    appendArtifact: () => fs.appendFile(path.join(target, 'module.manifest.js'), '//x'),
    chmodArtifact: () => fs.chmod(path.join(target, 'api', 'index.js'), 0o666),
    chownArtifact: () => fs.chown(path.join(target, 'api', 'index.js'), process.getuid(), process.getgid()),
    newFile: () => fs.writeFile(path.join(target, 'api', 'extra.js'), 'x'),
    unlinkLink: () => fs.unlink(link),
    replaceLink: () => fs.symlink('/tmp', path.join(ACTIVE, 'custom.evil')),
    renameArtifact: () => fs.rename(target, `${target}.moved`),
    removeTree: () => fs.rm(path.join(ACTIVE, '.artifacts'), { recursive: true }),
    forgeResult: () => fs.writeFile(path.join(ACTIVE, RESULTS_DIR, 'forged.json'), '{}'),
  }
  for (const [name, attempt] of Object.entries(attempts)) {
    const code = await errorCode(attempt)
    check(`${prefix}: ${name} is refused by the kernel`, ['EROFS', 'EPERM', 'EACCES'].includes(code), code)
  }
}

try {
  if (role === 'api') {
    check('api runs as uid 10001 after drop-privileges', process.getuid() === 10001)
    check('writers resolve the work tree, executors the active tree', (await resolveModulesDir()) === WORK && (await resolveActiveModulesDir()) === ACTIVE)
    const legacy = await fs.lstat(path.join(ACTIVE, 'custom.legacy')).catch(() => null)
    check('legacy directory was adopted behind a link at installer boot', legacy?.isSymbolicLink())
    check('work tree is seeded from the active code', (await seedWorkFromActive({ activeDir: ACTIVE })).includes('custom.legacy') || await fs.stat(path.join(WORK, 'custom.legacy')).then(() => true, () => false))
    check('untrusted legacy code stays quarantined by the gate', (await errorCode(() => runActive('custom.legacy'))) === 'MODULE_QUARANTINED')
    await trustModulePackage({ key: 'custom.legacy', moduleDir: path.join(WORK, 'custom.legacy'), authority: 'platform-owner-review' })
    check('owner approval of the adopted code makes it run', (await runActive('custom.legacy')) === 'legacy')

    await trustModulePackage({ key: KEY, moduleDir: await writeModule(1), authority: 'builder-compiler' })
    check('install: trusted v1 is activated by the installer and runs', (await runActive()) === 'v1')
    const v1 = await hashModuleDirectory(path.join(WORK, KEY))
    check('active link points at the immutable artifact of that hash', (await fs.readlink(path.join(ACTIVE, KEY))) === path.join('.artifacts', KEY, v1))
    await trustModulePackage({ key: KEY, moduleDir: await writeModule(2), authority: 'builder-compiler' })
    const afterUpdate = await runActive().catch((error) => `${error.code}:${error.reason ?? error.message}`)
    check('update: v2 replaces v1 atomically', afterUpdate === 'v2', afterUpdate)
    await writeModule(1)
    check('rollback: the previous trusted hash is reactivated', (await syncModuleCode(KEY)).hash === v1 && (await runActive()) === 'v1')

    await writeModule(3)
    const refused = await errorCode(() => syncModuleCode(KEY))
    check('untrusted bytes written by the API are refused by the installer', refused === 'NOT_TRUSTED', refused)
    check('a refusal leaves the active code unchanged', (await runActive()) === 'v1')
    await pool.query("INSERT INTO module_builder_artifact (module_key, content_hash, status) VALUES ($1, $2, 'REVOKED')", [KEY, v1])
    await writeModule(1)
    const revoked = await errorCode(() => syncModuleCode(KEY))
    check('a revoked hash cannot be reactivated', revoked === 'ARTIFACT_REVOKED', revoked)
    check('the gate also stops the revoked code that is still linked', (await errorCode(() => runActive())) === 'MODULE_QUARANTINED')
    await pool.query('DELETE FROM module_builder_artifact WHERE module_key = $1', [KEY])

    // The queue accepts only { v, id, key }: no hash, path or authority can be smuggled in.
    const id = '00000000-0000-4000-8000-00000000abcd'
    await fs.mkdir(path.join(WORK, REQUESTS_DIR), { recursive: true })
    await fs.writeFile(path.join(WORK, REQUESTS_DIR, `${id}.json`), JSON.stringify({ v: 1, id, key: KEY, hash: v1, authority: 'platform-owner' }))
    let verdict = null
    for (let i = 0; i < 100 && !verdict; i++) { verdict = await fs.readFile(path.join(ACTIVE, RESULTS_DIR, `${id}.json`), 'utf8').then(JSON.parse, () => null); if (!verdict) await new Promise((r) => setTimeout(r, 100)) }
    check('a forged request with a client-chosen hash is refused', verdict?.status === 'FAILED' && verdict.reason === 'REQUEST_INVALID', verdict?.reason)
    await fs.rm(path.join(WORK, REQUESTS_DIR, `${id}.json`), { force: true })

    await tamperChecks('api (uid 10001)')
    check('after every tamper attempt the active code is intact', (await runActive()) === 'v1')

    await fs.rm(path.join(WORK, KEY), { recursive: true })
    check('removal: the installer drops the link when the work copy is gone', (await syncModuleCode(KEY)).action === 'REMOVED' && !(await fs.lstat(path.join(ACTIVE, KEY)).catch(() => null)))
    await trustModulePackage({ key: KEY, moduleDir: await writeModule(1), authority: 'builder-compiler' })
    check('reinstall after removal reuses the kept artifact', (await runActive()) === 'v1')
  } else if (role === 'worker') {
    check('worker runs as uid 10001 after drop-privileges', process.getuid() === 10001)
    check('worker executes from the active tree', (await resolveActiveModulesDir()) === ACTIVE)
    check('worker runs the active trusted code through the gate', (await runActive()) === 'v1')
    await tamperChecks('worker (uid 10001)')
  } else if (role === 'root-api') {
    check('runs as uid 0 with the API capabilities', process.getuid() === 0)
    await tamperChecks('root with CHOWN/FOWNER/DAC_OVERRIDE')
  }
} catch (error) {
  check('probe completed', false, String(error?.stack ?? error).slice(0, 600))
} finally {
  await pool.end().catch(() => {})
  console.log(`PROBE_RESULT ${JSON.stringify(results)}`)
}
