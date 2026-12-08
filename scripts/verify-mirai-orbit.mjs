// Browser verification of Runly Games + MirAI Orbit (G6) on a PRIVATE web + API pair, never the shared dev servers:
//   API:  RUNLY_API_PORT=4090 node apps/api/src/index.js
//   WEB:  cd apps/desktop && VITE_RUNLY_API_URL=http://localhost:4090 npx vite --port 5290 --strictPort
//   node scripts/verify-mirai-orbit.mjs [--shots=<dir>]
// Emulated Chromium only. Uses the E2E user from .env (never printed). Writes screenshots and report.json to the shots dir.
import { chromium } from 'playwright'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const SHOTS = arg('shots', '.e2e/shots/mirai-orbit'); mkdirSync(SHOTS, { recursive: true })
const WEB = process.env.E2E_WEB ?? 'http://localhost:5290'
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]))
let checks = 0; const failures = []; const report = {}
const check = (name, ok, detail = '') => { checks += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); if (!ok) failures.push(name) }
// Dev paths, prod chunk names, and the hashed names of the Orbit art (prod).
const ART_RE = /\/(garden|ocean|volcanic|station|ringed|black-hole|comet|asteroid|solar-flare|shield-glass|time-warp|cradle|crystal-ribbon|solar-ribbon|flight|surprised|default-torso|capture|launch|ambient-[a-z]+)-[\w-]{6,}\.(webp|svg|ogg)/
const ORBIT_RE = new RegExp(`games/orbit|GamesCatalog|OrbitGame|assets/games/|${ART_RE.source}`)

// E2E_GPU=1: hardware GPU (ANGLE D3D11) instead of SwiftShader software raster, closer to a real device; thresholds unchanged.
const GPU_ARGS = process.env.E2E_GPU === '1' ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] : []
const browser = await chromium.launch({ args: ['--enable-precise-memory-info', '--autoplay-policy=no-user-gesture-required', ...GPU_ARGS] })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, locale: 'es-MX' })
const page = await ctx.newPage()
const errors = []; const requests = []
page.on('pageerror', (e) => errors.push(e.message.slice(0, 200)))
page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource|ERR_ABORTED/.test(m.text())) errors.push(m.text().slice(0, 200)) })
page.on('request', (r) => requests.push(r.url()))
await page.addInitScript(() => {
  // Counts rAF calls (a game loop left running shows up here); frame intervals are measured by a single own loop.
  window.__frames = { raf: 0 }
  const raf = window.requestAnimationFrame.bind(window); window.__raf0 = raf
  window.requestAnimationFrame = (cb) => { window.__frames.raf += 1; return raf(cb) }
})
const home = async () => page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 })
await page.goto(WEB + '/')
await page.locator('#identifier').fill(env.E2E_USER_EMAIL); await page.locator('input[type="password"]').fill(env.E2E_USER_PASSWORD); await page.locator('button[type="submit"]').click()
await home(); await page.waitForTimeout(4000)
// Fresh game state for this user (records, tutorial) so the run starts with the tutorial.
await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('runly.games.')) localStorage.removeItem(k) })
requests.length = 0
await page.reload(); await home(); await page.waitForTimeout(5000)
const homeOrbit = requests.filter((u) => ORBIT_RE.test(u))
report.homeRequests = requests.length
check('home: no Runly Games or Orbit file is requested at startup', homeOrbit.length === 0, `${requests.length} requests, game-related: ${homeOrbit.slice(0, 3).join(' ')}`)

const box = () => page.getByLabel('Buscar o ir a cualquier parte de Runly')
const canvas = () => page.getByRole('img', { name: 'Partida de MirAI Orbit' })
const ds = (k) => canvas().evaluate((c, key) => c.dataset[key], k)
const openCatalog = async () => { await box().click(); await box().fill('/jugar'); await page.waitForTimeout(500); await page.keyboard.press('Enter'); await page.getByTestId('games-catalog').waitFor({ timeout: 30000 }) }
const openOrbit = async () => { await openCatalog(); await page.getByTestId('game-orbit').click(); await canvas().waitFor({ timeout: 30000 }); await page.waitForFunction(() => document.querySelector('[data-testid="orbit-start"]')?.disabled === false, null, { timeout: 60000 }) }
const shot = (name) => page.screenshot({ path: join(SHOTS, `${name}.png`) })
// In-page autoplayer: presses Space on the stage at the perfect window (or the ready window when `loose`), `n` captures.
const autoplay = (n, loose = false) => page.evaluate(({ n, loose }) => new Promise((resolve) => {
  const c = document.querySelector('canvas[aria-label="Partida de MirAI Orbit"]'); const stage = c.parentElement
  const start = Number(c.dataset.visited); const t0 = performance.now()
  const tick = () => {
    if (c.dataset.phase !== 'play' || Number(c.dataset.visited) >= start + n || performance.now() - t0 > 60000) return resolve({ visited: Number(c.dataset.visited), phase: c.dataset.phase })
    if (c.dataset.mode === 'orbit' && (loose ? c.dataset.ready === '1' : c.dataset.perfect === '1')) stage.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    requestAnimationFrame(tick)
  }
  tick()
}), { n, loose })

