// Mobile checks of MirAI Orbit on emulated phones (G8): WebKit as iPhone 13 and Chromium as Pixel 7. Emulation only:
// Playwright's WebKit on Windows is not Safari (different media stack), so audio results are about format selection,
// not proof of playback on iOS.
//   node scripts/verify-mirai-orbit-mobile.mjs [--engine=webkit|chromium] [--shots=<dir>]
// Same private API + preview build as verify-mirai-orbit.mjs (E2E_WEB, default http://localhost:5291). Uses the E2E
// user from .env (never printed).
import { chromium, devices, webkit } from 'playwright'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const ENGINE = arg('engine', 'webkit')
const SHOTS = arg('shots', '.e2e/shots/mirai-orbit-final/mobile'); mkdirSync(SHOTS, { recursive: true })
const WEB = process.env.E2E_WEB ?? 'http://localhost:5291'
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]))
let checks = 0; const failures = []
const check = (name, ok, detail = '') => { checks += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); if (!ok) failures.push(name) }

const device = ENGINE === 'webkit' ? devices['iPhone 13'] : devices['Pixel 7']
const browser = await (ENGINE === 'webkit' ? webkit : chromium).launch()
const ctx = await browser.newContext({ ...device, locale: 'es-MX' })
const page = await ctx.newPage()
const errors = []; const requests = []
page.on('pageerror', (e) => errors.push(e.message.slice(0, 200)))
// WebKit reports the app-wide viewport meta (interactive-widget, a Chromium key) as an error: not a game error.
page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource|ERR_ABORTED|access control|interactive-widget/.test(m.text())) errors.push(m.text().slice(0, 200)) })
page.on('request', (r) => requests.push(r.url()))
const shot = (name) => page.screenshot({ path: join(SHOTS, `${ENGINE}-${name}.png`) })

await page.goto(WEB + '/')
await page.locator('#identifier').fill(env.E2E_USER_EMAIL); await page.locator('input[type="password"]').fill(env.E2E_USER_PASSWORD); await page.locator('button[type="submit"]').click()
await page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 }); await page.waitForTimeout(3000)
// Fresh game state: the run below starts with the tutorial.
await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('runly.games.')) localStorage.removeItem(k) })
const url0 = page.url()

// The catalog opens from the MirAI command on phones too.
const box = page.getByLabel('Buscar o ir a cualquier parte de Runly')
await box.click(); await box.fill('/jugar'); await page.waitForTimeout(500); await page.keyboard.press('Enter')
await page.getByTestId('games-catalog').waitFor({ timeout: 30000 })
await page.waitForTimeout(600); await shot('catalog')
check('catalog: opens on the phone with both games', (await page.getByTestId('game-orbit').count()) === 1 && (await page.getByTestId('game-saltos').count()) === 1)
await page.getByTestId('game-orbit').tap()
const canvas = page.getByRole('img', { name: 'Partida de MirAI Orbit' })
await canvas.waitFor({ timeout: 30000 })
await page.waitForFunction(() => document.querySelector('[data-testid="orbit-start"]')?.disabled === false, null, { timeout: 60000 })
await page.waitForTimeout(800); await shot('menu')
const ds = (k) => canvas.evaluate((c, key) => c.dataset[key], k)

// Format selection: Ogg where the engine reports Vorbis support, MP3 otherwise. Only one set may be fetched.
const ogg = await page.evaluate(() => new Audio().canPlayType('audio/ogg; codecs="vorbis"'))
await page.getByTestId('orbit-start').tap(); await page.waitForTimeout(700)
check('start: a tap starts the run with the tutorial', (await ds('phase')) === 'play' && (await page.locator('.orbit-coach').count()) === 1)
await page.getByRole('button', { name: 'Activar sonido' }).tap(); await page.waitForTimeout(1500)
const ORBIT_AUDIO = /\/(ambient-(cradle|crystal|solar)|launch|capture|perfect|star|crystal|shield|magnet|time-warp|impact|defeat|record|region|low-energy|pause|resume)-[\w-]{8}\.(ogg|mp3)(\?|$)/
const audio = requests.filter((u) => ORBIT_AUDIO.test(u))
const hasAudioContext = await page.evaluate(() => Boolean(window.AudioContext || window.webkitAudioContext))
const wantExt = ogg ? 'ogg' : 'mp3'
check(`audio: enabling sound fetches the ${wantExt} set only (canPlayType ogg: "${ogg}")`, hasAudioContext ? audio.length > 0 && audio.every((u) => u.includes(`.${wantExt}`)) : audio.length === 0, hasAudioContext ? audio.map((u) => u.split('/').pop().replace(/-[\w-]{8}\./, '.')).join(' ') : 'no Web Audio in this engine build: silent, nothing fetched')

