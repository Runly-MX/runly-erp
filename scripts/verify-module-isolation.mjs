#!/usr/bin/env node
// Real-container verification of isolated module code install (RUNLY_MODULE_CODE_ISOLATION=installer).
//
//   node scripts/verify-module-isolation.mjs --image <candidate api image>
//
// One disposable lab, labelled and always removed: a network, PostgreSQL 17, two named volumes (ACTIVE, WORK:
// real Linux ownership, unlike a Windows bind mount), the ownership one-shot, the installer (uid 10002) and probes
// with the API (uid 10001 via the image's drop-privileges.sh), worker and root-with-API-capabilities identities.
// The containers use the exact options of infra/installer/docker-compose.module-isolation.yml.
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : null }
const image = arg('image')
if (!image) { console.error('--image <candidate api image> is required'); process.exit(2) }
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const probeDir = path.join(repo, 'scripts', 'fixtures', 'module-isolation')
const id = `rmi-${randomBytes(3).toString('hex')}`
const label = ['--label', `runly.verification=${id}`]
const names = { net: `${id}-net`, db: `${id}-db`, active: `${id}-active`, work: `${id}-work`, installer: `${id}-installer` }
const password = randomBytes(12).toString('hex')
const dbUrl = `postgresql://postgres:${password}@${names.db}:5432/postgres`
const docker = (args, options = {}) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options }).trim()
const tryDocker = (args) => spawnSync('docker', args, { encoding: 'utf8' })
const LEAST = ['--cap-drop', 'ALL', '--cap-add', 'CHOWN', '--cap-add', 'FOWNER', '--cap-add', 'DAC_OVERRIDE', '--cap-add', 'SETUID', '--cap-add', 'SETGID', '--security-opt', 'no-new-privileges:true']
const ISOLATION_ENV = ['-e', 'RUNLY_MODULE_CODE_ISOLATION=installer', '-e', 'RUNLY_MODULES_DIR=/app/modules/custom', '-e', 'RUNLY_PROJECT_ROOT=/app']
const probe = []
let failed = 0

function probeRun(role, extra) {
  const out = tryDocker(['run', '--rm', ...label, '--network', names.net, ...extra, '-v', `${probeDir}:/probe:ro`, '-e', `DATABASE_URL=${dbUrl}`, image, 'node', '/probe/probe.mjs', role])
  const line = `${out.stdout}`.split('\n').find((l) => l.startsWith('PROBE_RESULT '))
  if (!line) throw new Error(`probe ${role} produced no result: ${out.stderr.slice(-1500)}`)
  const result = JSON.parse(line.slice('PROBE_RESULT '.length))
  probe.push(result)
  for (const c of result.checks) { if (!c.ok) failed++; console.log(`${c.ok ? 'PASS' : 'FAIL'} [${role}] ${c.name}${c.detail ? ` (${c.detail})` : ''}`) }
}

