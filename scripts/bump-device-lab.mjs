// Runly Bump physical device lab (F06-FRC). A DISPOSABLE, private Runly for testing the game from this computer and from
// phones, isolated from the development API (4010/5173), the development database and every real company:
//   - its own Supabase stack: the installer's compose (Postgres, Auth, REST, Realtime, Storage, Kong) under the Compose
//     project runly-bump-device-lab, every port on 127.0.0.1, volumes removed on stop;
//   - the whole migration history and the seed applied to that empty database;
//   - a lab company created through the real first-run flow (/setup/initialize) and three lab-only people;
//   - the repository API started with an environment built from scratch: every key of the repository .env and of
//     infra/installer/.env.local that the lab does not set is declared EMPTY, because the API's dotenv only fills keys
//     that are missing (so no development secret, paid AI key or database URL can leak in);
//   - a small static server for the built web app on 127.0.0.1, with a runtime-config.js that derives the API and
//     Supabase origins from the page's own address (localhost here, the HTTPS name on the phone).
// Nothing listens on the LAN, so no firewall prompt and no change. Phones reach it over HTTPS through `tailscale serve`
// (run by the owner, see docs/games/START-PHYSICAL-TESTS.md): web 443, API 8443, Supabase 10000.
//   node scripts/bump-device-lab.mjs start [--no-build] [--public=https://<name>.ts.net]   (foreground; Ctrl+C stops all)
//   node scripts/bump-device-lab.mjs stop     removes containers, volumes and processes left by a crashed start
//   node scripts/bump-device-lab.mjs status
// Credentials of the lab people are written to .e2e/device-lab/ACCESO.txt (git-ignored, lab-only, never printed).
import { spawn, spawnSync, execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { extname, join, normalize, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { resolveSupabaseSecrets } from '../infra/installer/lib/supabase-selfhosted-config.mjs'
import { dbFingerprint } from '../apps/api/src/lib/lab-identity.js'
import { bumpLabPreflight, identityPath } from './lib/bump-lab.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const DIR = join(ROOT, '.e2e', 'device-lab'); mkdirSync(DIR, { recursive: true })
const BUMP_LINK = '/app/home?juego=bump&sala=ZZZZZZZZ'
const STATE = join(DIR, 'state.json'), ACCESS = join(DIR, 'ACCESO.txt'), CREDS = join(DIR, 'credentials.json')
const PROJECT = 'runly-bump-device-lab'
export const PORTS = Object.freeze({ web: 5480, api: 5481, kong: 5482, db: 5483 })
const FORBIDDEN_PORTS = new Set([4010, 5173])
const INSTALLER = join(ROOT, 'infra', 'installer')
const DIST = join(ROOT, 'apps', 'desktop', 'dist')
const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3)
const say = (m) => console.log(`[laboratorio] ${m}`)

for (const p of Object.values(PORTS)) if (FORBIDDEN_PORTS.has(p)) throw Error(`puerto ${p} reservado para los servidores de desarrollo`)

function compose(args, envFile, opts = {}) {
  return spawnSync('docker', ['compose', '-p', PROJECT, '--project-directory', INSTALLER, '-f', join(INSTALLER, 'supabase', 'docker-compose.supabase.yml'), '-f', join(DIR, 'compose.override.yml'), ...(envFile ? ['--env-file', envFile] : []), ...args], { cwd: ROOT, encoding: 'utf8', ...opts })
}
const keysOf = (file) => existsSync(file) ? readFileSync(file, 'utf8').split(/\r?\n/).map((l) => /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(l)?.[1]).filter(Boolean) : []

// Every key the API could pick up from the repository's env files, set to '' unless the lab sets it.
function isolatedEnv(own) {
  const env = {}
  for (const k of ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA', 'ComSpec', 'PATHEXT', 'windir', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE']) if (process.env[k]) env[k] = process.env[k]
  for (const f of ['.env', '.env.local', 'apps/api/.env', 'apps/api/.env.local', 'infra/installer/.env.local', 'infra/installer/.env']) for (const k of keysOf(join(ROOT, f))) env[k] = ''
  // The API's dev LiveKit loader fills only empty keys: a non-empty value keeps the installer's call server out of the lab.
  for (const k of ['LIVEKIT_MODE', 'LIVEKIT_DOMAIN', 'LIVEKIT_TLS_MODE', 'LIVEKIT_URL', 'LIVEKIT_INTERNAL_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET']) env[k] = 'disabled'
  return { ...env, DOTENV_CONFIG_PATH: join(DIR, 'empty.env'), ...own }
}

