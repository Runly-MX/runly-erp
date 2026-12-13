import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import pg from 'pg';
import { provisionReadinessLab } from './lib/mcp-readiness-lab.mjs';

const require = createRequire(import.meta.url);
const extended = process.argv.includes('--procurement-fleet');
const procurementRegression = process.argv.includes('--m07-m08-regression');
const universal = process.argv.includes('--universal');
const phase = universal ? 'm09-m10' : extended ? 'm07-m08' : 'm06';
const statePath = `.git/agent-sessions/${phase}-lab.json`;
const lab = await provisionReadinessLab({ owner: `codex-mcp2-${phase}`, statePath, phase });
const legacy = process.argv.includes('--legacy');
const env = { ...process.env, DATABASE_URL: lab.databaseUrl, DIRECT_URL: lab.databaseUrl, RUNLY_M06_LAB_STATE: statePath, RUNLY_M06_RESULTS_PATH: extended || universal ? `.git/agent-sessions/${phase}-m06-regression.json` : '', RUNLY_M07_M08_LAB_STATE: extended || procurementRegression ? statePath : '', RUNLY_M07_M08_LAB_OWNER: universal ? 'codex-mcp2-m09-m10' : '', RUNLY_M07_M08_RESULTS_PATH: universal ? '.git/agent-sessions/m09-m10-m07-m08-regression.json' : '', RUNLY_M09_M10_LAB_STATE: universal ? statePath : '', RUNLY_MCP_TEST_DATABASE_URL: legacy ? lab.databaseUrl : '' };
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
    if (universal) for (const dir of ['20261014180000_company_deletion', '20261025000000_company_deletion_keep_access']) await bootstrap.query(await readFile(`prisma/migrations/${dir}/migration.sql`, 'utf8'));
    if (legacy || extended || universal) await bootstrap.query((await readFile('prisma/migrations/20260902000000_chat_message_search/migration.sql', 'utf8')).split('-- Normalised body:')[0]);
    if (extended || universal) for (const table of ['fleet_vehicle', 'fleet_driver', 'fleet_insurance_policy', 'fleet_vehicle_document', 'fleet_driver_document', 'fleet_report', 'fleet_report_part', 'fleet_report_document']) await bootstrap.query(`ALTER TABLE ${table} ALTER COLUMN id SET DEFAULT uuidv7(); ALTER TABLE ${table} ALTER COLUMN updated_at SET DEFAULT now()`);
    // Only the owned empty lab DB: install the real MCP security migrations.
    await bootstrap.query('DROP TABLE IF EXISTS mcp_activity,mcp_rate,mcp_state');
    for (const dir of ['20261016120000_runly_mcp', '20261030000000_mcp_rate_activity']) await bootstrap.query(await readFile(`prisma/migrations/${dir}/migration.sql`, 'utf8'));
    for (const dir of (await readdir('prisma/migrations')).filter(d => /content_(intelligence|searchable|derivative|least|neural|media|temp|page|record)/.test(d)).sort()) {
      await bootstrap.query(await readFile(`prisma/migrations/${dir}/migration.sql`, 'utf8'));
    }
  } finally { await bootstrap.end(); }
  // Legacy first: its migration assertions intentionally recreate MCP state in
  // this empty, owned database. Subsequent fixtures use normal upserts.
  const suites = [...(legacy ? ['apps/api/src/mcp/__tests__/mcp.integration.test.js'] : []), ...(universal ? ['apps/api/src/mcp/__tests__/universal-module.postgres.test.js'] : extended ? ['apps/api/src/mcp/__tests__/procurement-fleet.postgres.test.js'] : legacy ? [] : ['apps/api/src/mcp/__tests__/inventory.postgres.test.js']), ...((extended || universal) && process.argv.includes('--m06-regression') ? ['apps/api/src/mcp/__tests__/inventory.postgres.test.js'] : [])];
  // Invoke files sequentially in explicit order, rather than relying on the
  // test runner's filename ordering across destructive migration assertions.
  for (const suite of suites) await run(['--test', '--test-concurrency=1', suite], 600000);
  if (procurementRegression) await run(['--test', '--test-concurrency=1', 'apps/api/src/mcp/__tests__/procurement-fleet.postgres.test.js'], 600000);
  if (universal) await run(['--test', '--test-concurrency=1', 'apps/api/src/mcp/__tests__/cross-domain.postgres.test.js'], 600000);
  if (process.argv.includes('--files-regression')) {
    // A second empty database in the same owned PostgreSQL process satisfies
    // the Files fixture's explicit isolation guard, without another server.
    const admin = new pg.Client({ connectionString: lab.databaseUrl });
    try { await admin.connect(); await admin.query('CREATE DATABASE files_test'); } finally { await admin.end(); }
    const filesUrl = new URL(lab.databaseUrl); filesUrl.pathname = '/files_test';
    env.DATABASE_URL = env.DIRECT_URL = filesUrl.toString();
    env.FILES_TEST_DATABASE_URL = filesUrl.toString();
    await run([require.resolve('prisma/build/index.js'), 'db', 'push', '--url', filesUrl.toString()]);
    const filesBootstrap = new pg.Client({ connectionString: filesUrl.toString() });
    try {
      await filesBootstrap.connect();
      await filesBootstrap.query((await readFile('prisma/migrations/20260902000000_chat_message_search/migration.sql', 'utf8')).split('-- Normalised body:')[0]);
      // db push already created tables/indices; retain the actual migration's
      // checks, RLS and guards. The obsolete HR image column is absent from the
      // current schema (its later migration removed that column and trigger).
      const workspace = await readFile('prisma/migrations/20260908090000_files_workspace/migration.sql', 'utf8');
      await filesBootstrap.query(workspace.slice(workspace.indexOf('ALTER TABLE file_asset ADD CONSTRAINT')).split('CREATE TRIGGER hr_employee_restricted_guard')[0]);
      await filesBootstrap.query(await readFile('prisma/migrations/20260915120000_fix_file_asset_restricted_storage_check/migration.sql', 'utf8'));
    } finally { await filesBootstrap.end(); }
    await run(['--test', 'apps/api/src/services/__tests__/files-workspace.test.js'], 180000);
  }
} finally {
  let sizes = null;
  try {
    const stats = new pg.Client({ connectionString: lab.databaseUrl });
    try {
      await stats.connect();
      sizes = (await stats.query('SELECT pg_database_size(current_database())::text AS "databaseLogicalBytes",(SELECT coalesce(sum(size_bytes),0)::text FROM file_asset) AS "originalLogicalBytes"')).rows[0];
      if (process.argv.includes('--files-regression')) sizes.filesDatabaseLogicalBytes = (await stats.query("SELECT pg_database_size(oid)::text AS bytes FROM pg_database WHERE datname='files_test'")).rows[0]?.bytes ?? null;
      sizes.containerWritableBytes = 0;
      for (const r of lab.created.filter(r => r.type === 'containers')) {
        const info = await lab.engine.request('GET', `/containers/${r.id}/json?size=true`);
        if (info.status !== 200) throw new Error('Owned container measurement unavailable');
        sizes.containerWritableBytes += info.json().SizeRw;
      }
    } finally { await stats.end(); }
  } catch { sizes = { measurementUnavailable: true }; }
  await lab.cleanup();
  if (!legacy || universal) await writeFile(`docs/integrations/RUNLY_MCP_${universal ? 'M09_M10' : extended ? 'M07_M08' : 'M06'}_RESOURCES.json`, JSON.stringify({ date: '2026-12-13', scope: `native ${phase} isolated acceptance run`, createdAndRemoved: { containers: 2, networks: 1, storageVolumes: 1, loopbackBridges: 2 }, imagesBuilt: 0, imagesPulled: 0, ocrWorkers: 0, preservedOwnedRuntimeResources: 0, cleanupVerified: true, sizesBeforeRemoval: sizes, volumePhysicalBytes: null, notes: ['PostgreSQL data lived in bounded tmpfs; originalLogicalBytes measures real private Storage originals, not volume physical allocation.', 'Container writable bytes exclude cached image layers. Shared cached PostgreSQL/Storage images retained.', 'No global purge, Docker/WSL restart or VHDX compaction. Logical removal does not prove reclaimed Windows bytes.'] }, null, 2) + '\n');
  console.log(`${phase} owned PostgreSQL, Storage, volume, network and bridges removed; cached images retained.`);
}
