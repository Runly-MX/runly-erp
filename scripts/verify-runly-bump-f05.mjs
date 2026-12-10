// Verification of Runly Bump F05 (invitations, lobby rules, stats, company settings, access modes) on a PRIVATE web +
// API pair, never the shared dev servers:
//   Private pair and its identity: node scripts/bump-lab.mjs prepare, then the two commands it prints (F06-AFI-A).
//   node --env-file=.env scripts/verify-runly-bump-f05.mjs              API rules + two independent browsers
//   node --env-file=.env scripts/verify-runly-bump-f05.mjs --preview    only the preview access checks; the API must run
//        with RUNLY_GAMES_BUMP_ACCESS=preview RUNLY_GAMES_PREVIEW_COMPANIES=<E2E company>
// Two real users of the E2E company (E2E_USER_* from .env and .e2e/bump-f04-users.json, never printed). Full matches,
// reconnection, host change and the host-only rematch in the browser are covered by verify-runly-bump-f04.mjs.
// Every company setting this script changes is put back at the end.
import { chromium } from 'playwright'
import { bumpLabPreflight } from './lib/bump-lab.mjs'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { authMessage } from '../apps/shared/games/bump/net/protocol.js'

const req = createRequire(new URL('../apps/api/package.json', import.meta.url))
const WebSocket = req('ws')
const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const PREVIEW = process.argv.includes('--preview')
const SHOTS = arg('shots', '.e2e/shots/runly-bump-f05'); mkdirSync(SHOTS, { recursive: true })
// F06-AFI-A: identity, runtime config and /health checked before any sign-in; every browser is guarded.
const lab = await bumpLabPreflight()
const API = lab.identity.api
const WEB = lab.identity.web
const COMPANY = '01a104ec-6405-7281-87f3-5f80cef7a306'
const USERS = [{ identifier: process.env.E2E_USER_EMAIL, password: process.env.E2E_USER_PASSWORD }, ...JSON.parse(readFileSync('.e2e/bump-f04-users.json', 'utf8')).users]
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
let checks = 0; const failures = []
const check = (name, ok, detail = '') => { checks += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ` (${typeof detail === 'string' ? detail : JSON.stringify(detail)})` : ''}`); if (!ok) failures.push(name) }

// ---------- API helpers ----------
async function apiLogin(user) {
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(user) })
  const token = (await r.json()).data?.access_token
  if (!token) throw new Error(`login failed (${r.status})`)
  const call = async (method, path, body) => {
    const res = await fetch(`${API}${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'X-Runly-Company-Id': COMPANY, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: res.status, body: await res.json().catch(() => null) }
  }
  const me = (await call('GET', '/profile/me')).body
  const profile = me?.data ?? me?.profile ?? me
  return { call, id: profile?.id, name: profile?.displayName ?? profile?.name }
}

// A game socket: auth with a ticket, keep every message.
function socket(ticket) {
  return new Promise((resolve) => {
    const ws = new WebSocket(API.replace(/^http/, 'ws') + '/games/ws', { headers: { Origin: WEB } })
    const msgs = []; const s = { ws, msgs, closed: null, send: (o) => ws.send(JSON.stringify(o)), room: () => [...msgs].reverse().find((m) => m.t === 'room'), leave: () => { try { ws.send(JSON.stringify({ t: 'leave' })) } catch { /* closed */ } ws.close() } }
    ws.on('message', (d) => msgs.push(JSON.parse(d)))
    ws.on('close', (c) => { s.closed = c })
    ws.on('open', () => { ws.send(authMessage(ticket)); resolve(s) })
    ws.on('error', () => resolve(s))
  })
}
const enter = async (u, code) => { const t = await u.call('POST', `/games/bump/rooms/${code}/ticket`); return t.body?.ticket ? socket(t.body.ticket) : { error: t.body?.code ?? t.status } }

