// F05-C0 CP2-B lab: autonomous fractional quotas and consolidation on the central engine, against a disposable PostgreSQL
// (the repository's disposable Supabase stack, never the shared database), plus the existing quota/sync/refund/commercial suites
// that must keep passing with exact quotas. Independent BigInt oracle inside the tests.
//   node apps/api/scripts/verify-f05c0-autonomous.mjs [--keep] [suite...]
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createStudioStack, command } from '../../../scripts/fixtures/studio/supabase-stack.mjs';

const keep = process.argv.includes('--keep');
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const DEFAULT = ['apps/api/src/routes/pos/__tests__/pos-fractional-sync-postgres.test.js', 'apps/api/src/routes/pos/__tests__/pos-fractional-refunds-postgres.test.js', 'apps/api/src/routes/pos/__tests__/pos-quota-postgres.test.js', 'apps/api/src/routes/pos/__tests__/pos-commerce-sync-postgres.test.js',
  'apps/api/src/routes/pos/__tests__/pos-commerce-refunds-postgres.test.js', 'apps/api/src/routes/pos/__tests__/pos-commercial-postgres.test.js', 'apps/api/scripts/f05c0-online-journey.test.mjs'];
const suites = only.length ? only : DEFAULT;
const stack = await createStudioStack({ apiImage: 'runly-studio-verify:api-51e005589bad' });
const base = `postgresql://postgres:${stack.secret.SUPABASE_POSTGRES_PASSWORD}@127.0.0.1:${stack.ports.db}`;
let failed = false;
try {
  await stack.compose(['up', '-d', '--wait', '--wait-timeout', '180', 'supabase-db', 'supabase-auth', 'supabase-rest', 'supabase-realtime', 'supabase-storage', 'supabase-kong'], { log: resolve(stack.directory, 'up.log') });
  await stack.verifyTarget();
  const prismaCli = createRequire(resolve('package.json')).resolve('prisma/build/index.js');
  const env = { ...process.env, DIRECT_URL: `${base}/postgres`, DATABASE_URL: `${base}/postgres` };
  await command(process.execPath, [prismaCli, 'migrate', 'deploy'], { env, log: resolve(stack.directory, 'migrate.log') });
  await stack.compose(['exec', '-T', 'supabase-db', 'sh', '-c', 'createdb -U supabase_admin commerce_test && pg_dump -U supabase_admin -d postgres --no-owner | psql -q -v ON_ERROR_STOP=0 -U supabase_admin -d commerce_test >/dev/null'], { log: resolve(stack.directory, 'clone.log') });
  const url = `${base}/commerce_test`.replace('127.0.0.1', 'localhost');
  for (const s of suites) {
    const r = spawnSync(process.execPath, ['--test', s], { stdio: 'inherit', env: { ...process.env, RUNLY_COMMERCE_TEST_DATABASE_URL: url, DATABASE_URL: url, DIRECT_URL: url } });
    if (r.status !== 0) { failed = true; console.error('SUITE FAILED', s); }
  }
} catch (error) { failed = true; console.error(error.message); } finally { if (!keep) await stack.close().catch((e) => console.error('cleanup', e.message)); }
console.log(failed ? 'AUTONOMOUS LAB FAILED' : 'AUTONOMOUS LAB OK');
process.exit(failed ? 1 : 0);
