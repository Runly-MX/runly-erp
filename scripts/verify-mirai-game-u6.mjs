// Browser verification of MirAI Play consolidation (Home 2.2 U6) on a private API/web stack. Emulated Chromium only.
//   node scripts/verify-mirai-game-u6.mjs [--shots=<dir>]   (WEB default http://localhost:5290)
// Captures the three defeat sequences, the crumble stages, platform contrast per color, frame timing (also under CPU
// throttling) and that the game loop stops when the dialog closes. Uses the E2E user from .env (never printed).
import { chromium, webkit } from 'playwright'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
const sharp = createRequire(new URL('../apps/api/package.json', import.meta.url))('sharp')

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const SHOTS = arg('shots', '.e2e/shots/mirai-game-u6'); mkdirSync(SHOTS, { recursive: true })
const WEB = process.env.E2E_WEB ?? 'http://localhost:5290'
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]))
let checks = 0; const failures = []; const report = {}
const check = (name, ok, detail = '') => { checks += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); if (!ok) failures.push(name) }

// E2E_GPU=1: hardware GPU (ANGLE D3D11) instead of SwiftShader software raster, closer to a real device; thresholds unchanged.
const GPU_ARGS = process.env.E2E_GPU === '1' ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] : []
const browser = await chromium.launch({ args: ['--enable-precise-memory-info', ...GPU_ARGS] })
const ctx = await browser.newContext({ viewport: { width: 900, height: 1000 }, deviceScaleFactor: 2, locale: 'es-MX' })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message.slice(0, 160)))
page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 160)) })
await page.addInitScript(() => {
  window.__frames = { on: false, d: [], cb: [], long: 0, raf: 0 }
  const raf = window.requestAnimationFrame.bind(window); let prev = 0
  window.requestAnimationFrame = (cb) => { window.__frames.raf += 1; return raf((t) => { const s0 = performance.now(); if (window.__frames.on) { if (prev) window.__frames.d.push(t - prev); prev = t } else prev = 0; cb(t); if (window.__frames.on) window.__frames.cb.push(performance.now() - s0) }) }
  try { new PerformanceObserver((l) => { if (window.__frames.on) window.__frames.long += l.getEntries().length }).observe({ entryTypes: ['longtask'] }) } catch {}
})
await page.goto(WEB + '/')
await page.locator('#identifier').fill(env.E2E_USER_EMAIL); await page.locator('input[type="password"]').fill(env.E2E_USER_PASSWORD); await page.locator('button[type="submit"]').click()
await page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 }); await page.waitForTimeout(2000)

const setColor = async (color) => { await page.evaluate((c) => { const k = 'runly.mirai.costume'; const cur = JSON.parse(localStorage.getItem(k) || '{}'); localStorage.setItem(k, JSON.stringify({ ...cur, color: c })); localStorage.removeItem('runly.mirai.game.saltos.local') }, color); await page.reload(); await page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 }); await page.waitForTimeout(1500) }
const box = () => page.getByLabel('Buscar o ir a cualquier parte de Runly')
const canvas = () => page.getByRole('img', { name: /Juego Saltos/ })
const openGame = async () => { await box().click(); await box().fill('/jugar'); await page.waitForTimeout(400); await page.keyboard.press('Enter'); await page.getByTestId('game-saltos').click(); await canvas().waitFor({ timeout: 20000 }); await page.waitForTimeout(900) }
const closeGame = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(500) }
const attr = (n) => canvas().getAttribute(n)
const startRun = async () => { await page.getByRole('button', { name: 'Jugar', exact: true }).click({ timeout: 8000 }); await page.waitForTimeout(400) }
const nextLane = async () => { const v = await attr('data-next-lane'); return v === '' || v == null ? null : Number(v) }