// ===== catalog =====
requests.length = 0
await openCatalog(); await page.waitForTimeout(800); await shot('catalog-1280')
check('catalog: lists Orbit and Saltos', (await page.getByTestId('game-orbit').count()) === 1 && (await page.getByTestId('game-saltos').count()) === 1)
const catOrbit = requests.filter((u) => (/assets\/games\/orbit/.test(u) || ART_RE.test(u)) && !/catalog[.-]/.test(u))
check('catalog: opening it fetches only the cover, no game art', catOrbit.length === 0, catOrbit.slice(0, 2).join(' '))
check('catalog: empty record state before the first run', /Sin récord todavía/.test(await page.getByTestId('best-orbit').innerText()))
await page.getByTestId('game-orbit').click(); await canvas().waitFor({ timeout: 30000 })
await page.waitForFunction(() => document.querySelector('[data-testid="orbit-start"]')?.disabled === false, null, { timeout: 60000 })
const loaded = requests.filter((u) => /assets\/games\/orbit/.test(u) || ART_RE.test(u) || /\.(webp|svg|ogg)(\?|$)/.test(u))
// In dev, Vite serves each `?url` glob entry as a tiny JS module: only real file requests count.
const realFiles = loaded.filter((u) => !/[?&](url|import)/.test(u))
report.firstLoadFiles = realFiles.length
check('orbit: art loads on open, no audio fetched before sound is enabled', realFiles.length > 30 && !realFiles.some((u) => /\.ogg/.test(u)), `${realFiles.length} files`)
await page.waitForTimeout(1200)
for (const [w, h] of [[320, 568], [390, 844], [768, 1024], [1280, 800]]) { await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(700); await shot(`menu-${w}`) }
const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
check('layout: no horizontal overflow at 1280', !overflow)

// ===== tutorial + play (390 portrait) =====
await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(400)
await page.getByTestId('orbit-start').click(); await page.waitForTimeout(900)
const coach = await page.locator('.orbit-coach').innerText().catch(() => '')
check('tutorial: the first run shows the coach', /arco turquesa|Ahora/.test(coach), coach.slice(0, 60))
await shot('play-tutorial-390')
const r1 = await autoplay(3)
check('tutorial: three perfect launches capture three planets', r1.visited >= 3, JSON.stringify(r1))
check('tutorial: done flag stored per company + user', await page.evaluate(() => Object.keys(localStorage).some((k) => /^runly\.games\.v1\.orbit\.[0-9a-f-]{36}\.[0-9a-f-]{36}$/.test(k) && JSON.parse(localStorage.getItem(k)).flags?.tutorial === true)))
// Flight frame
await page.evaluate(() => new Promise((res) => { const c = document.querySelector('canvas[aria-label="Partida de MirAI Orbit"]'); const st = c.parentElement; const t = () => { if (c.dataset.mode === 'orbit' && c.dataset.perfect === '1') { st.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })); setTimeout(res, 160); return } requestAnimationFrame(t) }; t() }))
await shot('play-flight-390')
const r2 = await autoplay(6)
check('play: perfect autoplay keeps capturing (region change at 6)', r2.visited >= 9 && r2.phase === 'play', JSON.stringify(r2))
await shot('play-region2-390')

// ===== pause / resume / background =====
await page.keyboard.press('Escape'); await page.waitForTimeout(300)
const sc0 = await ds('score'); await page.waitForTimeout(1000); const sc1 = await ds('score')
check('pause: Escape pauses without closing and the run freezes', (await ds('phase')) === 'pause' && sc0 === sc1 && (await canvas().count()) === 1)
await shot('pause-390')
await page.getByRole('button', { name: 'Continuar' }).click(); await page.waitForTimeout(300)
check('pause: Continuar resumes', (await ds('phase')) === 'play')
await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')) })
await page.waitForTimeout(200)
check('background: hiding the page pauses the run', (await ds('phase')) === 'pause')
await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')) })
await page.getByRole('button', { name: 'Continuar' }).click(); await page.waitForTimeout(300)

