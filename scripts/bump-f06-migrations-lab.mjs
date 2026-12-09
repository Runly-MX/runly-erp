// F06-D: certifies the two Runly Games migrations on a DISPOSABLE PostgreSQL built from the installer's own database
// image (supabase/postgres, infra/installer/supabase/docker-compose.supabase.yml). It never reads the repository .env,
// only connects to the container it creates, and removes it at the end.
//   node scripts/bump-f06-migrations-lab.mjs
// 1. clean install: `prisma migrate deploy` of the whole history; 2. re-run (idempotent); 3. upgrade: a database at
// 20270209000000 with existing data, then deploy; 4. tables, constraints, indexes, RLS, grants; 5. result integrity
// (unique match key, FK, cascade); 6. code from before F05 still works on the new schema; 7. operational rollback
// (drop the F05 columns / the games tables, forget their migration rows) and re-apply.
import { cpSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { IMAGES, ROOT as root, startDisposableSupabase } from './lib/disposable-supabase.mjs'

const GAMES = ['20270210000000_games_match_results', '20270211000000_games_social']
const BEFORE = '20270209000000_edge_commercial_events_access'
const results = []
const record = (step, ok, detail = '') => { results.push({ step, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${step}${detail ? ` — ${detail}` : ''}`) }
let lab = null
const sql = (statement, db) => lab.sql(statement, db)
const sqlFails = (statement, db) => lab.sqlFails(statement, db)
const prisma = (args, db, config) => lab.prisma(args, db, config)
const applied = (db) => sql('SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY finished_at, migration_name', db).split('\n').filter(Boolean)

// Insert a row with only the required columns filled (whatever the table needs today). -> id
function insertMinimal(table, db, overrides = {}) {
  const cols = sql(`SELECT column_name||'|'||data_type||'|'||udt_name FROM information_schema.columns WHERE table_schema='public' AND table_name='${table}' AND is_nullable='NO' AND column_default IS NULL`, db).split('\n').filter(Boolean)
  const values = {}
  for (const line of cols) {
    const [col, type, udt] = line.split('|')
    if (col in overrides) continue
    if (type === 'uuid') values[col] = 'gen_random_uuid()'
    else if (type === 'boolean') values[col] = 'false'
    else if (/timestamp|date/.test(type)) values[col] = 'now()'
    else if (/json/.test(type)) values[col] = `'{}'`
    else if (/int|numeric|double|real/.test(type)) values[col] = '0'
    else if (type === 'USER-DEFINED') values[col] = `(SELECT enumlabel::${udt} FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid WHERE t.typname='${udt}' ORDER BY enumsortorder LIMIT 1)`
    else if (type === 'ARRAY') values[col] = `'{}'`
    else values[col] = `'lab-${table}-${col}-${Math.random().toString(36).slice(2, 8)}'`
  }
  Object.assign(values, overrides)
  const keys = Object.keys(values)
  return sql(`INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(',')}) VALUES (${keys.map((k) => values[k]).join(',')}) RETURNING "id"`, db).split('\n')[0]
}

async function main() {
  // db = 'fresh' | 'upgrade': one container each, migrating its `postgres` database like the installer does.
  lab = await startDisposableSupabase({ tag: 'runly-bump-f06', dbs: ['fresh', 'upgrade'] })
  const scratch = lab.scratch
  record('two disposable databases from the installer image and init scripts, with Auth and Realtime', true, Object.values(IMAGES).join(', '))


  // 1. Clean install.
  const total = readdirSync(join(root, 'prisma/migrations'), { withFileTypes: true }).filter((d) => d.isDirectory()).length
  const fresh = prisma(['migrate', 'deploy'], 'fresh')
  const list = fresh.ok ? applied('fresh') : []
  record('clean install: prisma migrate deploy of the whole history', fresh.ok && list.length === total, fresh.ok ? `${list.length}/${total} migrations in ${(fresh.ms / 1000).toFixed(1)} s` : fresh.out.slice(-900).replace(/\s+/g, ' '))
  if (!fresh.ok) return
  const order = list.slice(-3)
  record('games migrations are the last two, applied in order', order[0] === BEFORE && order[1] === GAMES[0] && order[2] === GAMES[1], order.join(' > '))

  // 2. Idempotent.
  const again = prisma(['migrate', 'deploy'], 'fresh')
  record('re-run is a no-op', again.ok && /No pending migrations/i.test(again.out) && applied('fresh').length === total)
  const status = prisma(['migrate', 'status'], 'fresh')
  record('migrate status: up to date', status.ok && /up to date/i.test(status.out))

  // 3. Upgrade from the state before games, with data.
  const cfgDir = join(scratch, 'before'); mkdirSync(join(cfgDir, 'migrations'), { recursive: true })
  for (const d of readdirSync(join(root, 'prisma/migrations'), { withFileTypes: true })) if (d.isDirectory() && !GAMES.includes(d.name)) cpSync(join(root, 'prisma/migrations', d.name), join(cfgDir, 'migrations', d.name), { recursive: true })
  cpSync(join(root, 'prisma/migrations/migration_lock.toml'), join(cfgDir, 'migrations/migration_lock.toml'))
  cpSync(join(root, 'prisma/schema.prisma'), join(cfgDir, 'schema.prisma'))
  const cfg = join(cfgDir, 'prisma.config.mjs')
  writeFileSync(cfg, `export default { schema: ${JSON.stringify(join(cfgDir, 'schema.prisma'))}, migrations: { path: ${JSON.stringify(join(cfgDir, 'migrations'))} }, datasource: { url: process.env.DIRECT_URL } }\n`)
  const before = prisma(['migrate', 'deploy'], 'upgrade', cfg)
  record('upgrade: database at 20270209000000 (no games tables)', before.ok && applied('upgrade').at(-1) === BEFORE && sql(`SELECT to_regclass('public.game_match_result') IS NULL`, 'upgrade') === 't', before.ok ? '' : before.out.slice(-300))
  const companies = [insertMinimal('company', 'upgrade'), insertMinimal('company', 'upgrade')]
  const companyFp = sql('SELECT md5(string_agg(t::text, \'\' ORDER BY id)) FROM company t', 'upgrade')
  const up = prisma(['migrate', 'deploy'], 'upgrade')
  const upList = applied('upgrade')
  record('upgrade: deploy applies exactly the two games migrations', up.ok && upList.slice(-2).join() === GAMES.join() && upList.length === total, `${(up.ms / 1000).toFixed(1)} s`)
  record('upgrade: existing company rows untouched', sql('SELECT md5(string_agg(t::text, \'\' ORDER BY id)) FROM company t', 'upgrade') === companyFp)

  // 4. Shape: same objects on the clean and the upgraded database.
  const shape = (db) => sql(`SELECT string_agg(x, ';' ORDER BY x) FROM (
      SELECT 'col:'||table_name||'.'||column_name||':'||data_type||':'||is_nullable||':'||coalesce(column_default,'') x FROM information_schema.columns WHERE table_schema='public' AND table_name LIKE 'game_%'
      UNION ALL SELECT 'con:'||conname||':'||pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid IN ('public.game_match_result'::regclass,'public.game_company_settings'::regclass)
      UNION ALL SELECT 'idx:'||indexname||':'||indexdef FROM pg_indexes WHERE schemaname='public' AND tablename LIKE 'game_%'
      UNION ALL SELECT 'rls:'||relname||':'||relrowsecurity FROM pg_class WHERE oid IN ('public.game_match_result'::regclass,'public.game_company_settings'::regclass)) s`, db)
  const a = shape('fresh'), b = shape('upgrade')
  record('clean and upgraded databases have the same games schema', a === b, `${a.split(';').length} objects`)
  record('constraints: PK, unique match_key, FKs to company ON DELETE CASCADE', /game_match_result_pkey/.test(a) && /idx:game_match_result_match_key_key:CREATE UNIQUE INDEX/.test(a) && (a.match(/REFERENCES company\(id\) ON UPDATE CASCADE ON DELETE CASCADE/g) ?? []).length === 2)
  record('index (company_id, ended_at) for history and leaderboards', /game_match_result_company_id_ended_at_idx.*\(company_id, ended_at\)/.test(a))
  record('RLS on, nothing granted to anon/authenticated', /rls:game_match_result:true/.test(a) && /rls:game_company_settings:true/.test(a) && sql(`SELECT count(*) FROM information_schema.role_table_grants WHERE table_name LIKE 'game_%' AND grantee IN ('anon','authenticated')`, 'fresh') === '0')
  record('F05 columns with defaults', /col:game_company_settings.leaderboards:boolean:NO:false/.test(a) && /col:game_company_settings.preview_user_ids:jsonb:NO:'\[\]'::jsonb/.test(a))

  // 5. Result integrity.
  const [c1, c2] = companies
  const result = (key, company = c1) => `INSERT INTO game_match_result (company_id, game, mode, match_key, room_code, seed, participants, standings, rounds, input_hash, final_hash, started_at, ended_at) VALUES ('${company}','bump','lastStanding','${key}','ABCDEFGH',1,'[]','[]',2,'h','f',now(),now())`
  sql(result('k1'), 'upgrade')
  record('the same match_key cannot be stored twice (idempotent writer)', sqlFails(result('k1'), 'upgrade').status !== 0)
  record('a result for an unknown company is refused', sqlFails(result('k2', '00000000-0000-4000-8000-000000000009'), 'upgrade').status !== 0)
  record('new ids default to uuidv7', /^[0-9a-f]{8}-[0-9a-f]{4}-7/.test(sql(`${result('k3')} RETURNING id`, 'upgrade').split('\n')[0]))
  sql(`INSERT INTO game_company_settings (company_id, updated_at) VALUES ('${c2}', now())`, 'upgrade')
  sql(result('k4', c2), 'upgrade')
  sql(`DELETE FROM company WHERE id='${c2}'`, 'upgrade')
  record('deleting a company removes its results and settings (cascade); others stay', sql(`SELECT count(*) FROM game_match_result WHERE company_id='${c2}'`, 'upgrade') === '0' && sql(`SELECT count(*) FROM game_company_settings WHERE company_id='${c2}'`, 'upgrade') === '0' && sql(`SELECT count(*) FROM game_match_result WHERE company_id='${c1}'`, 'upgrade') === '2')

  // 6. Code from before F05 (Prisma client without the two columns) keeps working: its writes leave the defaults.
  sql(`INSERT INTO game_company_settings (company_id, bump_multiplayer, updated_at) VALUES ('${c1}', false, now())`, 'upgrade')
  record('pre-F05 insert/select still valid; new columns take their defaults', sql(`SELECT bump_multiplayer||'|'||leaderboards||'|'||preview_user_ids FROM game_company_settings WHERE company_id='${c1}'`, 'upgrade') === 'false|false|[]')

  // 7. Operational rollback and re-apply.
  sql(`ALTER TABLE game_company_settings DROP COLUMN leaderboards, DROP COLUMN preview_user_ids; DELETE FROM _prisma_migrations WHERE migration_name='${GAMES[1]}'`, 'upgrade')
  const reF05 = prisma(['migrate', 'deploy'], 'upgrade')
  record('rollback F05 (drop the two columns, forget its row) then re-apply', reF05.ok && applied('upgrade').at(-1) === GAMES[1] && sql(`SELECT count(*) FROM game_company_settings WHERE company_id='${c1}'`, 'upgrade') === '1')
  sql(`DROP TABLE game_match_result; DROP TABLE game_company_settings; DELETE FROM _prisma_migrations WHERE migration_name IN ('${GAMES[0]}','${GAMES[1]}')`, 'upgrade')
  const reAll = prisma(['migrate', 'deploy'], 'upgrade')
  record('full games rollback (drop both tables, forget both rows) then re-apply', reAll.ok && applied('upgrade').slice(-2).join() === GAMES.join() && shape('upgrade') === a)
  record('schema has no drift against prisma/schema.prisma for the games models', !/game_match_result|game_company_settings/.test(prisma(['migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--script'], 'fresh').out))
}

try { await main() } catch (err) { record('lab completed', false, String(err.message).slice(0, 400)) } finally {
  lab?.stop()
  mkdirSync(join(root, '.e2e/shots/runly-bump-f06'), { recursive: true })
  writeFileSync(join(root, '.e2e/shots/runly-bump-f06/migrations-lab.json'), JSON.stringify({ when: new Date().toISOString(), images: IMAGES, results }, null, 2))
  const failed = results.filter((r) => !r.ok).length
  console.log(`\n${results.length - failed}/${results.length} checks passed`)
  process.exitCode = failed ? 1 : 0
}
