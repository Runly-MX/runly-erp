// F06-A: real captures of every Runly Bump state for the visual audit, on the PRIVATE web + API pair (never the shared
// dev servers). Browser emulation with software raster on this machine: never a physical-device result.
//   Private pair and its identity: node scripts/bump-lab.mjs prepare, then the two commands it prints (F06-AFI-A).
//   node --env-file=.env scripts/bump-f06-capture.mjs [--only=desktop|phone-portrait|phone-landscape] [--zip]
// Two E2E users of the E2E company (E2E_USER_* and .e2e/bump-f04-users.json, never printed). The company leaderboard
// setting is switched on for one capture and restored. Output: .e2e/shots/runly-bump-f06/captures/*.png + index.json.
import { chromium, devices } from 'playwright'
import { bumpLabPreflight } from './lib/bump-lab.mjs'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { authMessage } from '../apps/shared/games/bump/net/protocol.js'

const req = createRequire(new URL('../apps/api/package.json', import.meta.url))
const WebSocket = req('ws')
const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const OUT = arg('out', '.e2e/shots/runly-bump-f06/captures')
const ONLY = arg('only', '')
// F06-AFI-A: identity, runtime config and /health checked before any sign-in; every browser is guarded.
const lab = await bumpLabPreflight()
const API = lab.identity.api, WEB = lab.identity.web
const COMPANY = '01a104ec-6405-7281-87f3-5f80cef7a306'
const USERS = [{ identifier: process.env.E2E_USER_EMAIL, password: process.env.E2E_USER_PASSWORD }, ...JSON.parse(readFileSync('.e2e/bump-f04-users.json', 'utf8')).users]
const CHARS = ['splash', 'berry', 'mint', 'grape', 'sunny']
const VIEWPORTS = [
  { id: 'desktop', ctx: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 } },
  { id: 'phone-portrait', ctx: devices['Pixel 7'] },
  { id: 'phone-landscape', ctx: devices['Pixel 7 landscape'] },
].filter((v) => v.id.includes(ONLY))
const index = []
const missed = []
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