// ===== defeat + record =====
if ((await ds('phase')) === 'play') {
  await page.evaluate(() => new Promise((res) => { const c = document.querySelector('canvas[aria-label="Partida de MirAI Orbit"]'); const st = c.parentElement; const t = () => { if (c.dataset.mode === 'orbit' && c.dataset.ready === '0') { st.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })); res(); return } requestAnimationFrame(t) }; t() }))
}
await page.waitForSelector('[data-testid="orbit-record"], [data-testid="orbit-over"]', { timeout: 90000 })
const recordShown = await page.getByTestId('orbit-record').count()
await shot('defeat-record-390')
const best = await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.startsWith('runly.games.v1.orbit.')); return JSON.parse(localStorage.getItem(k)).best })
check('record: the first scored run is a new record and is stored', recordShown === 1 && best > 0, `best ${best}`)

// ===== wardrobe =====
await page.getByRole('button', { name: 'Personalizar' }).click(); await page.waitForTimeout(500)
await page.getByRole('button', { name: /Nebulosa/ }).click(); await page.getByRole('button', { name: 'Halo' }).click(); await page.waitForTimeout(900)
await shot('wardrobe-390')
const prefs = await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.startsWith('runly.games.v1.orbit.')); return JSON.parse(localStorage.getItem(k)).prefs })
check('wardrobe: suit and accessory stored', prefs?.suit === 'violet' && prefs?.accessory === 'halo', JSON.stringify(prefs))
await page.getByRole('button', { name: 'Cerrar personalización' }).click()
await page.getByTestId('orbit-again').click(); await page.waitForTimeout(600)
check('restart: a new run starts at zero without the tutorial', (await ds('score')) === '0' && (await page.locator('.orbit-coach').count()) === 0)
// ===== frame timing (normal + 4x CPU), on a fresh run with no screenshots taken during it =====
const measure = async (ms) => { const play = autoplay(40); const d = await page.evaluate((ms) => new Promise((res) => { const d = []; let prev = 0; const t0 = performance.now(); const f = (t) => { if (prev) d.push(t - prev); prev = t; if (performance.now() - t0 < ms) window.__raf0(f); else res(d) }; window.__raf0(f) }), ms); await play.catch(() => {}); const s = [...d].sort((a, b) => a - b); return { n: d.length, p50: +s[Math.floor(s.length * 0.5)]?.toFixed(1), p95: +s[Math.floor(s.length * 0.95)]?.toFixed(1), fps: +(1000 / (d.reduce((a, b) => a + b, 0) / d.length)).toFixed(1), tier: await ds('tier'), costP95: Number(await ds('costP95')) } }
report.frames = await measure(5000)
// Headless Chromium rasterizes in software: the game may step its quality down to hold the frame rate (by design).
check('perf: frame interval p95 within 20 ms at the tier the game settled on (headless, software GL)', report.frames.p95 <= 20, JSON.stringify(report.frames))
const cdp = await ctx.newCDPSession(page)
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
report.frames4x = await measure(6000)
if ((await ds('phase')) !== 'play') { await page.getByTestId('orbit-again').click().catch(() => {}); await page.waitForTimeout(500) }
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
console.log('  4x CPU:', JSON.stringify(report.frames4x))

await autoplay(1)
await page.evaluate(() => new Promise((res) => { const c = document.querySelector('canvas[aria-label="Partida de MirAI Orbit"]'); const st = c.parentElement; const t = () => { if (c.dataset.mode === 'orbit' && c.dataset.perfect === '1') { st.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })); setTimeout(res, 150); return } requestAnimationFrame(t) }; t() }))
await shot('play-flight-violet-halo-390')
await page.waitForTimeout(500); await shot('play-orbit-violet-halo-390')
for (const [w, h] of [[320, 568], [768, 1024], [1280, 800]]) { await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(500); await shot(`play-${w}`) }