function tailscaleName() {
  const r = spawnSync('tailscale', ['status', '--json'], { encoding: 'utf8', timeout: 5000 })
  if (r.status !== 0) return null
  try { const n = JSON.parse(r.stdout)?.Self?.DNSName?.replace(/\.$/, ''); return n ? `https://${n}` : null } catch { return null }
}

// Served to every page: origins come from the page's own address; the Labs flag turns the Bump card on for lab users.
function runtimeConfigJs({ anon, labId, sha = '', version = '' }) {
  return `(function (l) {
  var phone = l.protocol === 'https:';
  window.__RUNLY_RUNTIME_CONFIG__ = {
    RUNLY_API_URL: phone ? 'https://' + l.hostname + ':8443' : 'http://localhost:${PORTS.api}',
    SUPABASE_URL: phone ? 'https://' + l.hostname + ':10000' : 'http://localhost:${PORTS.kong}',
    SUPABASE_ANON_KEY: ${JSON.stringify(anon)},
    RUNLY_LAB_ID: ${JSON.stringify(labId)},
    RUNLY_LAB_SHA: ${JSON.stringify(sha)},
    RUNLY_LAB_VERSION: ${JSON.stringify(version)}
  };
  try { window.localStorage.setItem('runly.games.labs', '1'); } catch (e) {}
})(window.location);
`
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json' }
function webServer(cfg) {
  const index = join(DIST, 'index.html')
  return createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    if (path === '/runtime-config.js') { res.writeHead(200, { 'content-type': TYPES['.js'], 'cache-control': 'no-store' }); res.end(runtimeConfigJs(cfg)); return }
    let file = normalize(join(DIST, path))
    if (!file.startsWith(DIST)) { res.writeHead(400); res.end(); return }
    if (!existsSync(file) || statSync(file).isDirectory()) file = extname(path) ? null : index
    if (!file) { res.writeHead(404); res.end(); return }
    const st = statSync(file)
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-length': st.size, 'cache-control': /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'no-store' })
    if (req.method === 'HEAD') { res.end(); return }
    createReadStream(file).pipe(res)
  })
}

async function waitHttp(url, ms = 180000) { const t = Date.now(); while (Date.now() - t < ms) { try { const r = await fetch(url, { signal: AbortSignal.timeout(3000) }); if (r.status < 500) return true } catch { /* not yet */ } await delay(1000) } return false }
const password = () => `Lab-${randomBytes(9).toString('base64url')}9`

async function stop({ quiet = false } = {}) {
  const st = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : null
  for (const pid of [st?.apiPid].filter(Boolean)) { try { process.kill(pid) } catch { /* already gone */ } }
  if (existsSync(join(DIR, 'compose.override.yml'))) compose(['down', '-v', '--remove-orphans'], existsSync(join(DIR, 'lab.env')) ? join(DIR, 'lab.env') : null, { stdio: quiet ? 'ignore' : 'inherit' })
  for (const f of [STATE, join(DIR, 'lab.env')]) rmSync(f, { force: true })
  if (!quiet) say('detenido: contenedores, volúmenes y procesos del laboratorio eliminados.')
}

