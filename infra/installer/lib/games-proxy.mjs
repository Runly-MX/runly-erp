// Runly Games WebSocket behind the host nginx (Runly Bump online, F06-C). The installer does not own the main site
// block (the administrator writes it, see docs/DEPLOY_VPS_DEV.md); it owns one snippet file that the site includes,
// and it reads the effective nginx configuration to say whether the games socket can pass. Pure functions here,
// host effects in games-proxy.mjs.
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import https from 'node:https'
import crypto from 'node:crypto'

export const GAMES_WS_PATH = '/games/ws'
export const SNIPPET_MARKER = '# runly-games-ws: managed by the Runly installer (games-proxy.mjs). Regenerate, do not edit.'
export const snippetName = (prefix) => `runly-games-ws-${prefix}.conf`

const value = (content, key) => content.match(new RegExp(`^\\s*${key}\\s*=\\s*(.*?)\\s*$`, 'm'))?.[1]?.replace(/^(['"])(.*)\1$/, '$2') ?? ''

// Public API URL -> where the browser opens the games socket. -> { host, publicPath, url } or null.
export function gamesEndpoint(envContent) {
  const raw = value(envContent, 'VITE_RUNLY_API_URL') || value(envContent, 'RUNLY_API_URL')
  let u
  try { u = new URL(raw) } catch { return null }
  const base = u.pathname.replace(/\/+$/, '')
  return { host: u.hostname, secure: u.protocol === 'https:', publicPath: `${base}${GAMES_WS_PATH}`, url: `${u.origin}${base}${GAMES_WS_PATH}` }
}

export function gamesSettings(envContent) {
  const realtime = !/^off$/i.test(value(envContent, 'RUNLY_GAMES_REALTIME') || 'on')
  const port = Number(value(envContent, 'RUNLY_API_HOST_PORT') || 4010)
  const bind = value(envContent, 'RUNLY_PUBLIC_BIND_ADDR') || '127.0.0.1'
  return { realtime, upstream: `http://${bind === '0.0.0.0' ? '127.0.0.1' : bind}:${port}`, access: value(envContent, 'RUNLY_GAMES_BUMP_ACCESS') || '(por defecto: off en producción)' }
}

export function assertSafeUpstream(upstream) {
  if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]|[a-z0-9.-]+):\d{2,5}$/i.test(upstream)) throw Error(`GAMES_PROXY_UNSAFE_UPSTREAM: ${upstream}`)
}

// Location block for the site's server {} (included, so custom site settings stay the administrator's). Upgrade is set
// literally: this location only ever carries the games socket, so no http-level map is needed (no clash with one).
export function renderSnippet({ publicPath, upstream }) {
  assertSafeUpstream(upstream)
  if (!/^\/[A-Za-z0-9/_-]*\/games\/ws$|^\/games\/ws$/.test(publicPath)) throw Error(`GAMES_PROXY_BAD_PATH: ${publicPath}`)
  return `${SNIPPET_MARKER}
# The server pings every 10 s; 120 s covers the longest silence. TLS ends in the site's server block (wss://).
location = ${publicPath} {
    proxy_pass         ${upstream}${GAMES_WS_PATH};
    proxy_http_version 1.1;
    proxy_set_header   Upgrade           $http_upgrade;
    proxy_set_header   Connection        "upgrade";
    proxy_set_header   Host              $host;
    proxy_set_header   X-Real-IP         $remote_addr;
    proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header   X-Forwarded-Proto $scheme;
    proxy_read_timeout 120s;
    proxy_send_timeout 120s;
    proxy_buffering    off;
}
`
}

