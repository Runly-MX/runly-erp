// Browser verification of Runly Bump F04 (online rooms) on a PRIVATE web + API pair, never the shared dev servers:
//   Private pair and its identity: node scripts/bump-lab.mjs prepare, then the two commands it prints (F06-AFI-A).
//   node scripts/verify-runly-bump-f04.mjs [--shots=<dir>]
// Two real Runly users of the E2E company in independent browsers share one room: (1) Chromium desktop host + Firefox
// desktop guest who joins through the invitation link; (2) WebKit phone host + Chromium phone guest who opens a link to a
// room that does not exist, types the real code, and loses its network mid-match, then reconnects. The second user has no
// MirAI access (so no /jugar command), which is why the guests arrive by link. Each pair plays a full match against server bots and must show the same
// server result on both screens. Users: E2E_USER_* from .env and .e2e/bump-f04-users.json (never printed).
import { chromium, firefox, webkit, devices } from 'playwright'
import { bumpLabPreflight } from './lib/bump-lab.mjs'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const SHOTS = arg('shots', '.e2e/shots/runly-bump-f04'); mkdirSync(SHOTS, { recursive: true })
// F06-AFI-A: identity, runtime config and /health checked before any sign-in; every browser is guarded.
const lab = await bumpLabPreflight()
const WEB = lab.identity.web
const ONLY = arg('only', '')
const COMPANY = '01a104ec-6405-7281-87f3-5f80cef7a306'
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]))
const USERS = [{ identifier: env.E2E_USER_EMAIL, password: env.E2E_USER_PASSWORD }, ...JSON.parse(readFileSync('.e2e/bump-f04-users.json', 'utf8')).users]
const ENGINES = { chromium, firefox, webkit }
const BUMP_RE = /BumpGame|BumpLab|games\/bump|assets\/games\/bump|manifest-(128|256)-|\/(splash|berry|mint|grape|sunny|arena|sky)-(128|256|840|1600)-[\w-]{6,}\.webp/
let checks = 0; const failures = []; const report = { pairs: {} }
const check = (name, ok, detail = '') => { checks += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ` (${typeof detail === 'string' ? detail : JSON.stringify(detail)})` : ''}`); if (!ok) failures.push(name) }
const browsers = {}
const launch = async (engine) => (browsers[engine] ??= lab.wrap(await ENGINES[engine].launch()))

async function login(user) {
  const b = await launch('chromium'); const ctx = await b.newContext({ locale: 'es-MX' }); const page = await ctx.newPage()
  await page.addInitScript((c) => localStorage.setItem('runly-active-company', c), COMPANY)
  await page.goto(WEB + '/')
  await page.locator('#identifier').fill(user.identifier); await page.locator('input[type="password"]').fill(user.password); await page.locator('button[type="submit"]').click()
  await page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 })
  const state = await ctx.storageState(); await ctx.close(); return state
}

async function player(engine, ctxOpts, state, label) {
  const b = await launch(engine)
  const ctx = await b.newContext({ ...ctxOpts, locale: 'es-MX', storageState: state, ...(engine !== 'chromium' ? { serviceWorkers: 'block' } : {}) })
  const page = await ctx.newPage()
  const errors = [], requests = []
  page.on('pageerror', (e) => { if (!/LockManager lock/.test(e.message)) errors.push(e.message.slice(0, 200)) })
  // Playwright's routeWebSocket mock (playwright-core _apiSendToPage) logs this, with no source URL, for server messages
  // still in flight when the test cuts the link. Runly code sending on a closed socket would raise a pageerror instead.
  const harnessMock = (m) => /CLOSING or CLOSED/.test(m.text()) && !m.location()?.url
  page.on('console', (m) => { if (m.type() === 'error' && !harnessMock(m) && !/favicon|Failed to load resource|ERR_ABORTED|realtime|interactive-widget|LockManager lock|ERR_INTERNET_DISCONNECTED|NetworkError|WebSocket connection/i.test(m.text())) errors.push(`${m.text().slice(0, 200)} @${(m.location()?.url ?? '').split('/').pop()}:${m.location()?.lineNumber ?? ''}:${m.location()?.columnNumber ?? ''}`) })
  page.on('request', (r) => requests.push(r.url()))
  await page.addInitScript((c) => { localStorage.setItem('runly.games.labs', '1'); localStorage.setItem('runly-active-company', c) }, COMPANY)
  const ds = (k) => page.getByTestId('bump-canvas').evaluate((el, key) => el.dataset[key], k)
  const shot = (pair, name) => page.screenshot({ path: join(SHOTS, `${pair}-${label}-${name}.png`) })
  // Games socket through a pass-through route, so the test can cut it the way a lost network does.
  const link = { blocked: false, current: null }
  await page.routeWebSocket(/\/games\/ws/, (ws) => {
    if (link.blocked) { ws.close({ code: 4000, reason: 'blocked' }); return }
    link.current = { ws, server: ws.connectToServer() }
  })
  const cut = (ms) => { link.blocked = true; link.current?.ws.close({ code: 4000, reason: 'cut' }); link.current?.server.close(); setTimeout(() => { link.blocked = false }, ms) }
  return { page, ctx, errors, requests, ds, shot, label, cut }
}

async function openBump(p) {
  await p.page.goto(WEB + '/'); await p.page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 })
  await p.page.waitForTimeout(2000)
  const early = p.requests.filter((u) => BUMP_RE.test(u))
  check(`${p.label}: Runly start requests no Bump file`, early.length === 0, early.slice(0, 3).join(' '))
  const box = p.page.getByLabel('Buscar o ir a cualquier parte de Runly')
  await box.click(); await box.fill('/jugar'); await p.page.waitForTimeout(500); await p.page.keyboard.press('Enter')
  await p.page.getByTestId('game-bump').click()
  await p.page.getByTestId('bump-menu').waitFor({ timeout: 30000 })
  await p.page.getByTestId('bump-menu-together').click()
  await p.page.getByTestId('bump-online-entry').waitFor({ timeout: 10000 })
}

const lobby = (p) => p.page.getByTestId('bump-lobby')
const netStatus = (p) => p.page.getByTestId('bump-net').first().getAttribute('data-status').catch(() => null)

// Random but steady play from the keyboard until this page shows the results.
async function play(p, untilMs) {
  const keys = ['KeyW', 'KeyA', 'KeyS', 'KeyD']
  const stage = p.page.locator('.bump-stage')
  await stage.focus().catch(() => {})
  while (Date.now() < untilMs) {
    if (await p.page.getByTestId('bump-results').isVisible().catch(() => false)) return true
    const k = keys[Math.floor(Math.random() * 4)]
    await p.page.keyboard.down(k); await p.page.waitForTimeout(250); await p.page.keyboard.up(k)
    if (Math.random() < 0.3) await p.page.keyboard.press('Space')
  }
  const done = await p.page.getByTestId('bump-results').isVisible().catch(() => false)
  if (!done) {
    const d = await p.page.getByTestId('bump-canvas').evaluate((el) => ({ ...el.dataset })).catch(() => null)
    console.log(`  ${p.label} timed out: ${JSON.stringify(d)} net=${await netStatus(p)}`)
    await p.page.screenshot({ path: join(SHOTS, `timeout-${p.label}.png`) })
  }
  return done
}

const standings = (p) => p.page.getByTestId('bump-results').locator('li').allInnerTexts().then((rows) => rows.map((r) => r.replace(/\s*\(tú\)/, '').replace(/\s+/g, ' ').trim()))

async function pair(id, hostSpec, guestSpec, { joinBy, dropGuest }) {
  const out = (report.pairs[id] = {})
  const host = await player(hostSpec.engine, hostSpec.ctx, hostSpec.state, `host-${hostSpec.engine}`)
  const guest = await player(guestSpec.engine, guestSpec.ctx, guestSpec.state, `guest-${guestSpec.engine}`)
  await openBump(host)
  await host.page.getByTestId('bump-room-create').click()
  await lobby(host).waitFor({ timeout: 20000 })
  const code = await lobby(host).getAttribute('data-room')
  check(`${id}: host created a room`, /^[A-Z2-9]{8}$/.test(code ?? ''), code ? 'code ok' : 'none')
  check(`${id}: host chip Conectado`, (await netStatus(host)) === 'open')

  if (joinBy === 'code') {
    // A link to a room that does not exist opens the game with a clear error; then the guest types the real code.
    await guest.page.goto(`${WEB}/app/home?juego=bump&sala=ZZZZZZZZ`)
    // F05: a link never joins by itself; the person presses "Intentar entrar".
    await guest.page.getByTestId('bump-invitation-link-join').click({ timeout: 60000 })
    await guest.page.getByTestId('bump-online-error').waitFor({ timeout: 60000 })
    const errText = await guest.page.getByTestId('bump-online-error').innerText()
    check(`${id}: unknown room shows an error`, /no existe|ya no está disponible/.test(errText), errText.slice(0, 120))
    check(`${id}: invitation params removed from the address bar`, !guest.page.url().includes('sala='))
    await guest.page.getByTestId('bump-room-code-input').fill(code.toLowerCase())
    await guest.page.getByTestId('bump-room-join').click()
  } else {
    await guest.page.goto(`${WEB}/app/home?juego=bump&sala=${code}`)
    await guest.page.getByTestId('bump-invitation-link').waitFor({ timeout: 60000 })
    check(`${id}: the link opens Bump without joining`, !(await lobby(guest).isVisible()))
    await guest.page.getByTestId('bump-invitation-link-join').click()
  }
  await lobby(guest).waitFor({ timeout: 60000 })
  check(`${id}: guest joined by ${joinBy}`, (await lobby(guest).getAttribute('data-room')) === code)
  await host.page.waitForFunction(() => document.querySelectorAll('[data-testid="bump-member"]').length === 2, null, { timeout: 10000 })
  check(`${id}: host sees both members`, true)
  // Both choose the same Bumpy: repeated characters stay distinguishable by slot badges.
  await host.page.getByTestId('bump-online-char-mint').click(); await guest.page.getByTestId('bump-online-char-mint').click()
  await host.page.getByRole('radiogroup', { name: 'Bots', exact: true }).getByRole('radio', { name: '2', exact: true }).click().catch(async () => {
    await host.page.getByRole('button', { name: /^Bots:/ }).click(); await host.page.getByRole('menuitemradio', { name: /^2/ }).click()
  })
  await host.page.getByRole('radiogroup', { name: 'Rondas para ganar', exact: true }).getByRole('radio', { name: '1', exact: true }).click().catch(async () => {
    await host.page.getByRole('button', { name: /^Rondas para ganar:/ }).click(); await host.page.getByRole('menuitemradio', { name: /^1/ }).click()
  })
  check(`${id}: guest has no host controls`, !(await guest.page.getByTestId('bump-host-settings').isVisible()))
  await guest.page.getByTestId('bump-ready').click(); await host.page.getByTestId('bump-ready').click()
  await host.page.waitForFunction(() => !document.querySelector('[data-testid="bump-start"]')?.disabled, null, { timeout: 10000 })
  await host.shot(id, 'lobby'); await guest.shot(id, 'lobby')
  await host.page.getByTestId('bump-start').click()

  for (const p of [host, guest]) {
    await p.page.waitForFunction(() => document.querySelector('[data-testid="bump-canvas"]')?.dataset.ready === '1', null, { timeout: 60000 })
    check(`${id} ${p.label}: match on screen with 4 participants`, (await p.ds('players')) === '4')
  }
  await host.page.waitForFunction(() => ['playing', 'roundEnd', 'matchEnd'].includes(document.querySelector('[data-testid="bump-canvas"]')?.dataset.phase), null, { timeout: 15000 }).catch(() => {})
  check(`${id}: no pause button online`, !(await host.page.getByTestId('bump-pause').isVisible().catch(() => false)))
  await host.page.waitForTimeout(800); await host.shot(id, 'match'); await guest.shot(id, 'match')

  if (dropGuest) {
    guest.cut(4000)
    await guest.page.waitForFunction(() => ['reconnecting', 'offline'].includes(document.querySelector('[data-testid="bump-net"]')?.dataset.status), null, { timeout: 30000 }).then(() => check(`${id}: guest sees the drop`, true)).catch(() => check(`${id}: guest sees the drop`, false))
    await guest.shot(id, 'offline')
    const back = await guest.page.waitForFunction(() => document.querySelector('[data-testid="bump-net"]')?.dataset.status === 'open' || document.querySelector('[data-testid="bump-results"]'), null, { timeout: 30000 }).then(() => true).catch(() => false)
    check(`${id}: guest reconnects inside the grace`, back, await netStatus(guest))
  }

  const until = Date.now() + 240000
  const [hEnd, gEnd] = await Promise.all([play(host, until), play(guest, until)])
  check(`${id}: both screens reach the results`, hEnd && gEnd)
  if (hEnd && gEnd) {
    const [a, b] = [await standings(host), await standings(guest)]
    out.standings = a
    check(`${id}: same server result on both clients`, JSON.stringify(a) === JSON.stringify(b), a.join(' | '))
    check(`${id}: result stored by the server`, await host.page.getByText('Resultado decidido y guardado por el servidor.').isVisible())
    await host.shot(id, 'results'); await guest.shot(id, 'results')
    // Rematch: back to the lobby for everyone; then the host leaves and the guest becomes host.
    // F05: only the host starts the rematch; the guest's button marks it ready for it.
    check(`${id}: guest sees the ready-for-rematch toggle`, /Listo para la revancha/.test(await guest.page.getByTestId('bump-rematch').innerText()))
    await guest.page.getByTestId('bump-rematch').click()
    check(`${id}: guest press does not start the rematch`, await guest.page.getByText('Listo: esperando al anfitrión').waitFor({ timeout: 5000 }).then(() => true, () => false) && await guest.page.getByTestId('bump-results').isVisible())
    await host.page.getByTestId('bump-rematch').click()
    await lobby(host).waitFor({ timeout: 15000 }); await lobby(guest).waitFor({ timeout: 15000 })
    check(`${id}: host rematch returns both to the lobby`, true)
    await host.page.getByTestId('bump-room-leave').click()
    await guest.page.getByTestId('bump-host-settings').waitFor({ timeout: 15000 }).then(() => check(`${id}: host left, guest promoted`, true)).catch(() => check(`${id}: host left, guest promoted`, false))
  }
  await guest.page.getByTestId('bump-close').click()
  await guest.page.waitForTimeout(500)
  for (const p of [host, guest]) check(`${id} ${p.label}: no page errors`, p.errors.length === 0, p.errors.slice(0, 2))
  out.loops = await host.page.evaluate(() => globalThis.__bumpLoops ?? 0)
  await host.ctx.close(); await guest.ctx.close()
}

const [s1, s2] = [await login(USERS[0]), await login(USERS[1])]
const desktop = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }
if ('desktop'.includes(ONLY)) await pair('desktop', { engine: 'chromium', ctx: desktop, state: s1 }, { engine: 'firefox', ctx: desktop, state: s2 }, { joinBy: 'invitation link' })
if ('phones'.includes(ONLY)) await pair('phones', { engine: 'webkit', ctx: devices['iPhone 13 landscape'], state: s1 }, { engine: 'chromium', ctx: devices['Pixel 7'], state: s2 }, { joinBy: 'code', dropGuest: true })
for (const b of Object.values(browsers)) await b.close()
report.checks = checks; report.failures = failures
writeFileSync(join(SHOTS, 'report.json'), JSON.stringify(report, null, 2))
console.log(`\n${checks - failures.length}/${checks} checks passed`)
if (lab.violations.length) { console.log(`FAIL lab guard: requests outside the lab were blocked ${JSON.stringify(lab.violations.slice(0, 5))}`); failures.push('lab guard') }
process.exit(failures.length ? 1 : 0)
