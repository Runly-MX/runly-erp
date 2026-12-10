// F06-BI: network transfer and retained memory per phase of Runly Bump, Chromium with an empty cache. Phases: Runly start
// (home), Games catalog, Bump menu, solo match (8 Bumpies, 5 s of play), close, and a reopen (cache hits through the
// content-hashed names). Prints bytes per phase (all requests and Bump requests), any 4xx/5xx, Bump requests made before
// the catalog opened (must be none), and JS heap after a forced GC before opening Bump and after closing it. PRIVATE pair.
//   node scripts/bump-f06bi-transfer.mjs [--device="Pixel 7"]
import { chromium, devices } from 'playwright'
import { bumpLabPreflight } from './lib/bump-lab.mjs'
import { readFileSync } from 'node:fs'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
// F06-AFI-A: identity, runtime config and /health checked before any sign-in; every browser is guarded.
const lab = await bumpLabPreflight()
const WEB = lab.identity.web
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]))
const home = (page) => page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 })
// Bump's own files: its lazy chunks, Art Pack RC2.1, the brand selection, the catalog cover glob.
const isBump = (u) => /\/assets\/(Bump|bump|logo-|icon-(64|128|256)-|decor-|menu-backdrop|catalog-cover)/.test(new URL(u).pathname) || /games\/bump/.test(u)

const browser = lab.wrap(await chromium.launch())
const c0 = await browser.newContext({ locale: 'es-MX' }); const p0 = await c0.newPage()
await p0.goto(WEB + '/'); await p0.locator('#identifier').fill(env.E2E_USER_EMAIL); await p0.locator('input[type="password"]').fill(env.E2E_USER_PASSWORD); await p0.locator('button[type="submit"]').click()
await home(p0); const state = await c0.storageState(); await c0.close()

const ctx = await browser.newContext({ ...devices[arg('device', 'Pixel 7')], locale: 'es-MX', storageState: state, serviceWorkers: 'block' })
const page = await ctx.newPage()
const cdp = await ctx.newCDPSession(page)
await cdp.send('Performance.enable')
let phase = 'start'
const log = []
page.on('requestfinished', async (r) => { const s = await r.sizes().catch(() => null); const res = await r.response(); log.push({ phase, url: r.url(), bytes: s ? s.responseBodySize + s.responseHeadersSize : 0, status: res?.status() ?? 0, cached: res ? await res.fromServiceWorker() || s?.responseBodySize === 0 : false }) })
page.on('response', (r) => { if (r.status() >= 400) log.push({ phase, url: r.url(), bytes: 0, status: r.status() }) })
const heap = async () => { await cdp.send('HeapProfiler.collectGarbage'); await page.waitForTimeout(400); await cdp.send('HeapProfiler.collectGarbage'); const m = (await cdp.send('Performance.getMetrics')).metrics; return Math.round(m.find((x) => x.name === 'JSHeapUsedSize').value / 1024) }
const settle = () => page.waitForTimeout(2500)

await page.goto(WEB + '/'); await home(page); await settle()
phase = 'catalog'
const box = () => page.getByLabel('Buscar o ir a cualquier parte de Runly')
await box().click(); await box().fill('/jugar'); await page.waitForTimeout(500); await page.keyboard.press('Enter')
await page.getByTestId('games-catalog').waitFor({ timeout: 30000 }); await settle()
const heapBefore = await heap()
phase = 'bump-open'
await page.getByTestId('game-bump').click(); await page.getByTestId('bump-menu').waitFor({ timeout: 60000 }); await settle()
phase = 'match'
await page.getByTestId('bump-menu-solo').click(); await page.getByTestId('bump-setup').waitFor({ timeout: 30000 })
const choose = async (label, option) => {
  const group = page.getByRole('radiogroup', { name: label, exact: true })
  if (await group.isVisible().catch(() => false)) await group.getByRole('radio', { name: option, exact: true }).click()
  else { await page.getByRole('button', { name: new RegExp(`^${label}:`) }).click(); await page.getByRole('menuitemradio', { name: new RegExp(`^${option}`) }).click() }
}
await choose('Bots rivales', '7')
await page.getByTestId('bump-play').click()
await page.waitForFunction(() => document.querySelector('[data-testid="bump-canvas"]')?.dataset.phase === 'playing', null, { timeout: 60000 })
await page.waitForTimeout(5000)
const heapMatch = await heap()
phase = 'close'
await page.getByTestId('bump-close').click(); await settle()
const heapAfter = await heap()
const canvases = await page.evaluate(() => document.querySelectorAll('canvas').length)
phase = 'reopen'
await page.getByTestId('game-bump').click().catch(async () => { await box().click(); await box().fill('/jugar'); await page.keyboard.press('Enter'); await page.getByTestId('game-bump').click() })
await page.getByTestId('bump-menu').waitFor({ timeout: 60000 }); await settle()
await page.getByTestId('bump-close').click(); await settle()
const heapAfter2 = await heap()
await browser.close()

const kb = (n) => +(n / 1024).toFixed(1)
const phases = ['start', 'catalog', 'bump-open', 'match', 'close', 'reopen']
const out = Object.fromEntries(phases.map((p) => { const rows = log.filter((r) => r.phase === p && r.status < 400); const b = rows.filter((r) => isBump(r.url)); return [p, { requests: rows.length, kb: kb(rows.reduce((a, r) => a + r.bytes, 0)), bumpRequests: b.length, bumpKb: kb(b.reduce((a, r) => a + r.bytes, 0)) }] }))
console.log(JSON.stringify({ phases: out, heapKb: { beforeOpen: heapBefore, inMatch: heapMatch, afterClose: heapAfter, afterSecondClose: heapAfter2 }, canvasesAfterClose: canvases,
  bumpAtStart: log.filter((r) => r.phase === 'start' && isBump(r.url)).map((r) => r.url),
  errors: log.filter((r) => r.status >= 400).map((r) => `${r.phase} ${r.status} ${new URL(r.url).pathname}`),
  files: log.filter((r) => r.phase !== 'start' && r.status < 400 && r.bytes > 1024).map((r) => `${r.phase} ${kb(r.bytes)} ${new URL(r.url).pathname.split('/').pop()}`) }, null, 1))
if (lab.violations.length) { console.log(`FAIL lab guard: requests outside the lab were blocked ${JSON.stringify(lab.violations.slice(0, 5))}`); process.exitCode = 1 }