async function start() {
  if (existsSync(STATE)) { const st = JSON.parse(readFileSync(STATE, 'utf8')); let alive = false; try { process.kill(st.pid, 0); alive = true } catch { /* stale */ } if (alive) throw Error('ya hay un laboratorio en marcha (node scripts/bump-device-lab.mjs stop)'); await stop({ quiet: true }) }
  const publicOrigin = arg('public') ?? tailscaleName()
  const secrets = resolveSupabaseSecrets({})
  const kong = `http://localhost:${PORTS.kong}`, web = `http://localhost:${PORTS.web}`, api = `http://localhost:${PORTS.api}`
  writeFileSync(join(DIR, 'empty.env'), '')
  writeFileSync(join(DIR, 'lab.env'), Object.entries({
    ...secrets, RUNLY_CONTAINER_PREFIX: PROJECT, RUNLY_PUBLIC_BIND_ADDR: '127.0.0.1', RUNLY_SUPABASE_KONG_HOST_PORT: PORTS.kong,
    RUNLY_SUPABASE_STUDIO_HOST_PORT: 0, RUNLY_SUPABASE_PUBLIC_URL: kong, CORS_ORIGIN: web, RUNLY_SUPABASE_MAILER_AUTOCONFIRM: 'true', RUNLY_SUPABASE_DISABLE_SIGNUP: 'true',
  }).map(([k, v]) => `${k}=${v}`).join('\n') + '\n')
  writeFileSync(join(DIR, 'compose.override.yml'), `services:\n  supabase-db:\n    ports:\n      - "127.0.0.1:${PORTS.db}:5432/tcp"\n`)
  const DB = `postgresql://postgres:${encodeURIComponent(secrets.SUPABASE_POSTGRES_PASSWORD)}@127.0.0.1:${PORTS.db}/postgres`
  const cleanup = async () => { await stop({ quiet: true }) }
  try {
    say('levantando Supabase desechable (Postgres, Auth, REST, Realtime, Storage, Kong) en 127.0.0.1...')
    const up = compose(['up', '-d', '--wait', 'supabase-kong', 'supabase-realtime'], join(DIR, 'lab.env'), { stdio: 'inherit' })
    if (up.status !== 0) throw Error('docker compose up falló')
    const prismaEnv = isolatedEnv({ DATABASE_URL: DB, DIRECT_URL: DB })
    for (const [what, cmd] of [['migraciones', [join(ROOT, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy']], ['seed', [join(ROOT, 'prisma/seed.js')]]]) {
      say(`aplicando ${what} sobre la base desechable...`)
      const r = spawnSync(process.execPath, cmd, { cwd: ROOT, env: prismaEnv, encoding: 'utf8' })
      if (r.status !== 0) throw Error(`${what} falló: ${(r.stderr || r.stdout).slice(-800)}`)
    }
    // The installer prepares the notes storage guard as the storage owner; the API refuses to boot without it.
    const guard = spawnSync('docker', ['exec', '-i', `${PROJECT}-supabase-db`, 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q'],
      { input: readFileSync(join(ROOT, 'prisma/prepare-notes-storage-owner.sql')), encoding: 'utf8' })
    if (guard.status !== 0) throw Error(`guard de almacenamiento falló: ${(guard.stderr || '').slice(-400)}`)
    if (!process.argv.includes('--no-build')) {
      say('construyendo la web del candidato...')
      const b = spawnSync(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', ['build:web'], { cwd: join(ROOT, 'apps', 'desktop'), shell: process.platform === 'win32', env: { ...process.env, VITE_RUNLY_API_URL: api, VITE_SUPABASE_URL: kong, VITE_SUPABASE_ANON_KEY: secrets.SUPABASE_ANON_KEY }, encoding: 'utf8' })
      if (b.status !== 0) throw Error(`build falló: ${(b.stderr || b.stdout).slice(-600)}`)
    }
    if (!existsSync(join(DIST, 'index.html'))) throw Error('no hay build de la web (quita --no-build)')

    const labId = `bump-lab-${randomBytes(8).toString('hex')}`
    const origins = [web, publicOrigin].filter(Boolean)
    const apiEnv = isolatedEnv({
      NODE_ENV: 'development', RUNLY_API_PORT: String(PORTS.api), PORT: String(PORTS.api), DATABASE_URL: DB, DIRECT_URL: DB,
      SUPABASE_URL: kong, SUPABASE_ANON_KEY: secrets.SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY: secrets.SUPABASE_SERVICE_ROLE_KEY, JWT_SECRET: secrets.SUPABASE_JWT_SECRET,
      // tailscale serve keeps the phone's Host header: the API answers only its admin hosts (RUNLY_APP_URL, RUNLY_API_URL
      // and loopback), so with phones the API URL is the tailnet one; on this PC loopback stays an admin host anyway.
      RUNLY_APP_URL: web, RUNLY_API_URL: publicOrigin ? `${publicOrigin}:8443` : api, RUNLY_LAB_ID: labId, RUNLY_GAMES_REALTIME: 'on', RUNLY_GAMES_BUMP_ACCESS: 'labs',
      GAMES_WS_ALLOWED_ORIGINS: origins.join(','), RUNLY_GAMES_MAX_ROOMS: '20', CHAT_MIRAI_WEB: 'false', AI_LOCAL_ENABLED: 'false',
    })
    say(`iniciando la API del laboratorio en ${api}...`)
    const apiProc = spawn(process.execPath, [join(ROOT, 'apps/api/src/index.js')], { cwd: ROOT, env: apiEnv, stdio: ['ignore', 'pipe', 'pipe'] })
    const apiLog = join(DIR, 'api.log'); writeFileSync(apiLog, '')
    for (const s of [apiProc.stdout, apiProc.stderr]) s.on('data', (d) => writeFileSync(apiLog, d, { flag: 'a' }))
    if (!(await waitHttp(`${api}/health`))) throw Error(`la API no respondió; revisa ${apiLog}`)
    const health = await (await fetch(`${api}/health`)).json()
    if (health.lab?.id !== labId || health.lab?.db !== dbFingerprint(DB)) throw Error('la API no informa la identidad del laboratorio esperada')

    say('creando la empresa y las personas de prueba con el alta real...')
    const people = [{ label: 'Jugador 1 (administrador)', first: 'Jugador', last: 'Uno', identifier: 'jugador1@bump-lab.test' }, { label: 'Jugador 2', first: 'Jugador', last: 'Dos', identifier: 'jugador2@bump-lab.test' }, { label: 'Jugador 3', first: 'Jugador', last: 'Tres', identifier: 'jugador3@bump-lab.test' }].map((p) => ({ ...p, password: password() }))
    const form = new FormData()
    for (const [k, v] of Object.entries({ adminFirstName: people[0].first, adminLastName: people[0].last, adminEmail: people[0].identifier, adminPassword: people[0].password, companyName: 'Laboratorio Bump', primaryColor: '#2f6bff' })) form.append(k, v)
    const init = await fetch(`${api}/setup/initialize`, { method: 'POST', body: form })
    if (!init.ok) throw Error(`alta inicial falló (${init.status}): ${(await init.text()).slice(0, 300)}`)
    const login = async (p) => { const r = await fetch(`${api}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: p.identifier, password: p.password }) }); const t = (await r.json()).data?.access_token; if (!t) throw Error(`inicio de sesión de ${p.label} falló (${r.status})`); return t }
    const adminToken = await login(people[0])
    const company = execFileSync('docker', ['exec', `${PROJECT}-supabase-db`, 'psql', '-U', 'postgres', '-At', '-c', 'select id from company where enabled order by created_at limit 1'], { encoding: 'utf8' }).trim()
    for (const p of people.slice(1)) {
      const r = await fetch(`${api}/identity/users`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}`, 'x-runly-company-id': company }, body: JSON.stringify({ firstName: p.first, lastName: p.last, email: p.identifier, password: p.password }) })
      if (!r.ok) throw Error(`alta de ${p.label} falló (${r.status}): ${(await r.text()).slice(0, 300)}`)
    }
    for (const p of people) await login(p)

    const sha = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim()
    const dirty = spawnSync('git', ['status', '--porcelain', '--', 'apps/desktop', 'apps/shared', 'packages'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim() !== ''
    const version = JSON.parse(readFileSync(join(ROOT, 'apps/desktop/package.json'), 'utf8')).version
    const server = webServer({ anon: secrets.SUPABASE_ANON_KEY, labId, sha: dirty ? `${sha}+cambios-locales` : sha, version })
    await new Promise((ok, ko) => { server.once('error', ko); server.listen(PORTS.web, '127.0.0.1', ok) })
    const identity = { labId, api, web, db: dbFingerprint(DB), company, aux: [kong], kind: 'device-lab', credentials: CREDS, createdAt: new Date().toISOString() }
    mkdirSync(join(ROOT, '.e2e', 'bump-lab'), { recursive: true }); writeFileSync(identityPath(), `${JSON.stringify(identity, null, 2)}\n`)
    writeFileSync(CREDS, `${JSON.stringify({ company, users: people.map(({ label, identifier, password }) => ({ label, identifier, password })) }, null, 2)}\n`)
    writeFileSync(ACCESS, [
      'Runly Bump - laboratorio de dispositivos (solo pruebas, base desechable)', '',
      `En esta computadora: ${web}`, publicOrigin ? `En los teléfonos (tras tailscale serve): ${publicOrigin}` : 'En los teléfonos: ver docs/games/START-PHYSICAL-TESTS.md (tailscale serve)', '',
      // MirAI (and so /jugar) is off in the lab: the room link is the way in; it opens Bump on "Jugar con compañeros".
      'Abrir Runly Bump tras iniciar sesión (MirAI está apagado en el laboratorio, así que /jugar no aparece):', `  ${web}${BUMP_LINK}`, publicOrigin ? `  ${publicOrigin}${BUMP_LINK}` : '', '',
      ...people.flatMap((p) => [p.label, `  usuario:    ${p.identifier}`, `  contraseña: ${p.password}`, '']),
      'Estas cuentas solo existen en este laboratorio y desaparecen al detenerlo.', '',
    ].join('\n'))
    await bumpLabPreflight()
    writeFileSync(STATE, `${JSON.stringify({ pid: process.pid, apiPid: apiProc.pid, labId, startedAt: identity.createdAt, publicOrigin }, null, 2)}\n`)

    say('listo. Preflight de aislamiento correcto (identidad, configuración, /health y base de datos).')
    say(`web: ${web}    API: ${api}    Supabase: ${kong}`)
    say(`usuarios y contraseñas: ${ACCESS}`)
    if (publicOrigin) say(`teléfonos: ${publicOrigin} (ejecuta tú los tres comandos tailscale serve de START-PHYSICAL-TESTS.md)`)
    else say('teléfonos: Tailscale no detectado; ver START-PHYSICAL-TESTS.md')
    say('Ctrl+C detiene y elimina todo.')
    let closing = false
    const shutdown = async () => { if (closing) return; closing = true; say('deteniendo...'); server.close(); try { apiProc.kill() } catch { /* gone */ } await cleanup(); process.exit(0) }
    process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown)
    apiProc.on('exit', (code) => { if (!closing) { say(`la API terminó (código ${code}); revisa ${apiLog}`); shutdown() } })
  } catch (e) { say(`error: ${e.message}`); await cleanup(); process.exit(1) }
}

const cmd = process.argv[2]
if (cmd === 'start') await start()
else if (cmd === 'stop') await stop()
else if (cmd === 'status') {
  const st = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : null
  const ps = compose(['ps', '--format', '{{.Name}} {{.Status}}'], null).stdout?.trim()
  console.log(st ? `en marcha desde ${st.startedAt} (laboratorio ${st.labId})` : 'sin laboratorio en marcha'); if (ps) console.log(ps)
} else console.log('Uso: node scripts/bump-device-lab.mjs start [--no-build] [--public=https://<nombre>.ts.net] | stop | status')
