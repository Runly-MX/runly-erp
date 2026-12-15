// Entrega 1 / R06: disposable PostgreSQL (own container, tmpfs, torn down in finally), every migration applied from scratch
// (so the new one is proven on a clean install), then the cancellation suite. Never touches a shared or real database.
//   node apps/api/scripts/verify-pos-cancellation.mjs [suite.test.js ...]
import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const root = resolve(import.meta.dirname, '../../..');
const name = `runly-r06-${process.pid}-${Date.now()}`;
const run = (cmd, args, options = {}) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
const suites = process.argv.slice(2).length ? process.argv.slice(2) : ['apps/api/src/routes/pos/__tests__/pos-sale-cancellation-postgres.test.js'];
let created = false, failed = false;
try {
  run('docker', ['image', 'inspect', 'postgres:18-alpine', '--format', '{{.Id}}']);
  run('docker', ['run', '--pull=never', '--rm', '-d', '--name', name, '--label', 'runly.r06-test=true', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_DB=commerce_test', '-p', '127.0.0.1::5432', '--tmpfs', '/var/lib/postgresql', 'postgres:18-alpine']);
  created = true;
  for (let i = 0; ; i++) {
    if (spawnSync('docker', ['exec', name, 'pg_isready', '-U', 'postgres', '-d', 'commerce_test'], { stdio: 'ignore' }).status === 0) break;
    if (i > 150) throw new Error('PostgreSQL did not start');
    await delay(100);
  }
  await delay(1500);
  const port = run('docker', ['port', name, '5432']).trim().split(':').at(-1);
  const url = `postgresql://postgres@localhost:${port}/commerce_test`;
  // Minimal stand-ins for the Supabase objects the historical migrations reference.
  const bootstrap = `CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN; CREATE PUBLICATION supabase_realtime; CREATE ROLE runly_studio_socket NOLOGIN NOINHERIT;
    CREATE SCHEMA auth; CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid'; CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS 'SELECT ''anon''::text';
    CREATE TABLE auth.sessions (id uuid PRIMARY KEY, user_id uuid, not_after timestamptz); CREATE SCHEMA realtime; CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql AS 'SELECT ''''::text';
    CREATE TABLE realtime.messages (id bigserial PRIMARY KEY, topic text, extension text); GRANT USAGE ON SCHEMA realtime TO runly_studio_socket`;
  run('docker', ['exec', name, 'psql', '-U', 'postgres', '-d', 'commerce_test', '-q', '-c', bootstrap]);
  const env = { ...process.env, DATABASE_URL: url, DIRECT_URL: url, RUNLY_COMMERCE_TEST_DATABASE_URL: url };
  const prismaCli = resolve(root, 'node_modules/prisma/build/index.js');
  const mig = spawnSync(process.execPath, [prismaCli, 'migrate', 'deploy'], { cwd: root, env, encoding: 'utf8' });
  console.log(`migrate deploy: ${mig.status === 0 ? 'OK' : 'FAILED'}`);
  if (mig.status !== 0) { console.error((mig.stdout + mig.stderr).slice(-1500)); failed = true; }
  else for (const s of suites) { const r = spawnSync(process.execPath, ['--test', s], { cwd: root, env, stdio: 'inherit' }); if (r.status !== 0) failed = true; }
} catch (error) {
  failed = true; console.error(error.message);
} finally {
  if (created) { try { run('docker', ['rm', '-f', name]); } catch { /* already gone */ } }
}
process.exit(failed ? 1 : 0);
