// F03-E bounded investigation of B3-19 / S8: which WebView2 process opens a non-loopback connection while a
// release-lab register sits idle behind the labs' deny proxy, and whether Chromium switches suppress it.
// Read-only on the machine (no firewall, no policy, no registry): per-run data/profile folders, own deny proxy.
//   node apps/local-runtime/scripts/webview2-egress-probe.mjs [seconds per variant, default 90]
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RELEASE_LAB_EXE, freeLabPort } from './lab-release.mjs'

const SECS = Number(process.argv[2] ?? 90), RUN = `f03e-wv2-${process.pid}-${randomUUID().slice(0, 8)}`, ROOT = join(tmpdir(), `runly-${RUN}`), EVIDENCE = resolve('.artifacts', RUN)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const denied = []
const deny = createServer((req, res) => { denied.push(req.url.slice(0, 120)); res.writeHead(403); res.end() })
deny.on('connect', (req, sock) => { denied.push(`CONNECT ${req.url}`); sock.end('HTTP/1.1 403 Forbidden\r\n\r\n') })
await new Promise((r) => deny.listen(0, '127.0.0.1', r))
const proxy = `http://127.0.0.1:${deny.address().port}`
const HARDEN = ['--disable-background-networking', '--disable-component-update', '--disable-domain-reliability', '--no-pings', '--disable-sync', '--disable-features=msSmartScreenProtection,msEdgeSmartScreen,NetworkTimeServiceQuerying,OptimizationHints,Translate,AutofillServerCommunication,MediaRouter,msEdgeShoppingAssistant,msExperimentationAndConfigurationService', '--dns-over-https-mode=off']
// F04-B: the subset that keeps Chromium's component updater, safe-browsing lists and the runtime's own updates untouched.
const SAFE = ['--disable-domain-reliability', '--no-pings', '--disable-sync', '--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,msEdgeSmartScreen,NetworkTimeServiceQuerying,OptimizationHints,Translate,AutofillServerCommunication,MediaRouter,msEdgeShoppingAssistant,msExperimentationAndConfigurationService', '--dns-over-https-mode=off']
const VARIANTS = { lab: [], safe: SAFE, hardened: HARDEN }
function census(pid) {
  const ps = `$ids=@(${pid}); $all=Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine; do { $n=$ids.Count; $ids=@($ids + ($all | Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object ProcessId) | Sort-Object -Unique) } while ($ids.Count -ne $n)
Get-NetTCPConnection -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess -and $_.State -ne 'Listen' -and @('127.0.0.1','::1','0.0.0.0','::') -notcontains $_.RemoteAddress } | ForEach-Object { $p=$_.OwningProcess; $c=($all | Where-Object ProcessId -eq $p).CommandLine; $t=if($c -match '--type=([a-z-]+)'){$matches[1]}else{'browser'}; $u=if($c -match '--utility-sub-type=([A-Za-z.]+)'){$matches[1]}else{''}; "$p|$($_.RemoteAddress)|$($_.RemotePort)|$($_.State)|$t|$u" }`
  const out = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim()
  return out ? out.split(/\r?\n/).map((l) => { const [p, addr, port, state, type, sub] = l.split('|'); return { pid: Number(p), addr, port: Number(port), state, type, sub } }) : []
}
const ptr = (addr) => { try { return execFileSync('powershell', ['-NoProfile', '-Command', `(Resolve-DnsName -Type PTR -QuickTimeout ${addr} -ErrorAction Stop | Select-Object -First 1).NameHost`], { encoding: 'utf8', timeout: 8000 }).trim() || null } catch { return null } }
const results = {}
mkdirSync(ROOT, { recursive: true }); mkdirSync(EVIDENCE, { recursive: true })
writeFileSync(join(ROOT, '.runly-lab-owner'), JSON.stringify({ owner: 'apps/local-runtime/scripts/webview2-egress-probe.mjs', run: RUN, pid: process.pid, createdAt: new Date().toISOString() }))
const LAB_APP_DIR = join(process.env.LOCALAPPDATA ?? '', 'mx.runly.pos.lab'), existed = existsSync(LAB_APP_DIR)
try {
  for (const [name, extra] of Object.entries(VARIANTS)) {
    const cdp = await freeLabPort()
    const app = spawn(RELEASE_LAB_EXE, [], { stdio: 'ignore', env: { ...process.env, HTTP_PROXY: proxy, HTTPS_PROXY: proxy, ALL_PROXY: proxy, NO_PROXY: '127.0.0.1,localhost,::1', RUNLY_LR_DATA_DIR: join(ROOT, `data-${name}`), RUNLY_LR_LAB_CA_PEM: '', WEBVIEW2_USER_DATA_FOLDER: join(ROOT, `wv2-${name}`), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: [`--remote-debugging-port=${cdp}`, `--proxy-server=${proxy}`, '--proxy-bypass-list=127.0.0.1;localhost', ...extra].join(' ') } })
    const seen = new Map(), d0 = denied.length
    for (let t = 0; t < SECS; t += 5) { await sleep(5000); for (const c of census(app.pid)) seen.set(`${c.type}/${c.sub}|${c.addr}:${c.port}`, c) }
    try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
    await sleep(1500)
    results[name] = { args: extra, external: [...seen.values()].map((c) => ({ process: c.type + (c.sub ? `:${c.sub}` : ''), remote: `${c.addr}:${c.port}`, ptr: ptr(c.addr) })), deniedByProxy: denied.slice(d0) }
    console.log(`${name}: ${results[name].external.length} external endpoint(s) ${JSON.stringify(results[name].external)} proxyDenied=${JSON.stringify(results[name].deniedByProxy.slice(0, 10))}`)
  }
  writeFileSync(join(EVIDENCE, 'webview2-egress.json'), JSON.stringify({ seconds: SECS, binary: RELEASE_LAB_EXE, results }, null, 2))
} finally {
  deny.close()
  rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 })
  if (!existed && existsSync(LAB_APP_DIR) && readdirSync(LAB_APP_DIR).length === 0) rmSync(LAB_APP_DIR, { recursive: true })
}