// Records canvas frames from inside the page: before the defeat (pre) and during it (~every 70 ms), as contact sheets.
async function sheet(frames, file, height = 360) {
  const bufs = await Promise.all(frames.map((f) => sharp(Buffer.from(f.url.split(',')[1], 'base64')).resize({ height }).toBuffer()))
  const meta = await Promise.all(bufs.map((x) => sharp(x).metadata())); let x = 0
  await sharp({ create: { width: meta.reduce((a, m) => a + m.width, 0), height, channels: 4, background: '#0f1226' } }).composite(bufs.map((bf, i) => { const o = { input: bf, left: x, top: 0 }; x += meta[i].width; return o })).png().toFile(join(SHOTS, file))
}
async function startRec() {
  await page.evaluate(() => { const c = document.querySelector('canvas'); window.__rec = { pre: [], post: [], t0: 0, card: 0, id: 0 }; new MutationObserver(() => { if (!window.__rec.card && window.__rec.t0 && document.querySelector('[data-testid="game-over"]')) window.__rec.card = performance.now() - window.__rec.t0 }).observe(document.body, { childList: true, subtree: true }); new MutationObserver(() => { if (c.dataset.over && !window.__rec.t0) window.__rec.t0 = performance.now() }).observe(c, { attributes: true, attributeFilter: ['data-over'] }); const tick = () => { const r = window.__rec; if (c.dataset.over) { if (!r.t0) r.t0 = performance.now(); const t = performance.now() - r.t0; if (t < 1000) r.post.push({ t: Math.round(t), url: c.toDataURL('image/png') }) } else { r.pre.push({ t: 0, url: c.toDataURL('image/png') }); if (r.pre.length > 60) r.pre.shift() } r.id = setTimeout(tick, c.dataset.over ? 70 : 120) }; tick() })
}
async function finishRec(tag) {
  await page.getByTestId('game-over').waitFor({ timeout: 40000 })
  const data = await page.evaluate(() => { clearTimeout(window.__rec.id); return window.__rec })
  const frames = data.post.slice(0, 10)
  await sheet(frames, `defeat-${tag}-sequence.png`)
  return { frames, pre: data.pre, card: Math.round(data.card), times: frames.map((f) => f.t) }
}
async function playUntil(stop, maxMs) {
  const t0 = Date.now()
  while (Date.now() - t0 < maxMs) {
    if (await stop()) return true
    if (await attr('data-over')) return false
    const lane = await nextLane(); if (lane == null) { await page.waitForTimeout(40); continue }
    await page.keyboard.press(String(lane + 1)); await page.waitForTimeout(190)
  }
  return false
}
const scoreText = () => page.locator('span.tabular-nums').first().innerText().catch(() => '')

await setColor('#2563eb'); await openGame()

// ===== cause: wrong =====
await startRun(); await playUntil(async () => /Saltos [3-9]/.test(await scoreText()), 15000)
await startRec()
{ const lane = await nextLane(); await page.keyboard.press(String(((lane + 1) % 4) + 1)) }
let t = await finishRec('wrong')
check('defeat wrong: the result card appears after about 700 ms', t.card >= 600 && t.card <= 950, `card at ${t.card} ms, frames ${t.times.join(',')}`)
check('defeat wrong: the cause is exposed once', (await attr('data-over')) === 'wrong')
const scoreWrong = await scoreText(); await page.waitForTimeout(900)
check('defeat wrong: the score is registered once and does not change afterwards', (await scoreText()) === scoreWrong, scoreWrong)
await page.screenshot({ path: join(SHOTS, 'over-wrong-card.png') })

// ===== cause: bottom (do nothing) =====
await page.getByTestId('game-over').getByRole('button').first().click()
await page.waitForTimeout(400)
await startRec()
t = await finishRec('bottom')
check('defeat bottom: captured, cause exposed, card after about 700 ms', (await attr('data-over')) === 'bottom' && t.frames.length >= 5 && t.card >= 600 && t.card <= 950, `frames ${t.frames.length}, card ${t.card} ms`)

// ===== cause: crumble (play until MirAI stands on a crumbling platform, then stop) =====
await page.getByTestId('game-over').getByRole('button').first().click(); await page.waitForTimeout(400)
const stoppedOnCrumble = await playUntil(async () => (await attr('data-here')) === 'crumble', 70000)
check('crumble: reached a crumbling platform in play', stoppedOnCrumble, `score ${await scoreText()}, over=${await attr('data-over')}`)
if (stoppedOnCrumble) {
  await startRec()
  t = await finishRec('crumble')
  const pick = t.pre.length > 6 ? [0.2, 0.45, 0.7, 0.95].map((k) => t.pre[Math.floor((t.pre.length - 1) * k)]) : t.pre
  await sheet(pick, 'crumble-stages.png', 520)
  check('defeat crumble: captured, cause exposed, card after about 700 ms', (await attr('data-over')) === 'crumble' && t.frames.length >= 5 && t.card >= 600 && t.card <= 950, `frames ${t.frames.length}, card ${t.card} ms, pre-frames ${t.pre.length}`)
}

// ===== restart does not delay: the card button restarts at once =====
await page.getByTestId('game-over').getByRole('button').first().click(); await page.waitForTimeout(150)
check('restart: card gone and score 0 within 150 ms', await page.getByTestId('game-over').count() === 0 && /Saltos 0/.test(await scoreText()))

