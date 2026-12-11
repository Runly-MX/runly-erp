// Browser verification of Runly Bump F03 (Último en pie) on a PRIVATE web + API pair, never the shared dev servers:
//   Private pair and its identity: node scripts/bump-lab.mjs prepare, then the two commands it prints (F06-AFI-A).
//   node scripts/verify-runly-bump-f03.mjs [--shots=<dir>] [--only=<case id substring>]
// 12 phone cases (Chromium Pixel 7 and WebKit iPhone 13, portrait and landscape, 2/4/8 participants: the mode needs at
// least one rival, so "1 participant" of the plan is the person + 1 bot) play setup -> full match -> results -> rematch
// -> close. One desktop Chromium case adds keyboard, reduced motion, sound, both qualities, Home without Bump requests
// and the Orbit/Saltos regression. Results are browser emulation with software raster on this machine, never physical
// device results. Uses the E2E user from .env (never printed). Writes screenshots and report.json to the shots dir.
import { chromium, webkit, devices } from 'playwright'
import { bumpLabPreflight, labAccounts } from './lib/bump-lab.mjs'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const SHOTS = arg('shots', '.e2e/shots/runly-bump-f03'); mkdirSync(SHOTS, { recursive: true })
const ONLY = arg('only', '')
// F06-AFI-A: identity, runtime config and /health checked before any sign-in; every browser is guarded.
const lab = await bumpLabPreflight()
const WEB = lab.identity.web
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]))
const ENGINES = { chromium, webkit }
let checks = 0; const failures = []; const report = { cases: {} }
const check = (name, ok, detail = '') => { checks += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ` (${typeof detail === 'string' ? detail : JSON.stringify(detail)})` : ''}`); if (!ok) failures.push(name) }
const BUMP_RE = /BumpGame|BumpLab|games\/bump|assets\/games\/bump|manifest-(128|256)-|\/(splash|berry|mint|grape|sunny|arena|sky)-(128|256|840|1600)-[\w-]{6,}\.webp/
const CHARS = ['splash', 'berry', 'mint', 'grape', 'sunny']

const DEVICES = [
  { id: 'chromium-portrait', engine: 'chromium', ctx: devices['Pixel 7'] },
  { id: 'chromium-landscape', engine: 'chromium', ctx: devices['Pixel 7 landscape'] },
  { id: 'webkit-portrait', engine: 'webkit', ctx: devices['iPhone 13'] },
  { id: 'webkit-landscape', engine: 'webkit', ctx: devices['iPhone 13 landscape'] },
]
const CASES = [
  { id: 'desktop-4', engine: 'chromium', ctx: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }, bots: 3, desktop: true },
  ...DEVICES.flatMap((d) => [1, 3, 7].map((bots) => ({ ...d, id: `${d.id}-${bots + 1}`, bots }))),
].filter((c) => c.id.includes(ONLY))

const home = (page) => page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 })

async function login() {
  const b = lab.wrap(await chromium.launch()); const ctx = await b.newContext({ locale: 'es-MX' }); const page = await ctx.newPage()
  await page.goto(WEB + '/')
  await page.locator('#identifier').fill(labAccounts(lab.identity, env).users[0].identifier); await page.locator('input[type="password"]').fill(labAccounts(lab.identity, env).users[0].password); await page.locator('button[type="submit"]').click()
  await home(page)
  const state = await ctx.storageState(); await b.close(); return state
}

// SegmentedControl: a row of radios when it fits, a dropdown when it does not.
async function choose(page, label, option) {
  const group = page.getByRole('radiogroup', { name: label, exact: true })
  if (await group.isVisible().catch(() => false)) await group.getByRole('radio', { name: option, exact: true }).click()
  else { await page.getByRole('button', { name: new RegExp(`^${label}:`) }).click(); await page.getByRole('menuitemradio', { name: new RegExp(`^${option}`) }).click() }
  await page.waitForTimeout(150)
}

async function openCatalog(page) {
  if (!new URL(page.url()).pathname.startsWith('/app/juegos')) {
  const box = page.getByLabel('Buscar o ir a cualquier parte de Runly')
  await box.click(); await box.fill('/jugar'); await page.waitForTimeout(500); await page.keyboard.press('Enter')
  }
  await page.getByTestId('games-catalog').waitFor({ timeout: 30000 })
}

async function run(c, state, browsers, n) {
  const id = c.id; const out = (report.cases[id] = {})
  browsers[c.engine] ??= lab.wrap(await ENGINES[c.engine].launch(c.engine === 'chromium' ? { args: ['--enable-precise-memory-info'] } : {}))
  const ctx = await browsers[c.engine].newContext({ ...c.ctx, locale: 'es-MX', storageState: state, ...(c.engine === 'webkit' ? { serviceWorkers: 'block' } : {}) })
  const page = await ctx.newPage()
  const errors = []; const requests = []
  page.on('pageerror', (e) => { if (!/LockManager lock/.test(e.message)) errors.push(e.message.slice(0, 200)) })
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource|ERR_ABORTED|WebSocket|realtime|interactive-widget|LockManager lock/i.test(m.text())) errors.push(m.text().slice(0, 200)) })
  page.on('request', (r) => requests.push(r.url()))
  await page.addInitScript(() => {
    localStorage.setItem('runly.games.labs', '1')
    window.__frames = { raf: 0 }
    const raf = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (cb) => { window.__frames.raf += 1; return raf(cb) }
  })
  await page.goto(WEB + '/'); await home(page); await page.waitForTimeout(2500)
  const early = requests.filter((u) => BUMP_RE.test(u))
  check(`${id}: Runly start requests no Bump file`, early.length === 0, early.slice(0, 3).join(' '))
  await openCatalog(page)
  await page.getByTestId('game-bump').click()
  await page.getByTestId('bump-menu').waitFor({ timeout: 30000 })
  await page.getByTestId('bump-menu-solo').click()
  await page.getByTestId('bump-setup').waitFor({ timeout: 30000 })
  const canvas = page.getByTestId('bump-canvas')
  const ds = (k) => canvas.evaluate((el, key) => el.dataset[key], k)
  const waitD = (k, v, timeout = 30000) => page.waitForFunction(([key, val]) => { const d = document.querySelector('[data-testid="bump-canvas"]')?.dataset; return Array.isArray(val) ? val.includes(d?.[key]) : d?.[key] === val }, [k, v], { timeout, polling: 100 }).then(() => true, () => false)
  const shot = (name) => page.screenshot({ path: join(SHOTS, `${id}-${name}.png`) })
  const vp = page.viewportSize()

  // Setup: character, rivals, difficulty, rounds.
  const character = CHARS[n % 5]
  await page.getByTestId(`bump-char-${character}`).click()
  await choose(page, 'Bots rivales', String(c.bots))
  await choose(page, 'Dificultad', 'Difícil')
  await choose(page, 'Rondas para ganar', '1')
  await page.waitForTimeout(400)
  await shot('setup')
  const small = async () => page.evaluate(() => [...document.querySelectorAll('.bump-root button, .bump-root [role="slider"], .bump-root [role="switch"], .bump-root [role="radio"]')]
    .filter((e) => e.offsetParent && !e.closest('[aria-hidden="true"], [inert]')).map((e) => { const r = e.getBoundingClientRect(); return { n: e.getAttribute('aria-label') || e.textContent.trim().slice(0, 20) || e.id, w: Math.round(r.width), h: Math.round(r.height) } }).filter((e) => e.w < 44 || e.h < 44 || !e.n))
  check(`${id}: setup controls >= 44x44 and named`, (await small()).length === 0, (await small()).slice(0, 4))
  const setupScroll = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  check(`${id}: setup has no horizontal overflow`, setupScroll)

  // Match.
  requests.length = 0
  await page.getByTestId('bump-play').click()
  check(`${id}: art ready`, await waitD('ready', '1', 60000))
  check(`${id}: countdown first`, await waitD('phase', 'countdown', 5000))
  await page.waitForTimeout(700); await shot('countdown')
  check(`${id}: ${c.bots + 1} participants`, (await ds('players')) === String(c.bots + 1))
  check(`${id}: playing after the countdown`, await waitD('phase', 'playing', 8000))
  // Touch or keyboard input reaches the person's Bumpy (only while still standing).
  const p0 = async () => { const [x, y, s] = (await ds('p0')).split(','); return { x: +x, y: +y, s } }
  if ((await ds('phase')) === 'playing' && !/falling|out/.test((await p0()).s)) {
    if (c.ctx.hasTouch) {
      await page.getByTestId('bump-bump').tap()
      check(`${id}: Bump button`, await page.waitForFunction(() => /charge|dash|stunned/.test(document.querySelector('[data-testid="bump-canvas"]').dataset.p0), null, { timeout: 1500, polling: 'raf' }).then(() => true, () => false) || (await ds('phase')) !== 'playing')
    } else {
      await page.locator('.bump-stage').focus()
      const a = await p0(); await page.keyboard.down('KeyD'); await page.waitForTimeout(400); await page.keyboard.up('KeyD'); const b = await p0()
      check(`${id}: keyboard moves the Bumpy`, Math.hypot(b.x - a.x, b.y - a.y) > 0.3 || /stunned|falling|out/.test(b.s), { dx: +(b.x - a.x).toFixed(2) })
      await page.waitForTimeout(300); await page.keyboard.press('Space')
      check(`${id}: Space starts a Bump`, await page.waitForFunction(() => /charge|dash|stunned|falling|out/.test(document.querySelector('[data-testid="bump-canvas"]').dataset.p0), null, { timeout: 1500, polling: 'raf' }).then(() => true, () => false))
    }
  }

  const quality = await ds('quality'); out.quality = quality
  check(`${id}: quality ${c.desktop ? 'standard' : 'light'} on this viewport`, quality === (c.desktop ? 'standard' : 'light'), quality)
  // HUD inside the viewport.
  const hudBox = await page.evaluate(() => ['bump-status', 'bump-score'].map((t) => { const r = document.querySelector(`[data-testid="${t}"]`)?.getBoundingClientRect(); return r && { t, l: r.left, r: r.right, top: r.top, b: r.bottom } }))
  check(`${id}: HUD in the viewport`, hudBox.every((r) => r && r.l >= 0 && r.r <= vp.width + 1 && r.top >= 0 && r.b <= vp.height + 1), hudBox)
  check(`${id}: match controls >= 44x44 and named`, (await small()).length === 0, (await small()).slice(0, 4))
  await page.waitForTimeout(600); await shot('playing')

  // Sim/real ratio and frame timing during play (informative; emulation).
  const t0 = Number(await ds('tick')); const w0 = Date.now(); await page.waitForTimeout(2500)
  out.simRatio = +((Number(await ds('tick')) - t0) / (((Date.now() - w0) / 1000) * 60)).toFixed(3)
  out.perf = await page.evaluate(() => new Promise((res) => { const t = []; const s = performance.now(); const f = (x) => { t.push(x); if (x - s < 2000) window.requestAnimationFrame(f); else { const d = t.slice(1).map((v, i) => v - t[i]).sort((a, b) => a - b); res({ fps: +(d.length / ((t.at(-1) - t[0]) / 1000)).toFixed(1), p95ms: +d[Math.floor(d.length * 0.95)].toFixed(1), heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null }) } }; window.requestAnimationFrame(f) }))
  check(`${id}: sim follows real time while playing (unless the round ended)`, Math.abs(out.simRatio - 1) < 0.1 || (await ds('phase')) !== 'playing', out.simRatio)
  check(`${id}: performance measured (emulated, informative)`, true, out.perf)

  // Pause on focus loss: input cleared, sim frozen, focus on "Seguir"; resume returns focus to the stage.
  if ((await ds('phase')) === 'playing') {
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    check(`${id}: window blur pauses`, await waitD('paused', '1', 2000))
    const tk = await ds('tick'); await page.waitForTimeout(500)
    check(`${id}: pause freezes the match`, (await ds('tick')) === tk)
    check(`${id}: focus on Seguir while paused`, await page.evaluate(() => document.activeElement?.dataset?.testid === 'bump-resume'))
    await shot('paused')
    await page.getByTestId('bump-resume').click()
    check(`${id}: resume`, await waitD('paused', '0', 2000))
    check(`${id}: focus back on the stage`, await page.evaluate(() => document.activeElement?.classList.contains('bump-stage')))
  }

  // Round end and match end (Hard bots, first to 1: at most 3 rounds of at most 120 s).
  if (await waitD('phase', 'roundEnd', 200000)) { await page.waitForTimeout(500); await shot('round-end'); check(`${id}: round banner (or the match already moved on)`, await page.getByTestId('bump-round-banner').isVisible() || (await ds('phase')) === 'matchEnd') }
  check(`${id}: the match ends`, await waitD('phase', 'matchEnd', 420000))
  await page.getByTestId('bump-results').waitFor({ timeout: 5000 }); await page.waitForTimeout(900)
  await shot('results')
  const btns = await page.evaluate(() => ['bump-rematch', 'bump-to-setup'].map((t) => { const r = document.querySelector(`[data-testid="${t}"]`).getBoundingClientRect(); return { t, top: Math.round(r.top), b: Math.round(r.bottom), h: innerHeight } }))
  check(`${id}: results buttons inside the viewport`, btns.every((r) => r.top >= 0 && r.b <= r.h), btns)
  // Buttons arm 0.9 s after the results appear (so a held key cannot press them), then Revancha takes focus.
  check(`${id}: results focus Revancha`, await page.waitForFunction(() => document.activeElement?.dataset?.testid === 'bump-rematch', null, { timeout: 4000 }).then(() => true, () => false))
  const rows = await page.getByRole('list', { name: 'Clasificación final' }).getByRole('listitem').count()
  check(`${id}: standings list every participant`, rows === c.bots + 1, rows)

  // Rematch: same settings, new match, still one loop.
  await page.getByTestId('bump-rematch').click()
  check(`${id}: rematch restarts at round 1`, await waitD('round', '1', 5000) && await waitD('phase', ['countdown', 'playing'], 5000))
  check(`${id}: one game loop after rematch`, (await page.evaluate(() => window.__bumpLoops)) === 1, await page.evaluate(() => window.__bumpLoops))

  if (c.desktop) await desktopExtras(page, ctx, id, out, ds, waitD, shot, requests)

  // Close: no loop left, canvas released.
  await page.getByTestId('bump-close').click(); await page.waitForTimeout(800)
  const r0 = await page.evaluate(() => window.__frames.raf); await page.waitForTimeout(1000); const r1 = await page.evaluate(() => window.__frames.raf)
  out.rafAfterClosePerSec = r1 - r0
  check(`${id}: close removes the game, its loop and listeners`, (await page.getByTestId('bump-canvas').count()) === 0 && r1 - r0 < 5 && (await page.evaluate(() => window.__bumpLoops)) === 0, { perSecAfter: r1 - r0 })
  check(`${id}: zero page/console errors`, errors.length === 0, errors.slice(0, 3))
  if (c.desktop) {
    await openCatalog(page)
    check('catalog shows Bump wins record', await page.getByTestId('best-bump').isVisible())
    await page.getByTestId('game-orbit').click()
    check('regression: Orbit opens', await page.getByRole('img', { name: 'Partida de MirAI Orbit' }).waitFor({ timeout: 30000 }).then(() => true, () => false))
    await page.getByRole('button', { name: 'Cerrar MirAI Orbit' }).click(); await page.waitForTimeout(800)
    await openCatalog(page)
    await page.getByTestId('game-saltos').click(); await page.waitForTimeout(2500)
    check('regression: Saltos opens', (await page.locator('[role="dialog"]').count()) > 0)
  }
  await ctx.close()
}

async function desktopExtras(page, ctx, id, out, ds, waitD, shot) {
  // Sound switch: the shared preference toggles and the label follows.
  const sound = page.getByTestId('bump-sound')
  const before = await sound.getAttribute('aria-label'); await sound.click(); await page.waitForTimeout(200)
  check(`${id}: sound toggle`, (await sound.getAttribute('aria-label')) !== before, { before, after: await sound.getAttribute('aria-label') })
  await sound.click()
  // Light quality on desktop: performance of both qualities.
  // F05: quality, reduced motion and the lab live in Ajustes (pause -> Menú principal -> Ajustes).
  const toSettings = async () => {
    await page.keyboard.press('p').catch(() => {}); await waitD('paused', '1', 2000)
    await page.getByRole('button', { name: 'Menú principal' }).click()
    await page.getByTestId('bump-menu-settings').click(); await page.getByTestId('bump-settings').waitFor()
  }
  const settingsToPlay = async () => {
    await page.getByTestId('bump-back').click(); await page.getByTestId('bump-menu-solo').click()
    await page.getByTestId('bump-setup').waitFor(); await page.getByTestId('bump-play').click()
  }
  await toSettings()
  await choose(page, 'Calidad gráfica', 'Ligera')
  await settingsToPlay()
  await waitD('ready', '1', 30000); await waitD('phase', 'playing', 8000)
  out.qualityLight = await ds('quality')
  out.perfLight = await page.evaluate(() => new Promise((res) => { const t = []; const s = performance.now(); const f = (x) => { t.push(x); if (x - s < 2000) window.requestAnimationFrame(f); else { const d = t.slice(1).map((v, i) => v - t[i]).sort((a, b) => a - b); res({ fps: +(d.length / ((t.at(-1) - t[0]) / 1000)).toFixed(1), p95ms: +d[Math.floor(d.length * 0.95)].toFixed(1) }) } }; window.requestAnimationFrame(f) }))
  check(`${id}: light quality on desktop (informative)`, out.qualityLight === 'light', out.perfLight)
  // Reduced motion: the switch follows the media query by default.
  await toSettings()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await choose(page, 'Calidad gráfica', 'Automática')
  check(`${id}: reduced motion switch available`, await page.getByRole('switch', { name: 'Movimiento reducido' }).isVisible())
  await page.getByRole('switch', { name: 'Movimiento reducido' }).click()
  await settingsToPlay(); await waitD('phase', 'countdown', 30000); await page.waitForTimeout(500)
  await shot('reduced-countdown')
  check(`${id}: reduced motion: countdown without the pop animation`, await page.evaluate(() => !document.querySelector('.bump-count.bump-pop')))
  // Lab reachable from settings.
  await toSettings()
  await page.getByTestId('bump-open-lab').click()
  check(`${id}: lab reachable from settings`, await page.getByTestId('bump-panel-toggle').waitFor({ timeout: 20000 }).then(() => true, () => false))
  await page.getByRole('button', { name: 'Volver a los juegos' }).click(); await page.getByTestId('bump-settings').waitFor()
  await settingsToPlay(); await waitD('ready', '1', 30000)
}

const state = await login()
const browsers = {}
let n = 0
for (const c of CASES) { try { await run(c, state, browsers, n++) } catch (e) { check(`${c.id}: run completed`, false, `${String(e.message).replace(/\s+/g, ' ').slice(0, 600)} @line ${(e.stack.match(/verify-runly-bump-f03\.mjs:(\d+)/) ?? [])[1]}`) } }
for (const b of Object.values(browsers)) await b.close()
report.checks = checks; report.failures = failures
writeFileSync(join(SHOTS, 'report.json'), JSON.stringify(report, null, 1))
console.log(`\n${checks - failures.length}/${checks} checks passed`)
if (lab.violations.length) { console.log(`FAIL lab guard: requests outside the lab were blocked ${JSON.stringify(lab.violations.slice(0, 5))}`); failures.push('lab guard') }
process.exit(failures.length ? 1 : 0)