// ===== close: loop stops, memory =====
await page.keyboard.press('Escape'); await page.waitForTimeout(200)
const heap = async () => { await cdp.send('HeapProfiler.collectGarbage').catch(() => {}); return page.evaluate(() => performance.memory?.usedJSHeapSize ?? 0) }
await page.getByRole('button', { name: 'Volver a los juegos' }).click(); await page.getByTestId('games-catalog').waitFor()
check('exit: Volver a los juegos returns to the catalog', true)
const bestText = await page.getByTestId('best-orbit').innerText()
check('catalog: shows the Orbit record kept for this company and person', /Tu récord:\s*[\d,.]+/.test(bestText), bestText)
await page.keyboard.press('Escape'); await page.waitForTimeout(800)
const rafHome0 = await page.evaluate(() => window.__frames.raf); await page.waitForTimeout(1500); const rafHome = (await page.evaluate(() => window.__frames.raf)) - rafHome0
const h0 = await heap()
for (let i = 0; i < 4; i++) { await openOrbit(); await page.getByTestId('orbit-start').click(); await autoplay(2); await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Volver a los juegos' }).click(); await page.keyboard.press('Escape'); await page.waitForTimeout(500) }
const rafA = await page.evaluate(() => window.__frames.raf); await page.waitForTimeout(1500); const rafClosed = (await page.evaluate(() => window.__frames.raf)) - rafA
const h1 = await heap()
report.heapMB = { before: +(h0 / 1048576).toFixed(1), after4: +(h1 / 1048576).toFixed(1) }; report.raf = { homeIdle: rafHome, afterClose: rafClosed }
check('close: no game loop after closing (rAF rate back to Home idle)', rafClosed <= rafHome + 10 && (await canvas().count()) === 0, `home ${rafHome}, after ${rafClosed} per 1.5 s`)
check('close: heap growth over 4 open/play/close cycles under 15 MB', (h1 - h0) / 1048576 < 15, JSON.stringify(report.heapMB))

// ===== Saltos regression =====
await page.setViewportSize({ width: 900, height: 1000 })
await openCatalog(); await page.getByTestId('game-saltos').click()
const saltos = page.getByRole('img', { name: /Juego Saltos/ }); await saltos.waitFor({ timeout: 30000 }); await page.waitForTimeout(800)
await page.getByRole('button', { name: 'Jugar', exact: true }).click(); await page.waitForTimeout(400)
// Catalog routing smoke only: Saltos gameplay is covered by verify-mirai-game-u6.mjs (landing-aware). A multi-hop loop
// here raced the take-off (the next lane changes before MirAI lands) and failed intermittently.
const lane = await saltos.getAttribute('data-next-lane')
if (lane) await page.keyboard.press(String(Number(lane) + 1))
const scored = await page.waitForFunction(() => /Saltos [1-9]/.test(document.body.innerText), null, { timeout: 4000 }).then(() => true).catch(() => false)
check('saltos: opens from the catalog and the first jump scores', Boolean(lane) && scored, `lane ${lane}`)
await shot('saltos-900'); await page.keyboard.press('Escape'); await page.waitForTimeout(400)

// ===== touch, reduced motion and a missing asset (fresh mobile context) =====
const m = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'es-MX', reducedMotion: 'reduce' })
const mp = await m.newPage(); const merr = []
mp.on('pageerror', (e) => merr.push(e.message.slice(0, 200)))
await mp.route(/planets\/ice[^/]*\.webp/, (r) => r.fulfill({ status: 404, body: '' }))
await mp.goto(WEB + '/'); await mp.locator('#identifier').fill(env.E2E_USER_EMAIL); await mp.locator('input[type="password"]').fill(env.E2E_USER_PASSWORD); await mp.locator('button[type="submit"]').click(); await mp.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 }); await mp.waitForTimeout(3000)
await mp.getByLabel('Buscar o ir a cualquier parte de Runly').click(); await mp.getByLabel('Buscar o ir a cualquier parte de Runly').fill('/jugar'); await mp.waitForTimeout(500); await mp.keyboard.press('Enter')
await mp.getByTestId('game-orbit').tap(); await mp.waitForTimeout(3000); await mp.screenshot({ path: join(SHOTS, 'mobile-open.png') }); await mp.waitForFunction(() => document.querySelector('[data-testid="orbit-start"]')?.disabled === false, null, { timeout: 60000 })
await mp.getByTestId('orbit-start').tap(); await mp.waitForTimeout(500)
const mc = mp.getByRole('img', { name: 'Partida de MirAI Orbit' })
await mp.waitForFunction(() => document.querySelector('canvas[aria-label="Partida de MirAI Orbit"]')?.dataset.ready === '1', null, { timeout: 20000 })
await mc.tap({ position: { x: 195, y: 600 } }); await mp.waitForTimeout(60)
const tapped = await mc.evaluate((c) => c.dataset.mode)
check('touch: a tap on the play area launches MirAI', tapped === 'flight' || Number(await mc.evaluate((c) => c.dataset.visited)) > 0, tapped)
await mp.waitForTimeout(700); await mp.screenshot({ path: join(SHOTS, 'touch-reduced-390.png') })
check('missing asset: a 404 on a planet image does not break the game', merr.length === 0 && (await mc.count()) === 1, merr.join(' | '))
await m.close()

check('no console or page errors during the run', errors.length === 0, errors.slice(0, 3).join(' | '))
writeFileSync(join(SHOTS, 'report.json'), JSON.stringify(report, null, 2))
console.log(`\n${checks - failures.length}/${checks} checks passed`); if (failures.length) console.log('FAILED:', failures.join('; '))
await browser.close()
process.exit(failures.length ? 1 : 0)
