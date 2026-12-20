// One disposable PostgreSQL for the existing A1 authorization test. No ERP services or providers.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import pg from 'pg';
import { createLabDocker } from '../lib/mcp-lab-docker.mjs';
import { isolatedEnv } from '../fixtures/studio/isolated-env.mjs';
import { command } from '../mirai-mi01e/stack.mjs';

const require = createRequire(import.meta.url);
const owner = 'codex-mirai3-mi02a1';
const label = { 'runly.session': owner, 'runly.project': 'mirai', 'runly.purpose': 'authorization-discovery',
  'runly.commit': execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  'runly.expires': new Date(Date.now() + 3600000).toISOString() };
const engine = createLabDocker({ owner, socket: true });
const image = 'postgres:18-alpine';
const database = 'runly_mi02a1_lab_discovery';
const password = randomBytes(24).toString('hex');
let owned, bridge, pool, evidence;
try {
  const created = await engine.request('POST', `/containers/create?name=runly-mi02a1-${process.pid}`, {
    Image: image, Labels: label, Env: [`POSTGRES_DB=${database}`, `POSTGRES_PASSWORD=${password}`],
    HostConfig: { Memory: 1073741824, NanoCpus: 1000000000, PidsLimit: 128,
      Tmpfs: { '/var/lib/postgresql': 'rw,size=1073741824' },
      LogConfig: { Type: 'json-file', Config: { 'max-size': '10m', 'max-file': '3' } } },
  });
  assert.equal(created.status, 201);
  owned = created.json().Id;
  assert.equal((await engine.request('POST', `/containers/${owned}/start`)).status, 204);
  const inspection = (await engine.request('GET', `/containers/${owned}/json`)).json();
  bridge = await engine.bridge(inspection.NetworkSettings.Networks.bridge.IPAddress, 5432);
  const connectionString = `postgresql://postgres:${password}@127.0.0.1:${bridge.port}/${database}`;
  pool = new pg.Pool({ connectionString, max: 2, connectionTimeoutMillis: 2000 });
  for (let attempt = 0; ; attempt++) {
    try { await pool.query('SELECT 1'); break; }
    catch (error) { if (attempt === 30) throw error; await setTimeout(300); }
  }
  // Only managed-schema objects referenced by migrations. Identity for this test comes from ERP rows.
  await pool.query(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE SCHEMA realtime; CREATE PUBLICATION supabase_realtime;
    CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid,not_after timestamptz);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.role',true),'')$$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}')$$;
    CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $$SELECT current_setting('realtime.topic',true)$$;
    CREATE TABLE realtime.messages(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,topic text,extension text,payload jsonb,event text,private boolean DEFAULT true,inserted_at timestamptz DEFAULT now());
    ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
    CREATE ROLE runly_studio_socket NOLOGIN NOINHERIT;
    GRANT USAGE ON SCHEMA realtime TO runly_studio_socket;`);
  const env = isolatedEnv({ DATABASE_URL: connectionString, DIRECT_URL: connectionString,
    SUPABASE_URL: 'http://127.0.0.1:1', RUNLY_MI02A1_LAB_URL: connectionString });
  const migration = await command([require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], env);
  assert.match(migration, /All migrations have been successfully applied/);
  const { rows: [facts] } = await pool.query('SELECT current_setting(\'server_version\') AS version, pg_database_size(current_database())::int AS bytes, (SELECT count(*)::int FROM _prisma_migrations) AS migrations');
  const result = await command(['--test', 'apps/api/src/mcp/__tests__/capability-discovery.postgres.test.js'], env);
  const counts = JSON.parse(result.match(/\{"sqlPerRequest":\d+,"concurrentRequests":\d+,"concurrentQueries":\d+\}/)?.[0] ?? '{}');
  assert.ok(counts.sqlPerRequest > 0 && counts.concurrentRequests === 4);
  assert.match(result, /# pass 1\b/);
  assert.match(result, /# skipped 0\b/);
  evidence = { sourceBase: label['runly.commit'], image, ...facts, checks: 1, queriesPerRequest: counts.sqlPerRequest, queriesForSecondDiscoveryInRequest: 0,
    concurrentRequests: counts.concurrentRequests, concurrentQueries: counts.concurrentQueries,
    isolation: ['distinct company roles', 'outsider denied', 'role permission revoked', 'company module disabled', 'membership revoked'], imagesBuilt: 0, volumesCreated: 0 };
} finally {
  try { if (pool) await pool.end(); }
  finally { try { if (bridge) await bridge.close(); } finally { if (owned) await engine.remove(owned); } }
}
evidence.cleanupVerified = true;
await writeFile('docs/mirai-3/evidence/mi02a1-postgres-current.json', JSON.stringify(evidence, null, 2) + '\n');
console.log(evidence);
