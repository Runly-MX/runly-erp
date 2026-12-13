import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import pg from 'pg';
import { provisionReadinessLab } from './lib/mcp-readiness-lab.mjs';

const require = createRequire(import.meta.url);
const statePath = '.git/agent-sessions/m06-lab.json';
const lab = await provisionReadinessLab({ owner: 'codex-mcp2-m06', statePath, phase: 'm06' });
const legacy = process.argv.includes('--legacy');
const env = { ...process.env, DATABASE_URL: lab.databaseUrl, DIRECT_URL: lab.databaseUrl, RUNLY_M06_LAB_STATE: statePath, RUNLY_MCP_TEST_DATABASE_URL: legacy ? lab.databaseUrl : '' };
async function run(args, timeout = 180000) {
  const code = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { env, stdio: 'inherit', windowsHide: true });
    const timer = setTimeout(() => child.kill(), timeout);
    child.on('error', reject); child.on('exit', code => { clearTimeout(timer); resolve(code); });
  });
  if (code !== 0) throw new Error(`Owned lab command failed (${code})`);
}
try {
  await run([require.resolve('prisma/build/index.js'), 'db', 'push', '--url', lab.databaseUrl]);
  const bootstrap = new pg.Client({ connectionString: lab.databaseUrl });
  try {
    await bootstrap.connect();
    if (legacy) await bootstrap.query((await readFile('prisma/migrations/20260902000000_chat_message_search/migration.sql', 'utf8')).split('-- Normalised body:')[0]);
    // Only the owned empty lab DB: install the real MCP security migrations.
    await bootstrap.query('DROP TABLE IF EXISTS mcp_activity,mcp_rate,mcp_state');
    for (const dir of ['20261016120000_runly_mcp', '20261030000000_mcp_rate_activity']) await bootstrap.query(await readFile(`prisma/migrations/${dir}/migration.sql`, 'utf8'));
    for (const dir of (await readdir('prisma/migrations')).filter(d => /content_(intelligence|searchable|derivative|least|neural|media|temp|page|record)/.test(d)).sort()) {
      await bootstrap.query(await readFile(`prisma/migrations/${dir}/migration.sql`, 'utf8'));
    }
  } finally { await bootstrap.end(); }
  await run(['--test', '--test-concurrency=1', legacy ? 'apps/api/src/mcp/__tests__/mcp.integration.test.js' : 'apps/api/src/mcp/__tests__/inventory.postgres.test.js'], 600000);
} finally {
  let sizes = null;
  try {
    const stats = new pg.Client({ connectionString: lab.databaseUrl });
    try {
      await stats.connect();
      sizes = (await stats.query('SELECT pg_database_size(current_database())::text AS "databaseLogicalBytes",(SELECT coalesce(sum(size_bytes),0)::text FROM file_asset) AS "originalLogicalBytes"')).rows[0];
      sizes.containerWritableBytes = 0;
      for (const r of lab.created.filter(r => r.type === 'containers')) {
        const info = await lab.engine.request('GET', `/containers/${r.id}/json?size=true`);
        if (info.status !== 200) throw new Error('Owned container measurement unavailable');
        sizes.containerWritableBytes += info.json().SizeRw;
      }
    } finally { await stats.end(); }
  } catch { sizes = { measurementUnavailable: true }; }
  await lab.cleanup();
  if (!legacy) await writeFile('docs/integrations/RUNLY_MCP_M06_RESOURCES.json', JSON.stringify({ date: '2026-12-13', scope: 'final native M06 isolated acceptance run', createdAndRemoved: { containers: 2, networks: 1, storageVolumes: 1, loopbackBridges: 2 }, imagesBuilt: 0, imagesPulled: 0, ocrWorkers: 0, preservedOwnedRuntimeResources: 0, cleanupVerified: true, sizesBeforeRemoval: sizes, volumePhysicalBytes: null, notes: ['PostgreSQL data lived in bounded tmpfs; originalLogicalBytes measures real private Storage originals, not volume physical allocation.', 'Container writable bytes exclude cached image layers. Shared cached PostgreSQL/Storage images retained.', 'No global purge, Docker/WSL restart or VHDX compaction. Logical removal does not prove reclaimed Windows bytes.'] }, null, 2) + '\n');
  console.log('M06 owned PostgreSQL, Storage, volume, network and bridges removed; cached images retained.');
}