const dbReq = createRequire(new URL('../apps/api/package.json', import.meta.url))
const { PrismaClient } = dbReq('@prisma/client'), { PrismaPg } = dbReq('@prisma/adapter-pg')
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) })
const unread = (userId, code) => db.notification.count({ where: { userId, sourceType: 'games', sourceId: code, readAt: null } })

const A = await apiLogin(USERS[0]), B = await apiLogin(USERS[1])
check('both users resolved', !!A.id && !!B.id)
const before = (await A.call('GET', '/games/bump/settings')).body
const restore = async () => {
  await A.call('PUT', '/games/bump/settings', { multiplayer: before?.multiplayer ?? true, leaderboards: before?.leaderboards ?? false, ...(PREVIEW ? { previewUserIds: before?.previewUserIds ?? [] } : {}) })
  await A.call('PUT', '/games/bump/leaderboard/opt-in', { on: false })
}

async function apiRules() {
  const acc = await A.call('GET', '/games/bump/access')
  check('access: labs mode in development, online for members', acc.body?.mode === 'labs' && acc.body?.online === true, acc.body?.mode)

  // Invitations: authorization, duplicates, notification lifecycle.
  const r1 = (await A.call('POST', '/games/bump/rooms')).body.code
  const host1 = await enter(A, r1); await wait(300)
  check('a non-member cannot invite from the room', (await B.call('POST', `/games/bump/rooms/${r1}/invite`, { userIds: [A.id] })).status === 404)
  const inv = await A.call('POST', `/games/bump/rooms/${r1}/invite`, { userIds: [B.id, '00000000-0000-4000-8000-000000000001', A.id] })
  check('invite: coworker invited, foreign id skipped as no_access', inv.body?.invited === 1 && inv.body.skipped.some((s) => s.reason === 'no_access'), inv.body)
  const again = await A.call('POST', `/games/bump/rooms/${r1}/invite`, { userIds: [B.id] })
  check('re-invite inside 60 s ignored (no spam)', again.body?.invited === 0 && again.body.skipped[0]?.reason === 'recent')
  await wait(400)
  check('exactly one unread notification for the invitee', (await unread(B.id, r1)) === 1, await unread(B.id, r1))
  check('lobby lists the pending invitation', host1.room()?.invites?.some((i) => i.userId === B.id && i.state === 'pending'))

  // One open room per host (simultaneous invitations from two hosts are covered by games-social.test.js: two E2E users only).
  check('a host asking for a second room gets the open one', (await A.call('POST', '/games/bump/rooms')).body?.code === r1)

  // Accept: the ticket consumes the invitation and reads its notification.
  const guest = await enter(B, r1); await wait(400)
  check('accept: invitee joins the room', host1.room()?.members?.some((m) => m.userId === B.id))
  check('accept marks the notification read', (await unread(B.id, r1)) === 0)
  check('accepted invitation gone from the list', !((await B.call('GET', '/games/bump/invitations')).body?.items ?? []).some((i) => i.code === r1))

  // Lobby rules: host-only settings and start, guest ready, capacity with bots.
  guest.send({ t: 'bots', count: 3, level: 'easy', rounds: 1 }); await wait(300)
  check('a guest cannot change the room settings', host1.room()?.bots !== 3)
  host1.send({ t: 'bots', count: 6, level: 'easy', rounds: 1 }); await wait(300)
  check('capacity: 2 people + 6 bots = 8', host1.room()?.bots === 6 && host1.room()?.capacity === 8, { bots: host1.room()?.bots, capacity: host1.room()?.capacity })
  const member = await A.call('POST', `/games/bump/rooms/${r1}/invite`, { userIds: [B.id] })
  check('inviting someone already in the room is skipped', member.body?.skipped?.[0]?.reason === 'member')
  guest.send({ t: 'start' }); await wait(300)
  check('a guest cannot start the match', host1.room()?.phase === 'lobby')

  // Host change: the host leaves, the guest is promoted.
  host1.leave(); await wait(600)
  check('host leaves: guest becomes host', guest.room()?.host === B.id)
  guest.leave()

  // Stats and leaderboards (P7 per F05: off by default per company, opt-in per person).
  const st = await A.call('GET', '/games/bump/stats')
  check('stats split multiplayer / with bots', st.status === 200 && st.body.multiplayer && st.body.withBots)
  check('leaderboard closed while the company keeps it off', (await A.call('GET', '/games/bump/leaderboard?period=week')).status === 403)
  check('a member cannot change company settings', (await B.call('PUT', '/games/bump/settings', { leaderboards: true })).status === 403)
  await A.call('PUT', '/games/bump/settings', { leaderboards: true })
  const hidden = await A.call('GET', '/games/bump/leaderboard?period=all')
  check('leaderboard on: people who did not opt in are hidden', hidden.status === 200 && !hidden.body.items.some((i) => i.userId === A.id || i.userId === B.id))
  await A.call('PUT', '/games/bump/leaderboard/opt-in', { on: true })
  const shown = await A.call('GET', '/games/bump/leaderboard?period=all')
  check('after opting in the person appears', shown.body?.items?.some((i) => i.userId === A.id), shown.body?.items?.length)
  for (const period of ['week', 'month']) check(`leaderboard period ${period}`, (await A.call('GET', `/games/bump/leaderboard?period=${period}`)).status === 200)
  check('unknown period falls back to the week', (await A.call('GET', '/games/bump/leaderboard?period=year')).body?.period === 'week')

  // Multiplayer off for the company: rooms refused, invitations listed as unavailable.
  await A.call('PUT', '/games/bump/settings', { multiplayer: false })
  const offAcc = (await B.call('GET', '/games/bump/access')).body
  check('multiplayer off: access says so', offAcc?.online === false, offAcc?.reason)
  check('multiplayer off: no new rooms', (await A.call('POST', '/games/bump/rooms')).status >= 400)
  await A.call('PUT', '/games/bump/settings', { multiplayer: true })
}

