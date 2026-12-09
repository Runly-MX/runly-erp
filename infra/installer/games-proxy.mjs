#!/usr/bin/env node
// Runly Games WebSocket on THIS server's nginx (Runly Bump online). The site's server { } block stays the
// administrator's; Runly owns only one snippet file that the site includes.
//   node games-proxy.mjs status  [--mode=local|external]   read-only: effective nginx config + what to do
//   node games-proxy.mjs snippet [--mode=...]              prints the location block (to paste or include)
//   sudo node games-proxy.mjs install [--mode=...]         writes /etc/nginx/snippets/runly-games-ws-<prefix>.conf,
//                                                          keeps the previous file, nginx -t, reload; restores on failure
//   sudo node games-proxy.mjs remove [--mode=...]          deletes the snippet when no site includes it
//   node games-proxy.mjs probe   [--mode=...] [--url=wss://host/api/games/ws]   one upgrade request, nothing created
// Turning online play off needs no proxy change: RUNLY_GAMES_REALTIME=off in .env.<mode>, then update.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolveInstanceIdentity } from './lib/instance-identity.mjs'
import { analyzeNginx, classifyProbe, gamesEndpoint, gamesSettings, probeUpgrade, readNginxFiles as readFiles, renderSnippet, SNIPPET_MARKER, snippetName } from './lib/games-proxy.mjs'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const NGINX = process.env.RUNLY_NGINX_ROOT || '/etc/nginx'
const args = process.argv.slice(2)
const command = args.find((a) => !a.startsWith('--')) ?? 'status'
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const log = (m) => console.log(`[runly-games] ${m}`)

function instance() {
  const explicit = option('mode')
  const modes = (explicit ? [explicit] : ['external', 'local']).filter((m) => fs.existsSync(path.join(DIR, `.env.${m}`)))
  if (!modes.length) throw Error(`GAMES_PROXY_NO_INSTANCE: no .env.local or .env.external next to ${DIR}`)
  if (modes.length > 1) throw Error('GAMES_PROXY_AMBIGUOUS_MODE: pass --mode=local or --mode=external')
  const env = fs.readFileSync(path.join(DIR, `.env.${modes[0]}`), 'utf8')
  return { mode: modes[0], env, prefix: resolveInstanceIdentity(env).containerPrefix }
}

const readNginxFiles = () => readFiles(NGINX)
const nginxTest = () => spawnSync('nginx', ['-t'], { encoding: 'utf8' })

async function main() {
  const { mode, env, prefix } = instance()
  const endpoint = gamesEndpoint(env), settings = gamesSettings(env)
  if (!endpoint) throw Error('GAMES_PROXY_NO_API_URL: VITE_RUNLY_API_URL (o RUNLY_API_URL) no es una URL pública válida.')
  const name = snippetName(prefix), file = path.join(NGINX, 'snippets', name)
  const snippet = renderSnippet({ publicPath: endpoint.publicPath, upstream: settings.upstream })

  if (command === 'snippet') { process.stdout.write(snippet); return }

  if (command === 'status') {
    log(`instancia ${mode} (${prefix}); juegos en línea ${settings.realtime ? 'activados' : 'desactivados (RUNLY_GAMES_REALTIME=off)'}; acceso ${settings.access}`)
    log(`socket público ${endpoint.url.replace(/^http/, 'ws')} -> ${settings.upstream}/games/ws`)
    if (!endpoint.secure) log('aviso: la API pública no usa https; el navegador abrirá ws:// sin cifrar.')
    const files = readNginxFiles()
    if (!files.length) { log(`no se encontró configuración de nginx en ${NGINX}: configura tu proxy con \`node games-proxy.mjs snippet\`.`); return }
    const r = analyzeNginx({ files, host: endpoint.host, publicPath: endpoint.publicPath, snippetFile: name })
    log(`${r.state}: ${r.detail}`)
    const snippetPresent = fs.existsSync(file)
    if (r.state === 'ok' || r.state === 'ok-snippet') log('listo. Comprueba de punta a punta con `node games-proxy.mjs probe`.')
    else if (snippetPresent) log(`agrega dentro del server { } con TLS de ${r.file ?? endpoint.host}:  include ${file};  y luego  sudo nginx -t && sudo systemctl reload nginx`)
    else log('ejecuta  sudo node games-proxy.mjs install  y agrega el include que indique, o pega `node games-proxy.mjs snippet` en tu server { }.')
    process.exitCode = r.state.startsWith('ok') ? 0 : 2
    return
  }

  if (command === 'install') {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const previous = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
    if (previous !== null && !previous.startsWith(SNIPPET_MARKER)) throw Error(`GAMES_PROXY_FOREIGN_FILE: ${file} existe y no es de Runly; no se toca.`)
    if (previous === snippet) { log(`${file} ya está al día.`) } else {
      fs.writeFileSync(file, snippet)
      const t = nginxTest()
      if (t.status !== 0) {
        if (previous === null) fs.rmSync(file); else fs.writeFileSync(file, previous)
        throw Error(`GAMES_PROXY_NGINX_TEST_FAILED (se restauró el archivo anterior): ${(t.stderr || t.stdout || '').trim().split('\n').slice(-2).join(' ')}`)
      }
      spawnSync('systemctl', ['reload', 'nginx'], { stdio: 'inherit' })
      log(`${previous === null ? 'escrito' : 'actualizado'} ${file}`)
    }
    const r = analyzeNginx({ files: readNginxFiles(), host: endpoint.host, publicPath: endpoint.publicPath, snippetFile: name })
    if (r.state !== 'ok-snippet') log(`falta incluirlo: dentro del server { } con TLS de ${endpoint.host} agrega  include ${file};  luego  sudo nginx -t && sudo systemctl reload nginx`)
    return
  }

  if (command === 'remove') {
    if (!fs.existsSync(file)) { log('no hay snippet de Runly que quitar.'); return }
    const users = readNginxFiles().filter((f) => f.text.includes(name)).map((f) => f.file)
    if (users.length) throw Error(`GAMES_PROXY_STILL_INCLUDED: quita primero el include de ${users.join(', ')} (o desactiva el juego en línea con RUNLY_GAMES_REALTIME=off).`)
    fs.rmSync(file)
    log(`eliminado ${file}`)
    return
  }

  if (command === 'probe') {
    const url = option('url') ?? endpoint.url
    const origin = (env.match(/^\s*RUNLY_APP_URL\s*=\s*(.*)$/m)?.[1] ?? new URL(url.replace(/^ws/, 'http')).origin).trim().replace(/^(['"])(.*)\1$/, '$2').replace(/\/+$/, '')
    const verdict = classifyProbe(await probeUpgrade({ url, origin }))
    log(`${verdict.ok ? 'ok' : 'FALLA'}: ${verdict.message}`)
    process.exitCode = verdict.ok ? 0 : 1
    return
  }
  throw Error(`GAMES_PROXY_UNKNOWN_COMMAND: ${command}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(`[runly-games] ${err.message}`); process.exitCode = 1 })
}
