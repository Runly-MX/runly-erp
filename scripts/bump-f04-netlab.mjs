// Runly Bump F04 network lab (spec §10). Reproducible, offline, no database: the real games server (apps/api/src/games)
// runs in this process on a private port; headless clients run the real client code (connection.js, onlineSession.js,
// net/sync.js) and reach the server through a per-client TCP proxy that adds latency, jitter, stalls, bandwidth limits and
// cuts. WebSocket is ordered and reliable, so "loss" here is what a lost TCP segment becomes for the application: a stall
// (retransmission delay) that holds every later message behind it (head-of-line blocking). Hard cuts are separate.
//   node --expose-gc scripts/bump-f04-netlab.mjs [--quick] [--out=.artifacts/bump-f04/netlab.json]
import http from 'node:http'
import net from 'node:net'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import WebSocket from '../apps/api/node_modules/ws/wrapper.mjs'
import { createGamesServer } from '../apps/api/src/games/index.js'
import { GAMES_LIMITS } from '../apps/api/src/games/core/limits.js'
import { createBumpConnection } from '../apps/desktop/src/games/bump/online/connection.js'
import { createOnlineSession } from '../apps/desktop/src/games/bump/online/onlineSession.js'
import { inputMessage } from '../apps/shared/games/bump/net/protocol.js'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const QUICK = process.argv.includes('--quick')
const OUT = arg('out', '.artifacts/bump-f04/netlab.json')
const ORIGIN = 'http://netlab.local'
const SECONDS = QUICK ? 8 : 20
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const pct = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))] }
const r1 = (v) => Math.round(v * 10) / 10, r3 = (v) => Math.round(v * 1000) / 1000

// ---------- server ----------
const saved = []
const games = createGamesServer({
  allowedOrigins: [ORIGIN], requireTls: false,
  limits: { ...GAMES_LIMITS, maxConnections: 2000, maxRooms: 200, roomsPerCompany: 200, socketsPerUser: 4 },
  saveResult: async (r) => { saved.push(r); return `lab-${saved.length}` },
})
const server = http.createServer((req, res) => {
  // Stand-in for an ERP request handled by the same process: JSON work of a typical list endpoint.
  if (req.url === '/erp') { const rows = Array.from({ length: 4000 }, (_, i) => ({ id: i, name: `Registro ${i}`, total: i * 1.5, tags: ['a', 'b'] })); res.end(JSON.stringify(rows).length.toString()); return }
  res.end('ok')
})
games.attach(server)
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const PORT = server.address().port

// ---------- per-client TCP proxy ----------
function createLink({ oneWayMs = 0, jitterMs = 0, downBytesPerSec = 0 } = {}) {
  const cfg = { oneWayMs, jitterMs, downBytesPerSec, stallUntil: 0 }
  const sockets = new Set()
  const stats = { down: 0, up: 0 }
  const proxy = net.createServer((client) => {
    const upstream = net.connect(PORT, '127.0.0.1')
    sockets.add(client); sockets.add(upstream)
    // One ordered queue per direction: bytes of a TCP stream never overtake each other, whatever the jitter.
    const pipe = (from, to, dir) => {
      let last = 0, timer = null
      const queue = []
      const drain = () => {
        timer = null
        const now = Date.now()
        while (queue.length && queue[0].at <= now && Date.now() >= cfg.stallUntil) { const { chunk } = queue.shift(); if (!to.destroyed) to.write(chunk) }
        if (queue.length) timer = setTimeout(drain, Math.max(1, Math.max(queue[0].at, cfg.stallUntil) - Date.now()))
      }
      from.on('data', (chunk) => {
        stats[dir] += chunk.length
        const now = Date.now()
        let at = Math.max(last, now + cfg.oneWayMs + Math.random() * cfg.jitterMs)
        if (dir === 'down' && cfg.downBytesPerSec) at = Math.max(at, last + (chunk.length / cfg.downBytesPerSec) * 1000)
        last = at
        queue.push({ at, chunk })
        if (!timer) timer = setTimeout(drain, Math.max(0, at - now))
      })
    }
    pipe(client, upstream, 'up'); pipe(upstream, client, 'down')
    const end = () => { client.destroy(); upstream.destroy(); sockets.delete(client); sockets.delete(upstream) }
    client.on('close', end); upstream.on('close', end); client.on('error', end); upstream.on('error', end)
  })
  return {
    cfg, stats,
    listen: () => new Promise((r) => proxy.listen(0, '127.0.0.1', () => r(proxy.address().port))),
    stall(ms) { cfg.stallUntil = Date.now() + ms },
    cut() { for (const s of sockets) s.destroy() },
    close() { for (const s of sockets) s.destroy(); proxy.close() },
  }
}

