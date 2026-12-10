// F06-B browser stress of the games socket races on the PRIVATE pair (API 4090, web 5290; see verify-runly-bump-f04.mjs).
// One E2E user per engine sits in a lobby while the test forces, through a WebSocket route, the orderings that produced
// the F05 "WebSocket is already in CLOSING or CLOSED state" error: the socket closed before it opens, closed right
// after it opens (during login), and plain drops. Then rooms are created and left in quick succession. Pass = the lobby
// comes back every time, never more than one live socket, and no console or page errors.
//   node --env-file=.env scripts/bump-f06-socket-stress.mjs [--cycles=30]
import { chromium, webkit, devices } from 'playwright'
import { bumpLabPreflight, labAccounts } from './lib/bump-lab.mjs'
import { writeFileSync, mkdirSync } from 'node:fs'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const CYCLES = Number(arg('cycles', '30'))
// F06-AFI-A: identity, runtime config and /health checked before any sign-in; every browser is guarded.
const lab = await bumpLabPreflight()
const WEB = lab.identity.web
const { company: COMPANY, users: USERS } = labAccounts(lab.identity)
// F06-FRC /health diagnosis: every /health response the page receives (status, CORS header), and every failed probe.
const health = []
let checks = 0; const failures = []; const out = {}
const check = (name, ok, detail = '') => { checks++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ` (${JSON.stringify(detail)})` : ''}`); if (!ok) failures.push(name) }

async function run(label, engine, ctxOpts, user) {
  const b = lab.wrap(await engine.launch())
  const ctx = await b.newContext({ ...ctxOpts, locale: 'es-MX', ...(engine === webkit ? { serviceWorkers: 'block' } : {}) })
  const page = await ctx.newPage()
  const errors = []
  // F06-FRC diagnosis: WebKit reports every cross-origin fetch that a full document navigation cancels as
  // "Fetch API cannot load <url> due to access control checks" (reproduced in the device lab: 18 in 30 navigations of
  // the signed-in app, on /health, /chat/... alike; Chromium and Firefox stay silent; no unhandled rejection). Only
  // that exact message, for the lab API, while this test's own page.goto runs (+1.5 s), is counted apart, not ignored.
  let navUntil = 0
  const goto = async (url) => { navUntil = Infinity; try { await page.goto(url) } finally { navUntil = Date.now() + 1500 } }
  // Playwright splits a WebKit pageerror at the URL's "http:", so the host:port is compared, not the whole origin.
  const apiHost = new URL(lab.identity.api).host
  const cancelledByNav = (text) => { const h = /Fetch API cannot load (?:https?:)?\s*\/*([^\s/]+)\S* due to access control checks/.exec(text)?.[1]; return h === apiHost && Date.now() <= navUntil }
  page.on('pageerror', (e) => { const t = `${e.name}: ${e.message}`; if (cancelledByNav(t)) { out[`${label}-cancelled-by-navigation`] = (out[`${label}-cancelled-by-navigation`] ?? 0) + 1; return } errors.push(t.slice(0, 160)) })
  page.on('response', (r) => { if (new URL(r.url()).pathname === '/health') health.push({ label, at: Date.now(), method: r.request().method(), status: r.status(), acao: r.headers()['access-control-allow-origin'] ?? null }) })
  page.on('requestfailed', (q) => { if (new URL(q.url()).pathname === '/health') health.push({ label, at: Date.now(), method: q.method(), failed: q.failure()?.errorText ?? 'unknown' }) })
  page.on('console', (m) => { if (m.type() === 'error' && /access control|health/i.test(m.text())) health.push({ label, at: Date.now(), console: m.text().slice(0, 300), location: m.location() }) })
  page.on('pageerror', (e) => health.push({ label, at: Date.now(), pageerror: { name: e.name, message: String(e.message).slice(0, 300), stack: String(e.stack ?? '').slice(0, 800) } }))
  // Playwright's routeWebSocket mock (playwright-core _apiSendToPage) logs this, with no source URL, for server messages
  // still in flight when the test cuts the link. Runly code sending on a closed socket would raise a pageerror instead.
  const harnessMock = (m) => /CLOSING or CLOSED/.test(m.text()) && !m.location()?.url
  page.on('console', (m) => { if (m.type() === 'error' && !harnessMock(m) && !cancelledByNav(m.text()) && !/favicon|Failed to load resource|realtime|interactive-widget|LockManager|ERR_INTERNET_DISCONNECTED|NetworkError|WebSocket connection to/i.test(m.text())) errors.push(m.text().slice(0, 160)) })
  await page.addInitScript((c) => { localStorage.setItem('runly.games.labs', '1'); localStorage.setItem('runly-active-company', c) }, COMPANY)
  health.push({ label, at: Date.now(), mark: 'opening the app' })
  await goto(WEB + '/')
  await page.locator('#identifier').fill(user.identifier); await page.locator('input[type="password"]').fill(user.password); await page.locator('button[type="submit"]').click()
  await page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 })

  // Route: mode decides what happens to the NEXT connection the page opens.
  const route = { mode: 'pass', live: new Set(), opened: 0 }
  await page.routeWebSocket(/\/games\/ws/, (ws) => {
    route.opened++
    const mode = route.mode; route.mode = 'pass'
    if (mode === 'before-open') { ws.close({ code: 4000, reason: 'before-open' }); return }
    const server = ws.connectToServer()
    route.live.add(ws)
    ws.onClose(() => route.live.delete(ws))
    if (mode === 'during-auth') {
      ws.onMessage((m) => { server.send(m); if (String(m).includes('"auth"')) { ws.close({ code: 4000, reason: 'during-auth' }); server.close() } })
    }
  })
  const status = () => page.getByTestId('bump-net').first().getAttribute('data-status').catch(() => null)
  const backOpen = () => page.waitForFunction(() => document.querySelector('[data-testid="bump-net"]')?.dataset.status === 'open', null, { timeout: 30000 }).then(() => true, () => false)

  // A link to a room opens Bump without MirAI permissions; create a room from the together screen.
  health.push({ label, at: Date.now(), mark: 'signed-in, navigating to the room link' })
  await goto(`${WEB}/app/home?juego=bump&sala=ZZZZZZZZ`)
  health.push({ label, at: Date.now(), mark: 'room link loaded' })
  await page.getByTestId('bump-online-entry').waitFor({ timeout: 60000 })
  await page.getByTestId('bump-room-create').click()
  await page.getByTestId('bump-lobby').waitFor({ timeout: 20000 })
  check(`${label}: lobby open`, await backOpen())

  const modes = ['before-open', 'during-auth', 'drop']
  let recovered = 0, maxLive = 0
  for (let i = 0; i < CYCLES; i++) {
    const mode = modes[i % modes.length]
    route.mode = mode === 'drop' ? 'pass' : mode
    health.push({ label, at: Date.now(), mark: `cycle ${i} ${mode}` })
    for (const ws of [...route.live]) ws.close({ code: 4000, reason: 'drop' }) // drop the current link
    await page.waitForTimeout(150)
    if (mode !== 'drop') { await page.waitForTimeout(400) } // the next attempt meets the forced close; then it retries clean
    await page.waitForTimeout(1200) // a drop every ~2 s: a bad mobile network, within the 60 tickets/min limit
    if (await backOpen()) recovered++
    else {
      const why = await page.getByTestId('bump-online-error').innerText().catch(() => null)
      out[`${label}-stuck`] = { cycle: i, mode, status: await status(), error: why, lobby: await page.getByTestId('bump-lobby').isVisible().catch(() => false) }
      console.log('  stuck', JSON.stringify(out[`${label}-stuck`]))
      break
    }
    maxLive = Math.max(maxLive, route.live.size)
  }
  check(`${label}: lobby recovered after ${CYCLES} forced closes`, recovered === CYCLES, { recovered, sockets: route.opened })
  check(`${label}: never more than one live socket`, maxLive <= 1, maxLive)
  check(`${label}: still one member in the lobby`, (await page.locator('[data-testid="bump-member"]').count()) === 1)

  // Fast screen changes: leave and create again, quickly.
  let rooms = 0
  for (let i = 0; i < 5; i++) { // 6 rooms per minute per person is a product limit
    await page.getByTestId('bump-room-leave').click()
    await page.getByTestId('bump-room-create').click()
    if (await page.getByTestId('bump-lobby').waitFor({ timeout: 20000 }).then(() => true, () => false)) rooms++
  }
  await page.waitForTimeout(1000)
  check(`${label}: 5 fast leave/create cycles`, rooms === 5 && route.live.size <= 1, { rooms, live: route.live.size })
  // Close the game while a connection is pending.
  route.mode = 'before-open'
  await page.getByTestId('bump-room-leave').click(); await page.getByTestId('bump-room-create').click()
  await page.getByTestId('bump-close').click()
  await page.waitForTimeout(3000)
  check(`${label}: closing the game leaves no live socket`, route.live.size === 0, route.live.size)
  check(`${label}: no console or page errors`, errors.length === 0, errors.slice(0, 3))
  out[label] = { sockets: route.opened, recovered, errors: errors.length, status: await status() }
  await b.close()
}

await run('chromium-desktop', chromium, { viewport: { width: 1280, height: 800 } }, USERS[0])
await run('webkit-phone', webkit, { ...devices['iPhone 13'] }, USERS[1])
mkdirSync('.e2e/shots/runly-bump-f06', { recursive: true })
writeFileSync('.e2e/shots/runly-bump-f06/socket-stress.json', JSON.stringify({ when: new Date().toISOString(), cycles: CYCLES, out, checks, failures, health }, null, 2))
const odd = health.filter((h) => h.failed || h.console || h.pageerror || h.status >= 400 || (h.status && !h.acao))
for (const h of odd) { const prev = health.filter((x) => x.label === h.label && x.mark && x.at <= h.at).pop(); h.after = prev ? `${prev.mark} (+${h.at - prev.at} ms)` : null }
console.log(`WebKit cancelled-by-navigation reports (counted apart): ${JSON.stringify(Object.fromEntries(Object.entries(out).filter(([k]) => k.endsWith('-cancelled-by-navigation'))))}`)
console.log(`/health: ${health.filter((h) => h.status).length} respuestas, ${odd.length} anómalas ${JSON.stringify(odd.slice(0, 5))}`)
console.log(`\n${checks - failures.length}/${checks} checks passed`)
if (lab.violations.length) { console.log(`FAIL lab guard: requests outside the lab were blocked ${JSON.stringify(lab.violations.slice(0, 5))}`); failures.push('lab guard') }
process.exit(failures.length ? 1 : 0)
