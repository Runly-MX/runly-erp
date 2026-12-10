#!/usr/bin/env node
// F03-E: Runly Edge service host (what the Windows service, or a Linux systemd unit, runs) and its command line.
//   run         supervise: PostgreSQL -> schema gate -> Edge (restart on failure) + backups + loopback admin
//   stop        orderly stop of a running host (control file), waits until it is down
//   status      last published status (JSON)          diagnostics [--out file]   sanitized support report
//   preflight   ports, disk space, other PostgreSQL services (read-only)            init-config   first config
//   upgrade-prepare   before replacing program files: stop + verified pre-upgrade backup + upgrade marker
//   open        prints the local administration URL with its one-time token
// Order of start: the database must be up and its schema EXACTLY what this build expects before any commerce.
import { spawn, spawnSync } from 'node:child_process'
import { createServer, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { hostname, networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import pg from 'pg'
import { layout, dataLayout, readJson, writeJson, rotatingLog, redact, freeBytes, DEFAULT_CONFIG } from '../lib/edge-supervisor-util.mjs'
import * as PG from '../lib/edge-postgres.mjs'
import { deployMigrations, migrationState } from '../lib/edge-migrations.mjs'
import { createKeyStore } from '../../api/src/edge/edge-keystore.js'
import { createSetup } from '../lib/edge-setup.mjs'
import { diagnostics } from '../lib/edge-diagnostics.mjs'

/* global __RUNLY_EDGE_VERSION__ */
export const EDGE_PRODUCT_VERSION = typeof __RUNLY_EDGE_VERSION__ === 'string' ? __RUNLY_EDGE_VERSION__ : 'dev' // set by build-edge-dist
const argv = process.argv.slice(2)
const arg = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined }
const L = layout()
const D = dataLayout(arg('data') ?? process.env.RUNLY_EDGE_DATA ?? join(process.env.ProgramData ?? '/var/lib', 'Runly Edge'))
const config = () => ({ ...DEFAULT_CONFIG, ...readJson(D.config, {}) })
const out = (v) => console.log(JSON.stringify(v))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const lanAddresses = () => Object.values(networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address)

// ---- one-shot commands ----------------------------------------------------------------------------------------
async function preflight() {
  const c = config(), ports = {}
  for (const k of ['edgePort', 'adminPort', 'pgPort']) ports[k] = { port: Number(arg(k) ?? c[k]), free: await PG.portFree(Number(arg(k) ?? c[k]), k === 'edgePort' ? '0.0.0.0' : '127.0.0.1') }
  const free = freeBytes(D.data)
  return { ok: Object.values(ports).every((p) => p.free) && (free ?? Infinity) > 2 * 1024 ** 3, ports, freeBytes: free, requiredBytes: 2 * 1024 ** 3, otherPostgresServices: PG.otherPostgresServices(), platform: process.platform }
}
function initConfig() {
  if (existsSync(D.config)) return { ok: true, already: true, config: config() }
  const c = { ...DEFAULT_CONFIG, ...(arg('edgePort') ? { edgePort: Number(arg('edgePort')) } : {}), ...(arg('adminPort') ? { adminPort: Number(arg('adminPort')) } : {}), ...(arg('pgPort') ? { pgPort: Number(arg('pgPort')) } : {}),
    ...(arg('keystore') ? { keystore: arg('keystore') } : {}), installedVersion: EDGE_PRODUCT_VERSION, installedAt: new Date().toISOString() }
  writeJson(D.config, c)
  return { ok: true, config: c }
}
async function stopRunning(timeoutMs = 60_000) {
  const st = readJson(D.status)
  if (!st || st.state === 'STOPPED' || !st.pid || !alive(st.pid)) return { ok: true, wasRunning: false }
  mkdirSync(D.control, { recursive: true }); writeFileSync(join(D.control, 'stop'), String(Date.now()))
  const t = Date.now()
  while (Date.now() - t < timeoutMs) { if (!alive(st.pid)) return { ok: true, wasRunning: true, ms: Date.now() - t }; await sleep(300) }
  return { ok: false, code: 'STOP_TIMEOUT', pid: st.pid }
}
function alive(pid) { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }

// ---- the service host -----------------------------------------------------------------------------------------
async function run() {
  const c = config()
  if (!existsSync(D.config)) throw Object.assign(new Error('Falta la configuración (init-config).'), { code: 'NOT_CONFIGURED' })
  const prior = readJson(D.status)
  if (prior?.pid && prior.pid !== process.pid && alive(prior.pid) && prior.state !== 'STOPPED') throw Object.assign(new Error('Ya hay un servicio Runly Edge en ejecución con estos datos.'), { code: 'ALREADY_RUNNING' })
  rmSync(join(D.control, 'stop'), { force: true })
  // After a host crash its Edge child may still hold the port: end it, but only if that PID is still a node process.
  if (prior?.edge?.pid && alive(prior.edge.pid) && (process.platform !== 'win32' || /node\.exe/i.test(spawnSync('tasklist', ['/FI', `PID eq ${prior.edge.pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true }).stdout ?? ''))) { try { process.kill(prior.edge.pid) } catch { /* gone */ } await sleep(500) }
  const log =rotatingLog(join(D.logs, 'service.log')), edgeLog = rotatingLog(join(D.logs, 'edge.log'))
  const ks = createKeyStore(D.edge, c.keystore)
  const status = { version: EDGE_PRODUCT_VERSION, pid: process.pid, state: 'STARTING', startedAt: Date.now(), pg: {}, schema: null, edge: { restarts: 0 }, backup: readJson(D.status)?.backup ?? null, errors: [] }
  const publish = () => writeJson(D.status, { ...status, updatedAt: Date.now() })
  const problem = (code, detail) => { status.errors = [{ at: Date.now(), code, detail: redact(String(detail ?? '')).slice(0, 600) }, ...status.errors].slice(0, 20); log(`ERROR ${code} ${detail ?? ''}`) }
  const block = (code, detail) => { status.state = 'BLOCKED'; status.blocked = { code, detail: redact(String(detail ?? '')).slice(0, 600) }; problem(code, detail); publish() }
  publish(); log(`start ${EDGE_PRODUCT_VERSION} data=${D.data}`)

  // 1. PostgreSQL: own cluster, generated password, loopback only.
  let password
  try {
    if (!PG.clusterExists(D.pg)) {
      if (!(await PG.portFree(c.pgPort))) throw Object.assign(new Error(`El puerto ${c.pgPort} ya está en uso.`), { code: 'PG_PORT_IN_USE' })
      password = PG.newDbPassword(); ks.write('secrets/db.password', password)
      PG.initCluster({ pgHome: L.pgHome, pgData: D.pg, port: c.pgPort, password }); log('postgres cluster initialized')
    }
    password = ks.read('secrets/db.password').toString('utf8')
    const s = PG.startCluster({ pgHome: L.pgHome, pgData: D.pg, logFile: join(D.logs, 'postgres-start.log') })
    PG.ensureDatabase({ pgHome: L.pgHome, port: c.pgPort, password })
    status.pg = { up: true, port: c.pgPort, version: PG.pgVersion(L.pgHome), startMs: s.ms ?? 0 }
  } catch (e) { block(e.code ?? 'PG_FAILED', e.detail ?? e.message); return holdUntilStop() }
  const url = PG.databaseUrl({ port: c.pgPort, password })
  const pool = new pg.Pool({ connectionString: url, max: 3 })
  const query = async (sql, params) => (await pool.query(sql, params)).rows
  const env = { ...process.env, RUNLY_EDGE_DATABASE_URL: url, RUNLY_EDGE_KEYSTORE: c.keystore, PGPASSWORD: password,
    EDGE_PG_DUMP: JSON.stringify(PG.dumpArgv({ pgHome: L.pgHome, port: c.pgPort })), EDGE_PG_RESTORE: JSON.stringify(PG.restoreArgv({ pgHome: L.pgHome, port: c.pgPort })) }
  const cli = (args, input) => new Promise((resolve) => {
    const ch = spawn(process.execPath, [L.edgeCli, ...args], { env, cwd: L.app, windowsHide: true })
    let so = '', se = ''; ch.stdout.on('data', (d) => (so += d)); ch.stderr.on('data', (d) => (se += d))
    if (input !== undefined) ch.stdin.end(input); else ch.stdin.end()
    ch.on('close', (code) => { const last = (so.trim() || se.trim()).split('\n').pop(); let j; try { j = JSON.parse(last) } catch { j = { ok: false, code: 'CLI', error: redact(last).slice(0, 300) } } if (code !== 0) log(`cli ${args[0]} exit=${code} ${redact(se).slice(-300)}`); resolve(j) })
  })

  // 2. Schema gate: fresh database -> real migrations; pending only after a verified pre-upgrade backup; failed or newer -> BLOCKED.
  // F03-E: the published schema state follows every gate (setup migrates after boot).
  const schemaGate = async (o) => { const g = await gate0(o); if (g.ok && g.state) { status.schema = g.state; publish() } return g }
  const gate0 = async ({ allowFresh }) => {
    const st = await migrationState({ query, dir: L.migrations })
    const fresh = st.applied === 0 && !st.failed.length && (await query("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public'"))[0].n === 0
    const marker = readJson(join(D.upgrade, 'pending.json'))
    if (st.failed.length) return { ok: false, code: 'MIGRATION_FAILED', detail: st.failed.join(',') }
    if (st.newerThanBinary.length) return { ok: false, code: 'SCHEMA_TOO_NEW', detail: st.newerThanBinary.join(',') }
    if (st.pending.length && (fresh ? allowFresh : marker?.backupVerified || marker?.restored)) {
      const t = Date.now()
      const r = deployMigrations({ dir: L.migrations, url, prismaCli: L.prismaCli, shim: L.shim, psql: (sql) => PG.psql({ pgHome: L.pgHome, port: c.pgPort, password, db: PG.PG_DATABASE, sql }) })
      log(`migrations ${r.ok ? 'applied' : 'FAILED'} ${r.output}`)
      if (!r.ok) return { ok: false, code: 'MIGRATION_FAILED', detail: r.output }
      rmSync(join(D.upgrade, 'pending.json'), { force: true })
      return { ok: true, state: await migrationState({ query, dir: L.migrations }), migratedMs: Date.now() - t }
    }
    if (st.pending.length && !fresh) return { ok: false, code: 'MIGRATIONS_PENDING', detail: `${st.pending.length} pendientes; ejecute la actualización con respaldo previo` }
    return { ok: true, state: st, fresh }
  }

  // 3. Edge process (restart with backoff), or setup mode while there is no identity.
  let child = null, stopping = false, backoff = 1000
  const startEdge = () => new Promise((resolve) => {
    const names = [hostname().toLowerCase(), ...lanAddresses()].flatMap((n) => ['--name', n])
    child = spawn(process.execPath, [L.edgeCli, 'start', '--data', D.edge, '--host', c.host, '--port', String(c.edgePort), ...names], { env, cwd: L.app, windowsHide: true })
    let ready = false
    child.stdout.on('data', (d) => { for (const line of String(d).split('\n').filter(Boolean)) { edgeLog(line); if (!ready && line.includes('"ready":true')) { ready = true; const j = JSON.parse(line); status.edge = { ...status.edge, pid: j.pid, url: j.url, mode: j.mode, edgeId: j.edgeId, startMs: j.startMs, fingerprint: j.fingerprint }; status.state = 'RUNNING'; backoff = 1000; publish(); resolve(true) } } })
    child.stderr.on('data', (d) => edgeLog(`ERR ${d}`))
    child.on('exit', (code) => {
      child = null
      if (stopping) return
      status.edge.restarts += 1; status.state = 'RESTARTING'; problem('EDGE_EXITED', `code=${code}`); publish()
      if (!ready) resolve(false)
      setTimeout(() => { if (!stopping) startEdge() }, backoff); backoff = Math.min(backoff * 2, 60_000)
    })
  })

  const setup = createSetup({ D, L, cli, config, schemaGate, onDone: async () => { status.setup = 'DONE'; await startEdge() }, lan: lanAddresses, log,
    applyShim: (part) => { const sql = readFileSync(L.shim, 'utf8'); PG.psql({ pgHome: L.pgHome, port: c.pgPort, password, db: PG.PG_DATABASE, sql: part === 'roles' ? sql.match(/DO \$\$ BEGIN[\s\S]*?END \$\$;/g).filter((b) => b.includes('CREATE ROLE')).join(';\n') : sql }) } })
  const gate = await schemaGate({ allowFresh: false })
  status.schema = gate.state ?? null
  if (!gate.ok) block(gate.code, gate.detail)
  else if (!existsSync(join(D.edge, 'edge.json')) || (existsSync(D.setupState) && !readJson(D.setupState)?.steps?.finish)) { status.state = 'SETUP'; status.setup = 'PENDING'; publish() }
  else await startEdge()

  // 4. Scheduled backups (only once configured): a missed or failed run is reported, never silent.
  const runBackup = async (reason = 'schedule') => {
    const b = config().backup
    if (!b?.dir || !existsSync(D.recoveryPub) || !existsSync(join(D.edge, 'edge.json'))) return { ok: false, code: 'BACKUP_NOT_CONFIGURED' }
    const last = status.backup?.bytes ?? 0, free = freeBytes(b.dir)
    if (free !== null && free < Math.max(64 * 1024 ** 2, 3 * last)) { status.backup = { ...status.backup, ok: false, at: Date.now(), code: 'NO_SPACE', reason }; problem('BACKUP_NO_SPACE', `${free} bytes libres`); publish(); return status.backup }
    try { mkdirSync(b.dir, { recursive: true }) } catch (e) { status.backup = { ...status.backup, ok: false, at: Date.now(), code: 'DESTINATION_UNAVAILABLE', reason }; problem('BACKUP_DESTINATION', e.message); publish(); return status.backup }
    const t = Date.now()
    const r = await cli(['backup', '--data', D.edge, '--out', b.dir, '--recipient', D.recoveryPub, '--keep', String(b.keep ?? 7)])
    status.backup = r.ok ? { ok: true, at: Date.now(), file: r.file, bytes: r.bytes, ms: Date.now() - t, backupId: r.backupId, verified: true, removed: r.retention?.removed?.length ?? 0, reason } : { ...status.backup, ok: false, at: Date.now(), code: r.code ?? 'BACKUP_FAILED', reason }
    if (!r.ok) problem('BACKUP_FAILED', r.error ?? r.code)
    publish(); return status.backup
  }
  const tick = setInterval(() => {
    const b = config().backup
    if (b?.everyHours && status.state === 'RUNNING' && Date.now() - (status.backup?.at ?? 0) >= b.everyHours * 3_600_000) runBackup()
    if (existsSync(join(D.control, 'stop'))) shutdown('control')
  }, 1000)

  // 5. Loopback administration: setup wizard, service status/diagnostics/backups, and a pinned proxy to the Edge.
  if (!existsSync(D.token)) writeFileSync(D.token, randomBytes(24).toString('base64url'), { mode: 0o600 })
  const token = readFileSync(D.token, 'utf8').trim()
  const authed = (req) => { const m = /(?:^|;\s*)rex=([^;]+)/.exec(req.headers.cookie ?? ''); return m && m[1].length === token.length && timingSafeEqual(Buffer.from(m[1]), Buffer.from(token)) }
  const send = (res, code, body, type = 'application/json; charset=utf-8') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)) }
  const body = async (req) => { const ch = []; let n = 0; for await (const x of req) { n += x.length; if (n > 1024 * 1024) throw new Error('TOO_LARGE'); ch.push(x) } return Buffer.concat(ch) }
  const admin = createServer(async (req, res) => {
    try {
      const u = new URL(req.url, 'http://127.0.0.1')
      if (u.pathname === '/' && u.searchParams.get('token')) {
        const t = u.searchParams.get('token')
        if (t.length !== token.length || !timingSafeEqual(Buffer.from(t), Buffer.from(token))) return send(res, 403, 'Enlace no válido.', 'text/plain; charset=utf-8')
        res.writeHead(302, { 'set-cookie': `rex=${token}; HttpOnly; SameSite=Strict; Path=/`, location: '/' }); return res.end()
      }
      if (!authed(req)) return send(res, 401, 'Abra la administración desde el acceso directo de Runly Edge en este equipo.', 'text/plain; charset=utf-8')
      if (u.pathname === '/') { res.writeHead(302, { location: existsSync(join(D.edge, 'edge.json')) && status.setup !== 'PENDING' ? '/edge/admin' : '/setup' }); return res.end() }
      if (u.pathname === '/setup') return send(res, 200, readFileSync(join(L.ui, 'setup.html')), 'text/html; charset=utf-8')
      if (u.pathname.startsWith('/api/setup/')) { const b = req.method === 'POST' ? JSON.parse((await body(req)).toString() || '{}') : null; const r = await setup.handle(req.method, u.pathname.slice('/api/setup/'.length), b); return send(res, r.status ?? 200, r.body) }
      if (u.pathname === '/api/service/status') return send(res, 200, { ...status, config: { ...config(), backup: config().backup }, lan: lanAddresses(), hostname: hostname() })
      if (u.pathname === '/api/service/diagnostics') return send(res, 200, await diagnostics({ D, L, status, query, config: config(), version: EDGE_PRODUCT_VERSION }))
      if (u.pathname === '/api/service/backup-now' && req.method === 'POST') return send(res, 200, await runBackup('manual'))
      if (u.pathname === '/api/service/backups') {
        const b = config().backup
        const files = b?.dir && existsSync(b.dir) ? readdirSync(b.dir).filter((f) => f.endsWith('.rbk')).map((f) => ({ name: f, bytes: statSync(join(b.dir, f)).size, at: statSync(join(b.dir, f)).mtimeMs })).sort((a, z) => z.at - a.at) : []
        return send(res, 200, { dir: b?.dir ?? null, everyHours: b?.everyHours ?? null, keep: b?.keep ?? null, files, last: status.backup })
      }
      if (u.pathname === '/api/service/backups/verify' && req.method === 'POST') { const n = JSON.parse((await body(req)).toString() || '{}').name; const f = join(config().backup?.dir ?? '', String(n ?? '').replace(/[\\/]/g, '')); return send(res, 200, await cli(['verify-backup', '--data', D.edge, '--backup', f])) }
      if (u.pathname === '/api/service/backup-config' && req.method === 'POST') { const r = await setup.handle('POST', 'storage', JSON.parse((await body(req)).toString() || '{}')); return send(res, r.status ?? 200, r.body) }
      // Everything else goes to the Edge over HTTPS, pinned to the Edge's own CA (no global certificate is installed).
      if (!status.edge?.url) return send(res, 503, { error: 'El Edge no está en ejecución.', code: 'EDGE_NOT_RUNNING', state: status.state })
      const raw = ['GET', 'HEAD'].includes(req.method) ? null : await body(req)
      const ca = JSON.parse(readFileSync(join(D.edge, 'edge.json'), 'utf8')).caCertPem
      const p = httpsRequest({ host: '127.0.0.1', port: c.edgePort, path: req.url, method: req.method, ca, servername: 'localhost', headers: { ...Object.fromEntries(Object.entries(req.headers).filter(([k]) => ['authorization', 'content-type', 'x-runly-company-id', 'accept'].includes(k))), ...(raw ? { 'content-length': raw.length } : {}) } },
        (r) => { res.writeHead(r.statusCode, { ...r.headers, 'x-frame-options': 'DENY' }); r.pipe(res) })
      p.on('error', (e) => send(res, 502, { error: 'Sin respuesta del Edge.', code: e.code }))
      p.end(raw ?? undefined)
    } catch (e) { problem('ADMIN', e.message); send(res, 500, { error: 'Error interno.' }) }
  })
  await new Promise((r, j) => { admin.once('error', j); admin.listen(c.adminPort, '127.0.0.1', r) }).catch((e) => problem('ADMIN_PORT', e.message))
  status.admin = { url: `http://127.0.0.1:${c.adminPort}/` }; publish()

  // 6. Orderly stop: Edge first (finishes requests), then PostgreSQL (fast shutdown = consistent, no data loss).
  async function shutdown(why) {
    if (stopping) return
    stopping = true; status.state = 'STOPPING'; publish(); log(`stopping (${why})`)
    clearInterval(tick); admin.close()
    if (child) { const ch = child; ch.stdin.write('stop\n'); const t = Date.now(); while (child && Date.now() - t < 15_000) await sleep(200); if (child) { log('edge did not stop in time; killed'); try { ch.kill() } catch { /* gone */ } } }
    await pool.end().catch(() => {})
    try { PG.stopCluster({ pgHome: L.pgHome, pgData: D.pg }) } catch (e) { problem('PG_STOP', e.detail ?? e.message) }
    rmSync(join(D.control, 'stop'), { force: true })
    status.state = 'STOPPED'; status.stoppedAt = Date.now(); publish(); log('stopped')
    process.exit(0)
  }
  for (const s of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(s, () => shutdown(s))
  async function holdUntilStop() { while (!existsSync(join(D.control, 'stop'))) await sleep(500); rmSync(join(D.control, 'stop'), { force: true }); try { PG.stopCluster({ pgHome: L.pgHome, pgData: D.pg }) } catch { /* not running */ } status.state = 'STOPPED'; publish(); process.exit(0) }
}

// ---- upgrade: called by the installer BEFORE program files are replaced ----------------------------------------
async function upgradePrepare() {
  const from = readJson(L.manifest)?.version ?? config().installedVersion ?? 'unknown'
  const stop = await stopRunning()
  if (!stop.ok) return { ok: false, code: stop.code }
  mkdirSync(D.upgrade, { recursive: true })
  if (!existsSync(join(D.edge, 'edge.json'))) { writeJson(join(D.upgrade, 'pending.json'), { from, at: Date.now(), backupVerified: true, note: 'sin identidad todavía: nada que respaldar' }); return { ok: true, from, backup: null } }
  // A short-lived host just for the pre-upgrade backup (same binary that wrote the data).
  const c = config(), ks = createKeyStore(D.edge, c.keystore), password = ks.read('secrets/db.password').toString('utf8')
  PG.startCluster({ pgHome: L.pgHome, pgData: D.pg, logFile: join(D.logs, 'postgres-start.log') })
  try {
    const recipient = existsSync(D.recoveryPub) ? D.recoveryPub : null
    if (!recipient) return { ok: false, code: 'RECOVERY_KEY_REQUIRED', error: 'Configure la clave de recuperación antes de actualizar: el respaldo previo se cifra con ella.' }
    const env = { ...process.env, RUNLY_EDGE_DATABASE_URL: PG.databaseUrl({ port: c.pgPort, password }), RUNLY_EDGE_KEYSTORE: c.keystore, PGPASSWORD: password, EDGE_PG_DUMP: JSON.stringify(PG.dumpArgv({ pgHome: L.pgHome, port: c.pgPort })) }
    const r = spawnSync(process.execPath, [L.edgeCli, 'backup', '--data', D.edge, '--out', join(D.upgrade, 'backups'), '--recipient', recipient], { env, cwd: L.app, encoding: 'utf8', windowsHide: true })
    const j = (() => { try { return JSON.parse(r.stdout.trim().split('\n').pop()) } catch { return { ok: false, code: 'BACKUP_FAILED' } } })()
    if (!j.ok) return { ok: false, code: 'PRE_UPGRADE_BACKUP_FAILED', detail: redact(r.stderr).slice(-300) }
    writeJson(join(D.upgrade, 'pending.json'), { from, at: Date.now(), backupVerified: true, backup: j.file, backupId: j.backupId })
    return { ok: true, from, backup: j.file, bytes: j.bytes }
  } finally { try { PG.stopCluster({ pgHome: L.pgHome, pgData: D.pg }) } catch { /* reported by status */ } }
}

try {
  const cmd = argv[0]
  if (cmd === 'run') await run()
  else if (cmd === 'stop') { const r = await stopRunning(Number(arg('timeout') ?? 60_000)); out(r); if (!r.ok) process.exit(3) }
  else if (cmd === 'status') out(readJson(D.status) ?? { state: 'NEVER_STARTED' })
  else if (cmd === 'preflight') out(await preflight())
  else if (cmd === 'init-config') out(initConfig())
  else if (cmd === 'upgrade-prepare') { const r = await upgradePrepare(); out(r); if (!r.ok) process.exit(3) } // the installer aborts on a non-zero exit
  else if (cmd === 'open') {
    const url = `http://127.0.0.1:${config().adminPort}/?token=${readFileSync(D.token, 'utf8').trim()}`
    if (!argv.includes('--print') && process.platform === 'win32') spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' }).unref()
    out({ url })
  }
  else if (cmd === 'diagnostics') { const r = await diagnostics({ D, L, status: readJson(D.status), query: null, config: config(), version: EDGE_PRODUCT_VERSION }); if (arg('out')) writeFileSync(arg('out'), JSON.stringify(r, null, 1)); out(arg('out') ? { ok: true, file: arg('out') } : r) }
  else if (cmd === 'version') out({ version: EDGE_PRODUCT_VERSION, manifest: readJson(L.manifest)?.version ?? null })
  else { console.error('commands: run | stop | status | preflight | init-config | upgrade-prepare | open | diagnostics | version  (--data <dir>)'); process.exit(2) }
} catch (e) {
  console.error(JSON.stringify({ ok: false, code: e.code ?? 'ERROR', error: redact(e.message) }))
  process.exit(1)
}
