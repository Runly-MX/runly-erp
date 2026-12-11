// F06-AVI browser verification of Runly Bump's premium audiovisual layer on the PRIVATE web + API pair (never the shared
// dev servers). Browser emulation with software raster on this machine and muted headless audio: never a physical-device
// result and never a listening test.
//   Private pair and its identity: node scripts/bump-lab.mjs prepare, then the two commands it prints (F06-AFI-A).
//   node scripts/verify-runly-bump-f06avi.mjs [--shots=<dir>] [--only=<case id substring>]
// Per case: no Bump request at Runly start; catalog cover (tier, aspect, Labs tag); menu backdrop (orientation, tier,
// parallax layer, none with reduced motion) and a setup screen; a solo match with sound on (one audio format fetched, 14
// cues decoded, voices and limiter peak within policy), fx strips and markers fetched with the match, the celebration
// only after the first round end; the effects never stop the loop. Extra cases: every premium file blocked (fallbacks),
// quality switch, close and reopen. Uses the E2E user from .env (never printed). Writes PNGs and report.json.
import { chromium, firefox, webkit, devices } from 'playwright'
import { bumpLabPreflight, labAccounts } from './lib/bump-lab.mjs'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const SHOTS = arg('shots', '.e2e/shots/runly-bump-f06avi/verify'); mkdirSync(SHOTS, { recursive: true })
const ONLY = arg('only', '')
// F06-AFI-A: identity, runtime config and /health checked before any sign-in; every browser is guarded.
const lab = await bumpLabPreflight()
const WEB = lab.identity.web
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]))
const ENGINES = { chromium, firefox, webkit }
let checks = 0; const failures = []; const report = { cases: {} }
const check = (name, ok, detail = '') => { checks += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ` (${typeof detail === 'string' ? detail : JSON.stringify(detail)})` : ''}`); if (!ok) failures.push(name) }
const BUMP_RE = /BumpGame|games\/bump|assets\/games\/bump|manifest-(128|256)-|\/(splash|berry|mint|grape|sunny|arena|sky)-(128|256|840|1600)-[\w-]{6,}\.webp/
const PREMIUM_RE = /\/assets\/(catalog-cover|menu-backdrop|markers|jelly-texture|contact-shadow|impact-burst|brace-shimmer|celebration-(high|low))-|\/assets\/(tick|go|bump|hit|hitFar|blocked|fall|fallMe|warning|sudden|win|roundEnd|matchWin|matchEnd)-[\w-]{6,}\.(ogg|m4a)$/
const SFX_RE = /\/assets\/(tick|go|bump|hit|hitFar|blocked|fall|fallMe|warning|sudden|win|roundEnd|matchWin|matchEnd)-[\w-]{6,}\.(ogg|m4a)$/

const CASES = [
  { id: 'chromium-desktop-light', engine: 'chromium', ctx: { viewport: { width: 1280, height: 800 } }, bots: 7, theme: 'light' },
  { id: 'chromium-desktop-dark', engine: 'chromium', ctx: { viewport: { width: 1280, height: 800 } }, bots: 3, theme: 'dark' },
  { id: 'chromium-portrait', engine: 'chromium', ctx: devices['Pixel 7'], bots: 7 },
  { id: 'chromium-landscape', engine: 'chromium', ctx: devices['Pixel 7 landscape'], bots: 1 },
  { id: 'webkit-portrait', engine: 'webkit', ctx: devices['iPhone 13'], bots: 7 },
  { id: 'webkit-landscape', engine: 'webkit', ctx: devices['iPhone 13 landscape'], bots: 3 },
  { id: 'firefox-desktop', engine: 'firefox', ctx: { viewport: { width: 1280, height: 800 } }, bots: 3 },
  { id: 'firefox-m4a', engine: 'firefox', ctx: { viewport: { width: 1280, height: 800 } }, bots: 3, noOgg: true },
  { id: 'chromium-reduced', engine: 'chromium', ctx: devices['Pixel 7'], bots: 3, reduced: true },
  { id: 'chromium-blocked', engine: 'chromium', ctx: { viewport: { width: 1280, height: 800 } }, bots: 7, block: true },
  { id: 'chromium-light-quality', engine: 'chromium', ctx: { viewport: { width: 1280, height: 800 } }, bots: 3, quality: 'Ligera' },
].filter((c) => c.id.includes(ONLY))

const home = (page) => page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 })
async function choose(page, label, option) {
  const group = page.getByRole('radiogroup', { name: label, exact: true })
  if (await group.isVisible().catch(() => false)) await group.getByRole('radio', { name: option, exact: true }).click()
  else { await page.getByRole('button', { name: new RegExp(`^${label}:`) }).click(); await page.getByRole('menuitemradio', { name: new RegExp(`^${option}`) }).click() }
  await page.waitForTimeout(150)
}
async function openCatalog(page) {
  const box = page.getByLabel('Buscar o ir a cualquier parte de Runly')
  await box.click(); await box.fill('/jugar'); await page.waitForTimeout(500); await page.keyboard.press('Enter')
  await page.getByTestId('games-catalog').waitFor({ timeout: 30000 })
}

async function run(c, state, browsers) {
  const id = c.id; const out = (report.cases[id] = {})
  browsers[c.engine] ??= lab.wrap(await ENGINES[c.engine].launch())
  const ctx = await browsers[c.engine].newContext({ ...c.ctx, ...(c.engine === 'firefox' ? { isMobile: undefined, hasTouch: undefined } : {}), locale: 'es-MX', storageState: state, reducedMotion: c.reduced ? 'reduce' : 'no-preference', colorScheme: c.theme === 'dark' ? 'dark' : 'light', serviceWorkers: 'block' })
  const page = await ctx.newPage()
  const errors = []; const requests = []
  page.on('pageerror', (e) => { if (!/LockManager lock/.test(e.message)) errors.push(e.message.slice(0, 200)) })
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource|ERR_ABORTED|ERR_FAILED|WebSocket|realtime|interactive-widget|LockManager lock|NS_BINDING_ABORTED/i.test(m.text())) errors.push(m.text().slice(0, 200)) })
  page.on('request', (r) => requests.push(r.url()))
  if (c.block) await page.route(PREMIUM_RE, (r) => r.abort())
  await page.addInitScript(([theme, noOgg]) => {
    localStorage.setItem('runly.games.labs', '1')
    localStorage.setItem('runly.mirai.sound.v1', JSON.stringify({ enabled: true, volume: 1, channels: { character: true, game: true }, mix: { music: 1, effects: 1 } }))
    if (theme) localStorage.setItem('runly-theme', theme)
    // Safari path: a browser that does not play OGG Opus must fetch and decode M4A only.
    if (noOgg) { const cp = HTMLMediaElement.prototype.canPlayType; HTMLMediaElement.prototype.canPlayType = function (t) { return /ogg/.test(t) ? '' : cp.call(this, t) } }
  }, [c.theme ?? 'light', !!c.noOgg])
  const shot = (name, opts = {}) => page.screenshot({ path: join(SHOTS, `${id}-${name}.png`), ...opts })
  await page.goto(WEB + '/'); await home(page); await page.waitForTimeout(2500)
  check(`${id}: Runly start requests no Bump file`, !requests.some((u) => BUMP_RE.test(u) || PREMIUM_RE.test(u)))

  // Catalog cover.
  requests.length = 0
  await openCatalog(page)
  const card = page.getByTestId('game-bump')
  await card.waitFor()
  if (c.block) check(`${id}: blocked cover falls back to the composition`, await page.getByTestId('bump-cover-provisional').waitFor({ timeout: 8000 }).then(() => true, () => false))
  else {
    const cover = await page.getByTestId('bump-cover').evaluate(async (img) => { await img.decode().catch(() => {}); const r = img.getBoundingClientRect(); return { w: img.naturalWidth, h: img.naturalHeight, src: img.currentSrc.split('/').pop(), box: [Math.round(r.width), Math.round(r.height)] } })
    out.cover = cover
    check(`${id}: catalog cover 16:10 loaded`, cover.w > 0 && Math.abs(cover.w / cover.h - 1.6) < 0.01 && Math.abs(cover.box[0] / cover.box[1] - 1.6) < 0.02, cover)
    check(`${id}: cover keeps the Labs tag`, await card.getByText('Labs', { exact: true }).isVisible())
    // F07-GX: one TIER (unique file); Firefox with the cache off may request that same file twice on the routed page.
    check(`${id}: one cover tier fetched`, new Set(requests.filter((u) => /catalog-cover-/.test(u))).size === 1, requests.filter((u) => /catalog-cover-/.test(u)).map((u) => u.split('/').pop()))
  }
  await card.screenshot({ path: join(SHOTS, `${id}-catalog-card.png`) })

  // Menu backdrop and parallax.
  requests.length = 0
  await card.click()
  await page.getByTestId('bump-menu').waitFor({ timeout: 60000 })
  await page.waitForTimeout(1500)
  const bd = await page.getByTestId('bump-backdrop').evaluate((el) => ({ orientation: el.dataset.orientation, tier: el.dataset.tier, back: el.querySelector('.bump-backdrop-img')?.naturalWidth ?? 0, front: el.querySelector('.bump-backdrop-front')?.naturalWidth ?? null, frontOpacity: el.querySelector('.bump-backdrop-front') ? getComputedStyle(el.querySelector('.bump-backdrop-front')).opacity : null }))
  out.backdrop = bd
  const vp = page.viewportSize()
  check(`${id}: backdrop orientation matches the viewport`, bd.orientation === (vp.width >= vp.height ? 'landscape' : 'portrait'), bd)
  const bdReq = requests.filter((u) => /menu-backdrop/.test(u)).map((u) => u.split('/').pop().replace(/-[\w-]{8}\.webp$/, ''))
  out.backdropRequests = bdReq
  if (c.block) check(`${id}: blocked backdrop leaves the gradient`, bd.back === 0)
  else {
    check(`${id}: backdrop loaded`, bd.back > 0)
    check(`${id}: one backdrop and at most one front layer requested`, bdReq.filter((n) => !n.includes('front')).length === 1 && bdReq.filter((n) => n.includes('front')).length === (c.reduced ? 0 : 1), bdReq)
    check(`${id}: parallax ${c.reduced ? 'absent with reduced motion' : 'present'}`, c.reduced ? bd.front === null : bd.front > 0, bd)
  }
  const nav = await page.evaluate(() => { const b = [...document.querySelectorAll('[data-testid="bump-menu-solo"],[data-testid="bump-menu-together"]')].map((e) => e.getBoundingClientRect()); return b.every((r) => r.bottom <= innerHeight && r.top >= 0) })
  check(`${id}: both play actions visible over the backdrop`, nav)
  await shot('menu')
  if (c.quality) {
    await page.getByTestId('bump-menu-settings').click(); await page.getByTestId('bump-settings').waitFor()
    await choose(page, 'Calidad gráfica', c.quality); await shot('settings')
    await page.getByTestId('bump-back').click(); await page.getByTestId('bump-menu').waitFor()
  }
  await page.getByTestId('bump-menu-solo').click()
  await page.getByTestId('bump-setup').waitFor({ timeout: 30000 })
  await choose(page, 'Bots rivales', String(c.bots))
  await choose(page, 'Rondas para ganar', '1')
  await shot('setup')

  // Match with sound on.
  requests.length = 0
  const canvas = page.getByTestId('bump-canvas')
  const ds = (k) => canvas.evaluate((el, key) => el.dataset[key], k)
  const waitD = (k, v, timeout = 30000) => page.waitForFunction(([key, val]) => { const d = document.querySelector('[data-testid="bump-canvas"]')?.dataset; return Array.isArray(val) ? val.includes(d?.[key]) : d?.[key] === val }, [k, v], { timeout, polling: 100 }).then(() => true, () => false)
  await page.getByTestId('bump-play').click()
  check(`${id}: art ready`, await waitD('ready', '1', 60000))
  check(`${id}: playing`, await waitD('phase', 'playing', 10000))
  // Snapshot when play starts: a 2-player round can end within the window below, and then the celebration is due.
  const fxReq = () => requests.filter((u) => /\/assets\/(contact-shadow|impact-burst|brace-shimmer|celebration-(high|low)|markers)-/.test(u)).map((u) => u.split('/').pop().replace(/-[\w-]{8}\.(webp|svg)$/, ''))
  const atPlay = fxReq()
  // Sim/real ratio over a window of play (the cumulative dataset value keeps counting real time after the match ends).
  const t0 = Number(await ds('tick')); const w0 = Date.now(); await page.waitForTimeout(2500)
  out.simRatio = +((Number(await ds('tick')) - t0) / (((Date.now() - w0) / 1000) * 60)).toFixed(3)
  check(`${id}: sim follows real time while playing (unless the round ended)`, Math.abs(out.simRatio - 1) < 0.1 || (await ds('phase')) !== 'playing', out.simRatio)
  await shot('match')
  out.fxAtPlay = atPlay
  if (c.reduced) check(`${id}: reduced motion fetches only the shadow and the markers (no shimmer, impact or celebration)`, atPlay.length === 2 && atPlay.includes('markers') && atPlay.some((n) => n.startsWith('contact-shadow')), atPlay)
  else check(`${id}: fx strips and markers with the match, no celebration yet`, atPlay.length === 4 && atPlay.includes('markers') && !atPlay.some((n) => n.startsWith('celebration')), atPlay)
  const roundEnd = await waitD('phase', ['roundEnd', 'matchEnd'], 120000)
  check(`${id}: round ends`, roundEnd)
  await page.waitForTimeout(150); await shot('round-end')
  await page.waitForTimeout(1200)
  check(`${id}: celebration strip ${c.reduced ? 'never fetched with reduced motion' : 'fetched at the first round end'}`, c.block || fxReq().filter((n) => n.startsWith('celebration')).length === (c.reduced ? 0 : 1), fxReq())
  check(`${id}: match ends`, await waitD('phase', 'matchEnd', 60000))
  await page.waitForTimeout(800); await shot('results')
  const audio = await page.evaluate(() => { const a = globalThis.__bumpAudio; return a ? { ...a.stats(), peak: globalThis.__bumpPeak ?? null } : null })
  out.audio = audio
  const sfx = requests.filter((u) => SFX_RE.test(u))
  out.sfxRequests = sfx.length
  out.sfxFormats = [...new Set(sfx.map((u) => u.split('.').pop()))]
  out.webAudio = await page.evaluate(() => typeof (globalThis.AudioContext ?? globalThis.webkitAudioContext) === 'function')
  if (!out.webAudio) check(`${id}: no Web Audio in this engine build: nothing fetched, match unaffected`, sfx.length === 0 && !audio?.hasContext, { sfx: sfx.length })
  else if (c.block) check(`${id}: blocked sounds fall back to synthesis`, audio?.load.state === 'failed' && audio.buffers === 0 && audio.mixer.admitted > 0, audio?.load)
  else {
    check(`${id}: one audio format fetched`, out.sfxFormats.length === 1 && sfx.length === 14 && out.sfxFormats[0] === (c.noOgg ? 'm4a' : 'ogg'), { n: sfx.length, formats: out.sfxFormats })
    check(`${id}: 14 cues decoded`, audio?.load.state === 'ready' && audio.buffers === 14, audio?.load)
    check(`${id}: voices within policy (8 admitted, tails bounded)`, audio.mixer.maxVoices <= 8 && audio.mixer.maxPhysical <= 12, audio.mixer)
    if (audio.peak !== null) check(`${id}: limiter output peak at or under 0 dBFS`, audio.peak <= 1, { peak: audio.peak })
  }
  out.fps = await ds('fps'); out.p95 = await ds('p95')

  // Rematch, close, reopen: one loop, audio closed.
  await page.getByTestId('bump-rematch').click()
  check(`${id}: rematch plays`, await waitD('phase', ['countdown', 'playing'], 10000))
  check(`${id}: one game loop`, (await page.evaluate(() => globalThis.__bumpLoops)) === 1)
  await page.getByTestId('bump-close').click()
  await page.waitForTimeout(600)
  check(`${id}: closed: no loop, no canvas`, await page.evaluate(() => !globalThis.__bumpLoops && !document.querySelector('[data-testid="bump-canvas"]') && !globalThis.__bumpAudio))
  check(`${id}: no page errors`, errors.length === 0, errors.slice(0, 3))
  await ctx.close()
}

const browser = lab.wrap(await chromium.launch())
const c0 = await browser.newContext({ locale: 'es-MX' }); const p0 = await c0.newPage()
await p0.goto(WEB + '/'); await p0.locator('#identifier').fill(labAccounts(lab.identity, env).users[0].identifier); await p0.locator('input[type="password"]').fill(labAccounts(lab.identity, env).users[0].password); await p0.locator('button[type="submit"]').click()
await home(p0); const state = await c0.storageState(); await c0.close()
const browsers = { chromium: browser }
for (const c of CASES) { try { await run(c, state, browsers) } catch (e) { check(`${c.id}: ran`, false, e.message.split('\n')[0]) } }
for (const b of Object.values(browsers)) await b.close()
writeFileSync(join(SHOTS, 'report.json'), JSON.stringify({ checks, failures, ...report }, null, 2))
console.log(`\n${checks - failures.length}/${checks} checks passed`)
if (lab.violations.length) { console.log(`FAIL lab guard: requests outside the lab were blocked ${JSON.stringify(lab.violations.slice(0, 5))}`); failures.push('lab guard') }
process.exitCode = failures.length ? 1 : 0
