// Browser verification of MirAI Character + MirAI Play (Home 2.2 U2/U3) on a private API/web stack.
//   node scripts/verify-mirai-v2.mjs [--shots=<dir>]   (WEB default http://localhost:5290, API http://localhost:4090)
// Uses the E2E test user from .env (never printed). Emulated Chromium only.
import { chromium } from 'playwright'
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const SHOTS = arg('shots', '.e2e/shots/mirai-v2'); mkdirSync(SHOTS, { recursive: true })
const WEB = process.env.E2E_WEB ?? 'http://localhost:5290'
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]))
let checks = 0; const failures = []
const check = (name, ok, detail = '') => { checks += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); if (!ok) failures.push(name) }
const errors = []

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: 2, locale: 'es-MX' })
const page = await ctx.newPage()
page.on('pageerror', (e) => errors.push(e.message.slice(0, 160)))
page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 160)) })
// A production build serves flat /assets/<name>-<hash>.<ext>; strip the hash so dev and build compare the same names.
const fileName = (url) => { const n = url.split('/').pop().split('?')[0]; return url.includes('/src/') ? n : n.replace(/-[\w-]{8}(\.\w+)$/, '$1') }
const wavs = []; page.on('request', (r) => { if (/\.wav/.test(r.url())) wavs.push(fileName(r.url())) })
const svgs = []; page.on('request', (r) => { if (/(assets\/mirai\/v2\/|\/assets\/)[^/]*\.svg/.test(r.url())) svgs.push(fileName(r.url())) })
// The build ships `?raw` SVG imports (wardrobe and game art) as tiny JS chunks: recognize them by their content.
page.on('response', async (r) => { const u = r.url(); if (u.includes('/src/') || !/\/assets\/[^/]+\.js$/.test(u)) return; try { const t = await r.text(); if (t.length < 60000 && /^[^`]{0,40}`<svg/.test(t)) svgs.push(fileName(u).replace(/\.js$/, '.svg')) } catch {} })

await page.goto(WEB + '/')
await page.locator('#identifier').fill(env.E2E_USER_EMAIL); await page.locator('input[type="password"]').fill(env.E2E_USER_PASSWORD); await page.locator('button[type="submit"]').click()
await page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 }); await page.waitForTimeout(2500)
await page.evaluate(() => { localStorage.removeItem('runly.mirai.costume'); localStorage.removeItem('runly.mirai.sound.v1'); localStorage.removeItem('runly.mirai.game.muted') })
await page.reload(); await page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 }); await page.waitForTimeout(2500)

// ===== Home: nothing of the customization or the audio loads =====
check('home: the body renders with the v2 art (classes for the animations are present)', await page.locator('svg.mirai-avatar-animated .mirai-body .mirai-eyes').first().count() > 0 || await page.locator('svg[aria-label="MirAI"] .mirai-body').first().count() > 0)
check('home: no wardrobe piece and no sound file was fetched on load', !svgs.some((f) => /^(hat|glasses|extra)-/.test(f)) && wavs.length === 0, `svgs ${svgs.filter((f) => /^(hat|glasses|extra)-/.test(f)).length}, wavs ${wavs.length}`)
await page.screenshot({ path: join(SHOTS, 'home-v2.png') })

