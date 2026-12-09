import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { analyzeNginx, classifyProbe, gamesEndpoint, gamesSettings, probeUpgrade, renderSnippet, snippetName } from '../lib/games-proxy.mjs'

const env = 'VITE_RUNLY_API_URL=https://erp.example.com/api\nRUNLY_API_HOST_PORT=4010\nRUNLY_PUBLIC_BIND_ADDR=127.0.0.1\n'
const site = (inner) => `server { listen 80; server_name erp.example.com; return 301 https://$host$request_uri; }
server {
  listen 443 ssl; server_name erp.example.com;
  # location /api/games/ws { proxy_set_header Upgrade $http_upgrade; }  (comment must not count)
  ${inner}
  location / { proxy_pass http://127.0.0.1:5173; }
}`
const apiPrefix = (extra = '') => `location /api/ { proxy_pass http://127.0.0.1:4010/; proxy_http_version 1.1; ${extra} proxy_read_timeout 120s; }`
const check = (inner, snippetFile) => analyzeNginx({ files: [{ file: '/etc/nginx/sites-enabled/erp', text: site(inner) }], host: 'erp.example.com', publicPath: '/api/games/ws', snippetFile })

test('endpoint and upstream come from the instance env', () => {
  assert.deepEqual(gamesEndpoint(env), { host: 'erp.example.com', secure: true, publicPath: '/api/games/ws', url: 'https://erp.example.com/api/games/ws' })
  assert.equal(gamesEndpoint('VITE_RUNLY_API_URL=https://api.example.com').publicPath, '/games/ws')
  assert.equal(gamesEndpoint('VITE_RUNLY_API_URL=nope'), null)
  assert.equal(gamesSettings(env).upstream, 'http://127.0.0.1:4010')
  assert.equal(gamesSettings('RUNLY_GAMES_REALTIME=off').realtime, false)
})

test('snippet: exact location, upgrade, timeouts; unsafe values refused', () => {
  const s = renderSnippet({ publicPath: '/api/games/ws', upstream: 'http://127.0.0.1:4010' })
  assert.match(s, /location = \/api\/games\/ws \{/)
  assert.match(s, /proxy_pass\s+http:\/\/127\.0\.0\.1:4010\/games\/ws;/)
  assert.match(s, /Upgrade\s+\$http_upgrade/)
  assert.match(s, /proxy_read_timeout 120s/)
  assert.throws(() => renderSnippet({ publicPath: '/api/games/ws;evil', upstream: 'http://127.0.0.1:4010' }))
  assert.throws(() => renderSnippet({ publicPath: '/api/games/ws', upstream: 'http://x:1; return 200' }))
  // The snippet is a valid location for the analyzer too.
  assert.equal(check(s.replace(/^#.*$/gm, '')).state, 'ok')
})

test('analysis of the effective config', () => {
  assert.equal(check(apiPrefix()).state, 'missing-upgrade', 'the pre-F05 official block')
  assert.equal(check(apiPrefix('proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection $connection_upgrade;')).state, 'ok')
  assert.equal(check(`include /etc/nginx/snippets/${snippetName('runly')}; ${apiPrefix()}`, snippetName('runly')).state, 'ok-snippet')
  assert.equal(check(apiPrefix(), snippetName('runly')).state, 'missing-upgrade')
  assert.equal(check('', snippetName('runly')).state, 'missing-upgrade', 'location / catches the path and sends it to the web without Upgrade')
  assert.equal(analyzeNginx({ files: [{ file: 'x', text: site('') }], host: 'other.example.com', publicPath: '/api/games/ws' }).state, 'no-server')
  assert.match(check(apiPrefix('proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection upgrade;').replace('120s', '10s')).detail, /menor que 30 s/)
})

test('probe: 101, 403 and a proxy that drops the upgrade', async () => {
  const server = http.createServer((req, res) => { res.statusCode = req.url === '/forbidden' ? 403 : 200; res.end('spa') })
  server.on('upgrade', (req, socket) => {
    if (req.url === '/forbidden') { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return }
    socket.end('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}`
  assert.equal(classifyProbe(await probeUpgrade({ url: `${base}/games/ws`, origin: base })).ok, true)
  assert.match(classifyProbe(await probeUpgrade({ url: `${base}/forbidden`, origin: base })).message, /^403/)
  server.removeAllListeners('upgrade') // now it answers like a proxy without Upgrade headers
  assert.match(classifyProbe(await probeUpgrade({ url: `${base}/games/ws`, origin: base })).message, /HTTP 200/)
  server.close()
})

test('install/update report: read-only, never throws, says what to do', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const { reportGamesProxy } = await import('../lib/games-proxy.mjs')
  const root = mkdtempSync(join(tmpdir(), 'nginx-')); mkdirSync(join(root, 'sites-enabled'))
  const lines = []; const log = (m) => lines.push(m)
  reportGamesProxy({ envContent: `${env}RUNLY_GAMES_REALTIME=off\n`, prefix: 'runly', root, log })
  writeFileSync(join(root, 'sites-enabled', 'erp'), site(apiPrefix()))
  reportGamesProxy({ envContent: env, prefix: 'runly', root, log })
  writeFileSync(join(root, 'sites-enabled', 'erp'), site(`include /etc/nginx/snippets/${snippetName('runly')};`))
  reportGamesProxy({ envContent: env, prefix: 'runly', root, log })
  reportGamesProxy({ envContent: 'VITE_RUNLY_API_URL=http://localhost:4010', prefix: 'runly', root, log })
  assert.match(lines[0], /desactivado/)
  assert.match(lines[1], /Aviso: .*sin Upgrade.*install/)
  assert.match(lines[2], /incluye runly-games-ws-runly\.conf/)
  assert.equal(lines.length, 3, 'a localhost API needs no public proxy')
})