try {
  docker(['network', 'create', ...label, names.net])
  for (const v of [names.active, names.work]) docker(['volume', 'create', ...label, v])
  docker(['run', '-d', ...label, '--name', names.db, '--network', names.net, '-e', `POSTGRES_PASSWORD=${password}`, 'postgres:17'])
  for (let i = 0; i < 60; i++) { if (tryDocker(['exec', names.db, 'pg_isready', '-U', 'postgres']).status === 0) break; await new Promise((r) => setTimeout(r, 1000)) }
  await new Promise((r) => setTimeout(r, 1500))
  // Same tables and columns the installer and the trust gate read (prisma/schema.prisma: instance_config, module_builder_artifact).
  docker(['exec', names.db, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c',
    "CREATE TABLE instance_config (key text PRIMARY KEY, value text NOT NULL); CREATE TABLE module_builder_artifact (id serial PRIMARY KEY, module_key text NOT NULL, content_hash text NOT NULL, status text NOT NULL DEFAULT 'CANDIDATE');"])

  // An existing (pre-isolation) installation: a real module directory in the active tree, owned by the API uid.
  docker(['run', '--rm', ...label, '-v', `${names.active}:/a`, '--entrypoint', '/bin/sh', image, '-ec',
    "mkdir -p /a/custom.legacy/api && printf \"export default { key: 'custom.legacy' }\\n\" > /a/custom.legacy/module.manifest.js && printf \"export default 'legacy'\\n\" > /a/custom.legacy/api/index.js && chown -R 10001:10001 /a"])

  // runly-module-ownership (exact overlay command and capabilities).
  docker(['run', '--rm', ...label, '--user', '0:0', '--cap-drop', 'ALL', '--cap-add', 'CHOWN', '--security-opt', 'no-new-privileges:true', '--network', 'none',
    '-v', `${names.active}:/app/modules/custom`, '-v', `${names.work}:/app/modules/work`, '--entrypoint', '/bin/sh', image, '-ec',
    'mkdir -p /app/modules/custom /app/modules/work\nchown -R -h 10002:10002 /app/modules/custom\nchown -R -h 10001:10001 /app/modules/work'])

  // The installer refuses to start as root (it would not be a separate authority).
  const asRoot = tryDocker(['run', '--rm', ...label, '--network', names.net, '--user', '0:0', ...ISOLATION_ENV, '-e', 'RUNLY_MODULES_WORK_DIR=/app/modules/work', '-e', `DATABASE_URL=${dbUrl}`, '-w', '/app', '--entrypoint', 'node', image, 'apps/api/src/module-installer.js'])
  const refusedRoot = asRoot.status !== 0 && /refusing to run as root/.test(asRoot.stderr)
  if (!refusedRoot) failed++
  console.log(`${refusedRoot ? 'PASS' : 'FAIL'} [installer] refuses to run as root`)

  // runly-module-installer (exact overlay options).
  docker(['run', '-d', ...label, '--name', names.installer, '--network', names.net, '--user', '10002:10002', '-w', '/app', '--entrypoint', 'node',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--read-only', '--tmpfs', '/tmp', ...ISOLATION_ENV, '-e', 'RUNLY_MODULES_WORK_DIR=/app/modules/work', '-e', `DATABASE_URL=${dbUrl}`,
    '-v', `${names.active}:/app/modules/custom`, '-v', `${names.work}:/app/modules/work:ro`, image, 'apps/api/src/module-installer.js'])
  await new Promise((r) => setTimeout(r, 3000))

  // API: starts as root, drop-privileges.sh hands only the work tree (and bundles) to 10001, then drops root.
  probeRun('api', [...LEAST, '--entrypoint', '/drop-privileges.sh', ...ISOLATION_ENV, '-e', 'RUNLY_MODULES_WORK_DIR=/app/modules/work',
    '-v', `${names.active}:/app/modules/custom:ro`, '-v', `${names.work}:/app/modules/work`])
  probeRun('worker', [...LEAST, '--entrypoint', '/drop-privileges.sh', ...ISOLATION_ENV, '-v', `${names.active}:/app/modules/custom:ro`])
  probeRun('root-api', [...LEAST, '--user', '0:0', '--entrypoint', '', ...ISOLATION_ENV, '-v', `${names.active}:/app/modules/custom:ro`])

  // Ownership as seen from the host side of the volume: everything in ACTIVE belongs to the installer.
  const owners = docker(['run', '--rm', ...label, '-v', `${names.active}:/a:ro`, '--entrypoint', '/bin/sh', image, '-c', "find /a -xdev ! -user 10002 | head -5; stat -c '%a %U' /a/.artifacts/custom.lab/*/api/index.js | head -1"])
  const ownedOk = !owners.split('\n').some((l) => l.startsWith('/a'))
  if (!ownedOk) failed++
  console.log(`${ownedOk ? 'PASS' : 'FAIL'} [host] every active file is owned by the installer uid (${owners.split('\n').pop()})`)
  console.log(docker(['logs', names.installer]).split('\n').slice(0, 12).join('\n'))
} finally {
  for (const name of [names.installer, names.db]) tryDocker(['rm', '-f', '-v', name])
  for (const v of [names.active, names.work]) tryDocker(['volume', 'rm', '-f', v])
  tryDocker(['network', 'rm', names.net])
  const left = tryDocker(['ps', '-a', '-q', '--filter', `label=runly.verification=${id}`]).stdout.trim() + tryDocker(['volume', 'ls', '-q', '--filter', `label=runly.verification=${id}`]).stdout.trim()
  console.log(left ? `CLEANUP INCOMPLETE: ${left}` : `CLEANUP OK (${id})`)
}
const total = probe.reduce((n, r) => n + r.checks.length, 0) + 2
console.log(`${total - failed}/${total} checks passed`)
process.exit(failed ? 1 : 0)
