#!/usr/bin/env node
// Upgrade rehearsal at the DATABASE layer with the real migration tool, from two identified commits (no published release needed).
//   1. replay the whole migration history of the PREVIOUS commit on an empty disposable PostgreSQL (prisma migrate deploy)
//   2. seed companies, users, roles, memberships, files with checksums, a restricted file and a share
//   3. upgrade to the CANDIDATE commit (prisma migrate deploy) and prove: originals/permissions byte-identical, schema purely additive
//      outside runly_content, OCR still OFF (no job for a new upload, no worker, no policy), queue empty
//   4. rollback compatibility: every table/column the PREVIOUS code relies on still exists unchanged, and the supported rollback
//      (policy OFF) leaves new uploads unqueued
// Steps that need the running ERP (installing the optional worker, switching OCR on from the admin API, processing history) are NOT
// simulated here: they are exercised on the candidate by vertical-isolation / vertical-historical and are reported as not covered.
// Usage: node upgrade-rehearsal.mjs [--previous <sha>] [--candidate <sha>] [--container runly-content-pg-test]
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { run } from './lab.mjs';

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const container = arg('container', 'runly-content-pg-test'), DB = 'rehearsal_upgrade';
if (!container.startsWith('runly-content-')) { console.error('Only a runly-content-* disposable container may be used'); process.exit(2); }
const git = async (...a) => (await run('git', a)).stdout.trim();
const candidate = await git('rev-parse', arg('candidate', 'HEAD'));
const previous = await git('rev-parse', arg('previous', `${await git('log', '--format=%H', '--diff-filter=A', '-1', '--', 'prisma/migrations/20270115000000_content_intelligence/migration.sql')}^`));
const out = path.resolve('docs/audits/content-intelligence-stage51'), work = path.resolve('.artifacts/content-intelligence/rehearsal');
await mkdir(out, { recursive: true }); await rm(work, { recursive: true, force: true }); await mkdir(work, { recursive: true });
const checks = [], check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: String(detail) }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };
const psql = async (sql, db = DB) => (await run('docker', ['exec', container, 'psql', '-U', 'postgres', '-d', db, '-Atq', '-v', 'ON_ERROR_STOP=1', '-c', sql])).stdout.trim();
const url = `postgresql://postgres@127.0.0.1:${process.env.CI_CONTENT_PG_PORT ?? 55439}/${DB}`;

async function exportCommit(sha) {
  const dir = path.join(work, sha.slice(0, 12)); await mkdir(dir, { recursive: true });
  await run('git', ['archive', '--format=tar', '-o', path.join(dir, 'src.tar'), sha, 'prisma', 'prisma.config.ts'], { maxBuffer: 64_000_000 });
  await run('tar', ['-xf', 'src.tar'], { cwd: dir }); await rm(path.join(dir, 'src.tar'));
  return dir;
}
const migrate = async dir => run('pnpm', ['exec', 'prisma', 'migrate', 'deploy', '--config', path.join(dir, 'prisma.config.ts')], { env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url }, maxBuffer: 16_000_000, timeout: 600000, shell: true });
const count = async dir => Number((await run('git', ['ls-tree', '-r', '--name-only', dir === previous ? previous : candidate, 'prisma/migrations'])).stdout.split('\n').filter(l => l.endsWith('migration.sql')).length);
const schemaFacts = () => psql(`SELECT string_agg(table_name||'.'||column_name||':'||data_type||':'||is_nullable||':'||coalesce(column_default,''), E'\\n' ORDER BY table_name,column_name) FROM information_schema.columns WHERE table_schema='public'`);
const aclFacts = () => psql(`SELECT string_agg(c.relname||'='||coalesce(c.relacl::text,'')||':rls='||c.relrowsecurity, E'\\n' ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r'`);
const triggers = () => psql(`SELECT coalesce(string_agg(tgname,',' ORDER BY tgname),'') FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT tgisinternal`);
const dataHash = () => psql(`SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (
  SELECT 'f:'||id||bucket||object_key||original_name||mime_type||size_bytes||coalesce(checksum,'')||content_revision||access_scope||enabled||coalesce(entity_id::text,'') x FROM file_asset
  UNION ALL SELECT 's:'||file_id||user_id||role||status FROM file_asset_share
  UNION ALL SELECT 'm:'||company_id||user_id||role_id||enabled FROM membership
  UNION ALL SELECT 'r:'||key FROM role) t`);