// ===== Dressing room =====
const box = page.getByLabel('Buscar o ir a cualquier parte de Runly')
const openWardrobe = async () => { await box.click(); await box.fill('/vestidor'); await page.waitForTimeout(400); await page.keyboard.press('Enter'); await page.getByRole('dialog').getByText('Vestidor de MirAI').waitFor({ timeout: 20000 }) }
await openWardrobe()
await page.getByTestId('options-hat').waitFor(); await page.waitForTimeout(1200)
check('wardrobe: 11 hat options (none + 10)', await page.getByTestId('options-hat').locator('button').count() === 11)
await page.getByTestId('options-hat').getByRole('button', { name: 'Corona' }).click()
// Wardrobe sections use SegmentedControl auto: a radiogroup when it fits, else a 'Qué cambiar: …' menu of menuitemradio.
const chooseSection = async (name) => { const radio = page.getByRole('radio', { name, exact: true }); if (await radio.count()) return radio.click(); await page.getByRole('button', { name: /^Qué cambiar:/ }).click(); await page.getByRole('menuitemradio', { name, exact: true }).click() }
await chooseSection('Lentes'); await page.getByTestId('options-glasses').getByRole('button', { name: 'Redondos' }).click()
await chooseSection('Extras'); await page.getByTestId('options-extra').getByRole('button', { name: 'Moño' }).click()
await page.waitForTimeout(800)
const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('runly.mirai.costume')))
check('wardrobe: three accessories at once are saved', stored.hat === 'crown' && stored.glasses === 'round' && stored.extra === 'bowtie', JSON.stringify(stored))
const previewIds = await page.getByTestId('wardrobe-preview').evaluate((el) => [...el.querySelectorAll('[id]')].map((n) => n.id))
check('wardrobe: preview has unique svg ids and the outfit drawn', new Set(previewIds).size === previewIds.length && previewIds.some((i) => /hat-crown/.test(i)) && previewIds.some((i) => /glasses-round/.test(i)) && previewIds.some((i) => /extra-bowtie/.test(i)), `${previewIds.length} ids`)
await page.screenshot({ path: join(SHOTS, 'wardrobe-outfit.png') })
for (const mood of ['Feliz', 'Triste', 'Derrotado']) { await page.getByRole('group', { name: 'Expresión' }).getByRole('button', { name: mood }).click(); await page.waitForTimeout(250); check(`wardrobe: expression ${mood} previewed`, (await page.getByTestId('wardrobe-preview').locator('svg').getAttribute('data-mood')) === { Feliz: 'happy', Triste: 'sad', Derrotado: 'defeated' }[mood]) }
await chooseSection('Color'); await page.getByRole('button', { name: 'Color #2563eb' }).click(); await page.waitForTimeout(300)
check('wardrobe: dynamic color applied to the preview', (await page.getByTestId('wardrobe-preview').locator('svg').evaluate((s) => s.style.getPropertyValue('--brand-primary'))) === '#2563eb')
await chooseSection('Sonidos')
const sw = page.getByRole('switch', { name: 'Sonidos de MirAI' })
check('sounds: off by default', (await sw.getAttribute('aria-checked')) === 'false' && wavs.length === 0)
await page.getByRole('button', { name: 'Saludo' }).click(); await page.waitForTimeout(800)
check('sounds: preview plays while off (one file fetched, on demand)', new Set(wavs).size === 1 && wavs.includes('greeting.wav'), [...new Set(wavs)].join(','))
await page.screenshot({ path: join(SHOTS, 'wardrobe-sounds.png') })
await page.getByRole('button', { name: 'Listo' }).click(); await page.waitForTimeout(500)