// ---------- headless client ----------
async function createClient({ user, company, code, link, duplicate = false, reorder = false }) {
  const port = await link.listen()
  const session = createOnlineSession({
    connect: (onMessage, onStatus) => createBumpConnection({
      getTicket: async () => { const t = games.issueTicket({ code, userId: user, companyId: company, name: user }); if (t.error) throw Object.assign(new Error(t.error), { status: 404 }); return { ticket: t.ticket, wsPath: '/games/ws' } },
      socketUrl: (p) => `ws://127.0.0.1:${port}${p}`, WebSocketImpl: WebSocket, socketOptions: { headers: { Origin: ORIGIN } }, onMessage, onStatus,
    }),
  })
  if (duplicate || reorder) {
    // Faulty client: a quarter of the input messages twice, and now and then an old one again.
    // (Duplicating all of them is 60 msg/s, over the 40 msg/s limit: the server closes it with 4008, covered by the unit tests.)
    const sendText = session.conn.sendText; let old = null
    session.conn.sendText = (text) => { sendText(text); if (duplicate && Math.random() < 0.25) sendText(text); if (reorder && old && Math.random() < 0.1) sendText(old); old = text; return true }
  }
  let ax = 0, ay = 0, tick = 0, timer = null, last = 0
  const c = {
    user, session, link, ticks: 0,
    // Like the browser loop: wake often, run the 60 Hz ticks that are due (fixed step), then compose a frame.
    startInputs() {
      last = performance.now()
      timer = setInterval(() => {
        const now = performance.now()
        session.fixed.advance((now - last) / 1000, () => {
          tick++
          if (tick % 30 === 0) { const a = Math.random() * Math.PI * 2; const m = Math.random() < 0.2 ? 0 : 1; ax = Math.cos(a) * m; ay = Math.sin(a) * m }
          const buttons = tick % 70 === 0 ? 1 : tick % 113 === 0 ? 2 : 0
          session.tick({ mx: Math.round(ax * 127), my: Math.round(ay * 127), buttons })
          c.ticks++
        })
        last = now
        session.drain(); session.compose(now)
      }, 8)
    },
    debug: () => ({ slot: session.slot, status: session.state.status, phase: session.state.room?.phase, world: !!session.sync?.world, ticks: c.ticks, sent: session.conn.stats.bytesOut }),
    stop() { clearInterval(timer) },
    // Leave on purpose, then give the delayed link time to deliver it before tearing the proxy down.
    dispose() { clearInterval(timer); session.leave(); setTimeout(() => link.close(), 1500) },
  }
  return c
}

const waitFor = async (pred, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (pred()) return true; await wait(20) } return false }