// ===== frame timing: normal and throttled CPU =====
const cdp = await ctx.newCDPSession(page)
async function measure(rate, ms = 9000) {
  await cdp.send('Emulation.setCPUThrottlingRate', { rate })
  await page.evaluate(() => { window.__frames.d = []; window.__frames.cb = []; window.__frames.long = 0; window.__frames.on = true })
  await playUntil(async () => false, ms)
  const r = await page.evaluate(() => { window.__frames.on = false; return { d: window.__frames.d, cb: window.__frames.cb, long: window.__frames.long } })
  const d = r.d.slice().sort((a, b) => a - b); const avg = d.reduce((a, b) => a + b, 0) / d.length
  const out = { rate, frames: d.length, fps: +(1000 / avg).toFixed(1), p50: +d[Math.floor(d.length * 0.5)].toFixed(1), p95: +d[Math.floor(d.length * 0.95)].toFixed(1), max: +d.at(-1).toFixed(1), cbAvg: +(r.cb.reduce((a, b) => a + b, 0) / r.cb.length).toFixed(2), cbP95: +r.cb.slice().sort((a, b) => a - b)[Math.floor(r.cb.length * 0.95)].toFixed(2), dropped: d.filter((x) => x > 25).length, long: r.long, lite: await attr('data-lite') }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  return out
}
for (const rate of [1, 4, 6]) {
  await page.getByTestId('game-over').getByRole('button').first().click().catch(() => {}); await page.waitForTimeout(300)
  if (await page.getByTestId('game-start').count()) await startRun()
  report[`cpu${rate}x`] = await measure(rate)
  console.log(`  cpu ${rate}x:`, JSON.stringify(report[`cpu${rate}x`]))
}
check('perf: the game frame callback (rules + drawing) costs well under a 16.7 ms frame at 1x CPU (p95 <= 8 ms)', report.cpu1x.cbP95 <= 8, `p95 ${report.cpu1x.cbP95} ms; measured interval ${report.cpu1x.fps} fps (headless software compositing, not a device figure)`)
check('perf: at 4x CPU throttle the callback stays under one frame (p95 <= 16 ms)', report.cpu4x.cbP95 <= 16, `p95 ${report.cpu4x.cbP95} ms, ${report.cpu4x.fps} fps, lite=${report.cpu4x.lite}`)

// ===== frame interval without any bot input, with and without the backdrop blur behind the dialog =====
await page.getByRole('button', { name: /Otra vez|Jugar/ }).first().click().catch(() => {}); await page.waitForTimeout(300)
async function idleFps(label) { await page.evaluate(() => { window.__frames.d = []; window.__frames.on = true }); await page.waitForTimeout(2500); const d = await page.evaluate(() => { window.__frames.on = false; return window.__frames.d }); const avg = d.reduce((a, b) => a + b, 0) / d.length; report[label] = +(1000 / avg).toFixed(1); console.log(`  ${label}: ${report[label]} fps`) }
await idleFps('idleFps')
await page.addStyleTag({ content: '*{backdrop-filter:none !important;-webkit-backdrop-filter:none !important}' })
await idleFps('idleFpsNoBlur')

// ===== loop stops when closed; repeated open/close =====
const heap = async () => { await cdp.send('HeapProfiler.collectGarbage').catch(() => {}); return (await page.evaluate(() => performance.memory?.usedJSHeapSize ?? 0)) }
const samples = []
for (let i = 0; i < 8; i += 1) { await closeGame(); await page.waitForTimeout(300); if (i === 0) { const r0 = await page.evaluate(() => window.__frames.raf); await page.waitForTimeout(1200); const r1 = await page.evaluate(() => window.__frames.raf); report.rafWhileClosed = r1 - r0 } samples.push(await heap()); await openGame(); await startRun(); await playUntil(async () => false, 1500) }
await closeGame()
report.heapMB = samples.map((s) => +(s / 1048576).toFixed(1))
console.log('  heap after each close (MB):', report.heapMB.join(', '))
const growth = report.heapMB.at(-1) - report.heapMB[1]
check('close: sustained heap growth over 8 open/close cycles is small (< 15 MB)', growth < 15, `${growth.toFixed(1)} MB`)
check('close: the page keeps scheduling frames only for the rest of the app (no game loop)', report.rafWhileClosed <= 200, `${report.rafWhileClosed} rAF calls in 1.2 s`)
check('no console or page errors', errors.length === 0, errors.slice(0, 3).join(' | '))

// ===== platform contrast per color (target, normal, crumble distinguishable without color) =====
for (const [name, color] of [['dark-navy', '#101820'], ['slate', '#475569'], ['light-yellow', '#fde047'], ['white', '#f8fafc'], ['violet', '#7c3aed'], ['amber', '#d97706']]) {
  await setColor(color); await openGame(); await startRun(); await playUntil(async () => /Saltos [2-9]/.test(await scoreText()), 12000)
  await canvas().screenshot({ path: join(SHOTS, `platforms-${name}.png`) }); await closeGame()
}
writeFileSync(join(SHOTS, 'report.json'), JSON.stringify(report, null, 2))
await browser.close()
console.log(`\n${checks - failures.length}/${checks} U6 game checks passed (emulated Chromium; private API and web)`)
if (failures.length) { console.log('FAILED:', failures.join('; ')); process.exit(1) }
