import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';
import { createLabDocker } from './lib/mcp-lab-docker.mjs';
import { randomBytes } from 'node:crypto';
const require = createRequire(new URL('../apps/api/package.json', import.meta.url)), pg = require('pg');
const owner = 'codex-mcp2-m05d-p0', engine = createLabDocker({ owner }), password = randomBytes(24).toString('hex');
let id, bridge;
try {
  const r = await engine.request('POST', `/containers/create?name=runly-m05d-p0-${process.pid}`, { Image: 'postgres:18-alpine', Labels: { 'runly.project': 'mcp-operations', 'runly.session': owner, 'runly.commit': process.env.RUNLY_LAB_COMMIT ?? 'local-source-under-test', 'runly.purpose': 'adversarial-postgres-only', 'runly.expires': new Date(Date.now() + 3600000).toISOString() }, Env: [`POSTGRES_PASSWORD=${password}`, 'POSTGRES_DB=runly_operations_test'], HostConfig: { Memory: 536870912, NanoCpus: 1000000000, PidsLimit: 128, Tmpfs: { '/var/lib/postgresql': 'rw,size=536870912,mode=1777' }, LogConfig: { Type: 'json-file', Config: { 'max-size': '10m', 'max-file': '3' } } } });
  if (r.status !== 201) throw new Error('Unable to create owned PostgreSQL'); id = r.json().Id;
  if ((await engine.request('POST', `/containers/${id}/start`)).status !== 204) throw new Error('Unable to start PostgreSQL');
  const info = (await engine.request('GET', `/containers/${id}/json`)).json();
  bridge = await engine.bridge(info.NetworkSettings.Networks.bridge.IPAddress, 5432);
  const databaseUrl = `postgresql://postgres:${password}@127.0.0.1:${bridge.port}/runly_operations_test`;
  for (let i = 0; ; i++) { const c = new pg.Client({ connectionString: databaseUrl }); try { await c.connect(); await c.query('SELECT 1'); break; } catch (e) { if (i >= 30) throw e; await setTimeout(300); } finally { await c.end(); } }
  const code = await new Promise((resolve, reject) => { const p = spawn(process.execPath, ['--test', '--test-concurrency=1', 'apps/api/src/mcp/__tests__/operations-safety.postgres.test.js', 'packages/module-compiler/src/__tests__/actions-postgres.test.js'], { stdio: 'inherit', windowsHide: true, env: { ...process.env, RUNLY_OPERATIONS_TEST_DATABASE_URL: databaseUrl, RUNLY_COMPUTED_TEST_DATABASE_URL: databaseUrl } }); p.on('error', reject); p.on('exit', resolve); });
  if (code !== 0) throw new Error(`PostgreSQL safety test failed (${code})`);
} finally {
  try { if (bridge) await bridge.close(); } finally { if (id) await engine.remove(id); }
  console.log('Owned PostgreSQL and loopback bridge cleanup verified; no new image, volume or network.');
}