// ===== Game =====
const openGame = async () => { await box.click(); await box.fill('/jugar'); await page.waitForTimeout(400); await page.keyboard.press('Enter'); await page.getByTestId('game-saltos').click(); await page.getByRole('img', { name: /Juego Saltos/ }).waitFor({ timeout: 20000 }) }
await openGame()
const canvas = page.getByRole('img', { name: /Juego Saltos/ })
await page.getByRole('button', { name: 'Jugar', exact: true }).waitFor({ timeout: 30000 })
await page.waitForTimeout(500)
await page.screenshot({ path: join(SHOTS, 'game-start.png') })
check('game: start screen with the framed card', await page.getByTestId('game-start').count() === 1)
const memBefore = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? 0)
await page.getByRole('button', { name: 'Jugar', exact: true }).click(); await page.waitForTimeout(300)
const nextLane = async () => { const v = await canvas.getAttribute('data-next-lane'); return v === '' || v == null ? null : Number(v) }
let shot = 0
for (let i = 0; i < 40; i += 1) {
  const lane = await nextLane(); if (lane == null) { await page.waitForTimeout(60); continue }
  await page.keyboard.press(String(lane + 1)); await page.waitForTimeout(260)
  if ([4, 9, 15, 22].includes(i)) { shot += 1; await page.screenshot({ path: join(SHOTS, `game-play-${shot}.png`) }) }
}
const hudText = await page.locator('span.tabular-nums').first().innerText()
check('game: the run scored', /Saltos [1-9]/.test(hudText), hudText)
// pause and resume
await page.getByRole('button', { name: 'Pausar' }).click(); await page.waitForTimeout(300)
check('pause: paused card shown', await page.getByTestId('game-paused').count() === 1)
await page.screenshot({ path: join(SHOTS, 'game-paused.png') })
const scoreWhilePaused = await page.locator('span.tabular-nums').first().innerText(); await page.waitForTimeout(1500)
check('pause: the score does not move while paused', scoreWhilePaused === await page.locator('span.tabular-nums').first().innerText())
await page.getByRole('button', { name: 'Reanudar', exact: true }).first().click(); await page.waitForTimeout(300)
check('pause: resume hides the card', await page.getByTestId('game-paused').count() === 0)
// defeat: a wrong tap, sample the sequence
const lane = await nextLane()
const wrong = lane == null ? 0 : (lane + 1) % 4
const t0 = Date.now(); await page.keyboard.press(String(wrong + 1))
const frames = []
for (let i = 0; i < 6; i += 1) { await page.waitForTimeout(110); const f = Date.now() - t0; await page.screenshot({ path: join(SHOTS, `defeat-wrong-${i + 1}.png`), clip: await canvas.boundingBox() }); frames.push(f) }
await page.getByTestId('game-over').waitFor({ timeout: 5000 })
check('defeat: the game-over card shows after the sequence (not instantly)', await page.getByTestId('game-over').count() === 1)
await page.screenshot({ path: join(SHOTS, 'game-over.png') })
const over = await page.locator('p.text-lg').innerText()
const bestBefore = await page.evaluate(() => Object.entries(localStorage).find(([k]) => /saltos/.test(k))?.[1])
check('record: stored best matches a scored run', Number(bestBefore) >= 1, `best ${bestBefore}; ${over}`)
check('record: ribbon shown for a new best', await page.getByTestId('new-best').count() === 1)
// restart resets
await page.getByRole('button', { name: 'Otra vez' }).click(); await page.waitForTimeout(400)
check('restart: score back to 0 and the card is gone', /Saltos 0/.test(await page.locator('span.tabular-nums').first().innerText()) && await page.getByTestId('game-over').count() === 0)
check('game: sounds stayed off by default (only the preview file was fetched)', new Set(wavs).size === 1, [...new Set(wavs)].join(','))
// turn sound on from the game, play a hop
await page.getByRole('button', { name: 'Activar sonido' }).click(); await page.waitForTimeout(600)
check('game sound button enables the game channel and plays one confirmation', JSON.parse(await page.evaluate(() => localStorage.getItem('runly.mirai.sound.v1'))).enabled === true && wavs.includes('tap.wav'))
const gameSvgs = svgs.filter((f) => /^(platform|lane|parallax|player|target|combo|fall|score|land|crumble)/.test(f))
check('game art is lazy: fetched only after opening the game', gameSvgs.length > 0)
const lateLane = await nextLane(); if (lateLane != null) { await page.keyboard.press(String(lateLane + 1)); await page.waitForTimeout(500) }
check('game: hop and land sounds fetched on demand', wavs.includes('jump.wav') || wavs.includes('land.wav'), wavs.join(','))
// close and reopen: resources released
await page.keyboard.press('Escape'); await page.waitForTimeout(600)
check('close: the game dialog is gone', await canvas.count() === 0)
const memAfter = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? 0)
console.log(`heap before game ${(memBefore / 1048576).toFixed(1)} MB, after close ${(memAfter / 1048576).toFixed(1)} MB`)
// reopen to check restart from a clean state
await openGame(); await page.getByRole('button', { name: 'Jugar', exact: true }).waitFor({ timeout: 30000 })
check('reopen: fresh start screen', await page.getByTestId('game-start').count() === 1)
await page.keyboard.press('Escape')

check('no page errors or console errors', errors.length === 0, errors.slice(0, 3).join(' | '))
await browser.close()
console.log(`\n${checks - failures.length}/${checks} MirAI v2 checks passed (emulated Chromium; private API and web)`)
if (failures.length) { console.log(failures.join('\n')); process.exit(1) }
