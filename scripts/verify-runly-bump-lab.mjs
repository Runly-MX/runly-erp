// Browser verification of the Runly Bump lab (F02) on a PRIVATE web + API pair, never the shared dev servers:
//   Private pair and its identity: node scripts/bump-lab.mjs prepare, then the two commands it prints (F06-AFI-A).
//   node scripts/verify-runly-bump-lab.mjs [--shots=<dir>] [--only=<profile id substring>]
// Chromium, Firefox and WebKit from Playwright, desktop and phone emulation (portrait and landscape). Results are browser
// emulation with software raster on this machine, never physical-device results. Uses the E2E user from .env (never
// printed). Writes screenshots and report.json to the shots dir.
import { chromium, firefox, webkit, devices } from 'playwright'
import { bumpLabPreflight, labAccounts } from './lib/bump-lab.mjs'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const SHOTS = arg('shots', '.e2e/shots/runly-bump'); mkdirSync(SHOTS, { recursive: true })
const ONLY = arg('only', '')
// F06-AFI-A: identity, runtime config and /health checked before any sign-in; every browser is guarded.
const lab = await bumpLabPreflight()
const WEB = lab.identity.web
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]))
const ENGINES = { chromium, firefox, webkit }
let checks = 0; const failures = []; const report = { profiles: {} }
const check = (name, ok, detail = '') => { checks += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ` (${typeof detail === 'string' ? detail : JSON.stringify(detail)})` : ''}`); if (!ok) failures.push(name) }
const BUMP_ART = /\/(splash|berry|mint|grape|sunny|arena|sky)-(128|256|840|1600)-[\w-]{6,}\.webp/
const BUMP_RE = /BumpLab|games\/bump|assets\/games\/bump|manifest-(128|256)-/

const PROFILES = [
  { id: 'chromium-desktop', engine: 'chromium', ctx: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }, quality: 'standard' },
  { id: 'firefox-desktop', engine: 'firefox', ctx: { viewport: { width: 1280, height: 800 } }, quality: 'standard' },
  { id: 'webkit-desktop', engine: 'webkit', ctx: { viewport: { width: 1280, height: 800 } }, quality: 'standard' },
  { id: 'chromium-phone-portrait', engine: 'chromium', ctx: devices['Pixel 7'], quality: 'light' },
  { id: 'chromium-phone-landscape', engine: 'chromium', ctx: devices['Pixel 7 landscape'], quality: 'light' },
  { id: 'webkit-phone-portrait', engine: 'webkit', ctx: devices['iPhone 13'], quality: 'light' },
  { id: 'webkit-phone-landscape', engine: 'webkit', ctx: devices['iPhone 13 landscape'], quality: 'light' },
].filter((p) => p.id.includes(ONLY))

const home = (page) => page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 })

// One login, reused by every context (localStorage + cookies).
async function login() {
  const b = lab.wrap(await chromium.launch()); const ctx = await b.newContext({ locale: 'es-MX' }); const page = await ctx.newPage()
  await page.goto(WEB + '/')
  await page.locator('#identifier').fill(labAccounts(lab.identity, env).users[0].identifier); await page.locator('input[type="password"]').fill(labAccounts(lab.identity, env).users[0].password); await page.locator('button[type="submit"]').click()
  await home(page)
  const state = await ctx.storageState(); await b.close(); return state
}

async function run(prof, state, browsers) {
  const id = prof.id; const out = (report.profiles[id] = {})
  browsers[prof.engine] ??= lab.wrap(await ENGINES[prof.engine].launch(prof.engine === 'chromium' ? { args: ['--enable-precise-memory-info'] } : {}))
  const ctx = await browsers[prof.engine].newContext({ ...prof.ctx, locale: 'es-MX', storageState: state, ...(prof.engine === 'webkit' ? { serviceWorkers: 'block' } : {}) })
  const page = await ctx.newPage()
  const errors = []; const requests = []
  page.on('pageerror', (e) => { if (!/LockManager lock/.test(e.message)) errors.push(e.message.slice(0, 200)) })
  // Ignored: network noise, WebKit's unknown viewport key, and the app's Supabase auth lock warning in Firefox (app-wide,
  // not Bump; reported in docs/games/RUNLY_BUMP_F02.md).
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource|ERR_ABORTED|WebSocket|realtime|interactive-widget|LockManager lock/i.test(m.text())) errors.push(m.text().slice(0, 200)) })
  page.on('request', (r) => requests.push(r.url()))
  await page.addInitScript(() => {
    localStorage.setItem('runly.games.labs', '1')
    window.__frames = { raf: 0 }
    const raf = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (cb) => { window.__frames.raf += 1; return raf(cb) }
  })
  await page.goto(WEB + '/'); await home(page); await page.waitForTimeout(3000)
  if (id === 'chromium-desktop') {
    const early = requests.filter((u) => BUMP_RE.test(u) || BUMP_ART.test(u))
    check(`${id}: Home requests no Bump file`, early.length === 0, early.slice(0, 3).join(' '))
  }
  const box = () => page.getByLabel('Buscar o ir a cualquier parte de Runly')
  await box().click(); await box().fill('/jugar'); await page.waitForTimeout(500); await page.keyboard.press('Enter')
  await page.getByTestId('games-catalog').waitFor({ timeout: 30000 })
  await page.getByTestId('game-bump').click()
  // F05: the lab is a developer option of the game's settings; the menu's light portraits load before it.
  await page.getByTestId('bump-menu').waitFor({ timeout: 30000 }); await page.waitForTimeout(1500)
  await page.getByTestId('bump-menu-settings').click(); await page.getByTestId('bump-settings').waitFor()
  requests.length = 0
  await page.getByTestId('bump-open-lab').click()
  const canvas = page.getByTestId('bump-canvas')
  await canvas.waitFor({ timeout: 30000 })
  await page.waitForFunction(() => document.querySelector('[data-testid="bump-canvas"]')?.dataset.ready === '1', null, { timeout: 60000 })
  await page.waitForTimeout(1200)
  const ds = (k) => canvas.evaluate((c, key) => c.dataset[key], k)
  // The canvas data refreshes once per rendered frame: poll for a state instead of reading after a fixed delay.
  const seen = (states) => page.waitForFunction((st) => st.includes(document.querySelector('[data-testid="bump-canvas"]').dataset.p0.split(',')[2]), states, { timeout: 1500, polling: 'raf' }).then(() => true, () => false)
  const p0 = async () => { const [x, y, state] = (await ds('p0')).split(','); return { x: +x, y: +y, state } }
  const shot = (name) => page.screenshot({ path: join(SHOTS, `${id}-${name}.png`) })
  await shot('open')

  const art = [...new Set(requests.filter((u) => BUMP_ART.test(u)).map((u) => u.match(BUMP_ART)[0].slice(1).replace(/-[\w-]{8}\.webp$/, '')))]
  const want = prof.quality === 'standard' ? '256' : '128'
  out.art = art
  // Light: the setup screen already fetched the five 128 atlases (its portraits), so only arena + sky are new requests.
  const expected = prof.quality === 'standard' ? 7 : 2
  check(`${id}: loads ${prof.quality} art only (5 characters + arena + sky)`, art.length === expected && art.filter((a) => /^(splash|berry|mint|grape|sunny|arena)-/.test(a)).every((a) => a.endsWith(want)), art.join(' '))
  check(`${id}: quality data`, (await ds('quality')) === prof.quality, await ds('quality'))

  // Viewport fit and no page scroll (L3).
  const fit = await page.evaluate(() => { const r = document.querySelector('[data-testid="bump-canvas"]').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, w: innerWidth, h: innerHeight, sw: document.documentElement.scrollWidth } })
  check(`${id}: stage inside the viewport, no horizontal overflow`, fit.top >= 0 && fit.bottom <= fit.h + 1 && fit.right <= fit.w + 1 && fit.sw <= fit.w, fit)

  // Controls >= 44 CSS px (L2), every one named.
  const small = await page.evaluate(() => [...document.querySelectorAll('.bump-root button, .bump-root [role="slider"], .bump-root [role="switch"], .bump-root [role="combobox"]')]
    .filter((e) => e.offsetParent).map((e) => { const r = e.getBoundingClientRect(); return { n: e.getAttribute('aria-label') || e.textContent.trim().slice(0, 20) || e.id, w: Math.round(r.width), h: Math.round(r.height) } }).filter((e) => e.w < 44 || e.h < 44 || !e.n))
  check(`${id}: every visible control >= 44x44 and named`, small.length === 0, small.slice(0, 4))

  // Fixed step: sim time follows real time (L1), measured over 3 s.
  const ratioOver = async (ms) => { const t0 = Number(await ds('tick')); const w0 = Date.now(); await page.waitForTimeout(ms); return (Number(await ds('tick')) - t0) / (((Date.now() - w0) / 1000) * 60) }
  out.simRatioFree = +(await ratioOver(3000)).toFixed(3)
  check(`${id}: sim/real ratio ~1 at the display rate`, Math.abs(out.simRatioFree - 1) < 0.08, out.simRatioFree)
  out.perf = await page.evaluate(() => new Promise((res) => { const t = []; const s = performance.now(); const f = (n) => { t.push(n); if (n - s < 2500) window.requestAnimationFrame(f); else { const d = t.slice(1).map((v, i) => v - t[i]).sort((a, b) => a - b); res({ fps: +(d.length / ((t.at(-1) - t[0]) / 1000)).toFixed(1), p95ms: +d[Math.floor(d.length * 0.95)].toFixed(1), heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null }) } }; window.requestAnimationFrame(f) }))
  out.decodedMB = +(Number(await ds('decoded')) / 1048576).toFixed(1)
  out.p95Lab = await ds('p95'); out.tier = await ds('tier'); out.loopCostP95ms = Number(await ds('costP95'))
  check(`${id}: performance measured (informative)`, true, { ...out.perf, loopCostP95ms: out.loopCostP95ms, decodedMB: out.decodedMB, tier: out.tier })

  // Keyboard: move, Bump, Brace.
  await page.locator('.bump-stage').focus()
  let a = await p0(); await page.keyboard.down('KeyD'); await page.waitForTimeout(450); await page.keyboard.up('KeyD'); let b = await p0()
  check(`${id}: keyboard moves the Bumpy`, b.x > a.x + 0.3, { dx: +(b.x - a.x).toFixed(2) })
  await page.waitForTimeout(1000); await page.keyboard.press('Space')
  check(`${id}: Space starts a Bump`, await seen(['charge', 'dash']))
  await page.waitForTimeout(1400); await page.keyboard.press('KeyE')
  check(`${id}: E braces`, await seen(['brace']))
  // Blur clears input and pauses.
  await page.keyboard.down('KeyA'); await page.evaluate(() => window.dispatchEvent(new Event('blur'))); await page.keyboard.up('KeyA'); await page.waitForTimeout(150)
  check(`${id}: window blur pauses`, await page.waitForFunction(() => document.querySelector('[data-testid="bump-canvas"]').dataset.phase === 'pause', null, { timeout: 1500 }).then(() => true, () => false))
  const t1 = await ds('tick'); await page.waitForTimeout(400)
  check(`${id}: pause freezes the sim`, (await ds('tick')) === t1)
  // App toasts (Sonner) sit above every dialog; record them, resume with the keyboard path.
  out.toasts = await page.locator('[data-sonner-toast]').allTextContents()
  await page.locator('.bump-stage').focus(); await page.keyboard.press('p'); await page.waitForTimeout(300)
  check(`${id}: P resumes`, await page.waitForFunction(() => document.querySelector('[data-testid="bump-canvas"]').dataset.phase === 'play', null, { timeout: 1500 }).then(() => true, () => false))

  // Touch controls on phones: joystick drag and the Bump button, from a fresh match.
  if (prof.ctx.hasTouch) {
    await page.getByTestId('bump-panel-toggle').click(); await page.getByTestId('bump-reset').click(); await page.getByTestId('bump-panel-toggle').click()
    await page.waitForTimeout(600)
    await page.waitForTimeout(1000); await page.getByTestId('bump-bump').tap()
    check(`${id}: Bump button`, await seen(['charge', 'dash']))
    await page.waitForTimeout(600)
    const stick = page.getByTestId('bump-stick'); const box = await stick.boundingBox()
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2
    a = await p0()
    if (prof.engine === 'chromium') {
      const cdp = await ctx.newCDPSession(page)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy }] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx, y: cy - 60 }] })
      await page.waitForTimeout(350)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    } else { await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx, cy - 60, { steps: 4 }); await page.waitForTimeout(350); await page.mouse.up() }
    b = await p0()
    check(`${id}: joystick moves up the arena`, b.y < a.y - 0.25, { dy: +(b.y - a.y).toFixed(2) })
    await page.waitForTimeout(400); const c = await p0(); await page.waitForTimeout(500)
    check(`${id}: releasing the joystick stops input`, Math.abs((await p0()).y - c.y) < 0.15)
    if (prof.engine === 'chromium') {
      const scrollY0 = await page.evaluate(() => window.scrollY)
      const cdp = await ctx.newCDPSession(page)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: fit.w / 2, y: fit.h * 0.3 }] })
      for (let k = 1; k <= 6; k++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: fit.w / 2, y: fit.h * 0.3 + k * 50 }] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(300)
      check(`${id}: a swipe on the arena does not scroll the page or close the game`, (await page.evaluate(() => window.scrollY)) === scrollY0 && (await canvas.count()) === 1)
    }
    await shot('touch')
  }

  // Panel: 8 identical Bumpies, inspector, collapse to ring 1 and sudden death (P9 / L4 / L5).
  if (!(await page.getByTestId('bump-panel').isVisible().catch(() => false))) await page.getByTestId('bump-panel-toggle').click()
  const choose = async (label, option) => { await page.getByLabel(label, { exact: true }).click(); await page.getByRole('option', { name: option, exact: true }).click(); await page.waitForTimeout(250) }
  await choose('Participantes', 'Tú + 7 de prueba'); await choose('Rivales', 'Igual al tuyo')
  await page.waitForFunction(() => document.querySelector('[data-testid="bump-canvas"]').dataset.players === '8')
  await page.getByRole('switch', { name: 'Colisiones' }).click(); await page.getByRole('switch', { name: 'Pivotes' }).click()
  await page.waitForTimeout(600)
  if (!prof.ctx.isMobile) await shot('eight-same-inspector')
  check(`${id}: 8 participants with the same character`, (await ds('players')) === '8')
  await page.getByTestId('bump-collapse').click(); await page.waitForTimeout(1900)
  await page.getByTestId('bump-collapse').click(); await page.waitForTimeout(400)
  check(`${id}: crystal retiring during the last collapse`, (await ds('crystal')) === 'retiring', await ds('crystal'))
  await page.waitForTimeout(1700)
  const end = { tiles: await ds('tiles'), sudden: await ds('sudden'), crystal: await ds('crystal') }
  check(`${id}: collapse stops at 7 tiles, crystal gone, sudden death`, end.tiles === '7' && end.sudden === '1' && end.crystal === 'gone', end)
  if (prof.ctx.isMobile) await page.getByTestId('bump-panel-toggle').click()
  await page.waitForTimeout(500); await shot('sudden-death')
  out.simRatio20 = null
  if (!prof.ctx.isMobile) {
    await choose('Limitar fotogramas', '20 fps'); await page.waitForTimeout(800)
    out.simRatio20 = +(await ratioOver(3000)).toFixed(3)
    check(`${id}: sim/real ratio ~1 with the display capped at 20 fps (L1)`, Math.abs(out.simRatio20 - 1) < 0.08, out.simRatio20)
    await choose('Limitar fotogramas', 'Sin límite')
  }

  // Close: no loop left, canvas released.
  const rafBefore = await page.evaluate(() => window.__frames.raf)
  await page.getByTestId('bump-close').click(); await page.waitForTimeout(800)
  const r0 = await page.evaluate(() => window.__frames.raf); await page.waitForTimeout(1000); const r1 = await page.evaluate(() => window.__frames.raf)
  out.rafAfterClosePerSec = r1 - r0
  check(`${id}: close removes the game and its loop`, (await page.getByTestId('bump-canvas').count()) === 0 && r1 - r0 < 5, { rafBefore, perSecAfter: r1 - r0 })
  check(`${id}: zero page/console errors`, errors.length === 0, errors.slice(0, 3))
  if (id === 'chromium-desktop') {
    // Orbit and Saltos still open from the same catalog.
    if (!new URL(page.url()).pathname.startsWith('/app/juegos')) { await box().click(); await box().fill('/jugar'); await page.waitForTimeout(500); await page.keyboard.press('Enter') } await page.getByTestId('games-catalog').waitFor()
    await page.getByTestId('game-orbit').click()
    check('regression: Orbit opens', await page.getByRole('img', { name: 'Partida de MirAI Orbit' }).waitFor({ timeout: 30000 }).then(() => true, () => false))
    await page.getByRole('button', { name: 'Cerrar MirAI Orbit' }).click(); await page.waitForTimeout(800)
    if (!new URL(page.url()).pathname.startsWith('/app/juegos')) { await box().click(); await box().fill('/jugar'); await page.waitForTimeout(500); await page.keyboard.press('Enter') } await page.getByTestId('games-catalog').waitFor()
    await page.getByTestId('game-saltos').click(); await page.waitForTimeout(2500)
    check('regression: Saltos opens', (await page.locator('[role="dialog"]').count()) > 0)
  }
  await ctx.close()
}

const state = await login()
const browsers = {}
for (const prof of PROFILES) { try { await run(prof, state, browsers) } catch (e) { check(`${prof.id}: run completed`, false, `${String(e.message).replace(/\s+/g, ' ').slice(0, 700)} @line ${(e.stack.match(/verify-runly-bump-lab\.mjs:(\d+)/) ?? [])[1]}`) } }
for (const b of Object.values(browsers)) await b.close()
report.checks = checks; report.failures = failures
writeFileSync(join(SHOTS, 'report.json'), JSON.stringify(report, null, 1))
console.log(`\n${checks - failures.length}/${checks} checks passed`)
if (lab.violations.length) { console.log(`FAIL lab guard: requests outside the lab were blocked ${JSON.stringify(lab.violations.slice(0, 5))}`); failures.push('lab guard') }
process.exit(failures.length ? 1 : 0)
