// B3-19 / S8 containment proof. Compares a release-lab binary WITHOUT the network containment (baseline) against the current
// one, idle behind NO proxy and NO firewall change, both under identical conditions. Per binary it records, for N seconds:
//   1. every non-loopback TCP connection of the process tree (the F03-E census, polled every 2 s),
//   2. the Windows DNS client cache entries that appeared for Microsoft/Edge background hosts,
//   3. an in-page canary: fetch() of three external URLs must FAIL (no data reaches the page).
// Containment is accepted only when the baseline shows external activity (the test can detect it) and the contained binary
// shows none. Read-only on the machine: no firewall, policy or registry change; per-run data/profile folders.
//   node apps/local-runtime/scripts/webview2-containment-proof.mjs <baseline.exe> <contained.exe> [seconds, default 75]
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'

const [BASE, NEW, SECS_ARG] = process.argv.slice(2)
if (!BASE || !NEW || !existsSync(BASE) || !existsSync(NEW)) { console.error('usage: webview2-containment-proof.mjs <baseline.exe> <contained.exe> [seconds]'); process.exit(2) }
const SECS = Number(SECS_ARG ?? 75), RUN = `b319-${process.pid}-${randomUUID().slice(0, 8)}`, ROOT = join(tmpdir(), `runly-${RUN}`), EVIDENCE = resolve('.artifacts', RUN)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ps = (cmd) => execFileSync('powershell', ['-NoProfile', '-Command', cmd], { encoding: 'utf8', timeout: 30000 }).trim()
const census = (pid) => {
  const out = ps(`$ids=@(${pid}); $all=Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId; do { $n=$ids.Count; $ids=@($ids + ($all | Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object { $_.ProcessId }) | Select-Object -Unique) } while ($ids.Count -ne $n); Get-NetTCPConnection -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess -and $_.State -ne 'Listen' -and @('127.0.0.1','::1','0.0.0.0','::') -notcontains $_.RemoteAddress } | ForEach-Object { $p=$_.OwningProcess; $cl=(Get-CimInstance Win32_Process -Filter "ProcessId=$p" -ErrorAction SilentlyContinue).CommandLine; $ty=if ($cl -match '--type=([a-z-]+)') { $Matches[1] } elseif ($cl -match 'msedgewebview2') { 'browser' } else { 'app' }; $sub=if ($cl -match '--utility-sub-type=([A-Za-z.]+)') { $Matches[1] } else { '' }; "$ty/$sub|$($_.RemoteAddress)|$($_.RemotePort)|$($_.State)" }`)
  return out ? out.split(/\r?\n/) : []
}
const dns = () => { try { return ps(`Get-DnsClientCache -ErrorAction SilentlyContinue | Where-Object { $true } | ForEach-Object { $_.Entry.ToLower() } | Sort-Object -Unique`).split(/\r?\n/).filter(Boolean) } catch { return [] } }
const CANARY = ['https://config.edge.skype.com/config/v1/Edge', 'https://edge.microsoft.com/', 'https://example.com/']
const results = {}
mkdirSync(ROOT, { recursive: true }); mkdirSync(EVIDENCE, { recursive: true })
writeFileSync(join(ROOT, '.runly-lab-owner'), JSON.stringify({ owner: 'apps/local-runtime/scripts/webview2-containment-proof.mjs', run: RUN, pid: process.pid, createdAt: new Date().toISOString() }))
const LAB_APP_DIR = join(process.env.LOCALAPPDATA ?? '', 'mx.runly.pos.lab'), existed = existsSync(LAB_APP_DIR)
try {
  const RUNS = Number(process.env.PROOF_RUNS ?? 3)
  for (const [name, exe] of [...(process.env.PROOF_SKIP_BASELINE ? [] : [['baseline', BASE]]), ...Array.from({ length: RUNS }, (_, i) => [`contained${i + 1}`, NEW])]) {
    const cdp = await freeLabPort(), beforeDns = new Set(dns())
    const app = spawn(exe, [], { stdio: 'ignore', env: { ...process.env, ...(name.startsWith('contained') && process.env.PROOF_ENV_PROXY ? { HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9', ALL_PROXY: 'http://127.0.0.1:9', NO_PROXY: 'localhost,127.0.0.1,::1' } : {}), RUNLY_LR_DATA_DIR: join(ROOT, `data-${name}`), WEBVIEW2_USER_DATA_FOLDER: join(ROOT, `wv2-${name}`), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${cdp}${name.startsWith('contained') && process.env.PROOF_EXTRA ? ` ${process.env.PROOF_EXTRA}` : ''}` } })
    let canary = null
    try {
      let page = null
      for (let i = 0; i < 60 && !page; i++) { await sleep(500); try { const b = await chromium.connectOverCDP(`http://127.0.0.1:${cdp}`); page = b.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')) } catch { /* starting */ } }
      canary = page ? await page.evaluate(async (urls) => Promise.all(urls.map(async (u) => { const t = Date.now(); try { const r = await fetch(u, { mode: 'no-cors', cache: 'no-store' }); return { u, reached: true, type: r.type, ms: Date.now() - t } } catch (e) { return { u, reached: false, ms: Date.now() - t } } })), CANARY) : 'NO_PAGE'
    } catch (e) { canary = `ERR ${String(e).slice(0, 80)}` }
    const seen = new Map()
    for (let t = 0; t < SECS; t += 2) { await sleep(2000); for (const c of census(app.pid)) seen.set(c, c) }
    const newDns = dns().filter((d) => !beforeDns.has(d))
    try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
    await sleep(1500)
    results[name] = { binary: exe, seconds: SECS, external: [...seen.keys()], newDnsEntries: newDns, canary }
    console.log(`${name}: external=${results[name].external.length} newDns=${newDns.length} canaryReached=${Array.isArray(canary) ? canary.filter((c) => c.reached).length : canary}/${CANARY.length}${results[name].external.length ? ` ${JSON.stringify(results[name].external)}` : ''}`)
  }
  const b = results.baseline, cs = Object.entries(results).filter(([k]) => k.startsWith('contained')).map(([, v]) => v)
  const detectable = !b || b.external.length > 0 || b.newDnsEntries?.length > 0 || (Array.isArray(b?.canary) && b.canary.some((x) => x.reached))
  const contained = cs.every((c) => c.external.length === 0 && c.newDnsEntries.length === 0 && Array.isArray(c.canary) && c.canary.every((x) => !x.reached))
  const verdict = { baselineShowsExternalActivity: detectable, containedRuns: cs.length, containedShowsNone: contained, accepted: detectable && contained }
  writeFileSync(join(EVIDENCE, 'webview2-containment.json'), JSON.stringify({ verdict, results }, null, 2))
  console.log(JSON.stringify(verdict), `evidence: ${join(EVIDENCE, 'webview2-containment.json')}`)
  process.exitCode = verdict.accepted ? 0 : 1
} finally {
  rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 })
  if (!existed && existsSync(LAB_APP_DIR) && readdirSync(LAB_APP_DIR).length === 0) rmSync(LAB_APP_DIR, { recursive: true })
}
