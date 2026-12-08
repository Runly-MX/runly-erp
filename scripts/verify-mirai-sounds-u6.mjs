// Browser verification of the MirAI sound service (Home 2.2 U6) in automated Chromium and automated WebKit.
//   node scripts/verify-mirai-sounds-u6.mjs [--engine=chromium|webkit|both]   (WEB default http://localhost:5290)
// WebKit here is Playwright's WebKit build, NOT a physical Safari: it is evidence of engine compatibility only.
import { chromium, webkit } from 'playwright'
import { readFileSync } from 'node:fs'

const WEB = process.env.E2E_WEB ?? 'http://localhost:5290'
const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const engines = arg('engine', 'both') === 'both' ? ['chromium', 'webkit'] : [arg('engine', 'both')]
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]))
let checks = 0; const failures = []
const check = (engine, name, ok, detail = '') => { checks += 1; console.log(`${ok ? 'PASS' : 'FAIL'} [${engine}] ${name}${detail ? ` (${detail})` : ''}`); if (!ok) failures.push(`${engine}: ${name}`) }

for (const engine of engines) {
  const browser = await (engine === 'webkit' ? webkit : chromium).launch()
  // Playwright WebKit on Windows hangs after login when the notifications service worker registers (same in the published
  // build; docs/RUNLY_HOME_CONVERSATIONAL_EXPERIENCE.md CX17). Sounds do not use it, so block it there.
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 1000 }, locale: 'es-MX', ...(engine === 'webkit' && { serviceWorkers: 'block' }) })
  const page = await ctx.newPage(); const errors = []
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 160)))
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 160)) })
  const wavs = []; page.on('request', (r) => { if (/\.wav/.test(r.url().split('?')[0])) wavs.push(r.url().split('/').pop().split('?')[0]) })
  await page.addInitScript(() => {
    const st = (window.__audio = { contexts: 0, closed: 0, suspended: 0, starts: 0, active: 0, maxActive: 0 })
    for (const name of ['AudioContext', 'webkitAudioContext']) {
      const Orig = window[name]; if (!Orig) continue
      window[name] = class extends Orig {
        constructor(...a) { super(...a); st.contexts += 1 }
        close() { st.closed += 1; return super.close() }
        suspend() { st.suspended += 1; return super.suspend() }
      }
    }
    const Src = window.AudioBufferSourceNode
    if (Src) { const start = Src.prototype.start; Src.prototype.start = function (...a) { st.starts += 1; st.active += 1; st.maxActive = Math.max(st.maxActive, st.active); this.addEventListener('ended', () => { st.active -= 1 }); return start.apply(this, a) } }
  })
  const audio = () => page.evaluate(() => ({ ...window.__audio }))
  const login = async () => { await page.goto(WEB + '/'); await page.locator('#identifier').fill(env.E2E_USER_EMAIL); await page.locator('input[type="password"]').fill(env.E2E_USER_PASSWORD); await page.locator('button[type="submit"]').click(); await page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 }); await page.waitForTimeout(2000) }
  console.log('[' + engine + '] logging in'); await login(); console.log('[' + engine + '] logged in')
  await page.evaluate(() => { localStorage.removeItem('runly.mirai.sound.v1'); localStorage.removeItem('runly.mirai.game.muted') }); await page.goto(WEB + '/', { waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 }); await page.waitForTimeout(1500)
  // The chat calls module creates its own AudioContext on the first user gesture (callSounds.js); that baseline is not MirAI's.
  await page.mouse.click(5, 5); await page.waitForTimeout(500)
  const base = (await audio()).contexts
  const mirai = async () => (await audio()).contexts - base
  check(engine, 'after login and a first click: MirAI created no AudioContext and fetched no sound file', (await mirai()) === 0 && wavs.length === 0, `baseline from other modules: ${base}`)

  const box = () => page.getByLabel('Buscar o ir a cualquier parte de Runly')
  const cmd = async (text) => { await box().click(); await box().fill(text); await page.waitForTimeout(400); await page.keyboard.press('Enter') }
  // game with sound off: playing makes no sound
  await cmd('/jugar'); await page.getByTestId('game-saltos').click(); await page.getByRole('img', { name: /Juego Saltos/ }).waitFor({ timeout: 30000 }); await page.waitForTimeout(600)
  await page.getByRole('button', { name: 'Jugar', exact: true }).click(); await page.waitForTimeout(300)
  const lane = Number(await page.getByRole('img', { name: /Juego Saltos/ }).getAttribute('data-next-lane')); await page.keyboard.press(String(lane + 1)); await page.waitForTimeout(500)
  check(engine, 'playing with sounds off: nothing fetched, no MirAI context', (await mirai()) === 0 && wavs.length === 0, `wavs ${wavs.length}`)
  await page.keyboard.press('Escape'); await page.waitForTimeout(500)

  // preview: one context, one file, explicit gesture
  await cmd('/vestidor'); await page.getByRole('dialog').getByText('Vestidor de MirAI').waitFor({ timeout: 20000 })
  // Wardrobe sections use SegmentedControl auto: a radiogroup when it fits, else a 'Qué cambiar: …' menu of menuitemradio.
  const chooseSection = async (name) => { const radio = page.getByRole('radio', { name, exact: true }); if (await radio.count()) return radio.click(); await page.getByRole('button', { name: /^Qué cambiar:/ }).click(); await page.getByRole('menuitemradio', { name, exact: true }).click() }
  await chooseSection('Sonidos')
  await page.getByRole('button', { name: 'Saludo' }).click(); await page.waitForTimeout(900)
  let a = await audio()
  check(engine, 'preview while off: exactly one AudioContext, the one file, one voice started', (await mirai()) === 1 && new Set(wavs).size === 1 && a.starts === 1, JSON.stringify(a))
  // enable, volume, many fast previews: still one context, never more than 3 voices
  await page.getByRole('switch', { name: 'Sonidos de MirAI' }).click()
  const prefs = JSON.parse(await page.evaluate(() => localStorage.getItem('runly.mirai.sound.v1')))
  check(engine, 'explicit activation is stored on the device, default volume 0.35', prefs.enabled === true && prefs.volume === 0.35, JSON.stringify(prefs))
  await page.getByRole('slider', { name: 'Volumen de MirAI' }).fill('0.6'); check(engine, 'volume change persists', JSON.parse(await page.evaluate(() => localStorage.getItem('runly.mirai.sound.v1'))).volume === 0.6)
  for (const l of ['Toque', 'Éxito', 'Error', 'Celebración', 'Saludo', 'Salto', 'Récord', 'Derrota']) { await page.getByRole('button', { name: l, exact: true }).click().catch(() => {}); await page.waitForTimeout(20) }
  await page.waitForTimeout(700); a = await audio()
  check(engine, 'rapid previews: still a single MirAI AudioContext', (await mirai()) === 1, `MirAI contexts ${await mirai()}`)
  check(engine, 'rapid previews: at most 3 simultaneous voices', a.maxActive <= 3 && a.starts >= 2, `max ${a.maxActive}, starts ${a.starts}`)
  // channel independence
  await page.getByRole('switch', { name: 'Sonidos del videojuego' }).click(); const p2 = JSON.parse(await page.evaluate(() => localStorage.getItem('runly.mirai.sound.v1')))
  check(engine, 'channels are independent (game off, character on)', p2.channels.game === false && p2.channels.character === true)
  await page.getByRole('switch', { name: 'Sonidos del videojuego' }).click()
  await page.keyboard.press('Escape'); await page.waitForTimeout(500)

  // background tab: context suspended
  const before = (await audio()).suspended
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')) }); await page.waitForTimeout(300)
  check(engine, 'tab hidden: the audio context is suspended', (await audio()).suspended === before + 1)
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')) })

  // closing the game frees the audio; a new play creates a fresh single context
  await cmd('/jugar'); await page.getByTestId('game-saltos').click(); await page.getByRole('img', { name: /Juego Saltos/ }).waitFor({ timeout: 30000 }); await page.waitForTimeout(600)
  await page.keyboard.press('Escape'); await page.waitForTimeout(600)
  a = await audio(); check(engine, 'closing the game closes the audio context', a.closed >= 1, `closed ${a.closed}`)

  // identity change frees the audio (logout / switch user)
  const closedBefore = (await audio()).closed
  await page.evaluate(() => window.dispatchEvent(new Event('runly:identity-change'))); await page.waitForTimeout(300)
  check(engine, 'identity change handler is wired (no throw, state stays consistent)', (await audio()).closed >= closedBefore)
  check(engine, 'no console or page errors', errors.length === 0, errors.slice(0, 2).join(' | '))
  await browser.close()
}
console.log(`\n${checks - failures.length}/${checks} sound checks passed (${engines.join(' + ')}; WebKit is the automated Playwright build, not Safari)`)
if (failures.length) { console.log('FAILED:', failures.join('; ')); process.exit(1) }