// One room: humans through their links, bots on the server. -> measurements.
async function runRoom({ name, humans = 2, bots = 2, link = {}, links = null, seconds = SECONDS, extra = null, rounds = 3, company = 'lab-co' }) {
  const host = `${name}-u0`
  const { code } = games.createRoom({ companyId: company, userId: host })
  const clients = []
  for (let i = 0; i < humans; i++) clients.push(await createClient({ user: `${name}-u${i}`, company, code, link: createLink(links?.[i] ?? link), ...(extra?.client?.(i) ?? {}) }))
  await waitFor(() => clients.every((c) => c.session.state.room?.members.length === humans))
  clients[0].session.send({ t: 'bots', count: bots, level: 'hard', rounds })
  for (const c of clients) c.session.send({ t: 'ready', on: true })
  await waitFor(() => clients[0].session.state.room?.members.every((m) => m.ready) && clients[0].session.state.room.bots === bots)
  clients[0].session.send({ t: 'start' })
  if (!(await waitFor(() => clients.every((c) => c.session.server), 30000))) throw new Error(`${name}: match did not start ${JSON.stringify(clients.map((c) => c.debug()))}`)
  const room = games.rooms.get(code)
  const sess = room.handler.session
  const cpu0 = process.cpuUsage(), t0 = performance.now(), ticks0 = sess.metrics.ticks
  const proxy0 = clients.map((c) => ({ ...c.link.stats }))
  for (const c of clients) c.startInputs()
  await extra?.during?.(clients, room)
  await wait(seconds * 1000)
  const elapsed = (performance.now() - t0) / 1000
  const cpu = process.cpuUsage(cpu0)
  if (process.env.NETLAB_DEBUG) console.log(name, JSON.stringify(clients.map((c) => c.debug())))
  for (const c of clients) c.stop()
  const m = sess.metrics
  const syncs = clients.map((c) => c.session.sync?.stats).filter(Boolean)
  const out = {
    name, humans, bots, seconds: r1(elapsed), link: links ?? link,
    tick: { ...Object.fromEntries(Object.entries(sess.timing()).map(([k, v]) => [k, r3(v)])), late: m.late, maxLateMs: r1(m.maxLateMs), skipped: m.skipped },
    simClockRatio: r3((m.ticks - ticks0) / (elapsed * 60)),
    cpuMsPerSecond: r1((cpu.user + cpu.system) / 1000 / elapsed),
    downKBps: clients.map((c, i) => r1((c.link.stats.down - proxy0[i].down) / 1024 / elapsed)),
    upKBps: clients.map((c, i) => r1((c.link.stats.up - proxy0[i].up) / 1024 / elapsed)),
    snapshot: { meanDeltaBytes: Math.round(m.deltaBytes / Math.max(1, m.deltas)), maxDeltaBytes: m.maxDelta, keyframes: m.keys, meanKeyBytes: Math.round(m.keyBytes / Math.max(1, m.keys)) },
    inputs: { dropped: m.drops, starvedTicks: m.starved, staleZeroed: m.stale },
    reconciliation: {
      meanReplayTicks: r1(syncs.reduce((s, x) => s + x.replayed / Math.max(1, x.snapshots), 0) / Math.max(1, syncs.length)),
      maxReplayTicks: Math.max(0, ...syncs.map((x) => x.replayMax)),
      correctionsPerSecond: r1(syncs.reduce((s, x) => s + x.corrections, 0) / Math.max(1, syncs.length) / elapsed),
      meanCorrection: r3(syncs.reduce((s, x) => s + x.correctionSum, 0) / Math.max(1, syncs.reduce((s, x) => s + x.corrections, 0))),
      maxCorrection: r3(Math.max(0, ...syncs.map((x) => x.correctionMax))),
      snaps: syncs.reduce((s, x) => s + x.snaps, 0),
    },
    // Own input: drawn on the next frame by prediction (<= 1 frame at 60 Hz whatever the RTT); confirmed when a snapshot includes it.
    inputConfirmMs: { mean: r1(syncs.reduce((s, x) => s + x.ackMsSum, 0) / Math.max(1, syncs.reduce((s, x) => s + x.acks, 0))), max: r1(Math.max(0, ...syncs.map((x) => x.ackMsMax))) },
    reconnects: clients.map((c) => c.session.conn.stats.reconnects),
    statuses: clients.map((c) => c.session.state.status),
    closeReasons: clients.map((c) => c.session.conn.reason ?? null),
  }
  // Every client holds the same server state as the others (same wire bytes applied in order).
  // Compared only between clients sitting on the same server tick (jitter leaves some a snapshot behind).
  const byTick = new Map()
  for (const c of clients) {
    const s = c.session.server; if (!s) continue
    const k = s.mode?.tick ?? s.tick, v = JSON.stringify(s.players.map((p) => [p.x, p.y, p.state]))
    byTick.set(k, [...(byTick.get(k) ?? []), v])
  }
  out.sameServerStateOnClients = [...byTick.values()].every((vs) => vs.every((v) => v === vs[0]))
  out.comparedClients = Math.max(0, ...[...byTick.values()].map((vs) => vs.length))
  return { out, clients, room, code }
}