async function previewRules() {
  const acc = (await A.call('GET', '/games/bump/access')).body
  check('preview mode active on the API', acc?.mode === 'preview', acc?.mode)
  await A.call('PUT', '/games/bump/settings', { previewUserIds: [A.id] })
  const bAcc = (await B.call('GET', '/games/bump/access')).body
  check('preview: a member outside the list has no online access', bAcc?.online === false, bAcc?.reason)
  check('preview: outsider cannot create rooms', (await B.call('POST', '/games/bump/rooms')).status === 403)
  const code = (await A.call('POST', '/games/bump/rooms')).body?.code
  const host = await enter(A, code); await wait(300)
  const inv = await A.call('POST', `/games/bump/rooms/${code}/invite`, { userIds: [B.id] })
  check('preview: invitation to an outsider skipped as no_access', inv.body?.invited === 0 && inv.body.skipped[0]?.reason === 'no_access', inv.body)
  check('preview: outsider cannot get a ticket', !!(await enter(B, code)).error)
  await A.call('PUT', '/games/bump/settings', { previewUserIds: [A.id, B.id] })
  const guest = await enter(B, code); await wait(400)
  check('preview: added member joins', host.room()?.members?.some((m) => m.userId === B.id))
  await A.call('PUT', '/games/bump/settings', { previewUserIds: [A.id] }); await wait(600)
  check('preview: removing a member revokes the live seat', !host.room()?.members?.some((m) => m.userId === B.id) || guest.closed !== null, { closed: guest.closed })
  host.leave(); guest.leave()
}

