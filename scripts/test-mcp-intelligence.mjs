import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { setTimeout } from 'node:timers/promises';

const require = createRequire(import.meta.url), name = `runly-intelligence-${process.pid}`;
const run = (cmd, args, options = {}) => { const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 30000, windowsHide: true, ...options }); if (r.status !== 0) throw new Error(r.error?.message || r.stderr || r.stdout || `Failed: ${cmd}`); return r.stdout?.trim(); };
let created = false;
try {
  // No pull, build, persistent volume, shared instance or production credential.
  run('docker', ['image', 'inspect', 'postgres:18-alpine']);
  run('docker', ['run', '--pull=never', '--rm', '-d', '--name', name, '--label', 'runly.project=mcp-intelligence', '--label', 'runly.session=codex-mcp2-foundation',
    '--label', 'runly.purpose=integration-test', '--label', `runly.expires=${new Date(Date.now() + 3600000).toISOString()}`, '--label', `runly.commit=${run('git', ['rev-parse', 'HEAD'])}`,
    '--log-opt', 'max-size=10m', '--log-opt', 'max-file=3', '--memory', '768m', '--cpus', '1', '--publish', '127.0.0.1::5432',
    '--env', 'POSTGRES_HOST_AUTH_METHOD=trust', '--env', 'POSTGRES_DB=runly_mcp_test', '--tmpfs', '/var/lib/postgresql:size=536870912', 'postgres:18-alpine']);
  created = true;
  const port = run('docker', ['port', name, '5432/tcp']).split(':').at(-1);
  if (!/^\d+$/.test(port)) throw new Error('Invalid test port');
  const url = `postgresql://postgres@127.0.0.1:${port}/runly_mcp_test`;
  for (let attempt = 0; ; attempt++) {
    const db = new pg.Client({ connectionString: url, connectionTimeoutMillis: 2000 });
    try { await db.connect(); await db.query('CREATE ROLE anon; CREATE ROLE authenticated;'); break; }
    catch (e) { if (attempt > 20) throw e; await setTimeout(500); }
    finally { await db.end(); }
  }
  const env = { ...process.env, DATABASE_URL: url, DIRECT_URL: url, RUNLY_INTELLIGENCE_TEST_DATABASE_URL: url, RUNLY_MCP_TEST_DATABASE_URL: url };
  run(process.execPath, [require.resolve('prisma/build/index.js'), 'db', 'push', '--url', url], { env, stdio: 'inherit', timeout: 120000 });
  // db push does not install SQL functions/indexes used by legacy MCP domains.
  const bootstrap = new pg.Client({ connectionString: url, connectionTimeoutMillis: 2000 });
  try {
    await bootstrap.connect();
    const migration = await readFile(new URL('../prisma/migrations/20260902000000_chat_message_search/migration.sql', import.meta.url), 'utf8');
    // Only the function/extension prelude: the historical chat table was later renamed.
    await bootstrap.query(migration.split('-- Normalised body:')[0]);
  }
  finally { await bootstrap.end(); }
  const tests = process.argv.includes('--legacy') ? ['apps/api/src/mcp/__tests__/mcp.integration.test.js'] : ['apps/api/src/mcp/__tests__/intelligence.postgres.test.js'];
  const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...tests], { env, stdio: 'inherit', timeout: 180000, windowsHide: true });
  process.exitCode = result.status ?? 1;
} finally {
  if (created) {
    try {
      run('docker', ['stop', name]);
      const r = spawnSync('docker', ['inspect', name], { encoding: 'utf8', timeout: 30000, windowsHide: true });
      if (r.error || r.status === 0 || !/No such (object|container)/i.test(r.stderr ?? '')) throw new Error('Removal not verified');
    } catch (error) { throw new Error(`Test container cleanup not verified: ${name}`, { cause: error }); }
  }
}
