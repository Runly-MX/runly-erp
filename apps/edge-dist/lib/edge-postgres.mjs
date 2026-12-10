// F03-E: the native PostgreSQL 18 of a Runly Edge installation. A private cluster inside the Edge data directory,
// listening ONLY on loopback (registers never reach it: they talk to the Edge API), password authentication
// (scram-sha-256) with a password generated at install time and kept in the Edge key store, never a default.
// It never touches another PostgreSQL on the machine: other services are only listed for diagnostics.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, appendFileSync, rmSync, mkdirSync } from 'node:fs'
import { createServer } from 'node:net'
import { join, dirname } from 'node:path'
import { randomBytes } from 'node:crypto'

export const PG_SUPERUSER = 'runly_edge'
export const PG_DATABASE = 'runly_edge'
const exe = (pgHome, name) => join(pgHome, 'bin', process.platform === 'win32' ? `${name}.exe` : name)
const run = (file, args, opts = {}) => spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout: 180_000, ...opts })
const fail = (message, code, detail) => { throw Object.assign(new Error(message), { code, detail }) }

/** True when nothing listens on host:port. */
export function portFree(port, host = '127.0.0.1') {
  return new Promise((resolve) => { const s = createServer(); s.once('error', () => resolve(false)); s.listen(port, host, () => s.close(() => resolve(true))) })
}

/** Read-only list of other PostgreSQL services on Windows (diagnostics; never started, stopped or modified). */
export function otherPostgresServices() {
  if (process.platform !== 'win32') return []
  const r = run('sc.exe', ['query', 'type=', 'service', 'state=', 'all'])
  return [...String(r.stdout ?? '').matchAll(/SERVICE_NAME:\s*(\S*postgres\S*)/gi)].map((m) => m[1])
}

export const newDbPassword = () => randomBytes(24).toString('base64url')
export const clusterExists = (pgData) => existsSync(join(pgData, 'PG_VERSION'))

/** initdb with a generated password (passed through a 0600 file deleted right after), then loopback-only settings. */
export function initCluster({ pgHome, pgData, port, password }) {
  if (clusterExists(pgData)) fail('El directorio de PostgreSQL ya contiene un clúster.', 'PG_CLUSTER_EXISTS')
  mkdirSync(dirname(pgData), { recursive: true })
  const pw = join(dirname(pgData), `.pw-${randomBytes(6).toString('hex')}`)
  writeFileSync(pw, password, { mode: 0o600 })
  try {
    const r = run(exe(pgHome, 'initdb'), ['-D', pgData, '-U', PG_SUPERUSER, '--pwfile', pw, '-A', 'scram-sha-256', '-E', 'UTF8', '--locale=C', '--no-instructions'])
    if (r.status !== 0) fail('No se pudo inicializar PostgreSQL.', 'PG_INITDB_FAILED', (r.stderr || r.stdout).slice(-800))
  } finally { rmSync(pw, { force: true }) }
  appendFileSync(join(pgData, 'postgresql.conf'), [
    '', '# Runly Edge (F03-E): loopback only; the registers use the Edge API, never the database.',
    "listen_addresses = '127.0.0.1'", `port = ${port}`, 'max_connections = 40', "shared_buffers = '128MB'", "password_encryption = 'scram-sha-256'",
    'logging_collector = on', "log_directory = 'log'", "log_filename = 'postgresql-%a.log'", 'log_rotation_age = 1d', "log_rotation_size = '10MB'", 'log_truncate_on_rotation = on', '',
  ].join('\n'))
  writeFileSync(join(pgData, 'pg_hba.conf'), '# Runly Edge: password authentication on loopback only.\nhost all all 127.0.0.1/32 scram-sha-256\nhost all all ::1/128 scram-sha-256\n')
}

export function clusterRunning({ pgHome, pgData }) {
  return run(exe(pgHome, 'pg_ctl'), ['status', '-D', pgData]).status === 0
}
export function startCluster({ pgHome, pgData, logFile }) {
  if (clusterRunning({ pgHome, pgData })) return { alreadyRunning: true }
  const t = Date.now()
  const r = run(exe(pgHome, 'pg_ctl'), ['start', '-D', pgData, '-w', '-t', '90', '-l', logFile], { stdio: 'ignore', timeout: 120_000 })
  if (r.status !== 0) fail('PostgreSQL no arrancó.', 'PG_START_FAILED', existsSync(logFile) ? readFileSync(logFile, 'utf8').slice(-800) : '')
  return { ms: Date.now() - t }
}
export function stopCluster({ pgHome, pgData }) {
  if (!clusterRunning({ pgHome, pgData })) return { alreadyStopped: true }
  const r = run(exe(pgHome, 'pg_ctl'), ['stop', '-D', pgData, '-m', 'fast', '-w', '-t', '60'])
  if (r.status !== 0) fail('PostgreSQL no se detuvo.', 'PG_STOP_FAILED', (r.stderr || r.stdout).slice(-400))
  return { stopped: true }
}

/** psql as the cluster owner over loopback; the password goes by environment, never on the command line. */
export function psql({ pgHome, port, password, db = 'postgres', sql, tuples = false }) {
  const r = run(exe(pgHome, 'psql'), ['-h', '127.0.0.1', '-p', String(port), '-U', PG_SUPERUSER, '-d', db, '-v', 'ON_ERROR_STOP=1', '-q', ...(tuples ? ['-At'] : [])],
    { input: sql, env: { ...process.env, PGPASSWORD: password, PGCONNECT_TIMEOUT: '10' } })
  if (r.status !== 0) fail('Error de PostgreSQL.', 'PG_SQL_FAILED', (r.stderr || '').slice(-600))
  return String(r.stdout ?? '').trim()
}
export function ensureDatabase(opts) {
  if (psql({ ...opts, sql: `SELECT 1 FROM pg_database WHERE datname='${PG_DATABASE}'`, tuples: true }) !== '1') psql({ ...opts, sql: `CREATE DATABASE ${PG_DATABASE} TEMPLATE template0 ENCODING 'UTF8'` })
}
export const databaseUrl = ({ port, password }) => `postgresql://${PG_SUPERUSER}:${encodeURIComponent(password)}@127.0.0.1:${port}/${PG_DATABASE}`
/** pg_dump / pg_restore argv for edge.mjs (EDGE_PG_DUMP / EDGE_PG_RESTORE); PGPASSWORD is set by the caller. */
export const dumpArgv = ({ pgHome, port }) => [exe(pgHome, 'pg_dump'), '-h', '127.0.0.1', '-p', String(port), '-U', PG_SUPERUSER, '-Fc', '--no-owner', '--no-privileges', '-d', PG_DATABASE]
export const restoreArgv = ({ pgHome, port }) => [exe(pgHome, 'pg_restore'), '-h', '127.0.0.1', '-p', String(port), '-U', PG_SUPERUSER, '--no-owner', '--no-privileges', '--exit-on-error', '--no-subscriptions', '-d', PG_DATABASE]
export const pgVersion = (pgHome) => { try { return execFileSync(exe(pgHome, 'postgres'), ['--version'], { encoding: 'utf8', windowsHide: true }).trim() } catch { return null } }
