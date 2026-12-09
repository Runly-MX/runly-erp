// F06-F performance lab: the games server in a container limited like a small install (default 1 CPU, 1 GiB; the
// runtime is the API image itself, so the Node build is production's), clients on this machine running the real client
// code (connection.js, onlineSession.js, sync.js). Only the games files are mounted read-only; nothing else runs.
//   node scripts/bump-f06-perf.mjs [--cpus=1] [--memory=1g] [--image=raulbellosom/runlyerp:api-latest] [--seconds=20]
// Measures per step (0, 1, 5, 10, 20 rooms of 2 humans + 2 bots; 4 rooms of 8 humans): container CPU, RSS/heap,
// event-loop utilization, tick cost p50/p95/p99, schedule lateness, ERP-like latency, bandwidth per player,
// reconnections; then capacity refusals, the overload guard, a slow reader (backpressure), maintenance (drain) with
// matches running, and release of memory after everything closes. Output: .e2e/shots/runly-bump-f06/perf.json
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import WebSocket from '../apps/api/node_modules/ws/wrapper.mjs'
import { createBumpConnection } from '../apps/desktop/src/games/bump/online/connection.js'
import { createOnlineSession } from '../apps/desktop/src/games/bump/online/onlineSession.js'
import { authMessage } from '../apps/shared/games/bump/net/protocol.js'

