// A DISPOSABLE copy of the installer's database stack for labs: supabase/postgres with the installer's init scripts, plus
// the Auth and Realtime services, which create auth.sessions and realtime.messages that later migrations reference
// (same images and settings as infra/installer/supabase/docker-compose.supabase.yml). Never reads the repository .env;
// every child process gets a minimal environment pointing at the container only. stop() removes everything.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export const ROOT = resolve(import.meta.dirname, '../..')
export const IMAGES = { db: 'supabase/postgres:17.6.1.136', auth: 'supabase/gotrue:v2.189.0', realtime: 'supabase/realtime:v2.102.3' }
const JWT = 'lab-only-jwt-secret-with-at-least-32-chars'

// dbs: names of the databases to create (one container each, migrated on its `postgres` database like the installer).
export async function startDisposableSupabase({ tag, dbs }) {
  const id = `${tag}-${process.pid}`
  const NET = `${id}-net`, PASSWORD = `lab-${process.pid}-only`
  const names = Object.fromEntries(dbs.map((d) => [d, `${id}-pg-${d}`]))
  const services = dbs.flatMap((d) => [`${names[d]}-auth`, `${names[d]}-realtime`])
  const scratch = mkdtempSync(join(tmpdir(), `${tag}-`))
  const noEnv = join(scratch, 'no.env'); writeFileSync(noEnv, '')
  const baseEnv = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP', 'USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]))
  const ports = {}
  const run = (cmd, args) => execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const psql = (statement, db) => ['exec', names[db], 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At', '-c', statement]
  const sql = (statement, db) => run('docker', psql(statement, db)).trim()
  const sqlFails = (statement, db) => spawnSync('docker', psql(statement, db), { encoding: 'utf8' })
  const url = (db) => `postgresql://postgres:${PASSWORD}@127.0.0.1:${ports[db]}/postgres`

  function stop() {
    for (const n of [...services, ...Object.values(names)]) spawnSync('docker', ['rm', '-f', n], { stdio: 'ignore' })
    spawnSync('docker', ['network', 'rm', NET], { stdio: 'ignore' })
    rmSync(scratch, { recursive: true, force: true })
  }

  try {
    run('docker', ['network', 'create', NET])
    const vol = (f, target) => ['-v', `${join(ROOT, 'infra/installer/supabase/volumes/db', f)}:${target}:ro`]
    for (const db of dbs) {
      run('docker', ['run', '-d', '--name', names[db], '--network', NET, '-e', `POSTGRES_PASSWORD=${PASSWORD}`, '-e', 'POSTGRES_DB=postgres', '-e', `JWT_SECRET=${JWT}`, '-e', 'JWT_EXP=3600',
        ...vol('realtime.sql', '/docker-entrypoint-initdb.d/migrations/99-realtime.sql'), ...vol('webhooks.sql', '/docker-entrypoint-initdb.d/init-scripts/98-webhooks.sql'),
        ...vol('roles.sql', '/docker-entrypoint-initdb.d/init-scripts/99-roles.sql'), ...vol('jwt.sql', '/docker-entrypoint-initdb.d/init-scripts/99-jwt.sql'),
        ...vol('studio-realtime-role.sql', '/docker-entrypoint-initdb.d/init-scripts/100-studio-realtime-role.sql'),
        '-p', '127.0.0.1::5432', IMAGES.db, 'postgres', '-c', 'config_file=/etc/postgresql/postgresql.conf', '-c', 'log_min_messages=fatal'])
      ports[db] = Number(run('docker', ['port', names[db], '5432/tcp']).trim().split(/\r?\n/)[0].split(':').pop())
    }
    for (const db of dbs) {
      let ready = 0
      for (let i = 0; i < 120 && ready < 3; i++) { ready = spawnSync('docker', ['exec', names[db], 'psql', '-U', 'postgres', '-h', '127.0.0.1', '-c', 'select 1'], { encoding: 'utf8', env: { ...process.env, PGPASSWORD: PASSWORD } }).status === 0 ? ready + 1 : 0; await delay(1000) }
    }
    for (const db of dbs) {
      run('docker', ['run', '-d', '--name', `${names[db]}-auth`, '--network', NET, '-e', 'API_EXTERNAL_URL=http://localhost:8000', '-e', 'GOTRUE_API_HOST=0.0.0.0', '-e', 'GOTRUE_API_PORT=9999',
        '-e', 'GOTRUE_DB_DRIVER=postgres', '-e', `GOTRUE_DB_DATABASE_URL=postgres://supabase_auth_admin:${PASSWORD}@${names[db]}:5432/postgres`, '-e', 'GOTRUE_SITE_URL=http://localhost:5173',
        '-e', `GOTRUE_JWT_SECRET=${JWT}`, '-e', 'GOTRUE_JWT_EXP=3600', '-e', 'GOTRUE_JWT_AUD=authenticated', '-e', 'GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated', IMAGES.auth])
      run('docker', ['run', '-d', '--name', `${names[db]}-realtime`, '--network', NET, '--hostname', 'realtime-dev.supabase-realtime',
        ...['PORT=4000', `DB_HOST=${names[db]}`, 'DB_PORT=5432', 'DB_USER=supabase_admin', `DB_PASSWORD=${PASSWORD}`, 'DB_NAME=postgres', 'DB_AFTER_CONNECT_QUERY=SET search_path TO _realtime',
          'DB_ENC_KEY=labonly16charkey', `API_JWT_SECRET=${JWT}`, `SECRET_KEY_BASE=${'lab'.repeat(22)}`, `METRICS_JWT_SECRET=${JWT}`, 'ERL_AFLAGS=-proto_dist inet_tcp', "DNS_NODES=''",
          'RLIMIT_NOFILE=10000', 'APP_NAME=realtime', 'SEED_SELF_HOST=true', 'RUN_JANITOR=true'].flatMap((e) => ['-e', e]), IMAGES.realtime])
    }
    for (const db of dbs) {
      let ok = false
      for (let i = 0; i < 180 && !ok; i++) { ok = sqlFails(`SELECT to_regclass('auth.sessions') IS NOT NULL AND to_regclass('realtime.messages') IS NOT NULL`, db).stdout?.trim() === 't'; if (!ok) await delay(1000) }
      if (!ok) throw Error(`auth/realtime did not initialise ${db}: ${run('docker', ['logs', '--tail', '15', `${names[db]}-realtime`]).slice(-600)}`)
    }
  } catch (err) { stop(); throw err }

  function prisma(args, db, config = null) {
    if (new URL(url(db)).hostname !== '127.0.0.1') throw Error('local container only')
    const t0 = Date.now()
    const r = spawnSync(process.execPath, [join(ROOT, 'node_modules/prisma/build/index.js'), ...args, ...(config ? ['--config', config] : [])], { cwd: ROOT, encoding: 'utf8', env: { ...baseEnv, DIRECT_URL: url(db), DATABASE_URL: url(db), DOTENV_CONFIG_PATH: noEnv } })
    return { ok: r.status === 0, out: `${r.stdout}\n${r.stderr}`, ms: Date.now() - t0 }
  }

  return { names, url, sql, sqlFails, prisma, scratch, stop }
}
