// F06-C: the installer's Runly Games snippet in a REAL nginx (disposable nginx:alpine container), in front of a running
// private API. Nothing on any server is touched: the container is removed at the end.
//   Private API and its identity: node scripts/bump-lab.mjs prepare, then the API command it prints (F06-AFI-A).
//   node scripts/bump-f06-proxy-lab.mjs [--api-port 4090] [--origin http://localhost:5290]
// 1. a site WITHOUT the snippet (only `location /api/`) passes nginx -t, the analyzer says missing-upgrade and the upgrade
// probe fails; 2. the same site plus `include snippets/<snippet>` passes nginx -t, the analyzer says ok-snippet, the
// probe gets 101 and the socket closes 4401 on a fake ticket (Upgrade/Connection reach the games server); 3. a broken
// snippet fails nginx -t (what the installer's install command relies on to restore the previous file).
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { analyzeNginx, classifyProbe, probeUpgrade, renderSnippet, snippetName } from '../infra/installer/lib/games-proxy.mjs'
import { bumpLabApiCheck } from './lib/bump-lab.mjs'

const root = resolve(import.meta.dirname, '..')
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d }
// F06-AFI-A: the API behind the container must be the identified private lab API (identity + /health), never a shared one.
const labId = await bumpLabApiCheck()
const API_PORT = new URL(labId.api).port, ORIGIN = labId.web
if (opt('--api-port', API_PORT) !== API_PORT || opt('--origin', ORIGIN) !== ORIGIN) throw new Error('--api-port/--origin no coinciden con la identidad del laboratorio')
const IMAGE = 'nginx:1.27-alpine', NAME = `runly-bump-f06-nginx-${process.pid}`, HOST = 'runly.lab.test'
const snippetFile = snippetName('lab')
const dir = mkdtempSync(join(tmpdir(), 'runly-bump-f06-nginx-'))
const results = []
const record = (step, ok, detail = '') => { results.push({ step, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${step}${detail ? ` — ${detail}` : ''}`) }
const docker = (a) => spawnSync('docker', a, { encoding: 'utf8' })

const site = (withSnippet) => `server {
    listen 80;
    server_name ${HOST};
    location /api/ {
        proxy_pass http://host.docker.internal:${API_PORT}/;
        proxy_set_header Host $host;
    }${withSnippet ? `\n    include /etc/nginx/snippets/${snippetFile};` : ''}
}
`
function write(withSnippet, snippetText) {
  mkdirSync(join(dir, 'conf.d'), { recursive: true }); mkdirSync(join(dir, 'snippets'), { recursive: true })
  writeFileSync(join(dir, 'conf.d/default.conf'), site(withSnippet))
  writeFileSync(join(dir, 'snippets', snippetFile), snippetText)
}
const mounts = ['-v', `${join(dir, 'conf.d')}:/etc/nginx/conf.d:ro`, '-v', `${join(dir, 'snippets')}:/etc/nginx/snippets:ro`]
const nginxTest = () => docker(['run', '--rm', ...mounts, '--add-host', 'host.docker.internal:host-gateway', IMAGE, 'nginx', '-t'])
async function serve() {
  docker(['rm', '-f', NAME])
  const r = docker(['run', '-d', '--name', NAME, ...mounts, '--add-host', 'host.docker.internal:host-gateway', '-p', '127.0.0.1::80', IMAGE])
  if (r.status !== 0) throw Error(r.stderr)
  const port = Number(docker(['port', NAME, '80/tcp']).stdout.trim().split(/\r?\n/)[0].split(':').pop())
  await delay(800)
  return port
}
const analyze = (withSnippet) => analyzeNginx({ files: [{ file: 'conf.d/default.conf', text: site(withSnippet) }], host: HOST, publicPath: '/api/games/ws', snippetFile: withSnippet ? snippetFile : null })
// Requests to 127.0.0.1:<port> fall to nginx's default server, which is ours (the only one in the container).
const probe = (port) => probeUpgrade({ url: `ws://127.0.0.1:${port}/api/games/ws`, origin: ORIGIN })

async function main() {
  if (docker(['image', 'inspect', IMAGE]).status !== 0) execFileSync('docker', ['pull', IMAGE], { stdio: 'ignore' })
  const health = await fetch(`http://127.0.0.1:${API_PORT}/health`).then((r) => r.status).catch(() => 0)
  if (health !== 200) throw Error(`private API on ${API_PORT} not running`)
  const snippet = renderSnippet({ publicPath: '/api/games/ws', upstream: `http://host.docker.internal:${API_PORT}` })

  // 1. Without the snippet.
  write(false, snippet)
  record('site without the snippet: nginx -t', nginxTest().status === 0)
  record('analyzer: missing-upgrade', analyze(false).state === 'missing-upgrade', analyze(false).detail)
  let port = await serve()
  let r = classifyProbe(await probe(port))
  record('probe without the snippet fails (no 101)', !r.ok, r.message)

  // 2. With the snippet.
  write(true, snippet)
  const t = nginxTest()
  record('site + installer snippet: nginx -t', t.status === 0, t.status === 0 ? '' : t.stderr.slice(-300))
  record('analyzer: ok-snippet', analyze(true).state === 'ok-snippet')
  port = await serve()
  r = classifyProbe(await probe(port))
  record('probe through nginx: 101 Upgrade', r.ok, r.message)
  const diag = spawnSync(process.execPath, [join(root, 'scripts/diagnose-games-ws.mjs'), '--api', `http://127.0.0.1:${port}/api`, '--origin', ORIGIN], { encoding: 'utf8', cwd: root })
  record('diagnose-games-ws through nginx: socket reaches the games server (4401 on a fake ticket)', diag.status === 0, diag.stdout.trim().split('\n').at(-1))

  // 3. A broken snippet must fail nginx -t.
  write(true, snippet.replace('proxy_http_version 1.1;', 'proxy_http_version 1.1'))
  record('broken snippet: nginx -t refuses it', nginxTest().status !== 0)
}

try { await main() } catch (err) { record('lab completed', false, String(err.message).slice(0, 300)) } finally {
  docker(['rm', '-f', NAME])
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(root, '.e2e/shots/runly-bump-f06'), { recursive: true })
  writeFileSync(join(root, '.e2e/shots/runly-bump-f06/proxy-lab.json'), JSON.stringify({ when: new Date().toISOString(), image: IMAGE, results }, null, 2))
  const failed = results.filter((x) => !x.ok).length
  console.log(`\n${results.length - failed}/${results.length} checks passed`)
  process.exitCode = failed ? 1 : 0
}
