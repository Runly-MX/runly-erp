// F07-GX verification of Runly Games (catalog, routes, entry points, lifecycle, transfer, invitations) on the PRIVATE
// device lab (scripts/bump-device-lab.mjs start), never the shared dev servers. Browser emulation on this machine: it
// certifies neither real Safari nor physical phones.
//   node scripts/verify-games-f07gx.mjs [--shots=<dir>] [--only=catalog|routes|entry|lifecycle|invites] [--engines=chromium,firefox,webkit]
import { chromium, firefox, webkit, devices } from 'playwright'
import { bumpLabPreflight, labAccounts } from './lib/bump-lab.mjs'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const SHOTS = arg('shots', '.e2e/shots/games-f07gx'); mkdirSync(SHOTS, { recursive: true })
const ONLY = arg('only', '')
const ENGINE_NAMES = arg('engines', 'chromium,firefox,webkit').split(',')
const lab = await bumpLabPreflight()
const WEB = lab.identity.web
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]))
const ENGINES = { chromium, firefox, webkit }
let checks = 0; const failures = []; const report = { measures: {} }
const check = (name, ok, detail = '') => { checks += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ` (${typeof detail === 'string' ? detail : JSON.stringify(detail)})` : ''}`); if (!ok) failures.push(name) }
const GAME_CODE = /BumpGame|OrbitGame|MiraiGame|games\/bump|games\/orbit|assets\/games\//
const AI_REQ = /mirai|groq|openrouter|ollama|llm/i
const BENIGN = /downloadable font|favicon|Failed to load resource|ERR_ABORTED|ERR_FAILED|WebSocket|realtime|interactive-widget|LockManager lock|NS_BINDING_ABORTED/i
const accounts = labAccounts(lab.identity, env).users
const browsers = {}
const launch = async (engine) => (browsers[engine] ??= lab.wrap(await ENGINES[engine].launch(engine === 'chromium' ? { args: ['--autoplay-policy=no-user-gesture-required'] } : {})))
const home = (page) => page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 })

const states = {}
async function stateFor(i) {
  if (states[i]) return states[i]
  const b = await launch('chromium'); const c = await b.newContext({ locale: 'es-MX' }); const p = await c.newPage()
  await p.goto(WEB + '/'); await p.locator('#identifier').fill(accounts[i].identifier); await p.locator('input[type="password"]').fill(accounts[i].password); await p.locator('button[type="submit"]').click()
  await home(p); states[i] = await c.storageState(); await c.close(); return states[i]
}

// labs: local Labs flag; mockNoBump: the browser is told /games/bump/access grants nothing (client route guard test).
async function open({ engine = 'chromium', ctx = { viewport: { width: 1280, height: 800 } }, user = 0, labs = true, dark = false, noState = false, mockNoBump = false } = {}) {
  const b = await launch(engine)
  const context = await b.newContext({ ...ctx, locale: 'es-MX', ...(noState ? {} : { storageState: await stateFor(user) }), serviceWorkers: 'block' })
  const page = await context.newPage()
  const errors = [], requests = []
  page.on('pageerror', (e) => { if (!/LockManager lock/.test(e.message)) errors.push(e.message.slice(0, 200)) })
  page.on('console', (m) => { if (m.type() === 'error' && !BENIGN.test(m.text())) errors.push(m.text().slice(0, 200)) })
  page.on('request', (r) => requests.push({ url: r.url(), r }))
  await page.addInitScript(([labs, dark]) => {
    if (labs) localStorage.setItem('runly.games.labs', '1'); else localStorage.removeItem('runly.games.labs')
    localStorage.setItem('runly-theme', JSON.stringify({ state: { isDark: dark }, version: 0 }))
    const AC = globalThis.AudioContext
    if (AC) {
      globalThis.__ac = { made: 0, closed: 0 }
      globalThis.AudioContext = class extends AC { constructor(...a) { super(...a); globalThis.__ac.made++ } close() { globalThis.__ac.closed++; return super.close() } }
    }
  }, [labs, dark])
  // The device lab's runtime-config.js turns the Labs flag on at every load; without Labs it is stripped.
  if (!labs) await page.route('**/runtime-config.js', async (r) => { const res = await r.fetch(); await r.fulfill({ response: res, body: (await res.text()).replace(/try \{ window\.localStorage\.setItem\('runly\.games\.labs', '1'\); \} catch \(e\) \{\}/, '') }) })
  if (mockNoBump) await page.route('**/games/bump/access', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ mode: 'preview', online: false, shell: false, reason: 'no_access' }) }))
  return { page, context, errors, requests, shot: (name) => page.screenshot({ path: join(SHOTS, `${name}.png`) }), close: () => context.close() }
}
const path = (p) => new URL(p.page.url()).pathname
const settle = (p, ms = 600) => p.page.waitForTimeout(ms)
const urls = (p) => p.requests.map((x) => x.url)
const nav = (p, to) => p.page.evaluate((t) => { history.pushState({}, '', t); dispatchEvent(new PopStateEvent('popstate')) }, to)

async function catalog() {
  const widths = [320, 360, 390, 430, 768, 1024, 1920]
  const profiles = [
    ...widths.map((w) => ({ id: `chromium-${w}`, engine: 'chromium', ctx: { viewport: { width: w, height: w < 500 ? 800 : 900 }, hasTouch: w < 500 } })),
    { id: 'chromium-phone-landscape', engine: 'chromium', ctx: devices['Pixel 7 landscape'] },
    { id: 'firefox-1280', engine: 'firefox', ctx: { viewport: { width: 1280, height: 800 } } },
    { id: 'webkit-1280', engine: 'webkit', ctx: { viewport: { width: 1280, height: 800 } } },
    { id: 'webkit-phone', engine: 'webkit', ctx: { viewport: { width: 390, height: 780 }, hasTouch: true } },
  ].filter((x) => ENGINE_NAMES.includes(x.engine))
  for (const pr of profiles) for (const dark of [false, true]) {
    const tag = `${pr.id}-${dark ? 'dark' : 'light'}`
    const p = await open({ engine: pr.engine, ctx: pr.ctx, dark })
    await p.page.goto(WEB + '/app/juegos'); await p.page.getByTestId('games-catalog').waitFor({ timeout: 60000 }); await settle(p, 900)
    const m = await p.page.evaluate(() => {
      const main = document.scrollingElement
      const cards = [...document.querySelectorAll('[data-testid^="game-"]')]
      const rects = cards.map((c) => { const r = c.getBoundingClientRect(); return { id: c.dataset.testid, x: Math.round(r.x), y: Math.round(r.y + scrollY), w: Math.round(r.width), h: Math.round(r.height) } })
      const heading = [...document.querySelectorAll('h1,h2')].map((h) => h.textContent.trim())
      const clipped = cards.some((c) => [...c.querySelectorAll('span')].some((s) => s.scrollWidth > s.clientWidth + 1 && getComputedStyle(s).overflow !== 'visible'))
      return { overflowX: main.scrollWidth - main.clientWidth, rects, heading, clipped, bodyText: document.body.innerText, vw: innerWidth }
    })
    check(`${tag}: three games, no horizontal overflow`, m.rects.length === 3 && m.overflowX <= 1, { n: m.rects.length, overflowX: m.overflowX })
    check(`${tag}: titled Runly Games, not Juegos de MirAI`, m.heading.some((h) => h === 'Runly Games') && !/Juegos de MirAI/.test(m.bodyText), m.heading)
    const rows = {}; m.rects.forEach((r) => (rows[r.y] ??= []).push(r))
    check(`${tag}: cards of a row share height and stay inside the viewport`, Object.values(rows).every((row) => new Set(row.map((r) => r.h)).size === 1) && m.rects.every((r) => r.x >= 0 && r.x + r.w <= m.vw + 1), m.rects)
    check(`${tag}: no clipped text in cards`, !m.clipped)
    if (['chromium-320', 'chromium-390', 'chromium-768', 'chromium-1920', 'chromium-phone-landscape', 'firefox-1280', 'webkit-1280', 'webkit-phone'].includes(pr.id)) await p.shot(`catalog-${tag}`)
    if (pr.id === 'chromium-1024' && !dark) {
      await p.page.getByTestId('games-sound-button').click(); await settle(p, 300)
      check('sound popover opens from the header', await p.page.getByText('Volumen general').isVisible())
      await p.shot('catalog-sound-popover'); await p.page.keyboard.press('Escape')
    }
    check(`${tag}: no page errors`, p.errors.length === 0, p.errors.slice(0, 2))
    await p.close()
  }
}

async function routes() {
  for (const engine of ENGINE_NAMES) {
    const p = await open({ engine }); const tag = `routes-${engine}`
    for (const [g, ready] of [['saltos', () => p.page.getByRole('img', { name: /Juego Saltos/ })], ['orbit', () => p.page.locator('canvas').first()], ['bump', () => p.page.getByTestId('bump-menu')]]) {
      await p.page.goto(`${WEB}/app/juegos/${g}`)
      check(`${tag}: direct /app/juegos/${g} opens the game`, await ready().waitFor({ timeout: 60000 }).then(() => true, () => false))
      await p.page.reload()
      check(`${tag}: reload of /app/juegos/${g} stays in the game`, path(p) === `/app/juegos/${g}` && await ready().waitFor({ timeout: 60000 }).then(() => true, () => false))
    }
    await p.page.goto(`${WEB}/app/juegos`); await p.page.getByTestId('games-catalog').waitFor({ timeout: 60000 })
    await p.page.getByTestId('game-bump').click(); await p.page.getByTestId('bump-menu').waitFor({ timeout: 60000 })
    check(`${tag}: card click navigates to /app/juegos/bump`, path(p) === '/app/juegos/bump')
    await p.page.goBack(); await p.page.getByTestId('games-catalog').waitFor({ timeout: 20000 })
    check(`${tag}: back returns to the catalog`, path(p) === '/app/juegos' && !(await p.page.getByTestId('bump-menu').isVisible().catch(() => false)))
    await p.page.goForward(); check(`${tag}: forward reopens Bump`, await p.page.getByTestId('bump-menu').waitFor({ timeout: 20000 }).then(() => true, () => false))
    await p.page.goto(`${WEB}/app/juegos/no-existe`); await p.page.getByTestId('games-catalog').waitFor({ timeout: 30000 })
    check(`${tag}: unknown game id falls back to the catalog`, path(p) === '/app/juegos')
    if (engine === 'chromium') {
      const tab = await p.context.newPage(); await tab.goto(`${WEB}/app/juegos/orbit`)
      check(`${tag}: a new tab opens a game route`, await tab.locator('canvas').first().waitFor({ timeout: 60000 }).then(() => true, () => false)); await tab.close()
    }
    check(`${tag}: no page errors`, p.errors.length === 0, p.errors.slice(0, 2)); await p.close()
  }
  // A route is not an authorization: Bump denied (no Labs flag, no server grant) never opens by URL.
  const d = await open({ labs: false, mockNoBump: true })
  await d.page.goto(`${WEB}/app/juegos/bump`); await d.page.getByTestId('games-catalog').waitFor({ timeout: 60000 }); await settle(d, 1500)
  check('denied Bump: direct URL falls back to the catalog without opening the game', path(d) === '/app/juegos' && !(await d.page.getByTestId('bump-menu').isVisible().catch(() => false)))
  check('denied Bump: the catalog does not list it', (await d.page.getByTestId('game-bump').count()) === 0 && (await d.page.getByTestId('game-orbit').count()) === 1)
  check('denied Bump: the person is told', await d.page.getByText(/no está disponible para ti/).waitFor({ timeout: 3000 }).then(() => true, () => false))
  await d.close()
  const g = await open({ labs: false })
  await g.page.goto(`${WEB}/app/juegos/bump`); check('server grant without Labs flag: Bump opens', await g.page.getByTestId('bump-menu').waitFor({ timeout: 60000 }).then(() => true, () => false)); await g.close()
  const u = await open({ noState: true })
  await u.page.goto(`${WEB}/app/juegos/bump`); await settle(u, 2500)
  check('unauthenticated: no game, sign-in shown', !(await u.page.getByTestId('bump-menu').isVisible().catch(() => false)) && (await u.page.locator('#identifier').count()) === 1, path(u))
  await u.close()
  const e = await open({})
  await e.page.goto(`${WEB}/app/juegos`); await e.page.getByTestId('games-catalog').waitFor({ timeout: 60000 })
  await e.page.evaluate(() => { for (const k of Object.keys(localStorage)) if (/auth-token/.test(k)) localStorage.removeItem(k) })
  await e.page.goto(`${WEB}/app/juegos/bump`); await settle(e, 2500)
  check('expired session: no game, sign-in shown', !(await e.page.getByTestId('bump-menu').isVisible().catch(() => false)) && (await e.page.locator('#identifier').count()) === 1)
  await e.close()
}

async function entry() {
  const p = await open({})
  await p.page.goto(WEB + '/app/home'); await home(p.page); await settle(p, 1500)
  check('lab has MirAI disabled (no AI provider configured)', (await p.page.getByText('MirAI', { exact: true }).count()) === 0)
  const box = p.page.getByLabel('Buscar o ir a cualquier parte de Runly')
  p.requests.length = 0
  await box.click(); await box.fill('/jugar'); await settle(p, 500); await p.page.keyboard.press('Enter')
  check('/jugar opens the catalog route without MirAI', await p.page.getByTestId('games-catalog').waitFor({ timeout: 30000 }).then(() => true, () => false) && path(p) === '/app/juegos')
  check('/jugar made no AI request', !urls(p).some((u) => AI_REQ.test(u)), urls(p).filter((u) => AI_REQ.test(u)).slice(0, 3))
  await p.page.goto(WEB + '/app/home'); await home(p.page); p.requests.length = 0
  await p.page.keyboard.press('Control+k'); await settle(p, 500)
  await p.page.getByLabel('Buscar o ir a cualquier parte de Runly').fill('Abrir Runly Games'); await settle(p, 600)
  check('Ctrl+K lists "Abrir Runly Games"', await p.page.getByText('Abrir Runly Games').first().isVisible().catch(() => false))
  await p.page.keyboard.press('Enter')
  check('palette command opens the catalog route', await p.page.getByTestId('games-catalog').waitFor({ timeout: 30000 }).then(() => true, () => false) && path(p) === '/app/juegos')
  check('palette command made no AI request', !urls(p).some((u) => AI_REQ.test(u)), urls(p).filter((u) => AI_REQ.test(u)).slice(0, 3))
  check('no page errors', p.errors.length === 0, p.errors.slice(0, 2))
  await p.close()
  const d = await open({ labs: false, mockNoBump: true })
  await d.page.goto(WEB + '/app/juegos'); await d.page.getByTestId('games-catalog').waitFor({ timeout: 60000 }); await settle(d, 1500)
  check('no Bump access: catalog opens with Saltos and Orbit only', (await d.page.getByTestId('game-saltos').count()) === 1 && (await d.page.getByTestId('game-orbit').count()) === 1 && (await d.page.getByTestId('game-bump').count()) === 0)
  await d.close()
}

async function lifecycle() {
  const p = await open({}); const cdp = await p.context.newCDPSession(p.page)
  await cdp.send('Performance.enable')
  const counters = async () => { const c = await cdp.send('Memory.getDOMCounters'); const m = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value])); return { listeners: c.jsEventListeners, nodes: c.nodes, heapMB: +(m.JSHeapUsedSize / 1048576).toFixed(1) } }
  const bytes = async (list) => { let n = 0; for (const x of list) { const s = await x.r.sizes().catch(() => null); n += s?.responseBodySize ?? 0 } return n }
  const t0 = Date.now()
  await p.page.goto(WEB + '/app/home'); await home(p.page); await settle(p, 2000)
  const startReqs = p.requests.slice()
  report.measures.start = { requests: startReqs.length, bytes: await bytes(startReqs), ms: Date.now() - t0 }
  check('Runly start fetches no game bundle or game asset', !startReqs.some((x) => GAME_CODE.test(x.url)), startReqs.filter((x) => GAME_CODE.test(x.url)).map((x) => x.url).slice(0, 3))
  check('no AudioContext at Runly start', (await p.page.evaluate(() => globalThis.__ac?.made)) === 0)
  p.requests.length = 0; const t1 = Date.now()
  await nav(p, '/app/juegos'); await p.page.getByTestId('games-catalog').waitFor({ timeout: 60000 }); await settle(p, 800)
  const cat = p.requests.slice(); const assetsCat = cat.filter((x) => /assets\/games\//.test(x.url)).map((x) => x.url.split('/').pop())
  report.measures.catalog = { requests: cat.length, bytes: await bytes(cat), ms: Date.now() - t1, gameAssets: assetsCat }
  check('catalog loads no game engine chunk and no music', !cat.some((x) => /BumpGame|OrbitGame|MiraiGame|-loop-/.test(x.url)), assetsCat)
  check('catalog loads no Bump character atlas or arena', !cat.some((x) => /\/(splash|berry|mint|grape|sunny|arena)-\d+/.test(x.url)))
  const per = {}
  for (const [g, sel] of [['saltos', '[role=img]'], ['orbit', 'canvas'], ['bump', '[data-testid=bump-menu]']]) {
    p.requests.length = 0; const t = Date.now()
    await p.page.getByTestId(`game-${g}`).click(); await p.page.locator(sel).first().waitFor({ timeout: 60000 }); await settle(p, 800)
    per[g] = { requests: p.requests.length, bytes: await bytes(p.requests), ms: Date.now() - t }
    await p.page.goBack(); await p.page.getByTestId('games-catalog').waitFor({ timeout: 20000 })
  }
  report.measures.open = per
  const base = await counters(); const ac0 = await p.page.evaluate(() => ({ ...globalThis.__ac }))
  for (let i = 0; i < 5; i++) for (const g of ['bump', 'orbit', 'saltos']) {
    await p.page.getByTestId(`game-${g}`).click(); await settle(p, 500)
    check(`cycle ${i + 1} ${g}: a single instance on the route`, (await p.page.locator('[data-testid=bump-menu]').count()) <= 1 && (g === 'bump' || (await p.page.locator('canvas').count()) <= 3))
    await p.page.goBack(); await p.page.getByTestId('games-catalog').waitFor({ timeout: 20000 }); await settle(p, 300)
  }
  await p.page.getByTestId('game-saltos').click(); await settle(p, 400); await nav(p, '/app/juegos/orbit'); await settle(p, 900)
  check('Saltos -> Orbit by route: Saltos closed, Orbit open', (await p.page.getByRole('img', { name: /Juego Saltos/ }).count()) === 0 && (await p.page.locator('canvas').count()) >= 1)
  await nav(p, '/app/juegos/bump'); await p.page.getByTestId('bump-menu').waitFor({ timeout: 60000 })
  await nav(p, '/app/juegos/orbit'); await settle(p, 900)
  check('Bump -> Orbit by route: Bump menu gone', (await p.page.getByTestId('bump-menu').count()) === 0)
  await nav(p, '/app/home'); await home(p.page); await settle(p, 1200)
  check('game -> Home: no game left on screen', (await p.page.locator('canvas').count()) === 0 && (await p.page.getByTestId('bump-menu').count()) === 0)
  const ac1 = await p.page.evaluate(() => ({ ...globalThis.__ac })); const after = await counters()
  report.measures.lifecycle = { base, after, audioContexts: { before: ac0, after: ac1 } }
  check('no AudioContext left running after leaving every game', ac1.made - ac1.closed <= 1, ac1)
  check('listeners do not grow with 15 open/close cycles', after.listeners - base.listeners < 150, { base: base.listeners, after: after.listeners })
  check('DOM nodes return to the baseline', after.nodes - base.nodes < 800, { base: base.nodes, after: after.nodes })
  check('no page errors during the lifecycle run', p.errors.length === 0, p.errors.slice(0, 3))
  await p.close()
}

async function invites() {
  const host = await open({ user: 0 }), guest = await open({ user: 1 })
  await host.page.goto(WEB + '/app/juegos/bump'); await host.page.getByTestId('bump-menu').waitFor({ timeout: 60000 })
  await guest.page.goto(WEB + '/app/home'); await home(guest.page); await settle(guest, 2500)
  const toasts = () => guest.page.locator('[data-sonner-toast]', { hasText: /te invita a Runly Bump/ }).count()
  const makeRoom = async () => {
    if (await host.page.getByTestId('bump-lobby').isVisible().catch(() => false)) { await host.page.getByTestId('bump-room-leave').click(); await settle(host, 800) }
    if (!(await host.page.getByTestId('bump-menu').isVisible().catch(() => false))) await host.page.getByTestId('bump-back').click().catch(() => {})
    await host.page.getByTestId('bump-menu-together').click(); await host.page.getByTestId('bump-room-create').click()
    await host.page.getByTestId('bump-lobby').waitFor({ timeout: 20000 })
    return host.page.getByTestId('bump-lobby').getAttribute('data-room')
  }
  const sendInvite = async () => {
    if (!(await host.page.getByTestId('bump-invite').isVisible().catch(() => false))) await host.page.getByTestId('bump-invite-toggle').click()
    const rows = host.page.getByTestId('bump-invite').locator('button:not([data-testid="bump-invite-send"])'); await rows.first().waitFor({ timeout: 15000 }); for (let i = 0; i < await rows.count(); i++) await rows.nth(i).click()
    await host.page.getByTestId('bump-invite-send').click(); await host.page.getByTestId('bump-invite-result').waitFor({ timeout: 10000 })
    return host.page.getByTestId('bump-invite-result').innerText()
  }
  const cases = [
    ['Home', async () => { await guest.page.goto(WEB + '/app/home'); await home(guest.page) }, 'toast'],
    ['catalog', async () => { await guest.page.goto(WEB + '/app/juegos'); await guest.page.getByTestId('games-catalog').waitFor({ timeout: 60000 }) }, 'toast'],
    ['Saltos', async () => { await guest.page.goto(WEB + '/app/juegos/saltos'); await guest.page.getByRole('img', { name: /Juego Saltos/ }).waitFor({ timeout: 60000 }) }, 'toast'],
    ['Orbit', async () => { await guest.page.goto(WEB + '/app/juegos/orbit'); await guest.page.locator('canvas').first().waitFor({ timeout: 60000 }) }, 'toast'],
    ['Bump menu', async () => { await guest.page.goto(WEB + '/app/juegos/bump'); await guest.page.getByTestId('bump-menu').waitFor({ timeout: 60000 }) }, 'banner'],
  ]
  for (const [name, go, kind] of cases) {
    await go(); await settle(guest, 2500)
    await makeRoom(); const sent = await sendInvite()
    check(`invite, invitee in ${name}: sent`, /enviada a \d/.test(sent), sent.replace(/\s+/g, ' ').slice(0, 60))
    if (kind === 'toast') {
      check(`invitee in ${name}: gets the toast`, await guest.page.getByText(/te invita a Runly Bump/).first().waitFor({ timeout: 20000 }).then(() => true, () => false))
      check(`invitee in ${name}: game not opened by itself`, !(await guest.page.getByTestId('bump-lobby').isVisible().catch(() => false)))
    } else {
      check(`invitee in ${name}: banner inside Bump`, await guest.page.getByTestId('bump-invite-banner').waitFor({ timeout: 20000 }).then(() => true, () => false))
      check(`invitee in ${name}: no duplicate toast`, (await toasts()) === 0)
    }
    await guest.shot(`invite-${name.replace(/\s/g, '-')}`)
  }
  // A third person opens a second room and invites the same invitee: two live invitations at once.
  const host3 = await open({ user: 2 })
  await host3.page.goto(WEB + '/app/juegos/bump'); await host3.page.getByTestId('bump-menu').waitFor({ timeout: 60000 })
  await host3.page.getByTestId('bump-menu-together').click(); await host3.page.getByTestId('bump-room-create').click(); await host3.page.getByTestId('bump-lobby').waitFor({ timeout: 20000 })
  await host3.page.getByTestId('bump-invite-toggle').click()
  const rows3 = host3.page.getByTestId('bump-invite').locator('button:not([data-testid="bump-invite-send"])'); await rows3.first().waitFor({ timeout: 15000 })
  for (let i = 0; i < await rows3.count(); i++) await rows3.nth(i).click()
  await host3.page.getByTestId('bump-invite-send').click(); await host3.page.getByTestId('bump-invite-result').waitFor({ timeout: 10000 })
  await settle(guest, 1500)
  await guest.page.goto(WEB + '/app/juegos/bump'); await guest.page.getByTestId('bump-menu').waitFor({ timeout: 60000 })
  await guest.page.getByTestId('bump-menu-together').click()
  check('after a reload the pending invitations are listed', await guest.page.locator('[data-testid="bump-invitation"]').first().waitFor({ timeout: 20000 }).then(() => true, () => false))
  check('several simultaneous invitations are listed', (await guest.page.locator('[data-testid="bump-invitation"]').count()) >= 2)
  const link = await makeRoom()
  await guest.page.goto(`${WEB}/app/home?juego=bump&sala=${link}`)
  check('invitation link opens /app/juegos/bump', await guest.page.getByTestId('bump-online-entry').or(guest.page.getByTestId('bump-menu')).first().waitFor({ timeout: 60000 }).then(() => true, () => false) && path(guest) === '/app/juegos/bump', path(guest))
  check('invitation link does not join by itself', !(await guest.page.getByTestId('bump-lobby').isVisible().catch(() => false)))
  await host3.close()
  for (const p of [host, guest]) check('no page errors in the invitation run', p.errors.length === 0, p.errors.slice(0, 2))
  await host.close(); await guest.close()
}

const STEPS = { catalog, routes, entry, lifecycle, invites }
for (const [name, fn] of Object.entries(STEPS)) { if (ONLY && name !== ONLY) continue; try { await fn() } catch (e) { check(`${name}: ran`, false, e.message.split('\n')[0]) } }
for (const b of Object.values(browsers)) await b.close()
if (lab.violations.length) { console.log(`FAIL lab guard: requests outside the lab were blocked ${JSON.stringify(lab.violations.slice(0, 5))}`); failures.push('lab guard') }
writeFileSync(join(SHOTS, `report${ONLY ? `-${ONLY}` : ''}.json`), JSON.stringify({ when: new Date().toISOString(), checks, failures, ...report }, null, 2))
console.log(`\n${checks - failures.length}/${checks} checks passed`)
process.exitCode = failures.length ? 1 : 0
