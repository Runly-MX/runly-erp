// F05-A: runs the analytics PostgreSQL suite on a disposable postgres:18 container built from the CURRENT prisma schema.
// Owns and removes its container; touches nothing else.   node scripts/test-pos-analytics.mjs
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const name = `runly-analytics-${process.pid}-${Date.now()}`;
const image = 'postgres:18-alpine';
const root = resolve(import.meta.dirname, '..');
const scratch = mkdtempSync(join(tmpdir(), 'runly-analytics-'));
const run = (command, args, options = {}) => execFileSync(command, args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
let created = false, status = 1;
try {
  run('docker', ['image', 'inspect', image, '--format', '{{.Id}}']);
  run('docker', ['run', '--pull=never', '--rm', '-d', '--name', name, '--label', 'runly.analytics-test=true', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_DB=commerce_test', '-p', '127.0.0.1::5432', '--tmpfs', '/var/lib/postgresql', image]);
  created = true;
  for (let i = 0; i < 100; i++) {
    if (spawnSync('docker', ['exec', name, 'pg_isready', '-U', 'postgres', '-d', 'commerce_test'], { stdio: 'ignore' }).status === 0) break;
    if (i === 99) throw new Error('PostgreSQL local no inicio.');
    await delay(100);
  }
  const port = run('docker', ['port', name, '5432']).trim().split(':').at(-1);
  const url = `postgresql://postgres@127.0.0.1:${port}/commerce_test`;
  const sqlFile = join(scratch, 'schema.sql');
  run(process.execPath, [resolve(root, 'node_modules/prisma/build/index.js'), 'migrate', 'diff', '--from-empty', '--to-schema', resolve(root, 'prisma/schema.prisma'), '--script', '--output', sqlFile], { env: { ...process.env, DIRECT_URL: url } });
  run('docker', ['cp', sqlFile, `${name}:/tmp/schema.sql`]);
  run('docker', ['exec', name, 'psql', '-U', 'postgres', '-d', 'commerce_test', '-v', 'ON_ERROR_STOP=1', '-q', '-f', '/tmp/schema.sql']);
  // Triggers live in a migration of their own because `migrate diff` only emits tables and indexes.
  run('docker', ['cp', resolve(root, 'prisma/migrations/20270302000100_pos_cost_triggers/migration.sql'), `${name}:/tmp/triggers.sql`]);
  run('docker', ['exec', name, 'psql', '-U', 'postgres', '-d', 'commerce_test', '-v', 'ON_ERROR_STOP=1', '-q', '-f', '/tmp/triggers.sql']);
  run('docker', ['cp', resolve(root, 'prisma/migrations/20270304000100_commerce_customers_guards/migration.sql'), `${name}:/tmp/guards.sql`]);
  run('docker', ['exec', name, 'psql', '-U', 'postgres', '-d', 'commerce_test', '-v', 'ON_ERROR_STOP=1', '-q', '-f', '/tmp/guards.sql']);
  const files = process.argv.slice(2).length ? process.argv.slice(2) : ['apps/api/src/routes/pos/__tests__/pos-analytics-postgres.test.js'];
  status = spawnSync(process.execPath, ['--test', ...files], { cwd: root, env: { ...process.env, RUNLY_COMMERCE_TEST_DATABASE_URL: url }, stdio: 'inherit' }).status ?? 1;
} finally {
  if (created) spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' });
  rmSync(scratch, { recursive: true, force: true });
  process.exitCode = status;
}
