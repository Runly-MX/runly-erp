#!/usr/bin/env node
// F02-F central migrations, on disposable Supabase stacks only (scripts/fixtures/studio/supabase-stack.mjs; never the
// shared database, never staging). Two stacks, one after the other:
//   fresh    every migration of this tree on an empty instance; catalog snapshot.
//   upgrade  the migration chain of the previous stable tag (commerce-pilot-candidate), real POS rows written with
//            that schema, then the upgrade: first INTERRUPTED by a failing migration in the middle (recovery as the
//            runbook says: `migrate resolve --rolled-back`, then deploy), then completed. Checks: rows preserved,
//            the offline POS compatibility check (missing -> complete), no failed history rows, and the upgraded
//            catalog equals the fresh one (tables, columns, defaults, indexes, constraints, policies, functions).
//   node scripts/verify-pos-migrations-upgrade.mjs [--tag commerce-pilot-candidate]
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, readdirSync, writeFileSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createStudioStack } from './fixtures/studio/supabase-stack.mjs'
import { createOfflinePosCompat, OFFLINE_POS_SCHEMA } from '../apps/api/src/lib/pos-offline-compat.js'

const TAG = process.argv.includes('--tag') ? process.argv[process.argv.indexOf('--tag') + 1] : 'commerce-pilot-candidate'
const prismaCli = createRequire(resolve('package.json')).resolve('prisma/build/index.js')
const BROKEN = '20270125999999_f02f_interrupted_upgrade'
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 400)}` : ''}`) }

/** A prisma folder (schema + chosen migrations + config) in the stack's own directory. */
function prismaDir(dir, { from = resolve('prisma'), only = null, extra = null } = {}) {
  mkdirSync(join(dir, 'migrations'), { recursive: true })
  cpSync(join(from, 'schema.prisma'), join(dir, 'schema.prisma'))
  cpSync(join(from, 'migrations', 'migration_lock.toml'), join(dir, 'migrations', 'migration_lock.toml'))
  for (const n of readdirSync(join(from, 'migrations')).filter((n) => /^\d{14}_/.test(n) && (!only || only(n)))) cpSync(join(from, 'migrations', n), join(dir, 'migrations', n), { recursive: true })
  if (extra) { mkdirSync(join(dir, 'migrations', extra.name)); writeFileSync(join(dir, 'migrations', extra.name, 'migration.sql'), extra.sql) }
  writeFileSync(join(dir, 'prisma.config.mjs'), 'export default { schema: "schema.prisma", migrations: { path: "migrations" }, datasource: { url: process.env.DIRECT_URL } };\n')
  return dir
}
const deploy = (dir, url) => spawnSync(process.execPath, [prismaCli, 'migrate', 'deploy', '--config', join(dir, 'prisma.config.mjs')], { cwd: dir, env: { ...process.env, DIRECT_URL: url, DATABASE_URL: url }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
const resolveRolledBack = (dir, url, name) => spawnSync(process.execPath, [prismaCli, 'migrate', 'resolve', '--rolled-back', name, '--config', join(dir, 'prisma.config.mjs')], { cwd: dir, env: { ...process.env, DIRECT_URL: url }, encoding: 'utf8' })
const tail = (r) => `${r.status} ${(r.stdout + r.stderr).trim().split('\n').slice(-3).join(' | ')}`

/** The real compatibility module over the stack's pg pool. */
const compatFor = (pool) => createOfflinePosCompat({ prisma: { $queryRaw: (s, ...v) => pool.query(s.reduce((a, p, i) => a + `$${i}` + p), v).then((r) => r.rows) }, now: (() => { let t = 0; return () => (t += 60_000) })() })

async function snapshot(pool) {
  const q = async (sql) => (await pool.query(sql)).rows.map((r) => Object.values(r).join(' | '))
  return {
    columns: await q("SELECT table_name, column_name, data_type, is_nullable, COALESCE(column_default,'') FROM information_schema.columns WHERE table_schema='public' ORDER BY 1,2"),
    indexes: await q("SELECT indexname, indexdef FROM pg_indexes WHERE schemaname='public' ORDER BY 1"),
    constraints: await q("SELECT conrelid::regclass::text, conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace='public'::regnamespace ORDER BY 1,2"),
    policies: await q("SELECT tablename, policyname, cmd, COALESCE(qual,''), COALESCE(with_check,'') FROM pg_policies WHERE schemaname='public' ORDER BY 1,2"),
    functions: await q("SELECT p.proname, md5(p.prosrc), CASE WHEN p.prosrc LIKE '%'||chr(13)||'%' THEN 'CR' ELSE 'LF' END FROM pg_proc p WHERE p.pronamespace='public'::regnamespace ORDER BY 1,2"),
  }
}
const diff = (a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, { onlyFresh: a[k].filter((x) => !b[k].includes(x)), onlyUpgraded: b[k].filter((x) => !a[k].includes(x)) }]).filter(([, v]) => v.onlyFresh.length || v.onlyUpgraded.length))