const closeRoom = async ({ clients }) => { for (const c of clients) c.dispose(); await wait(300) }
const results = { when: new Date().toISOString(), node: process.version, platform: `${process.platform} ${process.arch}`, quick: QUICK, scenarios: [] }
const record = (o) => {
  results.scenarios.push(o)
  const rc = o.reconciliation || {}
  const parts = [`tick p99 ${o.tick.p99} ms`, `clock ${o.simClockRatio}`]
  if (o.downKBps?.length) parts.push(`down ${o.downKBps.join('/')} KB/s`)
  if (o.upKBps) parts.push(`up ${o.upKBps.join('/')} KB/s`)
  if (rc.maxCorrection !== undefined) parts.push(`corr/s ${rc.correctionsPerSecond} max ${rc.maxCorrection}`)
  if (rc.maxReplayTicks !== undefined) parts.push(`replay max ${rc.maxReplayTicks}`)
  if (o.inputConfirmMs) parts.push(`input confirm ${o.inputConfirmMs.mean}/${o.inputConfirmMs.max} ms`)
  if (o.erpMs) parts.push(`erp p99 ${o.erpMs.withGames.p99} ms (alone ${o.erpMs.alone.p99})`)
  console.log(`${o.name}: ${parts.join(', ')}`)
}
global.gc?.()
const heap0 = process.memoryUsage().heapUsed