const root = resolve(import.meta.dirname, '..')
const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const CPUS = arg('cpus', '1'), MEMORY = arg('memory', '1g'), IMAGE = arg('image', 'raulbellosom/runlyerp:api-latest'), SECONDS = Number(arg('seconds', '20'))
const NAME = `runly-bump-f06-perf-${process.pid}`, ORIGIN = 'http://perf.lab'
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const r1 = (v) => Math.round(v * 10) / 10, r3 = (v) => Math.round(v * 1000) / 1000
const pct = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))] }
const waitFor = async (pred, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await pred()) return true; await wait(25) } return false }
let BASE = null
const get = async (path) => (await fetch(`${BASE}${path}`)).json()
const out = { when: new Date().toISOString(), limits: { cpus: CPUS, memory: MEMORY }, image: IMAGE, measured: [], checks: [] }
const check = (name, ok, detail = '') => { out.checks.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`) }

function dockerStats() {
  const r = spawnSync('docker', ['stats', '--no-stream', '--format', '{{.CPUPerc}}|{{.MemUsage}}', NAME], { encoding: 'utf8' })
  const [cpu, mem] = r.stdout.trim().split('|')
  return { cpuPct: parseFloat(cpu), mem: mem?.split('/')[0].trim() }
}

// The first request through Docker Desktop's port forward can take ~1 s (new connection); 200 samples keep it out of p99.
async function erpLatency(n = 200) {
  const ms = []
  for (let i = 0; i < n; i++) { const t = performance.now(); await fetch(`${BASE}/erp`).then((r) => r.arrayBuffer()); ms.push(performance.now() - t) }
  return { p50: r1(pct(ms, 0.5)), p95: r1(pct(ms, 0.95)), p99: r1(pct(ms, 0.99)) }
}

// Real client: ticket over HTTP, socket, prediction loop with random inputs like a person on a keyboard.
async function client({ user, company, code }) {
  const session = createOnlineSession({
    connect: (onMessage, onStatus) => createBumpConnection({
      getTicket: async () => { const r = await fetch(`${BASE}/lab/ticket?code=${code}&user=${user}&company=${company}`); const b = await r.json(); if (b.error) throw Object.assign(new Error(b.error), { status: 404 }); return { ticket: b.ticket, wsPath: '/games/ws' } },
      socketUrl: (p) => `${BASE.replace('http', 'ws')}${p}`, WebSocketImpl: WebSocket, socketOptions: { headers: { Origin: ORIGIN } }, onMessage, onStatus,
    }),
  })
  let ax = 0, ay = 0, tick = 0, timer = null, last = 0
  return {
    user, session,
    play() {
      last = performance.now()
      timer = setInterval(() => {
        const now = performance.now()
        session.fixed.advance((now - last) / 1000, () => {
          tick++
          if (tick % 30 === 0) { const a = Math.random() * Math.PI * 2; ax = Math.cos(a); ay = Math.sin(a) }
          session.tick({ mx: Math.round(ax * 127), my: Math.round(ay * 127), buttons: tick % 70 === 0 ? 1 : tick % 113 === 0 ? 2 : 0 })
        })
        last = now
        session.drain(); session.compose(now)
      }, 8)
    },
    stop() { clearInterval(timer) },
    leave() { clearInterval(timer); session.leave() },
  }
}

// One room: humans connect, host sets bots, everyone ready, start. -> { code, clients }
let seq = 0
async function room(humans, bots) {
  const i = seq++, company = `perf-co-${i % 6}`, host = `r${i}-u0`
  const created = await (await fetch(`${BASE}/lab/room?company=${company}&user=${host}`)).json()
  if (created.error) return { error: created.error }
  const clients = []
  for (let h = 0; h < humans; h++) clients.push(await client({ user: `r${i}-u${h}`, company, code: created.code }))
  await waitFor(() => clients.every((c) => c.session.state.room?.members.length === humans))
  clients[0].session.send({ t: 'bots', count: bots, level: 'hard', rounds: 3 })
  for (const c of clients) c.session.send({ t: 'ready', on: true })
  await waitFor(() => clients[0].session.state.room?.members.every((m) => m.ready) && clients[0].session.state.room.bots === bots)
  clients[0].session.send({ t: 'start' })
  await waitFor(() => clients.every((c) => c.session.server), 30000)
  for (const c of clients) c.play()
  return { code: created.code, company, clients }
}

async function step(name, rooms, humans, bots) {
  const opened = []
  for (let i = 0; i < rooms; i++) opened.push(await room(humans, bots))
  const clients = opened.flatMap((r) => r.clients ?? [])
  await wait(3000) // warm-up
  await get('/lab/metrics') // reset the ELU window
  const m0 = await get('/lab/metrics'), in0 = clients.map((c) => c.session.conn.stats.bytesIn), out0 = clients.map((c) => c.session.conn.stats.bytesOut), t0 = Date.now()
  const docker = []
  const sampler = setInterval(() => docker.push(dockerStats()), 2500)
  await wait(SECONDS * 1000)
  const erp = await erpLatency()
  clearInterval(sampler)
  const m1 = await get('/lab/metrics'), secs = (Date.now() - t0) / 1000
  const cpuMsPerS = ((m1.cpu.user + m1.cpu.system) - (m0.cpu.user + m0.cpu.system)) / 1000 / secs
  const row = {
    name, rooms, humans, bots, sockets: m1.stats.connections, playing: m1.stats.playing,
    cpuPctOfOneCore: r1(cpuMsPerS / 10), dockerCpuPct: r1(Math.max(0, ...docker.map((d) => d.cpuPct || 0))), rssMB: r1(m1.mem.rss / 1048576), heapMB: r1(m1.mem.heapUsed / 1048576), dockerMem: docker.at(-1)?.mem,
    elu: r3(m1.elu), tickMs: { p50: r3(m1.ticks.p50), p95: r3(m1.ticks.p95), p99: r3(m1.ticks.p99), max: r3(m1.ticks.max) }, maxLateMs: r1(m1.ticks.maxLateMs),
    erpMs: erp,
    downKBpsPerPlayer: r1(clients.reduce((s, c, i) => s + c.session.conn.stats.bytesIn - in0[i], 0) / Math.max(1, clients.length) / 1024 / secs),
    upKBpsPerPlayer: r1(clients.reduce((s, c, i) => s + c.session.conn.stats.bytesOut - out0[i], 0) / Math.max(1, clients.length) / 1024 / secs),
    reconnects: clients.reduce((s, c) => s + c.session.conn.stats.reconnects, 0), transport: m1.stats.transport, busy: m1.stats.busy,
  }
  out.measured.push(row)
  console.log(`${name}: ${rooms} rooms, ${row.sockets} sockets, cpu ${row.cpuPctOfOneCore}% of 1 core, rss ${row.rssMB} MB, elu ${row.elu}, tick p99 ${row.tickMs.p99} ms, late max ${row.maxLateMs} ms, erp p99 ${erp.p99} ms, down ${row.downKBpsPerPlayer} KB/s/player, reconnects ${row.reconnects}`)
  return { opened, clients, row }
}
const closeAll = async (opened) => { for (const r of opened) for (const c of r.clients ?? []) c.leave(); await waitFor(async () => (await get('/lab/metrics')).stats.rooms === 0, 15000) }

async function main() {
  const ws = realpathSync(join(root, 'apps/api/node_modules/ws'))
  const mount = (src, dst) => ['-v', `${src}:${dst}:ro`]
  execFileSync('docker', ['run', '-d', '--name', NAME, `--cpus=${CPUS}`, `--memory=${MEMORY}`, '-p', '127.0.0.1::8080', '-w', '/lab', '--entrypoint', 'node', '-e', `LAB_ORIGIN=${ORIGIN}`,
    ...mount(join(root, 'package.json'), '/lab/package.json'), ...mount(join(root, 'apps/api/package.json'), '/lab/apps/api/package.json'),
    ...mount(join(root, 'apps/api/src/games'), '/lab/apps/api/src/games'), ...mount(join(root, 'apps/shared'), '/lab/apps/shared'), ...mount(ws, '/lab/apps/api/node_modules/ws'),
    ...mount(join(root, 'scripts/bump-f06-perf-server.mjs'), '/lab/scripts/bump-f06-perf-server.mjs'),
    IMAGE, '--expose-gc', 'scripts/bump-f06-perf-server.mjs'], { stdio: 'ignore' })
  const port = execFileSync('docker', ['port', NAME, '8080/tcp'], { encoding: 'utf8' }).trim().split(/\r?\n/)[0].split(':').pop()
  BASE = `http://127.0.0.1:${port}`
  if (!(await waitFor(() => fetch(`${BASE}/lab/metrics`).then((r) => r.ok).catch(() => false), 30000))) throw Error(execFileSync('docker', ['logs', NAME], { encoding: 'utf8' }).slice(-800))
  await get('/lab/gc'); await wait(500)
  const idle = await get('/lab/metrics')
  const idleErp = await erpLatency()
  out.idle = { rssMB: r1(idle.mem.rss / 1048576), heapMB: r1(idle.mem.heapUsed / 1048576), erpMs: idleErp }
  console.log(`idle: rss ${out.idle.rssMB} MB, erp p99 ${idleErp.p99} ms`)

  for (const n of [1, 5, 10, 20]) { const s = await step(`2h+2b x${n}`, n, 2, 2); await closeAll(s.opened) }
  const big = await step('8h x4', 4, 8, 0)
  await closeAll(big.opened)

  // Capacity: the pilot limits (20 rooms, 5 per company) refuse cleanly.
  const created = []
  for (let i = 0; i < 25; i++) created.push(await (await fetch(`${BASE}/lab/room?company=cap-${i % 6}&user=cap-${i}`)).json())
  const refused = created.filter((c) => c.error)
  check('capacity: past 20 rooms new ones are refused (server_full / company_full), never a crash', refused.length === 5 && refused.every((c) => ['server_full', 'company_full'].includes(c.error)), refused.map((c) => c.error))

  // Maintenance with matches running: matches continue, new rooms refused, then back.
  await get('/lab/close-rooms') // the 20 empty lobbies would otherwise wait for their 10 min idle expiry
  const live = await step('drain: 2h+2b x3', 3, 2, 2)
  const t0 = (await get('/lab/metrics')).ticks.samples
  await get('/lab/drain?on=1')
  const refusedDrain = await (await fetch(`${BASE}/lab/room?company=drain&user=drain-1`)).json()
  await wait(3000)
  const mDrain = await get('/lab/metrics')
  check('drain: running matches keep ticking, new rooms refused', refusedDrain.error === 'draining' && mDrain.stats.playing >= 1 && live.clients.every((c) => c.session.conn.status === 'open'), { refused: refusedDrain.error, playing: mDrain.stats.playing, samples: [t0, mDrain.ticks.samples] })
  await get('/lab/drain?on=0')

  // Backpressure: a reader that stops reading gets deltas skipped and is closed past the hard buffer, others unaffected.
  // It takes over the first player's seat (that client is closed as "replaced"); the second room is the control.
  const { code, company } = live.opened[0]
  const t = await (await fetch(`${BASE}/lab/ticket?code=${code}&user=${live.clients[0].user}&company=${company}`)).json().catch(() => ({}))
  if (t.ticket) {
    const slow = new WebSocket(`${BASE.replace('http', 'ws')}/games/ws`, { headers: { Origin: ORIGIN } })
    await new Promise((r) => slow.on('open', r)); slow.send(authMessage(t.ticket)); await wait(500)
    slow._socket.pause() // stop reading: the server's buffer for this socket grows
    await wait(25_000)
    const mSlow = await get('/lab/metrics')
    check('backpressure: with one reader stalled 25 s the matches keep ticking for everyone else (skip/close counters reported as measured)', mSlow.stats.playing >= 1 && live.opened.slice(1).flatMap((r) => r.clients).every((c) => c.session.conn.status === 'open'), { slow: mSlow.stats.transport.slow, dead: mSlow.stats.transport.dead })
    slow.terminate()
  } else check('backpressure: ticket for the stalled reader', false, t)
  await closeAll(live.opened)

  // Overload guard: ERP-like load saturates the single CPU; new rooms must step back ("busy").
  let stop = false
  const burners = Array.from({ length: 24 }, async () => { while (!stop) await fetch(`${BASE}/erp`).then((r) => r.arrayBuffer()).catch(() => {}) })
  // The guard samples utilization every 10 s: it reacts in one or two windows. -> time until a room is refused.
  const tLoad = Date.now(); let busy = {}
  for (let i = 0; i < 30 && busy.error !== 'busy'; i++) { await wait(1000); busy = await (await fetch(`${BASE}/lab/room?company=busy-${i % 5}&user=busy-${i}`)).json() }
  busy.reactionS = Math.round((Date.now() - tLoad) / 1000)
  const mBusy = await get('/lab/metrics')
  stop = true; await Promise.all(burners)
  check('overload guard: with the CPU saturated by ERP work new rooms are refused (busy)', busy.error === 'busy', { error: busy.error, reactionS: busy.reactionS, elu: r3(mBusy.elu), busy: mBusy.stats.busy })

  // Release: everything closed, memory back near idle.
  await waitFor(async () => (await get('/lab/metrics')).stats.connections === 0, 20_000)
  await get('/lab/gc'); await wait(1000); await get('/lab/gc')
  const end = await get('/lab/metrics')
  out.release = { rssMB: r1(end.mem.rss / 1048576), heapMB: r1(end.mem.heapUsed / 1048576), rooms: end.stats.rooms, connections: end.stats.connections }
  check('release: no connections left, heap back within 15 MB of idle', end.stats.connections === 0 && end.mem.heapUsed / 1048576 - out.idle.heapMB < 15, out.release)
}

try { await main() } catch (err) { check('lab completed', false, String(err.stack ?? err.message).slice(0, 500)) } finally {
  out.serverLog = spawnSync('docker', ['logs', '--tail', '20', NAME], { encoding: 'utf8' }).stdout
  spawnSync('docker', ['rm', '-f', NAME], { stdio: 'ignore' })
  mkdirSync(join(root, '.e2e/shots/runly-bump-f06'), { recursive: true })
  writeFileSync(join(root, '.e2e/shots/runly-bump-f06/perf.json'), JSON.stringify(out, null, 2))
  const failed = out.checks.filter((c) => !c.ok).length
  console.log(`\n${out.checks.length - failed}/${out.checks.length} checks passed`)
  process.exit(failed ? 1 : 0)
}
