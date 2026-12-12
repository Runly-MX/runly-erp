// F05-C0 CP1 lab: exact fractional quantities on the online commerce engine, against a disposable PostgreSQL
// (the repository's disposable Supabase stack, never the shared database). Expected values come from an
// independent integer oracle (BigInt thousandths and cents), not from the code under test.
//   node apps/api/scripts/verify-f05c0-online.mjs [--keep]
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createStudioStack, command } from '../../../scripts/fixtures/studio/supabase-stack.mjs';

const keep = process.argv.includes('--keep');
const stack = await createStudioStack({ apiImage: 'runly-studio-verify:api-51e005589bad' });
const password = stack.secret.SUPABASE_POSTGRES_PASSWORD;
const base = `postgresql://postgres:${password}@127.0.0.1:${stack.ports.db}`;
let failed = false;
try {
  await stack.compose(['up', '-d', '--wait', '--wait-timeout', '180', 'supabase-db', 'supabase-auth', 'supabase-rest', 'supabase-realtime', 'supabase-storage', 'supabase-kong'], { log: resolve(stack.directory, 'startup.log') });
  await stack.verifyTarget();
  const prismaCli = createRequire(resolve('package.json')).resolve('prisma/build/index.js');
  const env = { ...process.env, DIRECT_URL: `${base}/postgres`, DATABASE_URL: `${base}/postgres` };
  await command(process.execPath, [prismaCli, 'migrate', 'deploy'], { env, log: resolve(stack.directory, 'migrate.log') });
  // The existing commerce suites insist on a database named commerce_test: clone the migrated one (connections to the source stay open).
  await stack.compose(['exec', '-T', 'supabase-db', 'sh', '-c',
    'createdb -U supabase_admin commerce_test && pg_dump -U supabase_admin -d postgres --no-owner | psql -q -v ON_ERROR_STOP=0 -U supabase_admin -d commerce_test >/dev/null'],
  { log: resolve(stack.directory, 'clone.log') });
  const url = `${base}/commerce_test`.replace('127.0.0.1', 'localhost');
  const run = (args) => spawnSync(process.execPath, args, { stdio: 'inherit', env: { ...process.env, RUNLY_COMMERCE_TEST_DATABASE_URL: url, DATABASE_URL: url, DIRECT_URL: url } });
  const suites = ['apps/api/src/routes/catalog/__tests__/commerce-phase2-postgres.test.js', 'apps/api/scripts/f05c0-online-journey.test.mjs'];
  for (const s of suites) { const r = run(['--test', s]); if (r.status !== 0) failed = true; }
} catch (error) {
  failed = true; console.error(error.message);
} finally {
  if (!keep) await stack.close().catch((e) => console.error('cleanup', e.message));
}
process.exit(failed ? 1 : 0);
