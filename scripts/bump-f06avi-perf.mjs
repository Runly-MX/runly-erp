// F06-AVI (+ F06-AFI music): transfer, CPU, frame times, decoded memory and sound per phase of Runly Bump, Chromium with an empty cache,
// on the PRIVATE pair (see verify-runly-bump-f06avi.mjs). Phases: Runly start, catalog, Bump menu, lobby (a private room,
// left right away), match start (8 Bumpies, sound on), first round end, match end, close. Per phase: requests, bytes
// (all and Bump), CPU task time (CDP), rAF frame times p50/p95/p99 and fps where something animates, decoded image
// memory of the Bump files fetched (width x height x 4), audio decode time, voices and limiter peak, JS heap after GC.
// --ab also runs the menu and a match with the premium layers blocked, for the cost of parallax and effects.
//   node scripts/bump-f06avi-perf.mjs [--device="Pixel 7"] [--engine=chromium|webkit] [--ab]
import { chromium, webkit, devices } from 'playwright'
import { bumpLabPreflight } from './lib/bump-lab.mjs'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
// F06-AFI-A: identity, runtime config and /health checked before any sign-in; every browser is guarded.
const lab = await bumpLabPreflight()
const WEB = lab.identity.web
const ENGINE = arg('engine', 'chromium'), AB = process.argv.includes('--ab')
const sharp = createRequire(new URL('../apps/api/package.json', import.meta.url))('sharp')
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]))
const home = (page) => page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 })
const isBump = (u) => /\/assets\/(Bump|bump|logo-|icon-(64|128|256)-|decor-|menu-backdrop|catalog-cover|markers|jelly-texture|contact-shadow|impact-burst|brace-shimmer|celebration-(high|low)|(splash|berry|mint|grape|sunny|arena|sky)-|manifest-|(tick|go|hit|hitFar|blocked|fall|fallMe|warning|sudden|win|roundEnd|matchWin|matchEnd|menu-loop|lobby-loop|match-loop)-[\w-]{8}\.(ogg|m4a))/.test(new URL(u).pathname) || /games\/bump/.test(u)
const PREMIUM_RE = /\/assets\/(menu-backdrop|markers|contact-shadow|impact-burst|brace-shimmer|celebration-(high|low))-/

const browser = lab.wrap(await (ENGINE === 'webkit' ? webkit : chromium).launch())
const c0 = await browser.newContext({ locale: 'es-MX' }); const p0 = await c0.newPage()
await p0.goto(WEB + '/'); await p0.locator('#identifier').fill(env.E2E_USER_EMAIL); await p0.locator('input[type="password"]').fill(env.E2E_USER_PASSWORD); await p0.locator('button[type="submit"]').click()
await home(p0); const state = await c0.storageState(); await c0.close()

