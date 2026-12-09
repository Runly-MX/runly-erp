// F06-E integration lab: the REAL games router (routes/games-routes.js), games server, access rules, result writer and
// statistics, over real HTTP and WebSocket, on a DISPOSABLE Supabase database migrated with the whole history
// (scripts/lib/disposable-supabase.mjs). Identities are lab rows in that database (two companies, eleven people), so no
// real user, membership or permission is touched. Only authentication is a double: a header names the lab user, and
// the active-company check reads that user's membership from the lab database like the real middleware does.
//   node scripts/bump-f06-integration-lab.mjs
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { ROOT, startDisposableSupabase } from './lib/disposable-supabase.mjs'
import { createGamesServer } from '../apps/api/src/games/index.js'
import { GAMES_LIMITS } from '../apps/api/src/games/core/limits.js'
import { createBumpAccess } from '../apps/api/src/games/access.js'
import { createGamesRouter, createResultWriter } from '../apps/api/src/routes/games-routes.js'
import { authMessage } from '../apps/shared/games/bump/net/protocol.js'

const req = createRequire(join(ROOT, 'apps/api/package.json'))
const { Hono } = req('hono'), { serve } = req('@hono/node-server'), WebSocket = req('ws')
const { PrismaClient } = req('@prisma/client'), { PrismaPg } = req('@prisma/adapter-pg')
const ORIGIN = 'http://lab.runly.test'
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (pred, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await pred()) return true; await wait(25) } return false }
const results = []
const record = (step, ok, detail = '') => { results.push({ step, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${step}${detail !== '' ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`) }

let lab = null, prisma = null, http = null, games = null
const published = []

async function seed() {
  const company = (name) => prisma.company.create({ data: { name, slug: `lab-${name.toLowerCase().replace(/\W+/g, '-')}-${process.pid}` } })
  const [A, B] = [await company('Lab Juegos E2E'), await company('Lab Juegos B')]
  const person = async (i, extra = {}) => prisma.userProfile.create({ data: { authUserId: randomUUID(), displayName: `Jugador ${i}`, email: `lab-${i}-${process.pid}@runly.test`, ...extra } })
  const users = []
  for (let i = 0; i < 10; i++) users.push(await person(i))
  const outsider = await person('B')
  const bot = await person('bot', { isBot: true })
  for (const u of [...users, bot]) await prisma.membership.create({ data: { companyId: A.id, userId: u.id } })
  await prisma.membership.create({ data: { companyId: B.id, userId: outsider.id } })
  return { A: A.id, B: B.id, users: users.map((u) => ({ id: u.id, name: u.displayName, company: A.id })), outsider: { id: outsider.id, name: outsider.displayName, company: B.id }, bot: bot.id }
}

// The router exactly as apps/api/src/index.js mounts it, behind an authentication double.
function buildApp({ ownerId, realtime = true }) {
  const access = createBumpAccess({ prisma, env: { RUNLY_GAMES_BUMP_ACCESS: 'labs' } })
  const server = realtime ? createGamesServer({
    saveResult: createResultWriter(prisma, 'lab'), checkMembers: (companyId, ids) => access.playable(companyId, ids),
    allowedOrigins: [ORIGIN], requireTls: false, limits: GAMES_LIMITS,
    roomTimes: { graceMs: 1500, lobbyDropMs: 1500, lobbyIdleMs: 120_000, endedKeepMs: 120_000, matchCapMs: 120_000, inviteMs: 6000, reinviteMs: 60_000 },
    matchOptions: { countdownTicks: 0, roundEndTicks: 10, collapseTicks: 60 },
  }) : null
  const app = new Hono()
  app.use('*', async (c, next) => {
    const userId = c.req.header('x-lab-user'), companyId = c.req.header('x-lab-company')
    if (!userId) return c.json({ error: 'auth' }, 401)
    const isAdmin = userId === ownerId
    c.set('userId', userId); c.set('companyId', companyId)
    c.set('tenantContext', { isAdmin, permissionSet: new Set(isAdmin ? ['company.profile.update'] : []) })
    const profile = await prisma.userProfile.findUnique({ where: { id: userId }, select: { displayName: true } })
    c.set('userContext', { profile })
    return next()
  })
  const requireActiveCompany = async (c, next) => {
    const m = await prisma.membership.findFirst({ where: { companyId: c.get('companyId'), userId: c.get('userId'), enabled: true } })
    return m ? next() : c.json({ error: 'company', code: 'company' }, 403)
  }
  const requirePermission = (p) => async (c, next) => requireActiveCompany(c, async () => (c.get('tenantContext').permissionSet.has(p) ? next() : c.json({ error: 'perm' }, 403)))
  const requireInstanceAdmin = async (c, next) => (c.get('userId') === ownerId ? next() : c.json({ error: 'instance' }, 403))
  app.route('/', createGamesRouter({ prisma, games: server, access, requireActiveCompany, requirePermission, requireInstanceAdmin, notificationService: { publish: async (x) => { published.push(x) } } }))
  return { app, server }
}

async function listen(built) {
  const node = await new Promise((r) => { const s = serve({ fetch: built.app.fetch, port: 0, hostname: '127.0.0.1' }, () => r(s)) })
  built.server?.attach(node)
  const port = node.address().port
  const call = async (u, method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'x-lab-user': u.id, 'x-lab-company': u.company, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: res.status, body: await res.json().catch(() => null) }
  }
  return { node, port, call }
}

// A game socket through the HTTP ticket, like the client: -> { ws, msgs, closed, room(), send } or { error }.
async function enter(u, code) {
  const t = await http.call(u, 'POST', `/games/bump/rooms/${code}/ticket`)
  if (!t.body?.ticket) return { error: t.body?.code ?? t.status, status: t.status }
  const ws = new WebSocket(`ws://127.0.0.1:${http.port}/games/ws`, { headers: { Origin: ORIGIN } })
  const s = { u, ws, msgs: [], closed: null, send: (o) => ws.send(JSON.stringify(o)), room: () => [...s.msgs].reverse().find((m) => m.t === 'room') }
  ws.on('message', (d) => s.msgs.push(JSON.parse(d)))
  ws.on('close', (code) => { s.closed = code })
  ws.on('open', () => ws.send(authMessage(t.body.ticket)))
  await until(() => s.msgs.some((m) => m.t === 'welcome') || s.closed !== null)
  return s
}
const leave = (s) => { try { s.send({ t: 'leave' }) } catch { /* closed */ } s.ws.close() }
const create = async (u) => (await http.call(u, 'POST', '/games/bump/rooms')).body?.code

async function main() {
  lab = await startDisposableSupabase({ tag: 'runly-bump-f06-int', dbs: ['main'] })
  const mig = lab.prisma(['migrate', 'deploy'], 'main')
  record('disposable database migrated with the whole history', mig.ok, mig.ok ? `${(mig.ms / 1000).toFixed(1)} s` : mig.out.slice(-300))
  if (!mig.ok) return
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: lab.url('main') }) })
  const S = await seed()
  const [u0, u1, u2, u3, u4, u5, u6, u7, u8, u9] = S.users
  const built = buildApp({ ownerId: u0.id })
  games = built.server
  http = await listen(built)

  // --- 8 humans, the 9th refused, bots only fill free places ---
  const r1 = await create(u0)
  const eight = []
  for (const u of [u0, u1, u2, u3, u4, u5, u6, u7]) eight.push(await enter(u, r1))
  await until(() => eight[0].room()?.members.length === 8)
  record('8 humans join one room over HTTP ticket + WebSocket', eight[0].room()?.members.length === 8 && eight.every((s) => s.closed === null))
  const ninth = await http.call(u8, 'POST', `/games/bump/rooms/${r1}/ticket`)
  record('the 9th person is refused (409 full)', ninth.status === 409 && ninth.body?.code === 'full')
  eight[0].send({ t: 'bots', count: 3, level: 'normal', rounds: 1 })
  await wait(300)
  record('with 8 humans there is no room for bots (maxBots 0)', eight[0].room()?.bots === 0 && eight[0].room()?.maxBots === 0, { bots: eight[0].room()?.bots })
  for (const s of eight.slice(4)) leave(s)
  await until(() => eight[0].room()?.members.length === 4)
  eight[0].send({ t: 'bots', count: 7, level: 'hard', rounds: 1 })
  await until(() => eight[0].room()?.bots === 4)
  record('4 humans: bots clamp to the 4 free places', eight[0].room()?.bots === 4 && eight[0].room()?.maxBots === 4)

  // --- host change when the host leaves the lobby ---
  leave(eight[0])
  await until(() => eight[1].room()?.host === u1.id)
  record('host leaves the lobby: the next connected member becomes host', eight[1].room()?.host === u1.id)

  // --- reconnection in the lobby: a new ticket within the drop window keeps the place ---
  eight[2].ws.terminate()
  await until(() => eight[1].room()?.members.find((m) => m.userId === u2.id)?.connected === false, 3000)
  const back = await enter(u2, r1)
  await until(() => eight[1].room()?.members.find((m) => m.userId === u2.id)?.connected === true, 3000)
  record('lobby drop + reconnection with a new ticket keeps the member', back.closed === null && eight[1].room()?.members.length === 3)
  eight[3].ws.terminate()
  await until(() => eight[1].room()?.members.length === 2, 5000)
  record('a member who does not come back is removed after the drop window', eight[1].room()?.members.length === 2)
  for (const s of [eight[1], back]) leave(s)
  await until(() => !games.rooms.get(r1))
  record('the room closes when the last person leaves', !games.rooms.get(r1))

  // --- a full match: result persisted, history and stats from the database ---
  const r2 = await create(u0)
  const p = [await enter(u0, r2), await enter(u1, r2)]
  p[0].send({ t: 'bots', count: 2, level: 'hard', rounds: 1 })
  for (const s of p) s.send({ t: 'ready', on: true })
  await until(() => p[0].room()?.members.every((m) => m.ready) && p[0].room()?.bots === 2)
  p[0].send({ t: 'start' })
  const ended = await until(() => p[0].room()?.phase === 'ended', 90_000)
  const res = p[0].room()?.result
  record('a match with 2 humans + 2 bots ends and is saved', ended && res?.saved === true, res ? { winnerSlot: res.winnerSlot, rounds: res.rounds } : 'no result')
  const row = await prisma.gameMatchResult.findFirst({ where: { companyId: S.A, roomCode: r2 } })
  record('result row: company, 4 participants, human user ids, hashes', !!row && row.participants.length === 4 && row.participants.filter((x) => x.userId).length === 2 && !!row.inputHash && !!row.finalHash)
  const hist = await http.call(u1, 'GET', '/games/bump/history')
  record('history of a participant lists the match', hist.body?.items?.some((x) => x.roomCode === r2))
  const histOther = await http.call(u9, 'GET', '/games/bump/history')
  record('history of a non-participant does not', histOther.status === 200 && !histOther.body.items.some((x) => x.roomCode === r2))
  const st = await http.call(u0, 'GET', '/games/bump/stats')
  record('personal stats: the 2-human match counts as multiplayer, not with-bots', st.status === 200 && st.body?.multiplayer?.played === 1 && st.body.withBots.played === 0, st.body?.multiplayer)

  // --- rematch without new data, then a match abandoned by its humans is not saved ---
  for (const s of p) s.send({ t: 'ready', on: true })
  await wait(200)
  p[0].send({ t: 'start' })
  await until(() => p[0].room()?.phase === 'playing')
  const before = await prisma.gameMatchResult.count({ where: { companyId: S.A } })
  for (const s of p) leave(s)
  await until(() => !games.rooms.get(r2))
  await wait(500)
  record('a match every human leaves closes without a result (cancelled)', !games.rooms.get(r2) && (await prisma.gameMatchResult.count({ where: { companyId: S.A } })) === before)

  // --- voluntary leaderboards ---
  const lbOff = await http.call(u0, 'GET', '/games/bump/leaderboard')
  record('leaderboards are off by default (403 leaderboards_off)', lbOff.status === 403 && lbOff.body?.code === 'leaderboards_off')
  record('a non-admin cannot turn them on', (await http.call(u1, 'PUT', '/games/bump/settings', { leaderboards: true })).status === 403)
  record('the company admin turns them on', (await http.call(u0, 'PUT', '/games/bump/settings', { leaderboards: true })).body?.leaderboards === true)
  const lbNoOpt = await http.call(u0, 'GET', '/games/bump/leaderboard?period=all')
  record('nobody opted in: nobody is listed', lbNoOpt.status === 200 && lbNoOpt.body.items.length === 0, lbNoOpt.body?.items)
  await http.call(u1, 'PUT', '/games/bump/leaderboard/opt-in', { on: true })
  const lbOpt = await http.call(u0, 'GET', '/games/bump/leaderboard?period=all')
  record('only the person who opted in is listed', lbOpt.body?.items?.length === 1 && lbOpt.body.items[0].userId === u1.id, lbOpt.body?.items?.map((x) => x.userId === u1.id))

  // --- invitations: several hosts, decline, expiry, while in another room, other company ---
  const ra = await create(u0), rb = await create(u1), rc = await create(u2)
  const ha = await enter(u0, ra), hb = await enter(u1, rb), hc = await enter(u5, rc) // u5 already plays in rc
  await http.call(u0, 'POST', `/games/bump/rooms/${ra}/invite`, { userIds: [u5.id, u6.id] })
  const inv2 = await http.call(u1, 'POST', `/games/bump/rooms/${rb}/invite`, { userIds: [u5.id, S.outsider.id, S.bot] })
  const list5 = await http.call(u5, 'GET', '/games/bump/invitations')
  record('two hosts invite the same person: both invitations listed', list5.body?.items?.length === 2 && new Set(list5.body.items.map((x) => x.code)).size === 2)
  record('invitations reach a person who is already in another room', hc.closed === null && list5.body.items.every((x) => x.code !== rc))
  record('a person of another company and a bot are skipped', inv2.body?.invited === 1 && inv2.body.skipped.every((x) => x.reason === 'no_access') && inv2.body.skipped.length === 2, inv2.body)
  record('one in-app notification per invitation batch (no duplicates)', published.filter((x) => x.input.recipients.userIds.includes(u5.id)).length === 2)
  record('the outsider sees no invitation', (await http.call(S.outsider, 'GET', '/games/bump/invitations')).body?.items?.length === 0)
  await http.call(u5, 'POST', `/games/bump/invitations/${ra}/decline`)
  record('a declined invitation disappears', !(await http.call(u5, 'GET', '/games/bump/invitations')).body.items.some((x) => x.code === ra))
  const join6 = await enter(u6, ra)
  record('accepting = entering with a ticket; the invitation is consumed', join6.closed === null && !(await http.call(u6, 'GET', '/games/bump/invitations')).body.items.length)
  await wait(6200)
  record('an invitation expires after its lifetime', (await http.call(u5, 'GET', '/games/bump/invitations')).body.items.length === 0)
  for (const s of [ha, hb, hc, join6]) leave(s)

  // --- company isolation on the socket path ---
  const rd = await create(u0)
  const hd = await enter(u0, rd)
  const cross = await http.call(S.outsider, 'POST', `/games/bump/rooms/${rd}/ticket`)
  record('another company cannot get a ticket for the room (404)', cross.status === 404)
  const crossInvite = await http.call(S.outsider, 'POST', `/games/bump/rooms/${rd}/invite`, { userIds: [u3.id] })
  record('another company cannot invite into it', crossInvite.status === 404)

  // --- revoked access: membership disabled while connected (periodic re-check, at most 60 s) ---
  const h3 = await enter(u3, rd)
  await prisma.membership.updateMany({ where: { companyId: S.A, userId: u3.id }, data: { enabled: false } })
  const t0 = Date.now()
  const revoked = await until(() => h3.closed !== null, 75_000)
  record('a disabled membership is dropped from the room by the re-check', revoked && h3.closed === 4403, `${h3.closed} after ${((Date.now() - t0) / 1000).toFixed(0)} s`)
  record('and gets no new ticket', (await http.call(u3, 'POST', `/games/bump/rooms/${rd}/ticket`)).status === 403)
  await prisma.membership.updateMany({ where: { companyId: S.A, userId: u3.id }, data: { enabled: true } })

  // --- maintenance (drain) by the instance owner ---
  record('a non-owner cannot drain', (await http.call(u1, 'PUT', '/games/admin/maintenance', { draining: true })).status === 403)
  const drain = await http.call(u0, 'PUT', '/games/admin/maintenance', { draining: true })
  record('the owner drains: status reports it', drain.status === 200 && drain.body?.draining === true)
  const noRoom = await http.call(u4, 'POST', '/games/bump/rooms')
  record('while draining no new room (503 draining)', noRoom.status === 503 && noRoom.body?.code === 'draining')
  const h4 = await enter(u4, rd)
  hd.send({ t: 'ready', on: true }); h4.send({ t: 'ready', on: true })
  await wait(300)
  hd.send({ t: 'start' })
  await wait(500)
  record('while draining an open lobby cannot start (notice draining)', hd.room()?.phase === 'lobby' && hd.room()?.notice === 'draining' && hd.msgs.some((m) => m.t === 'notice' && m.code === 'draining'))
  await http.call(u0, 'PUT', '/games/admin/maintenance', { draining: false })
  const again = await http.call(u4, 'POST', '/games/bump/rooms')
  record('after maintenance new rooms work again', [200, 201].includes(again.status))

  // --- online mode off for the company: rooms closed, solo data intact ---
  const off = await http.call(u0, 'PUT', '/games/bump/settings', { multiplayer: false })
  await until(() => hd.closed !== null, 3000)
  record('multiplayer off closes the company rooms (4423)', off.body?.multiplayer === false && hd.closed === 4423 && h4.closed === 4423)
  const accessOff = await http.call(u1, 'GET', '/games/bump/access')
  record('access reports disabled; history and stats still answer', accessOff.body?.online === false && accessOff.body?.reason === 'disabled' && (await http.call(u1, 'GET', '/games/bump/history')).body.items.length >= 1 && (await http.call(u1, 'GET', '/games/bump/stats')).status === 200)
  record('no room or ticket while off (403 disabled)', (await http.call(u1, 'POST', '/games/bump/rooms')).body?.code === 'disabled')
  await http.call(u0, 'PUT', '/games/bump/settings', { multiplayer: true })

  // --- instance without realtime (RUNLY_GAMES_REALTIME=off): solo endpoints keep working ---
  const plain = await listen(buildApp({ ownerId: u0.id, realtime: false }))
  const pa = await plain.call(u1, 'GET', '/games/bump/access')
  record('realtime off: access says realtime false / reason off', pa.body?.realtime === false && pa.body?.reason === 'off')
  record('realtime off: rooms answer 503 off', (await plain.call(u1, 'POST', '/games/bump/rooms')).body?.code === 'off')
  record('realtime off: history, stats and leaderboard still answer from the database', (await plain.call(u1, 'GET', '/games/bump/history')).body?.items?.length >= 1 && (await plain.call(u1, 'GET', '/games/bump/stats')).status === 200 && (await plain.call(u1, 'GET', '/games/bump/leaderboard')).status === 200)
  const up = await new Promise((r) => { const w = new WebSocket(`ws://127.0.0.1:${plain.port}/games/ws`, { headers: { Origin: ORIGIN } }); w.on('open', () => { w.close(); r('open') }); w.on('error', () => r('refused')); w.on('unexpected-response', (_, res) => r(res.statusCode)) })
  record('realtime off: no socket endpoint', up !== 'open', up)
  plain.node.close()

  // --- E2E cleanup (scripts/bump-e2e-cleanup.mjs) against this database: every filter, both companies ---
  const optB = `games.leaderboard:${S.B}`
  await prisma.gameCompanySettings.upsert({ where: { companyId: S.B }, create: { companyId: S.B, leaderboards: true }, update: {} })
  await prisma.gameMatchResult.create({ data: { companyId: S.B, game: 'bump', mode: 'last-bump-standing', matchKey: `lab-b-${process.pid}`, roomCode: 'BBBBBBBB', seed: 1n, participants: [], standings: [], rounds: 1, inputHash: 'h', finalHash: 'f', startedAt: new Date(), endedAt: new Date() } })
  await prisma.notification.create({ data: { userId: S.outsider.id, companyId: S.B, sourceType: 'games', sourceId: 'BBBBBBBB', title: 'B games' } })
  await prisma.userPreference.create({ data: { userId: S.outsider.id, key: optB, value: true } })
  await prisma.notification.create({ data: { userId: u1.id, companyId: S.A, sourceType: 'games', sourceId: ra, title: 'A games' } })
  await prisma.notification.create({ data: { userId: u1.id, companyId: S.A, sourceType: 'chat', title: 'A chat' } })
  await prisma.userPreference.create({ data: { userId: u1.id, key: 'home.layout', value: { a: 1 } } })
  const snapshot = async () => ({
    users: await prisma.userProfile.count(), memberships: await prisma.membership.count(), companies: await prisma.company.count(),
    aResults: await prisma.gameMatchResult.count({ where: { companyId: S.A } }), aSettings: await prisma.gameCompanySettings.count({ where: { companyId: S.A } }),
    aGamesNotif: await prisma.notification.count({ where: { companyId: S.A, sourceType: 'games' } }), aOtherNotif: await prisma.notification.count({ where: { companyId: S.A, NOT: { sourceType: 'games' } } }),
    aOptIn: await prisma.userPreference.count({ where: { key: `games.leaderboard:${S.A}` } }), otherPrefs: await prisma.userPreference.count({ where: { key: 'home.layout' } }),
    b: [await prisma.gameMatchResult.count({ where: { companyId: S.B } }), await prisma.gameCompanySettings.count({ where: { companyId: S.B } }), await prisma.notification.count({ where: { companyId: S.B } }), await prisma.userPreference.count({ where: { key: optB } })].join(','),
  })
  const cleanup = (...a) => spawnSync(process.execPath, [join(ROOT, 'scripts/bump-e2e-cleanup.mjs'), ...a], { cwd: ROOT, encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, DATABASE_URL: lab.url('main') } })
  const s0 = await snapshot()
  const refusedB = cleanup('--company', S.B, '--apply')
  record('cleanup refuses a company without "E2E" in its name, even with --apply', refusedB.status !== 0 && JSON.stringify(await snapshot()) === JSON.stringify(s0), refusedB.stderr.trim())
  const dry = cleanup('--company', S.A)
  record('cleanup dry run counts and deletes nothing', dry.status === 0 && /simulación/.test(dry.stdout) && JSON.stringify(await snapshot()) === JSON.stringify(s0), dry.stdout.trim().split(/\r?\n/).slice(1, 5).join('; '))
  const applied = cleanup('--company', S.A, '--apply')
  const s1 = await snapshot()
  record('cleanup --apply removes only the E2E company games data', applied.status === 0 && s1.aResults === 0 && s1.aSettings === 0 && s1.aGamesNotif === 0 && s1.aOptIn === 0, s1)
  record('cleanup keeps users, memberships, companies, non-games notifications, other preferences and the other company', s1.users === s0.users && s1.memberships === s0.memberships && s1.companies === s0.companies && s1.aOtherNotif === s0.aOtherNotif && s1.otherPrefs === s0.otherPrefs && s1.b === s0.b, { before: s0, after: s1 })
}

try { await main() } catch (err) { record('lab completed', false, String(err.stack ?? err.message).slice(0, 500)) } finally {
  try { games?.close() } catch { /* closed */ }
  try { http?.node.close() } catch { /* closed */ }
  await prisma?.$disconnect().catch(() => {})
  lab?.stop()
  mkdirSync(join(ROOT, '.e2e/shots/runly-bump-f06'), { recursive: true })
  writeFileSync(join(ROOT, '.e2e/shots/runly-bump-f06/integration-lab.json'), JSON.stringify({ when: new Date().toISOString(), results }, null, 2))
  const failed = results.filter((r) => !r.ok).length
  console.log(`\n${results.length - failed}/${results.length} checks passed`)
  process.exit(failed ? 1 : 0)
}