// Touch: tap the play area at the perfect window, three captures.
const box2 = await canvas.boundingBox()
let visited = Number(await ds('visited'))
for (let i = 0; i < 3; i++) {
  await page.waitForFunction(() => { const c = document.querySelector('canvas[aria-label="Partida de MirAI Orbit"]'); return c.dataset.mode === 'orbit' && c.dataset.perfect === '1' }, null, { timeout: 15000, polling: 16 }).catch(() => {})
  await page.touchscreen.tap(box2.x + box2.width / 2, box2.y + box2.height * 0.75)
  await page.waitForFunction((v) => Number(document.querySelector('canvas[aria-label="Partida de MirAI Orbit"]').dataset.visited) > v, visited, { timeout: 8000 }).catch(() => {})
  visited = Number(await ds('visited'))
}
await shot('play')
check('touch: taps on the play area launch and capture', visited >= 2, `visited ${visited}`)
check('touch: no page scroll or zoom from taps', await page.evaluate(() => window.scrollY === 0 && (window.visualViewport?.scale ?? 1) === 1))

// Back gesture: the first pauses, the next ones stay in the paused run (no accidental exit), the URL stays.
await page.goBack(); await page.waitForTimeout(500)
check('back: the first Back pauses the run and keeps the game open', (await ds('phase')) === 'pause' && (await canvas.count()) === 1)
await page.goBack(); await page.waitForTimeout(500)
check('back: a second Back keeps the paused run (no accidental exit)', (await canvas.count()) === 1 && (await ds('phase')) === 'pause' && page.url() === url0, page.url() === url0 ? '' : 'url changed')
await shot('back-paused')
await page.getByRole('button', { name: 'Continuar' }).tap(); await page.waitForTimeout(400)
check('back: Continuar resumes after Back', (await ds('phase')) === 'play')

// Focus loss and background.
await page.evaluate(() => window.dispatchEvent(new Event('blur'))); await page.waitForTimeout(300)
check('focus: losing window focus pauses the run', (await ds('phase')) === 'pause')
await page.getByRole('button', { name: 'Continuar' }).tap(); await page.waitForTimeout(300)

// Orientation: landscape keeps the HUD and the game usable, then back to portrait.
await page.setViewportSize({ width: device.viewport.height, height: device.viewport.width }); await page.waitForTimeout(700)
await page.keyboard.press('p'); await page.waitForTimeout(200)
await shot('landscape-paused'); await page.getByRole('button', { name: 'Continuar' }).tap(); await page.waitForTimeout(500); await shot('landscape')
const fits = await page.evaluate(() => { const c = document.querySelector('canvas[aria-label="Partida de MirAI Orbit"]'); return c.clientWidth === window.innerWidth && c.clientHeight === window.innerHeight && document.documentElement.scrollWidth <= window.innerWidth })
check('orientation: landscape fills the screen without overflow', fits)
await page.setViewportSize(device.viewport); await page.waitForTimeout(500)

// Leave through the pause menu: the catalog comes back, then close; no game loop is left.
await page.keyboard.press('p'); await page.waitForTimeout(200)
await page.getByRole('button', { name: 'Volver a los juegos' }).tap(); await page.getByTestId('games-catalog').waitFor({ timeout: 10000 })
check('exit: Volver a los juegos returns to the catalog', (await canvas.count()) === 0)
await page.keyboard.press('Escape'); await page.waitForTimeout(400)
check('no console or page errors', errors.length === 0, errors.slice(0, 3).join(' | '))

console.log(`\n${checks - failures.length}/${checks} mobile checks passed (${ENGINE}, ${ENGINE === 'webkit' ? 'iPhone 13' : 'Pixel 7'} emulation)`)
if (failures.length) console.log('FAILED: ' + failures.join('; '))
await browser.close()
process.exit(failures.length ? 1 : 0)