// Strip comments, then cut `name ... { ... }` blocks with brace matching. -> [{ head, body }]
const stripComments = (text) => text.replace(/#[^\n]*/g, '')
function blocks(text, name) {
  const out = []
  const re = new RegExp(`(^|[;{}\\s])${name}\\b([^{;]*)\\{`, 'g')
  let m
  while ((m = re.exec(text))) {
    let depth = 1, i = re.lastIndex
    for (; i < text.length && depth; i++) { if (text[i] === '{') depth++; else if (text[i] === '}') depth--; }
    out.push({ head: m[2].trim(), body: text.slice(re.lastIndex, i - 1) })
    re.lastIndex = i
  }
  return out
}
const directive = (body, name) => [...body.matchAll(new RegExp(`(^|[;{}\\s])${name}\\s+([^;]+);`, 'g'))].map((m) => m[2].trim())

// Which location of a server block would answer `path`, the way nginx picks it (exact, then longest prefix; regex
// locations are reported as "regex" and not evaluated). -> { kind, head, body } or null
function locationFor(serverBody, path) {
  const locs = blocks(serverBody, 'location')
  const exact = locs.find((l) => /^=\s*/.test(l.head) && l.head.replace(/^=\s*/, '') === path)
  if (exact) return { kind: 'exact', ...exact }
  const regex = locs.find((l) => /^~/.test(l.head))
  const prefixes = locs.filter((l) => !/^[=~]/.test(l.head)).map((l) => ({ ...l, p: l.head.replace(/^\^~\s*/, '') })).filter((l) => path.startsWith(l.p)).sort((a, b) => b.p.length - a.p.length)
  if (prefixes[0]) return { kind: regex ? 'prefix-with-regex' : 'prefix', ...prefixes[0] }
  return regex ? { kind: 'regex', ...regex } : null
}

// files: [{ file, text }] of the enabled nginx configuration; snippets: { [name]: text } for include resolution.
// -> { state, file?, detail } with state one of:
//    ok | ok-snippet | missing-upgrade | no-location | no-server | snippet-not-included
export function analyzeNginx({ files, host, publicPath, snippetFile }) {
  const servers = files.flatMap(({ file, text }) => blocks(stripComments(text), 'server').map((s) => ({ file, ...s })))
  const mine = servers.filter((s) => directive(s.body, 'server_name').some((n) => n.split(/\s+/).includes(host)))
  if (!mine.length) return { state: 'no-server', detail: `Ningún server { } de nginx atiende ${host}.` }
  const tls = mine.find((s) => directive(s.body, 'listen').some((l) => /\b443\b|\bssl\b/.test(l))) ?? mine[0]
  const includes = directive(tls.body, 'include')
  if (snippetFile && includes.some((i) => i.endsWith(snippetFile))) return { state: 'ok-snippet', file: tls.file, detail: `${tls.file} incluye ${snippetFile}.` }
  const loc = locationFor(tls.body, publicPath)
  if (!loc) return { state: snippetFile ? 'snippet-not-included' : 'no-location', file: tls.file, detail: `Ninguna location de ${tls.file} atiende ${publicPath}.` }
  const headers = directive(loc.body, 'proxy_set_header').map((h) => h.toLowerCase())
  const upgrade = headers.some((h) => h.startsWith('upgrade ')) && headers.some((h) => h.startsWith('connection '))
  if (!upgrade) return { state: 'missing-upgrade', file: tls.file, detail: `location ${loc.head} de ${tls.file} atiende ${publicPath} sin Upgrade/Connection.` }
  const timeout = directive(loc.body, 'proxy_read_timeout')[0]
  const seconds = timeout ? Number(timeout.replace(/s$/, '')) * (timeout.endsWith('m') ? 60 : 1) : 60
  return { state: 'ok', file: tls.file, detail: `location ${loc.head} de ${tls.file} reenvía Upgrade${seconds < 30 ? ` (proxy_read_timeout ${timeout} es menor que 30 s: sube a 120s)` : ''}.` }
}

// Upgrade probe result -> verdict. r: { status } (HTTP answer instead of 101) | { upgraded: true } | { error }
export function classifyProbe(r) {
  if (r.upgraded) return { ok: true, message: 'Upgrade 101: el proxy reenvía el WebSocket hasta el servidor de juegos.' }
  if (r.status === 403) return { ok: false, message: '403: el origen no está permitido (RUNLY_APP_URL / GAMES_WS_ALLOWED_ORIGINS) o falta X-Forwarded-Proto https.' }
  if (r.status === 404) return { ok: false, message: '404: RUNLY_GAMES_REALTIME=off o la ruta no llega a la API.' }
  if ([200, 400, 401, 426].includes(r.status)) return { ok: false, message: `HTTP ${r.status} en lugar de 101: el proxy no reenvía Upgrade/Connection.` }
  if ([502, 503, 504].includes(r.status)) return { ok: false, message: `HTTP ${r.status}: el proxy no alcanza la API.` }
  if (r.status) return { ok: false, message: `HTTP ${r.status} inesperado.` }
  return { ok: false, message: `Sin respuesta: ${r.error ?? 'tiempo agotado'}.` }
}

// One upgrade request, closed right after the answer: nothing is created on the server (no ticket is sent).
export function probeUpgrade({ url, origin, timeoutMs = 8000 }) {
  return new Promise((resolve) => {
    const u = new URL(url.replace(/^ws/, 'http'))
    const lib = u.protocol === 'https:' ? https : http
    const req = lib.request(u, { headers: { Connection: 'Upgrade', Upgrade: 'websocket', Origin: origin, 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64') }, timeout: timeoutMs })
    req.on('upgrade', (_res, socket) => { socket.destroy(); resolve({ upgraded: true }) })
    req.on('response', (res) => { res.resume(); resolve({ status: res.statusCode }) })
    req.on('timeout', () => { req.destroy(); resolve({ error: 'tiempo agotado' }) })
    req.on('error', (err) => resolve({ error: err.message }))
    req.end()
  })
}

// Enabled nginx configuration files (main file, sites-enabled, conf.d). Unreadable files are skipped.
export function readNginxFiles(root = '/etc/nginx') {
  const files = []
  const add = (file) => { try { if (fs.statSync(file).isFile()) files.push({ file, text: fs.readFileSync(file, 'utf8') }) } catch { /* unreadable or dangling link */ } }
  add(path.join(root, 'nginx.conf'))
  for (const dir of ['sites-enabled', 'conf.d']) {
    let names = []
    try { names = fs.readdirSync(path.join(root, dir)) } catch { continue }
    for (const n of names) if (dir === 'sites-enabled' || n.endsWith('.conf')) add(path.join(root, dir, n))
  }
  return files
}

// End of an install or update: one read-only line about the games socket. Never fails and never edits nginx.
export function reportGamesProxy({ envContent, prefix, root = process.env.RUNLY_NGINX_ROOT || '/etc/nginx', log = console.log }) {
  try {
    if (!gamesSettings(envContent).realtime) return log('[runly-games] Juego en línea desactivado (RUNLY_GAMES_REALTIME=off): no hace falta proxy WebSocket.')
    const endpoint = gamesEndpoint(envContent)
    if (!endpoint || ['localhost', '127.0.0.1'].includes(endpoint.host)) return undefined
    const files = readNginxFiles(root)
    if (!files.length) return log(`[runly-games] Si usas un proxy propio, reenvía ${endpoint.publicPath} con Upgrade: \`node games-proxy.mjs snippet\`.`)
    const r = analyzeNginx({ files, host: endpoint.host, publicPath: endpoint.publicPath, snippetFile: snippetName(prefix) })
    if (r.state.startsWith('ok')) return log(`[runly-games] Proxy WebSocket de juegos: ${r.detail}`)
    return log(`[runly-games] Aviso: ${r.detail} El juego en línea no conectará hasta corregirlo: \`sudo node games-proxy.mjs install\` (ver \`node games-proxy.mjs status\`).`)
  } catch (err) {
    return log(`[runly-games] No se pudo revisar el proxy WebSocket de juegos: ${err.message}`)
  }
}
