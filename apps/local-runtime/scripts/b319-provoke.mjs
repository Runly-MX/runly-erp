// B3-19 positive control, about 20 s: makes the register's WebView2 try to leave on purpose, with its own containment switched
// off for this process only, so the ONLY thing that can stop it is the firewall rule. Run by b319-check.ps1 as the dedicated
// account, without and with the rule. Waiting for the spontaneous leak instead can prove nothing for an hour (it is not in every run).
//   node b319-provoke.mjs <lab exe> <result.json>      result: { reached: n, tries: [...], app: 'OK' | reason }
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { freeLabPort } from './lab-release.mjs'

const [EXE, OUT] = process.argv.slice(2)
const ROOT = join(tmpdir(), `runly-b319p-${randomUUID().slice(0, 8)}`), URLS = ['https://1.1.1.1/', 'https://8.8.8.8/'] // addresses: no DNS involved
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
mkdirSync(ROOT, { recursive: true })
// The lab binary only starts on a folder marked as a laboratory's.
writeFileSync(join(ROOT, '.runly-lab-owner'), JSON.stringify({ owner: 'apps/local-runtime/scripts/b319-provoke.mjs', pid: process.pid, createdAt: new Date().toISOString() }))
const cdp = await freeLabPort()
const app = spawn(EXE, [], { stdio: 'ignore', env: { ...process.env, RUNLY_LR_DATA_DIR: join(ROOT, 'data'), WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'wv2'), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${cdp} --proxy-server=direct:// --host-resolver-rules="MAP none.invalid 127.0.0.1"` } })
const result = { reached: 0, tries: [], app: 'NO_PAGE' }
try {
  let page = null
  for (let i = 0; i < 60 && !page; i++) { await sleep(500); try { const b = await chromium.connectOverCDP(`http://127.0.0.1:${cdp}`); page = b.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')) } catch { /* starting */ } }
  if (page) {
    const s = await page.context().newCDPSession(page); await s.send('Network.enable')
    // The page's own policy (CSP) would refuse the fetch before it reaches the network, and prove nothing.
    await s.send('Page.setBypassCSP', { enabled: true }); await page.reload(); await sleep(1500)
    const fails = new Map(), urls = new Map()
    s.on('Network.requestWillBeSent', (e) => urls.set(e.requestId, e.request.url)); s.on('Network.loadingFailed', (e) => fails.set(urls.get(e.requestId), e.errorText))
    const got = await page.evaluate((list) => Promise.all(list.map((u) => fetch(u, { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(8000) }).then(() => true, () => false))), URLS)
    await sleep(300)
    result.tries = URLS.map((u, i) => ({ url: u, reached: got[i], error: got[i] ? null : fails.get(u) ?? 'TIMEOUT' }))
    result.reached = got.filter(Boolean).length; result.app = 'OK'
  }
} catch (e) { result.app = String(e).slice(0, 160) } finally {
  try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
  await sleep(1200); rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 })
}
writeFileSync(OUT, JSON.stringify(result, null, 2)); console.log(JSON.stringify(result))