// 1. Latency sweep (round trip = 2 x one way), 4 people + 4 bots, 10% jitter.
for (const rtt of QUICK ? [50, 250] : [20, 50, 100, 150, 250]) {
  const r = await runRoom({ name: `rtt${rtt}`, humans: 4, bots: 4, link: { oneWayMs: rtt / 2, jitterMs: rtt * 0.1 } })
  record(r.out); await closeRoom(r)
}
// 2. Player counts and mixes at 100 ms.
for (const [h, b] of QUICK ? [[8, 0]] : [[2, 0], [2, 6], [8, 0]]) {
  const r = await runRoom({ name: `mix-${h}h${b}b`, humans: h, bots: b, link: { oneWayMs: 50, jitterMs: 10 } })
  record(r.out); await closeRoom(r)
}
// 3. Stalls (retransmission / head-of-line blocking): 400 ms freeze on one client every 4 s, 100 ms base.
{
  const r = await runRoom({ name: 'stall-400ms', humans: 4, bots: 2, link: { oneWayMs: 50, jitterMs: 10 }, extra: { during: async (clients) => { const t = setInterval(() => clients[1].link.stall(400), 4000); setTimeout(() => clearInterval(t), SECONDS * 1000) } } })
  record(r.out); await closeRoom(r)
}
// 4. Duplicated and replayed input messages: ignored by sequence; nobody desyncs.
{
  const r = await runRoom({ name: 'duplicate-reorder-inputs', humans: 3, bots: 3, link: { oneWayMs: 25, jitterMs: 5 }, extra: { client: (i) => (i === 1 ? { duplicate: true, reorder: true } : {}) } })
  record(r.out); await closeRoom(r)
}
// 5. Hard cut and reconnect inside the 20 s grace: the client gets its slot back.
{
  let resumed = null
  const r = await runRoom({ name: 'cut-reconnect', humans: 3, bots: 2, link: { oneWayMs: 50, jitterMs: 10 }, extra: { during: async (clients) => {
    setTimeout(() => { const slot = clients[2].session.slot; clients[2].link.cut(); setTimeout(() => { resumed = { slotBefore: slot, slotAfter: clients[2].session.slot, status: clients[2].session.state.status } }, 4000) }, 3000)
  } } })
  r.out.resumed = resumed
  r.out.resumedOk = !!resumed && resumed.status === 'open' && resumed.slotAfter === resumed.slotBefore
  record(r.out); await closeRoom(r)
}
// 6. Slow client: 3 KB/s downstream (below the stream): the server skips deltas for it, resyncs with keyframes, or drops it.
{
  const r = await runRoom({ name: 'slow-client-3KBps', humans: 3, bots: 3, links: [{ oneWayMs: 25 }, { oneWayMs: 25 }, { oneWayMs: 25, downBytesPerSec: 3072 }] })
  r.out.othersUnaffected = r.out.reconciliation.maxCorrection < 1
  record(r.out); await closeRoom(r)
}
// 7. Concurrent rooms: capacity, CPU and memory per room, and what stays after they close.
const roomCounts = QUICK ? [10] : [10, 25, 50]
for (const n of roomCounts) {
  global.gc?.(); const heapStart = process.memoryUsage().heapUsed
  const runs = await Promise.all(Array.from({ length: n }, (_, i) => runRoom({ name: `c${n}-r${i}`, humans: 2, bots: 6, link: { oneWayMs: 25, jitterMs: 5 }, seconds: QUICK ? 6 : 12, company: `lab-co-${i % 5}` })))
  global.gc?.(); const heapLive = process.memoryUsage().heapUsed
  const p99s = runs.map((x) => x.out.tick.p99), lates = runs.map((x) => x.out.tick.maxLateMs)
  const o = {
    name: `concurrent-${n}-rooms`, rooms: n, participantsPerRoom: 8,
    tick: { p99: r3(pct(p99s, 0.5)), worstP99: r3(Math.max(...p99s)), worstLateMs: Math.max(...lates) },
    simClockRatio: r3(Math.min(...runs.map((x) => x.out.simClockRatio))),
    cpuMsPerSecond: r1(runs[0].out.cpuMsPerSecond), heapPerRoomKB: Math.round((heapLive - heapStart) / n / 1024),
    downKBps: [r1(runs.reduce((s, x) => s + x.out.downKBps.reduce((a, b) => a + b, 0), 0) / (n * 2))],
    reconciliation: { maxCorrection: r3(Math.max(...runs.map((x) => x.out.reconciliation.maxCorrection))), correctionsPerSecond: r1(runs.reduce((s, x) => s + x.out.reconciliation.correctionsPerSecond, 0) / n) },
    sameServerStateOnClients: runs.every((x) => x.out.sameServerStateOnClients),
  }
  record(o)
  for (const x of runs) await closeRoom(x)
}
// 8. Same process under ERP-like load: 10 rooms while a client hammers a JSON endpoint; tick lateness and ERP latency.
{
  const erp = []
  let stop = false
  const hammer = (async () => { while (!stop) { const t = performance.now(); await fetch(`http://127.0.0.1:${PORT}/erp`).then((x) => x.text()); erp.push(performance.now() - t) } })()
  const runs = await Promise.all(Array.from({ length: 10 }, (_, i) => runRoom({ name: `erp-r${i}`, humans: 2, bots: 6, link: { oneWayMs: 25 }, seconds: QUICK ? 6 : 12 })))
  stop = true; await hammer
  const baseline = []
  for (let i = 0; i < 40; i++) { const t = performance.now(); await fetch(`http://127.0.0.1:${PORT}/erp`).then((x) => x.text()); baseline.push(performance.now() - t) }
  const o = {
    name: 'erp-load-10-rooms', tick: { p99: r3(Math.max(...runs.map((x) => x.out.tick.p99))), worstLateMs: Math.max(...runs.map((x) => x.out.tick.maxLateMs)), skipped: runs.reduce((s, x) => s + x.out.tick.skipped, 0) },
    simClockRatio: r3(Math.min(...runs.map((x) => x.out.simClockRatio))), downKBps: [], erpMs: { withGames: { p50: r1(pct(erp, 0.5)), p99: r1(pct(erp, 0.99)), n: erp.length }, alone: { p50: r1(pct(baseline, 0.5)), p99: r1(pct(baseline, 0.99)) } },
    reconciliation: {},
  }
  record(o)
  for (const x of runs) await closeRoom(x)
}

const closeStart = Date.now()
await waitFor(() => games.rooms.size === 0 && games.stats().connections === 0, 30000)
results.roomsReleasedAfterMs = Date.now() - closeStart
await wait(500)
global.gc?.()
results.afterClose = { rooms: games.rooms.size, connections: games.stats().connections, heapDeltaKB: Math.round((process.memoryUsage().heapUsed - heap0) / 1024), resultsStored: saved.length }
console.log('after close:', JSON.stringify(results.afterClose))
mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(OUT, JSON.stringify(results, null, 2))
console.log(`wrote ${OUT}`)
games.close(); server.close()
process.exit(0)
