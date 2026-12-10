// F06-FRC check of the lab diagnostics panel against the running device lab (scripts/bump-device-lab.mjs start).
// Signs in with the lab's third account only. Checks: no Bump asset at Runly start, the panel off when the runtime
// config has no lab id, the panel readings during a solo match, a 20 s output recording, and the JSON export (automatic
// values apart from the tester's notes, no passwords, tokens, emails or company id). Screens in .e2e/shots/runly-bump-f06frc.
//   node scripts/bump-device-lab-panel.mjs
import { chromium, webkit, devices } from 'playwright'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bumpLabPreflight, labAccounts } from './lib/bump-lab.mjs'

const SHOTS = '.e2e/shots/runly-bump-f06frc'
mkdirSync(SHOTS, { recursive: true })
let checks = 0; const failures = []; const out = {}
const check = (name, ok, detail = '') => { checks++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ` (${JSON.stringify(detail)})` : ''}`); if (!ok) failures.push(name) }

const lab = await bumpLabPreflight()
const WEB = lab.identity.web
const { company, users } = labAccounts(lab.identity)
const user = users[2] ?? users[0]
const isBump = (u) => /\/assets\/(Bump|bump|logo-|icon-(64|128|256)-|decor-|menu-backdrop|catalog-cover|markers|jelly-texture|contact-shadow|impact-burst|brace-shimmer|celebration-(high|low)|(splash|berry|mint|grape|sunny|arena|sky)-|manifest-|(tick|go|hit|hitFar|blocked|fall|fallMe|warning|sudden|win|roundEnd|matchWin|matchEnd|menu-loop|lobby-loop|match-loop)-[\w-]{8}\.(ogg|m4a))/.test(new URL(u).pathname)
const SOUND = { enabled: true, volume: 1, channels: { character: true, game: true }, mix: { music: 1, effects: 1 } }

async function session(engine, ctxOpts, { stripLab = false } = {}) {
  const b = lab.wrap(await engine.launch(engine === chromium ? { args: ['--autoplay-policy=no-user-gesture-required'] } : {}))
  const ctx = await b.newContext({ ...ctxOpts, locale: 'es-MX', acceptDownloads: true, serviceWorkers: 'block' })
  const page = await ctx.newPage()
  const requests = [], errors = []
  page.on('request', (r) => requests.push(r.url()))
  page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)))
  await page.addInitScript((s) => localStorage.setItem('runly.mirai.sound.v1', JSON.stringify(s)), SOUND)
  if (stripLab) await page.route('**/runtime-config.js', async (route) => { const r = await route.fetch(); await route.fulfill({ response: r, body: (await r.text()).replace(/RUNLY_LAB_ID:[^\n]*\n/, '') }) })
  await page.goto(WEB + '/')
  await page.locator('#identifier').fill(user.identifier); await page.locator('input[type="password"]').fill(user.password); await page.locator('button[type="submit"]').click()
  await page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 })
  await page.waitForTimeout(2000)
  const atStart = requests.filter(isBump).length
  // MirAI (and its /jugar command) is off in the lab: the room link opens Bump on "Jugar con compañeros".
  await page.goto(`${WEB}/app/home?juego=bump&sala=ZZZZZZZZ`)
  await page.getByTestId('bump-online-entry').waitFor({ timeout: 60000 })
  await page.getByTestId('bump-back').click()
  await page.getByTestId('bump-menu').waitFor({ timeout: 20000 })
  return { b, page, atStart, errors }
}

// 1. Outside the lab (runtime config without a lab id): no panel.
{
  const s = await session(chromium, { viewport: { width: 1280, height: 800 } }, { stripLab: true })
  check('no lab id in the runtime config: no diagnostics button', !(await s.page.getByTestId('bump-diag-toggle').isVisible().catch(() => false)))
  await s.b.close()
}

// 2. Inside the lab, desktop Chromium: readings, recording and export.
{
  const s = await session(chromium, { viewport: { width: 1280, height: 800 } })
  const { page } = s
  check('Runly start requests no Bump asset (lazy loading)', s.atStart === 0, s.atStart)
  await page.getByTestId('bump-diag-toggle').click()
  await page.getByTestId('bump-diag').waitFor()
  await page.getByTestId('bump-menu-solo').click(); await page.getByTestId('bump-setup').waitFor()
  await page.getByTestId('bump-play').click()
  const playing = await page.waitForFunction(() => document.querySelector('[data-testid="bump-canvas"]')?.dataset.phase === 'playing', null, { timeout: 30000, polling: 200 }).then(() => true, () => false)
  check('solo match playing with the panel open', playing)
  await page.waitForTimeout(3000)
  const text = await page.getByTestId('bump-diag').innerText()
  const fps = Number(/FPS actuales \/ promedio\s+(\d+(?:\.\d+)?)/.exec(text)?.[1] ?? 0)
  check('panel shows live FPS', fps > 0, fps)
  check('panel shows the four sections (online section only online)', ['GRÁFICOS', 'SIMULACIÓN', 'AUDIO'].every((t) => text.toUpperCase().includes(t)) && !text.toUpperCase().includes('MULTIJUGADOR'))
  await page.screenshot({ path: join(SHOTS, 'panel-desktop-match.png') })

  const wavDl = page.waitForEvent('download', { timeout: 40000 })
  await page.getByTestId('bump-diag-record').click()
  const wav = await wavDl
  const wavPath = join(SHOTS, 'panel-output.wav'); await wav.saveAs(wavPath)
  const head = readFileSync(wavPath).subarray(0, 4).toString()
  check('20 s output recording downloads a WAV', head === 'RIFF' && /\.wav$/.test(wav.suggestedFilename()), wav.suggestedFilename())
  const recText = await page.getByTestId('bump-diag').innerText()
  check('recording measurements shown (true peak, clipped, latency)', /Pico real/.test(recText) && /Muestras recortadas/.test(recText) && /Latencia del limitador\s+5 ms/.test(recText))

  await page.getByRole('button', { name: 'Observaciones' }).click()
  await page.getByTestId('bump-diag-form').getByRole('radiogroup', { name: 'Fluidez (1 muy mala, 5 perfecta)' }).getByRole('radio', { name: '4', exact: true }).click().catch(() => {})
  const jsonDl = page.waitForEvent('download', { timeout: 15000 })
  await page.getByTestId('bump-diag-export').click()
  const dl = await jsonDl
  const jsonPath = join(SHOTS, 'panel-session.json'); await dl.saveAs(jsonPath)
  const raw = readFileSync(jsonPath, 'utf8'), rep = JSON.parse(raw)
  out.report = rep
  check('export format and candidate', rep.format === 'runly-bump-lab-session/1' && Boolean(rep.candidate?.sha) && Boolean(rep.candidate?.version), rep.candidate)
  check('automatic block measured (fps, steps, audio)', rep.automatic?.graphics?.fps > 0 && rep.automatic?.simulation?.steps > 0 && Boolean(rep.automatic?.audio))
  check('recording in the session events', rep.events?.audio?.some((e) => e.kind === 'recording'))
  check("tester's notes kept apart", rep.human === null || (typeof rep.human === 'object' && !('fps' in rep.human)), rep.human)
  check('temperature declared unavailable, never invented', rep.unavailable?.some((u) => /temperatura/.test(u)) && !/"temperature"\s*:/.test(raw))
  const secrets = [user.password, ...users.map((u) => u.password), ...users.map((u) => u.identifier), company, 'access_token', 'refresh_token', 'eyJ', 'Bearer ']
  const leaked = secrets.filter((x) => x && raw.includes(x))
  check('export carries no passwords, tokens, emails or company id', leaked.length === 0, leaked.length)
  check('no page errors', s.errors.length === 0, s.errors.slice(0, 3))
  await s.b.close()
}

// 3. Phone layout (WebKit, iPhone 13 emulation): the panel fits and stays scrollable.
{
  const s = await session(webkit, { ...devices['iPhone 13'] })
  await s.page.getByTestId('bump-diag-toggle').click()
  const box = await s.page.getByTestId('bump-diag').boundingBox()
  const vp = s.page.viewportSize()
  check('phone: panel inside the viewport', box && box.x >= 0 && box.x + box.width <= vp.width + 1 && box.y + box.height <= vp.height + 1, box)
  await s.page.screenshot({ path: join(SHOTS, 'panel-phone.png') })
  await s.b.close()
}

writeFileSync(join(SHOTS, 'panel-check.json'), JSON.stringify({ when: new Date().toISOString(), checks, failures, out }, null, 2))
console.log(`\n${checks - failures.length}/${checks} checks passed`)
if (lab.violations.length) { console.log(`FAIL lab guard ${JSON.stringify(lab.violations.slice(0, 5))}`); failures.push('lab guard') }
process.exit(failures.length ? 1 : 0)