async function apiLogin(user) {
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(user) })
  const token = (await r.json()).data?.access_token
  if (!token) throw new Error(`login failed (${r.status})`)
  const call = async (method, path, body) => {
    const res = await fetch(`${API}${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'X-Runly-Company-Id': COMPANY, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: res.status, body: await res.json().catch(() => null) }
  }
  const me = (await call('GET', '/profile/me')).body
  return { call, id: (me?.data ?? me?.profile ?? me)?.id }
}
// The second person, from node: a real socket through the real ticket route.
async function joinFromNode(u, code) {
  const t = await u.call('POST', `/games/bump/rooms/${code}/ticket`)
  if (!t.body?.ticket) return null
  const ws = new WebSocket(API.replace(/^http/, 'ws') + '/games/ws', { headers: { Origin: WEB } })
  ws.on('open', () => ws.send(authMessage(t.body.ticket)))
  ws.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'ping') ws.send(JSON.stringify({ t: 'pong', c: m.c })) })
  await wait(1200)
  return { send: (o) => ws.send(JSON.stringify(o)), close: () => { try { ws.send(JSON.stringify({ t: 'leave' })) } catch { /* closed */ } ws.close() } }
}

async function browserLogin() {
  const b = lab.wrap(await chromium.launch()); const ctx = await b.newContext({ locale: 'es-MX' }); const page = await ctx.newPage()
  await page.goto(WEB + '/')
  await page.locator('#identifier').fill(USERS[0].identifier); await page.locator('input[type="password"]').fill(USERS[0].password); await page.locator('button[type="submit"]').click()
  await page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 })
  const state = await ctx.storageState(); await b.close(); return state
}

async function choose(page, label, option) {
  const group = page.getByRole('radiogroup', { name: label, exact: true })
  if (await group.isVisible().catch(() => false)) await group.getByRole('radio', { name: option, exact: true }).click()
  else { await page.getByRole('button', { name: new RegExp(`^${label}:`) }).click(); await page.getByRole('menuitemradio', { name: new RegExp(`^${option}`) }).click() }
  await page.waitForTimeout(150)
}

async function openPage(browser, vp, state, theme) {
  const ctx = await browser.newContext({ ...vp.ctx, locale: 'es-MX', storageState: state })
  const page = await ctx.newPage()
  await page.addInitScript(([c, dark]) => {
    localStorage.setItem('runly.games.labs', '1'); localStorage.setItem('runly-active-company', c)
    localStorage.setItem('runly-theme', JSON.stringify({ state: { isDark: dark }, version: 0 }))
  }, [COMPANY, theme === 'dark'])
  const link = { current: null }
  await page.routeWebSocket(/\/games\/ws/, (ws) => { link.current = { ws, server: ws.connectToServer() } })
  await page.goto(WEB + '/')
  await page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 })
  await page.waitForTimeout(1500)
  const shot = async (state, note = '') => {
    const file = `${vp.id}-${theme}-${state}.png`
    await page.screenshot({ path: join(OUT, file) })
    index.push({ file, viewport: vp.id, theme, state, note })
  }
  const cut = () => { link.current?.ws.close({ code: 4000, reason: 'cut' }); link.current?.server.close() }
  return { ctx, page, shot, cut }
}

async function openBump(page) {
  const box = page.getByLabel('Buscar o ir a cualquier parte de Runly')
  await box.click(); await box.fill('/jugar'); await page.waitForTimeout(500); await page.keyboard.press('Enter')
  await page.getByTestId('games-catalog').waitFor({ timeout: 30000 })
}
const toMenu = async (page) => { await page.getByTestId('game-bump').click(); await page.getByTestId('bump-menu').waitFor({ timeout: 30000 }); await page.waitForTimeout(800) }
const back = async (page) => { await page.getByTestId('bump-back').first().click(); await page.getByTestId('bump-menu').waitFor({ timeout: 10000 }) }
const ds = (page, k) => page.getByTestId('bump-canvas').evaluate((el, key) => el.dataset[key], k).catch(() => null)
const waitD = (page, pred, timeout) => page.waitForFunction(pred, null, { timeout, polling: 100 }).then(() => true, () => false)
const tryStep = async (name, fn) => { try { await fn() } catch (e) { missed.push({ name, error: String(e.message).split('\n')[0].slice(0, 160) }); console.log(`  missed ${name}: ${String(e.message).split('\n')[0].slice(0, 120)}`) } }

// Shell-dependent screens, both themes: catalog card, menu, setup, difficulty, settings, stats, together, errors.
async function staticScreens(browser, vp, state, theme) {
  const { ctx, page, shot } = await openPage(browser, vp, state, theme)
  await tryStep(`${vp.id}-${theme} catalog`, async () => { await openBump(page); await page.getByTestId('game-bump').scrollIntoViewIfNeeded(); await shot('01-games-catalog-card') })
  await tryStep(`${vp.id}-${theme} menu`, async () => { await toMenu(page); await shot('02-menu') })
  await tryStep(`${vp.id}-${theme} setup`, async () => {
    await page.getByTestId('bump-menu-solo').click(); await page.getByTestId('bump-setup').waitFor({ timeout: 30000 }); await page.waitForTimeout(1200)
    await shot('03-setup')
    const dd = page.getByRole('button', { name: /^Dificultad:/ })
    if (await dd.isVisible().catch(() => false)) { await dd.click(); await page.waitForTimeout(300); await shot('04-difficulty-open'); await page.keyboard.press('Escape') } else await shot('04-difficulty-inline')
  })
  if (theme === 'light') await tryStep(`${vp.id} characters`, async () => {
    for (const c of CHARS) { await page.getByTestId(`bump-char-${c}`).click(); await page.waitForTimeout(700); await shot(`05-character-${c}`) }
  })
  await page.goto(WEB + '/'); await page.waitForTimeout(1500)
  await tryStep(`${vp.id}-${theme} settings`, async () => { await openBump(page); await toMenu(page); await page.getByTestId('bump-menu-settings').click(); await page.getByTestId('bump-settings').waitFor({ timeout: 15000 }); await page.waitForTimeout(500); await shot('06-settings'); await back(page) })
  await tryStep(`${vp.id}-${theme} stats`, async () => { await page.getByTestId('bump-menu-stats').click(); await page.getByTestId('bump-stats').waitFor({ timeout: 15000 }); await page.waitForTimeout(1200); await shot('07-stats-leaderboards-off'); await back(page) })
  await tryStep(`${vp.id}-${theme} together`, async () => {
    await page.getByTestId('bump-menu-together').click(); await page.getByTestId('bump-online-entry').waitFor({ timeout: 15000 }); await page.waitForTimeout(800)
    await shot('08-together-empty-invitations')
    await page.getByTestId('bump-room-code-input').fill('ZZZZ9999'); await page.getByTestId('bump-room-join').click()
    await page.getByTestId('bump-online-error').waitFor({ timeout: 10000 }); await shot('09-error-unknown-room')
  })
  await ctx.close()
}

// A solo match with 8 Bumpys: countdown, play, Bump, Brace, collapse, eliminations, late round, round end, results.
async function soloMatch(browser, vp, state) {
  const { ctx, page, shot } = await openPage(browser, vp, state, 'light')
  const touch = !!vp.ctx.hasTouch
  await openBump(page); await toMenu(page)
  await page.getByTestId('bump-menu-solo').click(); await page.getByTestId('bump-setup').waitFor({ timeout: 30000 })
  await choose(page, 'Bots rivales', '7'); await choose(page, 'Dificultad', 'Difícil'); await choose(page, 'Rondas para ganar', '1')
  await page.getByTestId('bump-play').click()
  await waitD(page, () => document.querySelector('[data-testid="bump-canvas"]')?.dataset.ready === '1', 60000)
  await tryStep(`${vp.id} countdown`, async () => { await page.waitForTimeout(600); await shot('10-countdown-8-bumpys') })
  await waitD(page, () => document.querySelector('[data-testid="bump-canvas"]')?.dataset.phase === 'playing', 8000)
  await page.waitForTimeout(900); await shot('11-match-8-bumpys')
  await tryStep(`${vp.id} bump`, async () => {
    if (touch) await page.getByTestId('bump-bump').tap(); else { await page.locator('.bump-stage').focus(); await page.keyboard.down('Space') }
    await page.waitForTimeout(160); await shot('12-bump-action'); if (!touch) await page.keyboard.up('Space')
  })
  await tryStep(`${vp.id} brace`, async () => {
    if (touch) { const b = page.getByTestId('bump-brace'); const box = await b.boundingBox(); await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2) } else await page.keyboard.down('ShiftLeft')
    await page.waitForTimeout(160); await shot('13-brace-action'); if (!touch) await page.keyboard.up('ShiftLeft')
  })
  await page.waitForTimeout(9000); await shot('14-crystal-islands-collapse', 'first ring collapsed (8 s)')
  await tryStep(`${vp.id} elimination`, async () => {
    const ok = await waitD(page, () => { const d = document.querySelector('[data-testid="bump-canvas"]')?.dataset; return d && Number(d.standing) < Number(d.players) }, 60000)
    if (!ok) throw Error('nobody fell')
    await page.waitForTimeout(250); await shot('15-elimination')
  })
  await tryStep(`${vp.id} late round`, async () => {
    const ok = await waitD(page, () => { const d = document.querySelector('[data-testid="bump-canvas"]')?.dataset; return d && (Number(d.standing) <= 2 || d.phase !== 'playing') }, 120000)
    if (!ok) throw Error('round did not reach 2 standing')
    await shot('16-late-round-last-two', 'the mode has no separate sudden-death phase; ring collapse closes the round')
  })
  await tryStep(`${vp.id} round end`, async () => { if (await waitD(page, () => ['roundEnd', 'matchEnd'].includes(document.querySelector('[data-testid="bump-canvas"]')?.dataset.phase), 150000)) { await page.waitForTimeout(300); await shot('17-round-end') } })
  await tryStep(`${vp.id} results`, async () => {
    await page.getByTestId('bump-results').waitFor({ timeout: 200000 }); await page.waitForTimeout(1200)
    const won = /Ganaste|ganaste/.test(await page.getByTestId('bump-results').innerText())
    await shot(`18-results-${won ? 'victory' : 'defeat'}`)
  })
  await tryStep(`${vp.id} paused`, async () => {
    if (touch) return
    await page.getByTestId('bump-rematch').click(); await page.waitForTimeout(4000)
    await page.getByTestId('bump-pause').click(); await page.waitForTimeout(400); await shot('19-paused')
  })
  await ctx.close()
}

// Online: room creation, lobby with 2 and with 8, invitation received, match start, reconnection, leaderboard on.
async function online(browser, vp, state, people) {
  const [me, other] = people
  const { ctx, page, shot, cut } = await openPage(browser, vp, state, 'light')
  await openBump(page); await toMenu(page)
  // Invitation received with Bump open: the other person invites me to their room.
  let otherRoom = null
  await tryStep(`${vp.id} invitation`, async () => {
    otherRoom = (await other.call('POST', '/games/bump/rooms')).body?.code
    const host = await joinFromNode(other, otherRoom)
    const inv = await other.call('POST', `/games/bump/rooms/${otherRoom}/invite`, { userIds: [me.id] })
    if (!inv.body?.invited) throw Error(`invite ${JSON.stringify(inv.body)}`)
    await page.getByTestId('bump-menu-invites').waitFor({ timeout: 30000 }); await page.waitForTimeout(600)
    await shot('20-menu-invitation-badge')
    await page.getByTestId('bump-menu-together').click(); await page.getByTestId('bump-invitation').first().waitFor({ timeout: 15000 }); await page.waitForTimeout(500)
    await shot('21-invitation-card')
    await page.getByTestId('bump-invitation-decline').first().click(); await page.waitForTimeout(400)
    host?.close()
  })
  await tryStep(`${vp.id} lobby`, async () => {
    if (!(await page.getByTestId('bump-online-entry').isVisible().catch(() => false))) { await page.getByTestId('bump-menu-together').click(); await page.getByTestId('bump-online-entry').waitFor({ timeout: 15000 }) }
    await page.getByTestId('bump-room-create').click(); await page.getByTestId('bump-lobby').waitFor({ timeout: 20000 }); await page.waitForTimeout(1000)
    await shot('22-lobby-created-1-person')
    const code = await page.getByTestId('bump-lobby').getAttribute('data-room')
    const guest = await joinFromNode(other, code)
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="bump-member"]').length === 2, null, { timeout: 15000 })
    await choose(page, 'Bots', '0'); await page.waitForTimeout(600); await shot('23-lobby-2-participants')
    await choose(page, 'Bots', '6'); await page.waitForTimeout(600); await shot('24-lobby-8-participants')
    await page.getByTestId('bump-invite-toggle').click(); await page.waitForTimeout(800); await shot('25-lobby-invite-panel'); await page.getByTestId('bump-invite-toggle').click()
    await choose(page, 'Rondas para ganar', '1')
    guest.send({ t: 'ready', on: true }); await page.getByTestId('bump-ready').click(); await page.waitForTimeout(500)
    await page.getByTestId('bump-start').click()
    await waitD(page, () => document.querySelector('[data-testid="bump-canvas"]')?.dataset.ready === '1', 60000)
    await page.waitForTimeout(500); await shot('26-online-countdown')
    await waitD(page, () => document.querySelector('[data-testid="bump-canvas"]')?.dataset.phase === 'playing', 10000)
    await page.waitForTimeout(1500); await shot('27-online-match-8')
    cut()
    await page.waitForFunction(() => ['reconnecting', 'offline'].includes(document.querySelector('[data-testid="bump-net"]')?.dataset.status), null, { timeout: 20000 })
    await page.waitForTimeout(300); await shot('28-reconnecting')
    await page.waitForFunction(() => document.querySelector('[data-testid="bump-net"]')?.dataset.status === 'open', null, { timeout: 30000 }).catch(() => {})
    await page.waitForTimeout(800); await shot('29-reconnected')
    guest.close(); await page.waitForTimeout(1500); await shot('30-other-person-left')
    await page.getByTestId('bump-results').waitFor({ timeout: 240000 }).then(async () => { await page.waitForTimeout(1000); await shot('31-online-results') }).catch(() => missed.push({ name: `${vp.id} online results`, error: 'no results in 240 s' }))
  })
  await ctx.close()
}

async function leaderboardOn(browser, vp, state, me) {
  const before = (await me.call('GET', '/games/bump/settings')).body
  try {
    await me.call('PUT', '/games/bump/settings', { leaderboards: true })
    const { ctx, page, shot } = await openPage(browser, vp, state, 'light')
    await tryStep(`${vp.id} leaderboard`, async () => {
      await openBump(page); await toMenu(page); await page.getByTestId('bump-menu-stats').click(); await page.getByTestId('bump-leaderboard').waitFor({ timeout: 15000 }); await page.waitForTimeout(1200)
      await shot('32-stats-leaderboards-on')
    })
    await ctx.close()
  } finally { await me.call('PUT', '/games/bump/settings', { leaderboards: !!before?.leaderboards }) }
}

rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true })
const state = await browserLogin()
const people = [await apiLogin(USERS[0]), await apiLogin(USERS[1])]
const browser = lab.wrap(await chromium.launch({ args: ['--enable-precise-memory-info'] }))
try {
  for (const vp of VIEWPORTS) {
    console.log(`${vp.id}`)
    for (const theme of ['light', 'dark']) await staticScreens(browser, vp, state, theme)
    await soloMatch(browser, vp, state)
    if (vp.id !== 'phone-landscape') await online(browser, vp, state, people)
    await leaderboardOn(browser, vp, state, people[0])
  }
} finally { await browser.close() }
writeFileSync(join(OUT, 'index.json'), JSON.stringify({ when: new Date().toISOString(), note: 'Chromium emulation with software raster; not physical devices.', captures: index, missed }, null, 2))
if (process.argv.includes('--zip')) execFileSync('tar', ['-a', '-c', '-f', `${OUT}.zip`, '-C', OUT, '.'])
console.log(`\n${index.length} captures, ${missed.length} missed`)
if (lab.violations.length) { console.log(`FAIL lab guard: requests outside the lab were blocked ${JSON.stringify(lab.violations.slice(0, 5))}`); process.exitCode = 1 }