/** The committed prisma folder of a revision (LF, what an image ships), not the Windows checkout: core.autocrlf
 * turns some migration files into CRLF there, and function bodies would then carry carriage returns. */
function archived(rev, dir) {
  // Raw blobs through `git cat-file --batch`: no tar/sh on PATH (Git Bash vs PowerShell differ) and no EOL conversion.
  const files = execFileSync('git', ['ls-tree', '-r', '--name-only', rev, 'prisma/schema.prisma', 'prisma/migrations'], { encoding: 'utf8' }).split('\n').filter(Boolean)
  const out = execFileSync('git', ['cat-file', '--batch'], { input: files.map((f) => `${rev}:${f}`).join('\n') + '\n', maxBuffer: 256 * 1024 * 1024 })
  let at = 0
  for (const f of files) {
    const nl = out.indexOf(10, at), size = Number(out.subarray(at, nl).toString().split(' ')[2])
    mkdirSync(dirname(join(dir, f)), { recursive: true })
    writeFileSync(join(dir, f), out.subarray(nl + 1, nl + 1 + size))
    at = nl + 1 + size + 1
  }
  return join(dir, 'prisma')
}

/** `prisma migrate diff` items (database -> schema.prisma); the schema does not model every SQL object. */
function drift(dir, url) {
  const r = spawnSync(process.execPath, [prismaCli, 'migrate', 'diff', '--from-config-datasource', '--to-schema', join(dir, 'schema.prisma'), '--exit-code', '--config', join(dir, 'prisma.config.mjs')], { cwd: dir, env: { ...process.env, DIRECT_URL: url }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return (r.stdout || '').split('\n').filter((l) => /^\s*\[[+*-]\]/.test(l))
}

async function boot() {
  const stack = await createStudioStack({ apiImage: 'runly-f02f-unused:none' })
  const config=JSON.parse(readFileSync(stack.composeFile,'utf8'))
  const commit=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
  for(const service of Object.values(config.services)){
    service.labels={...service.labels,'runly.project':'runly','runly.session':stack.name,'runly.commit':commit,'runly.purpose':'migration-upgrade-regression','runly.expires':new Date(Date.now()+3600000).toISOString()}
    service.logging={driver:'json-file',options:{'max-size':'10m','max-file':'3'}}
  }
  writeFileSync(stack.composeFile,JSON.stringify(config,null,2))
  try {
  await stack.compose(['up', '-d', '--wait', '--wait-timeout', '180', 'supabase-db', 'supabase-auth', 'supabase-rest', 'supabase-realtime', 'supabase-storage', 'supabase-kong'], { log: join(stack.directory, 'startup.log') })
  await stack.verifyTarget()
  console.log(`OWNED_MIGRATION_STACK ${stack.name}`)
  return { stack, url: `postgresql://postgres:${stack.secret.SUPABASE_POSTGRES_PASSWORD}@127.0.0.1:${stack.ports.db}/postgres` }
  } catch(err) { await stack.close(); throw err }
}

const total = readdirSync(resolve('prisma/migrations')).filter((n) => /^\d{14}_/.test(n)).length
let fresh, up
try {
  // ---- Fresh instance ----
  fresh = await boot()
  const f = deploy(prismaDir(join(fresh.stack.directory, 'prisma-head'), { from: archived('HEAD', join(fresh.stack.directory, 'rev-head')) }), fresh.url)
  const fh = (await fresh.stack.pool.query('SELECT count(*)::int n, count(*) FILTER (WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL)::int bad FROM _prisma_migrations')).rows[0]
  const freshCompat = await compatFor(fresh.stack.pool).check()
  step(`M1. fresh instance: all ${total} migrations apply on an empty Supabase database, none failed, offline POS schema complete`, f.status === 0 && fh.n === total && fh.bad === 0 && freshCompat.ok, `${tail(f)} history=${fh.n} bad=${fh.bad} missing=${freshCompat.missing}`)
  const freshSnap = await snapshot(fresh.stack.pool)
  const freshDrift = drift(join(fresh.stack.directory, 'prisma-head'), fresh.url)
  await fresh.stack.close(); fresh = null

  // ---- Upgrade from the previous stable tag ----
  up = await boot()
  const old = archived(TAG, join(up.stack.directory, 'rev-tag'))
  const head = archived('HEAD', join(up.stack.directory, 'rev-head'))
  const oldNames = readdirSync(join(old, 'migrations')).filter((n) => /^\d{14}_/.test(n))
  const o = deploy(prismaDir(join(up.stack.directory, 'prisma-old'), { from: old }), up.url)
  step(`M2. the ${TAG} chain (${oldNames.length} migrations) applies`, o.status === 0, tail(o))

  // POS rows written with the OLD schema (what a running pilot instance holds).
  const pool = up.stack.pool
  const one = async (sql, params) => (await pool.query(sql, params)).rows[0]
  const company = await one("INSERT INTO company(id,name,slug,updated_at) VALUES (uuidv7(),'Empresa previa','previa-f02f',now()) RETURNING id")
  const user = await one("INSERT INTO user_profile(id,auth_user_id,display_name,email,updated_at) VALUES (uuidv7(),gen_random_uuid(),'Cajero previo','previo@example.test',now()) RETURNING id")
  const outlet = await one('INSERT INTO pos_outlet(company_id,name,updated_at) VALUES ($1,$2,now()) RETURNING id', [company.id, 'Sucursal previa'])
  const terminal = await one('INSERT INTO pos_terminal(company_id,outlet_id,name,updated_at) VALUES ($1,$2,$3,now()) RETURNING id', [company.id, outlet.id, 'Caja previa'])
  const method = await one("INSERT INTO pos_payment_method(company_id,name,code,kind,updated_at) VALUES ($1,'Efectivo','cash','CASH',now()) RETURNING id", [company.id])
  const session = await one('INSERT INTO pos_session(company_id,outlet_id,terminal_id,opened_by_id) VALUES ($1,$2,$3,$4) RETURNING id', [company.id, outlet.id, terminal.id, user.id])
  for (let n = 1; n <= 3; n++) {
    const order = await one('INSERT INTO pos_order(company_id,outlet_id,order_number,created_by_id,updated_at) VALUES ($1,$2,$3,$4,now()) RETURNING id', [company.id, outlet.id, n, user.id])
    await one('INSERT INTO pos_payment(company_id,order_id,payment_method_id,amount,created_by_id,session_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [company.id, order.id, method.id, `${n * 100}.50`, user.id, session.id])
  }
  const rows = async () => (await pool.query("SELECT (SELECT count(*) FROM pos_order WHERE company_id=$1)::int orders, (SELECT sum(amount)::text FROM pos_payment WHERE company_id=$1) paid, (SELECT count(*) FROM pos_session WHERE company_id=$1)::int sessions, (SELECT string_agg(id::text, ',' ORDER BY order_number) FROM pos_order WHERE company_id=$1) ids", [company.id])).rows[0]
  const before = await rows()
  const oldCompat = await compatFor(pool).check()
  step('M3. a pre-F02 instance with POS data: the compatibility check reports every offline POS migration missing (POS routes would answer 503 SCHEMA_INCOMPATIBLE, not 500)', !oldCompat.ok && oldCompat.missing.length === OFFLINE_POS_SCHEMA.length, `${JSON.stringify(before)} missing=${oldCompat.missing.length}`)

  // Interrupted upgrade: a failing migration in the middle of the chain.
  const brokenDir = prismaDir(join(up.stack.directory, 'prisma-broken'), { from: head, extra: { name: BROKEN, sql: 'CREATE TABLE f02f_partial(x int);\nSELECT 1/0;\n' } })
  const b = deploy(brokenDir, up.url)
  const partial = await compatFor(pool).check()
  const leftover = (await pool.query("SELECT to_regclass('public.f02f_partial') t")).rows[0].t
  const again = deploy(brokenDir, up.url)
  const hist = (await pool.query("SELECT migration_name, finished_at IS NOT NULL AS done FROM _prisma_migrations WHERE migration_name = ANY($1::text[])", [['20270125000000_content_media_compatibility', BROKEN, '20270126000000_offline_device_identity']])).rows
  const done = (n) => hist.find((r) => r.migration_name === n)?.done
  step('M4. interrupted upgrade: the chain stops at the failing migration (the one before it applied, the ones after it not), POS schema still incomplete, the compatibility guard reports the failed migration (F03-A), and a second deploy refuses to continue until resolved',
    b.status !== 0 && done('20270125000000_content_media_compatibility') === true && done(BROKEN) === false && done('20270126000000_offline_device_identity') === undefined && !partial.ok && partial.failed?.includes(BROKEN) && again.status !== 0 && /P3009|failed migrations/i.test(again.stdout + again.stderr),
    `deploy=${b.status} history=${JSON.stringify(hist)} redeploy=${tail(again)}`)
  // FINDING: Prisma does not roll a failed PostgreSQL migration back; what ran before the error stays.
  console.log(`INFO M4. the failed migration's statements before the error stay applied (partial table: ${leftover}); the runbook reverts them, or restores the backup, before migrate resolve --rolled-back`)
  await pool.query('DROP TABLE IF EXISTS f02f_partial') // runbook step: revert the partial changes
  const rb = resolveRolledBack(brokenDir, up.url, BROKEN)
  const h = deploy(prismaDir(join(up.stack.directory, 'prisma-head'), { from: head }), up.url)
  const uh = (await pool.query('SELECT count(*) FILTER (WHERE rolled_back_at IS NULL AND finished_at IS NOT NULL)::int ok, count(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL)::int open FROM _prisma_migrations')).rows[0]
  step(`M5. recovery as in the runbook (migrate resolve --rolled-back, then deploy the real chain): ${total} migrations applied, no open failure`, rb.status === 0 && h.status === 0 && uh.ok === total && uh.open === 0, `${tail(rb)} / ${tail(h)} ok=${uh.ok} open=${uh.open}`)
  const after = await rows()
  step('M6. the POS rows written before the upgrade are intact (orders, ids, sessions, paid amount)', JSON.stringify(before) === JSON.stringify(after), `${JSON.stringify(before)} -> ${JSON.stringify(after)}`)
  const newCompat = await compatFor(pool).check()
  step('M7. after the upgrade the offline POS schema is complete', newCompat.ok, newCompat.missing.join(','))
  const d = diff(freshSnap, await snapshot(pool))
  writeFileSync(join(tmpdir(), 'runly-f02f-migrations-diff.json'), JSON.stringify(d, null, 2))
  step('M8. the upgraded catalog equals a fresh install (tables, columns, defaults, indexes, constraints, policies, functions)', Object.keys(d).length === 0, JSON.stringify(d).slice(0, 400))
  const upDrift = drift(join(up.stack.directory, 'prisma-head'), up.url)
  step('M9. Prisma drift (database vs schema.prisma) after the upgrade equals the drift of a fresh install (no upgrade-specific drift)', JSON.stringify([...upDrift].sort()) === JSON.stringify([...freshDrift].sort()),
    `fresh ${freshDrift.length} item(s), upgraded ${upDrift.length}; only upgraded: ${upDrift.filter((x) => !freshDrift.includes(x)).slice(0, 5).join(' ; ')}`)
} catch (err) {
  step('verification aborted', false, err?.stack ?? err)
} finally {
  for(const item of [fresh,up])if(item)try{await item.stack.close()}catch(err){failed=true;console.error(`Owned migration cleanup failed: ${err.message}`)}
  console.log(failed ? 'RESULT: FAIL' : 'RESULT: PASS')
  process.exit(failed ? 1 : 0)
}
