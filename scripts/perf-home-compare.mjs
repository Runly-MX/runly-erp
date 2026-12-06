// Home 2.2 U6: initial cost of the Home, current build vs the published reference (Home 2.1 + Media Viewer V2), same machine,
// same static server, same API and test user (emulated Chromium; lab figures, not a device benchmark).
//   node scripts/perf-home-compare.mjs --base=<dist dir> --cur=<dist dir> [--runs=3]
// Needs the private API (4090). The runtime-config is written from .env at run time and never printed.
import { createServer } from 'node:http'
import { readFileSync, existsSync, statSync, createReadStream, writeFileSync } from 'node:fs'
import { join, extname, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { chromium } from 'playwright'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const runs = Number(arg('runs', '3'))
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]))
const runtime = `window.__RUNLY_RUNTIME_CONFIG__ = ${JSON.stringify({ RUNLY_API_URL: 'http://localhost:4090', SUPABASE_URL: env.VITE_SUPABASE_URL || env.SUPABASE_URL, SUPABASE_ANON_KEY: env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY })};`
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.json': 'application/json', '.wav': 'audio/wav', '.woff2': 'font/woff2', '.wasm': 'application/wasm' }
const COMPRESSIBLE = /\.(js|mjs|css|html|svg|json|wasm)$/

function serve(root, port) {
  return new Promise((done) => {
    const server = createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname)
      if (p === '/app/runtime-config.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end(runtime) }
      let file = join(root, p.replace(/^\/app\//, '/'))
      if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html')
      const ext = extname(file)
      res.setHeader('Content-Type', TYPES[ext] ?? 'application/octet-stream'); res.setHeader('Cache-Control', 'no-store')
      if (COMPRESSIBLE.test(file)) { const body = gzipSync(readFileSync(file)); res.setHeader('Content-Encoding', 'gzip'); res.setHeader('Content-Length', body.length); res.end(body) } else createReadStream(file).pipe(res)
    })
    server.listen(port, '127.0.0.1', () => done(server))
  })
}
const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)] }

async function once(url) {
  const browser = await chromium.launch({ args: ['--enable-precise-memory-info'] })
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'es-MX' })
  const page = await ctx.newPage(); const reqs = []
  const cdp = await ctx.newCDPSession(page); await cdp.send('Network.enable')
  cdp.on('Network.loadingFinished', (e) => { const r = reqs.find((q) => q.id === e.requestId); if (r) r.bytes = e.encodedDataLength })
  cdp.on('Network.requestWillBeSent', (e) => reqs.push({ id: e.requestId, url: e.request.url, t: e.timestamp, bytes: 0 }))
  await page.addInitScript(() => {
    window.__vitals = { lcp: 0, cls: 0 }
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__vitals.lcp = e.startTime }).observe({ type: 'largest-contentful-paint', buffered: true })
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__vitals.cls += e.value }).observe({ type: 'layout-shift', buffered: true })
  })
  await page.goto(url + '/app/', { waitUntil: 'domcontentloaded' })
  await page.locator('#identifier').waitFor({ timeout: 60000 }); const loginReqs = reqs.length; await page.waitForTimeout(1500)
  const loginBytes = reqs.reduce((a, r) => a + r.bytes, 0)
  await page.locator('#identifier').fill(env.E2E_USER_EMAIL); await page.locator('input[type="password"]').fill(env.E2E_USER_PASSWORD)
  const t0 = Date.now(); await page.locator('button[type="submit"]').click()
  await page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 120000 }); const toHome = Date.now() - t0
  await page.waitForTimeout(3500)
  const v = await page.evaluate(() => ({ ...window.__vitals, heap: performance.memory?.usedJSHeapSize ?? 0 }))
  // time to interact: the composer answers a keystroke
  const box = page.getByLabel('Buscar o ir a cualquier parte de Runly'); const t1 = Date.now(); await box.click(); await box.fill('inv'); await page.getByRole('listbox').or(page.locator('[role="option"]').first()).first().waitFor({ timeout: 20000 }).catch(() => {}); const interact = Date.now() - t1
  const own = reqs.filter((r) => r.url.startsWith(url))
  const kinds = (re) => own.filter((r) => re.test(r.url.split('?')[0]))
  const sum = (a) => a.reduce((x, r) => x + r.bytes, 0)
  const out = { loginRequests: loginReqs, loginKB: Math.round(loginBytes / 1024), totalRequests: own.length, totalKB: Math.round(sum(own) / 1024), jsKB: Math.round(sum(kinds(/\.m?js$/)) / 1024), cssKB: Math.round(sum(kinds(/\.css$/)) / 1024), jsFiles: kinds(/\.m?js$/).length,
    wavs: kinds(/\.wav$/).length, wardrobe: kinds(/(hat|glasses|extra)-[a-z]+.*\.svg$/).length, gameArt: kinds(/(platform|parallax|lane-|player-|crumble|score-popup)[^/]*\.svg$/).length,
    heavy: own.filter((r) => /(pdf\.worker|pdfjs|chart|recharts|excalidraw|ffmpeg|exceljs|jszip)/i.test(r.url.split('?')[0])).map((r) => r.url.split('/').pop().split('?')[0].slice(0, 40)),
    lcp: Math.round(v.lcp), cls: +v.cls.toFixed(4), toHomeMs: toHome, interactMs: interact, heapMB: +(v.heap / 1048576).toFixed(1) }
  await browser.close(); return out
}

const base = resolve(arg('base')), cur = resolve(arg('cur'))
const servers = [await serve(base, 5391), await serve(cur, 5392)]
const result = { base: [], cur: [] }
for (let i = 0; i < runs; i += 1) { for (const [k, port] of [['base', 5391], ['cur', 5392]]) { result[k].push(await once(`http://127.0.0.1:${port}`)); console.log(`run ${i + 1} ${k}:`, JSON.stringify(result[k].at(-1))) } }
const summary = {}
for (const k of ['base', 'cur']) { summary[k] = {}; for (const key of Object.keys(result[k][0])) summary[k][key] = Array.isArray(result[k][0][key]) ? result[k][0][key] : median(result[k].map((r) => r[key])) }
console.log('\nMEDIANS (base = published Home 2.1 + viewer V2; cur = working tree)'); console.table({ base: { ...summary.base, heavy: summary.base.heavy.length }, cur: { ...summary.cur, heavy: summary.cur.heavy.length } })
console.log('heavy chunks on the initial Home. base:', summary.base.heavy.join(', ') || 'none', '| cur:', summary.cur.heavy.join(', ') || 'none')
writeFileSync(arg('out', '.e2e/u6/perf-compare.json'), JSON.stringify({ result, summary }, null, 2))
servers.forEach((s) => s.close())