async function session({ block = false, phasesOnly = null, music = 1 } = {}) {
  const ctx = await browser.newContext({ ...devices[arg('device', 'Pixel 7')], locale: 'es-MX', storageState: state, serviceWorkers: 'block' })
  const page = await ctx.newPage()
  if (block) await page.route(PREMIUM_RE, (r) => r.abort())
  await page.addInitScript((m) => {
    localStorage.setItem('runly.games.labs', '1')
    localStorage.setItem('runly.mirai.sound.v1', JSON.stringify({ enabled: true, volume: 1, channels: { character: true, game: true }, mix: { music: m, effects: 1 } }))
  }, music)
  const cdp = ENGINE === 'chromium' ? await ctx.newCDPSession(page) : null
  if (cdp) await cdp.send('Performance.enable')
  let phase = 'start'
  const log = [], out = {}
  page.on('requestfinished', async (r) => { const s = await r.sizes().catch(() => null); const res = await r.response(); log.push({ phase, url: r.url(), bytes: s ? s.responseBodySize + s.responseHeadersSize : 0, status: res?.status() ?? 0 }) })
  page.on('response', (r) => { if (r.status() >= 400) log.push({ phase, url: r.url(), bytes: 0, status: r.status() }) })
  const metrics = async () => (cdp ? Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value])) : {})
  const heap = async () => { if (!cdp) return null; await cdp.send('HeapProfiler.collectGarbage'); await page.waitForTimeout(400); await cdp.send('HeapProfiler.collectGarbage'); return Math.round((await metrics()).JSHeapUsedSize / 1024) }
  const frames = (ms) => page.evaluate((dur) => new Promise((res) => { const t = []; const s = performance.now(); const f = (x) => { t.push(x); if (x - s < dur) requestAnimationFrame(f); else { const d = t.slice(1).map((v, i) => v - t[i]).sort((a, b) => a - b); const q = (p) => +d[Math.min(d.length - 1, Math.floor(d.length * p))].toFixed(1); res({ fps: +(d.length / ((t.at(-1) - t[0]) / 1000)).toFixed(1), p50: q(0.5), p95: q(0.95), p99: q(0.99) }) } }; requestAnimationFrame(f) }), ms)
  let m0 = await metrics()
  // F06-AFI: A09 music state (track, decoded buffers and bytes, load/decode per track) at each mark.
  const musicNow = () => page.evaluate(() => { const m = globalThis.__bumpAudio?.stats().music; return m ? { playing: m.playing, sources: m.sources, buffers: m.buffers, decodedMB: +(m.decodedBytes / 1048576).toFixed(2), loads: m.loads } : null }).catch(() => null)
  const mark = async (name, extra = {}) => { const m = await metrics(); extra = { music: await musicNow(), ...extra }; out[name] = { ...(out[name] ?? {}), cpuMs: m.TaskDuration !== undefined ? Math.round((m.TaskDuration - m0.TaskDuration) * 1000) : null, ...extra }; m0 = m }
  const ds = (k) => page.getByTestId('bump-canvas').evaluate((el, key) => el.dataset[key], k)
  const waitD = (k, v, timeout = 120000) => page.waitForFunction(([key, val]) => { const d = document.querySelector('[data-testid="bump-canvas"]')?.dataset; return Array.isArray(val) ? val.includes(d?.[key]) : d?.[key] === val }, [k, v], { timeout, polling: 100 })
  const settle = () => page.waitForTimeout(2500)

  await page.goto(WEB + '/'); await home(page); await settle(); await mark('start')
  phase = 'catalog'
  const box = page.getByLabel('Buscar o ir a cualquier parte de Runly')
  await box.click(); await box.fill('/jugar'); await page.waitForTimeout(500); await page.keyboard.press('Enter')
  await page.getByTestId('games-catalog').waitFor({ timeout: 30000 }); await settle(); await mark('catalog')
  const heapBefore = await heap()
  phase = 'menu'
  await page.getByTestId('game-bump').click(); await page.getByTestId('bump-menu').waitFor({ timeout: 60000 }); await settle(); m0 = await metrics()
  await mark('menu', { frames: await frames(5000) })
  if (!phasesOnly || phasesOnly.includes('lobby')) {
    phase = 'lobby'
    await page.getByTestId('bump-menu-together').click(); await page.getByTestId('bump-online-entry').waitFor({ timeout: 30000 })
    await page.waitForSelector('[data-testid="bump-room-create"]:not([disabled])', { timeout: 30000 }).catch(() => {})
    await page.getByTestId('bump-room-create').click()
    const inLobby = await page.getByTestId('bump-lobby').waitFor({ timeout: 30000 }).then(() => true, () => false)
    await settle(); await mark('lobby', { entered: inLobby })
    if (inLobby) await page.getByTestId('bump-room-leave').click()
    await page.getByTestId('bump-back').click().catch(() => {}); await page.getByTestId('bump-menu').waitFor({ timeout: 30000 })
  }
  phase = 'match'
  await page.getByTestId('bump-menu-solo').click(); await page.getByTestId('bump-setup').waitFor({ timeout: 30000 })
  const choose = async (label, option) => {
    const group = page.getByRole('radiogroup', { name: label, exact: true })
    if (await group.isVisible().catch(() => false)) await group.getByRole('radio', { name: option, exact: true }).click()
    else { await page.getByRole('button', { name: new RegExp(`^${label}:`) }).click(); await page.getByRole('menuitemradio', { name: new RegExp(`^${option}`) }).click() }
  }
  await choose('Bots rivales', '7'); await choose('Rondas para ganar', '1')
  m0 = await metrics()
  await page.getByTestId('bump-play').click()
  await waitD('phase', 'playing', 60000); await page.waitForTimeout(1500)
  await mark('match', { frames: await frames(5000), renderP95: await ds('p95') })
  phase = 'round-end'
  await page.evaluate(() => { globalThis.__bumpPeak = 0 })
  await waitD('phase', ['roundEnd', 'matchEnd']); await page.waitForTimeout(1500)
  await mark('round-end')
  phase = 'match-end'
  await waitD('phase', 'matchEnd'); await settle()
  const audio = await page.evaluate(() => { const a = globalThis.__bumpAudio; return a ? { ...a.stats(), peak: globalThis.__bumpPeak ?? null } : null })
  await mark('match-end', { audio })
  const heapMatch = await heap()
  phase = 'close'
  await page.getByTestId('bump-close').dispatchEvent('click'); await settle(); await mark('close') // the results overlay covers the HUD on phones
  const heapAfter = await heap()
  const canvases = await page.evaluate(() => document.querySelectorAll('canvas').length)
  await ctx.close()

  const kb = (n) => +(n / 1024).toFixed(1)
  const phases = ['start', 'catalog', 'menu', 'lobby', 'match', 'round-end', 'match-end', 'close']
  // Decoded memory of the Bump images fetched per phase (RGBA, the size the browser keeps once drawn).
  const dims = {}
  for (const r of log.filter((x) => x.status < 400 && isBump(x.url) && /\.webp$/.test(x.url))) {
    if (!dims[r.url]) { const buf = Buffer.from(await (await fetch(r.url)).arrayBuffer()); const md = await sharp(buf).metadata(); dims[r.url] = md.width * md.height * 4 }
  }
  for (const p of phases) {
    const rows = log.filter((r) => r.phase === p && r.status < 400), b = rows.filter((r) => isBump(r.url))
    out[p] = { requests: rows.length, kb: kb(rows.reduce((a, r) => a + r.bytes, 0)), bumpRequests: b.length, bumpKb: kb(b.reduce((a, r) => a + r.bytes, 0)), decodedMB: +(b.reduce((a, r) => a + (dims[r.url] ?? 0), 0) / 1048576).toFixed(1), ...(out[p] ?? {}) }
  }
  return { phases: out, heapKb: { beforeOpen: heapBefore, matchEnd: heapMatch, afterClose: heapAfter }, canvasesAfterClose: canvases,
    bumpAtStart: log.filter((r) => r.phase === 'start' && isBump(r.url)).length,
    errors: log.filter((r) => r.status >= 400).map((r) => `${r.phase} ${r.status} ${new URL(r.url).pathname}`),
    files: log.filter((r) => r.phase !== 'start' && r.status < 400 && isBump(r.url)).map((r) => `${r.phase} ${kb(r.bytes)} ${new URL(r.url).pathname.split('/').pop()}`) }
}

const full = await session()
console.log(JSON.stringify({ engine: ENGINE, device: arg('device', 'Pixel 7'), ...full }, null, 1))
if (AB) {
  const off = await session({ block: true, phasesOnly: [] })
  console.log(JSON.stringify({ ab: 'premium layers blocked', menu: off.phases.menu, match: off.phases.match }, null, 1))
  const quiet = await session({ music: 0, phasesOnly: [] })
  console.log(JSON.stringify({ ab: 'music at 0 (A09 cost)', menu: quiet.phases.menu, match: quiet.phases.match }, null, 1))
}
await browser.close()
if (lab.violations.length) { console.log(`FAIL lab guard: requests outside the lab were blocked ${JSON.stringify(lab.violations.slice(0, 5))}`); process.exitCode = 1 }