// ---------- browsers: invitation delivery with Bump closed and open ----------
async function browserInvites() {
  const b = lab.wrap(await chromium.launch())
  const ctxFor = async (user) => {
    const ctx = await b.newContext({ locale: 'es-MX', viewport: { width: 1280, height: 800 } }); const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', (e) => { if (!/LockManager lock/.test(e.message)) errors.push(e.message.slice(0, 200)) })
    await page.addInitScript((c) => { localStorage.setItem('runly.games.labs', '1'); localStorage.setItem('runly-active-company', c) }, COMPANY)
    await page.goto(WEB + '/')
    await page.locator('#identifier').fill(user.identifier); await page.locator('input[type="password"]').fill(user.password); await page.locator('button[type="submit"]').click()
    await page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 })
    await page.waitForTimeout(2500) // realtime channel up
    return { ctx, page, errors }
  }
  const host = await ctxFor(USERS[0]), guest = await ctxFor(USERS[1])
  const shot = (p, name) => p.page.screenshot({ path: join(SHOTS, name + '.png') })

  // Host: menu -> together -> create room.
  const box = host.page.getByLabel('Buscar o ir a cualquier parte de Runly')
  await box.click(); await box.fill('/jugar'); await host.page.waitForTimeout(500); await host.page.keyboard.press('Enter')
  await host.page.getByTestId('game-bump').click()
  await host.page.getByTestId('bump-menu').waitFor({ timeout: 30000 }); await shot(host, 'menu')
  await host.page.getByTestId('bump-menu-together').click(); await host.page.getByTestId('bump-room-create').click()
  await host.page.getByTestId('bump-lobby').waitFor({ timeout: 20000 })
  const code = await host.page.getByTestId('bump-lobby').getAttribute('data-room')

  // 1. Guest outside Bump: a toast, the game is not opened.
  const invite = async () => {
    if (!(await host.page.getByTestId('bump-invite').isVisible().catch(() => false))) await host.page.getByTestId('bump-invite-toggle').click()
    const row = host.page.getByTestId('bump-invite').getByText(B.name, { exact: false }).first()
    await row.waitFor({ timeout: 15000 }); await row.click()
    await host.page.getByTestId('bump-invite-send').click()
    await host.page.getByTestId('bump-invite-result').waitFor({ timeout: 10000 })
    return host.page.getByTestId('bump-invite-result').innerText()
  }
  const sent = await invite()
  check('host sends an invitation from the lobby', /enviada a 1/.test(sent), sent.replace(/\s+/g, ' ').slice(0, 80))
  const toast = await guest.page.getByText(/te invita a Runly Bump/).first().waitFor({ timeout: 20000 }).then(() => true, () => false)
  check('Bump closed: the invitee gets a toast', toast)
  check('Bump closed: the game does not open by itself', !(await guest.page.getByTestId('bump-menu').isVisible().catch(() => false)))
  await shot(guest, 'invite-toast')
  await host.page.getByTestId('bump-invited').first().waitFor({ timeout: 5000 }).then(() => check('lobby shows the invited person', true), () => check('lobby shows the invited person', false))
  await shot(host, 'lobby-invited')

  // 2. The notification link opens Bump on the invitation, highlighted; joining needs "Unirse".
  await guest.page.goto(`${WEB}/app/home?juego=bump&sala=${code}`)
  const card = guest.page.locator(`[data-testid="bump-invitation"][data-code="${code}"]`)
  check('link opens the pending invitation card', await card.waitFor({ timeout: 60000 }).then(() => true, () => false))
  check('the link does not join by itself', !(await guest.page.getByTestId('bump-lobby').isVisible().catch(() => false)))
  await shot(guest, 'invitation-card')
  await card.getByTestId('bump-invitation-join').click()
  await guest.page.getByTestId('bump-lobby').waitFor({ timeout: 20000 })
  check('Unirse joins the room', (await guest.page.getByTestId('bump-lobby').getAttribute('data-room')) === code)
  await host.page.waitForFunction(() => document.querySelectorAll('[data-testid="bump-member"]').length === 2, null, { timeout: 10000 }).then(() => check('host sees the coworker in the lobby', true), () => check('host sees the coworker in the lobby', false))
  await shot(guest, 'lobby-guest')

  // 3. Guest with Bump open (menu): banner inside the game, no toast; it can decline.
  await guest.page.getByTestId('bump-room-leave').click()
  await guest.page.getByTestId('bump-back').click().catch(() => {})
  await guest.page.getByTestId('bump-menu').waitFor({ timeout: 15000 })
  await host.page.waitForFunction(() => document.querySelectorAll('[data-testid="bump-member"]').length === 1, null, { timeout: 15000 }).catch(() => {})
  // shortcut: the 60 s re-invite cooldown applies to the same person and room; wait it out instead of a second user.
  await host.page.waitForTimeout(61000)
  await invite()
  const banner = await guest.page.getByTestId('bump-invite-banner').waitFor({ timeout: 20000 }).then(() => true, () => false)
  check('Bump open: the invitation shows as an in-game banner', banner)
  check('Bump open: no Runly toast on top of the game', (await guest.page.locator('[data-sonner-toast]', { hasText: /te invita a Runly Bump/ }).count()) === 0)
  check('menu shows the pending count', await guest.page.getByTestId('bump-menu-invites').waitFor({ timeout: 5000 }).then(() => true, () => false), { api: ((await B.call('GET', '/games/bump/invitations')).body?.items ?? []).map((i) => i.state), menu: await guest.page.getByTestId('bump-menu').isVisible() })
  await shot(guest, 'invite-banner')
  await guest.page.getByTestId('bump-invite-banner-open').click()
  await guest.page.locator(`[data-testid="bump-invitation"][data-code="${code}"]`).getByTestId('bump-invitation-decline').click()
  await guest.page.waitForTimeout(500)
  check('decline reads the notification', (await unread(B.id, code)) === 0)
  check('decline removes the card', await guest.page.locator(`[data-testid="bump-invitation"][data-code="${code}"]`).waitFor({ state: 'detached', timeout: 10000 }).then(() => true, () => false))

  // Stats and settings screens render for a member and an admin.
  await guest.page.getByTestId('bump-back').click(); await guest.page.getByTestId('bump-menu-stats').click()
  check('stats screen renders', await guest.page.getByTestId('bump-stats').waitFor({ timeout: 10000 }).then(() => true, () => false))
  await shot(guest, 'stats')
  await host.page.getByTestId('bump-room-leave').click(); await host.page.getByTestId('bump-back').click().catch(() => {})
  await host.page.getByTestId('bump-menu-settings').click()
  check('admin sees company settings', await host.page.getByTestId('bump-admin').waitFor({ timeout: 10000 }).then(() => true, () => false))
  await host.page.getByRole('switch', { name: 'Multijugador en línea' }).click()
  check('turning multiplayer off asks for confirmation', await host.page.getByRole('dialog').waitFor({ timeout: 5000 }).then(() => true, () => false))
  await shot(host, 'settings-confirm')
  await host.page.getByRole('dialog').getByRole('button', { name: /Cancelar/ }).click()
  for (const p of [host, guest]) check(`no page errors (${p === host ? 'host' : 'guest'})`, p.errors.length === 0, p.errors.slice(0, 2))
  await b.close()
}

try {
  if (PREVIEW) await previewRules()
  else { await apiRules(); await browserInvites() }
} catch (e) {
  check('run completed', false, String(e.message).replace(/\s+/g, ' ').slice(0, 400))
} finally {
  await restore()
  await db.$disconnect()
}
writeFileSync(join(SHOTS, PREVIEW ? 'report-preview.json' : 'report.json'), JSON.stringify({ when: new Date().toISOString(), checks, failures }, null, 2))
console.log(`\n${checks - failures.length}/${checks} checks passed`)
if (lab.violations.length) { console.log(`FAIL lab guard: requests outside the lab were blocked ${JSON.stringify(lab.violations.slice(0, 5))}`); failures.push('lab guard') }
process.exit(failures.length ? 1 : 0)