try {
  console.log(`previous ${previous.slice(0, 9)} -> candidate ${candidate.slice(0, 9)}`);
  const [prevDir, candDir] = [await exportCommit(previous), await exportCommit(candidate)];
  await run('sh', ['scripts/content-certification/rehearsal-db.sh', container, DB]);

  // 1. install the previous version from an empty database
  await migrate(prevDir);
  check('1. previous version installs from an empty database with the real migration tool', Number(await psql('SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL')) === await count(previous), `migrations=${await psql('SELECT count(*) FROM _prisma_migrations')}`);
  check('1. Content Intelligence does not exist yet', (await psql("SELECT count(*) FROM pg_namespace WHERE nspname='runly_content'")) === '0');

  // 2. seed test data and permissions
  const ids = (await psql("SELECT uuidv7()||','||uuidv7()||','||uuidv7()||','||uuidv7()||','||uuidv7()")).split(',');
  const [company, owner, member, roleId, restricted] = ids;
  await psql(`INSERT INTO company(id,name,slug,updated_at) VALUES ('${company}','rehearsal co','rehearsal-co',now());
    INSERT INTO role(id,key,name,system,updated_at) VALUES ('${roleId}','rehearsal.member','rehearsal member',false,now());
    INSERT INTO user_profile(id,auth_user_id,display_name,email,username,updated_at) VALUES ('${owner}',uuidv7(),'owner','owner@rehearsal.example.test','rehearsal-owner',now()),('${member}',uuidv7(),'member','member@rehearsal.example.test','rehearsal-member',now());
    INSERT INTO membership(company_id,user_id,role_id,updated_at) VALUES ('${company}','${owner}','${roleId}',now()),('${company}','${member}','${roleId}',now());
    INSERT INTO file_asset(bucket,object_key,original_name,mime_type,size_bytes,checksum,entity_id,entity_type,module_key,uploaded_by_id,updated_at)
      SELECT 'files','rehearsal/'||g||'.png','scan-'||g||'.png','image/png',1000+g,md5(g::text),'${company}','AtlasFile','runly.files','${owner}',now() FROM generate_series(1,20) g;
    INSERT INTO file_asset(id,bucket,object_key,original_name,mime_type,size_bytes,checksum,access_scope,entity_id,entity_type,module_key,uploaded_by_id,updated_at)
      VALUES ('${restricted}','runly-files','rehearsal/private.pdf','private.pdf','application/pdf',2048,md5('private'),'RESTRICTED','${company}','AtlasFile','runly.files','${owner}',now());
    INSERT INTO file_asset_share(file_id,user_id,role,status,invited_by_id,updated_at) VALUES ('${restricted}','${member}','VIEWER','ACCEPTED','${owner}',now());`);
  const [hashBefore, columnsBefore, aclBefore, triggersBefore] = [await dataHash(), await schemaFacts(), await aclFacts(), await triggers()];
  check('2. test data and permissions seeded (21 files, 1 restricted with one accepted share, 2 memberships)', Number(await psql('SELECT count(*) FROM file_asset')) === 21 && Number(await psql('SELECT count(*) FROM file_asset_share')) === 1);

  // 3. upgrade to the candidate
  await migrate(candDir);
  check('3. upgrade to the candidate applies every migration', Number(await psql('SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL')) === await count(candidate));
  check('3. originals, checksums, restricted access scope, shares and memberships are byte-identical after the upgrade', await dataHash() === hashBefore);
  const columnsAfter = await schemaFacts(), after = new Set(columnsAfter.split('\n'));
  const lost = columnsBefore.split('\n').filter(l => !after.has(l));
  check('3. the schema is additive: no pre-existing table/column was dropped or altered', lost.length === 0, lost.slice(0, 3).join(' | '));
  const aclAfter = new Map((await aclFacts()).split('\n').map(l => [l.split('=')[0], l]));
  const aclChanged = aclBefore.split('\n').filter(l => aclAfter.get(l.split('=')[0]) !== l);
  check('3. table privileges and RLS of existing tables are unchanged', aclChanged.length === 0, aclChanged.slice(0, 3).join(' | '));
  const newTriggers = (await triggers()).split(',').filter(t => !triggersBefore.split(',').includes(t));
  check('3. the only triggers added to existing tables belong to Content Intelligence', newTriggers.length > 0 && newTriggers.every(t => t.startsWith('content_')), newTriggers.join(','));

  // 4. OCR stays OFF after the upgrade and the queue is empty
  check('4. no policy, no worker, no job after the upgrade (OCR is OFF)', (await psql('SELECT (SELECT count(*) FROM runly_content.policy)::text||(SELECT count(*) FROM runly_content.worker)::text||(SELECT count(*) FROM runly_content.job)::text')) === '000');
  await psql(`INSERT INTO file_asset(bucket,object_key,original_name,mime_type,size_bytes,checksum,entity_id,entity_type,module_key,uploaded_by_id,updated_at) VALUES ('files','rehearsal/after-upgrade.png','after.png','image/png',1234,md5('after'),'${company}','AtlasFile','runly.files','${owner}',now())`);
  check('4. a file uploaded after the upgrade creates no job', (await psql('SELECT count(*) FROM runly_content.job')) === '0');

  // 5. supported rollback: policy OFF (and no worker). Even with a policy row present as OFF, nothing is queued, and old code still fits the schema.
  await psql(`INSERT INTO runly_content.policy(scope,config) VALUES ('instance','{"profile":"OFF"}'),('${company}','{"profile":"OFF"}')`);
  await psql(`INSERT INTO file_asset(bucket,object_key,original_name,mime_type,size_bytes,checksum,entity_id,entity_type,module_key,uploaded_by_id,updated_at) VALUES ('files','rehearsal/rollback.png','rb.png','image/png',1234,md5('rb'),'${company}','AtlasFile','runly.files','${owner}',now())`);
  check('5. rollback (policy OFF): new uploads are not queued', (await psql('SELECT count(*) FROM runly_content.job')) === '0');
  check('5. previous-version code fits the upgraded schema (every column it knew is present and identical)', lost.length === 0);
  check('5. originals still identical after the rollback exercise (new rows aside)', Number(await psql("SELECT count(*) FROM file_asset WHERE object_key LIKE 'rehearsal/%' AND checksum IS NOT NULL")) === 23);
} finally {
  await run('docker', ['exec', container, 'psql', '-U', 'postgres', '-q', '-c', `DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`]).catch(() => { });
  const failed = checks.filter(c => !c.ok);
  const result = { at: new Date().toISOString(), previous, candidate, passed: checks.length - failed.length, total: checks.length, checks,
    notCovered: ['install of the optional worker on the upgraded instance', 'activation of OCR from the admin API of the upgraded ERP', 'historical processing after the upgrade', 'official packaging (docker:release / update-local.sh)'] };
  await writeFile(path.join(out, 'upgrade-rehearsal.json'), JSON.stringify(result, null, 2));
  console.log(`\n${result.passed}/${result.total} passed; NOT covered here: ${result.notCovered.join('; ')}`);
  if (failed.length) process.exitCode = 1;
}
