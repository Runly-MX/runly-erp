// F06a: POS app-domain suite on a disposable PostgreSQL 18 container that this script creates and removes.
// Baseline = the committed schema before the F06a model (commit 94aec06e1), then the real migration is applied.
//   node scripts/test-pos-app-domains-postgres.mjs
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const name = `runly-posdomain-${process.pid}-${Date.now()}`
const image = 'postgres:18-alpine'
const root = resolve(import.meta.dirname, '..')
const scratch = mkdtempSync(join(tmpdir(), 'runly-posdomain-'))
const run = (command, args, options = {}) => execFileSync(command, args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options })
let created = false
let status = 1
try {
  run('docker', ['image', 'inspect', image, '--format', '{{.Id}}'])
  run('docker', ['run', '--pull=never', '--rm', '-d', '--name', name, '--label', 'runly.posdomain-test=true', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_DB=posdomain_test', '-p', '127.0.0.1::5432', '--tmpfs', '/var/lib/postgresql', image])
  created = true
  for (let attempt = 0; attempt < 100; attempt++) {
    if (spawnSync('docker', ['exec', name, 'pg_isready', '-U', 'postgres', '-d', 'posdomain_test'], { stdio: 'ignore' }).status === 0) break
    if (attempt === 99) throw new Error('PostgreSQL local no inició.')
    await delay(100)
  }
  const port = run('docker', ['port', name, '5432']).trim().split(':').at(-1)
  const url = `postgresql://postgres@127.0.0.1:${port}/posdomain_test`
  const env = { ...process.env, DIRECT_URL: url, RUNLY_POSDOMAIN_TEST_DATABASE_URL: url }
  const schema = join(scratch, 'baseline.prisma'), baseline = join(scratch, 'baseline.sql')
  writeFileSync(schema, run('git', ['show', '94aec06e1:prisma/schema.prisma']))
  run(process.execPath, [resolve(root, 'node_modules/prisma/build/index.js'), 'migrate', 'diff', '--from-empty', '--to-schema', schema, '--script', '--output', baseline], { env })
  const apply = (file) => { run('docker', ['cp', file, `${name}:/tmp/x.sql`]); run('docker', ['exec', name, 'psql', '-U', 'postgres', '-d', 'posdomain_test', '-v', 'ON_ERROR_STOP=1', '-q', '-f', '/tmp/x.sql']) }
  apply(baseline)
  apply(resolve(root, 'prisma/migrations/20270306000000_pos_app_domains/migration.sql'))
  status = spawnSync(process.execPath, ['--test', 'apps/api/src/routes/pos/__tests__/pos-app-domains-postgres.test.js'], { cwd: root, env, stdio: 'inherit' }).status ?? 1
} finally {
  if (created) { try { run('docker', ['rm', '-f', name]) } catch { /* already gone */ } }
  rmSync(scratch, { recursive: true, force: true })
  process.exitCode = status
}
