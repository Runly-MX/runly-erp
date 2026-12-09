// F06-F: the games server alone inside a resource-limited container (started by scripts/bump-f06-perf.mjs, never by
// hand on a real host). Real createGamesServer with the pilot limits; plain HTTP lab endpoints stand in for the
// authenticated routes (create room, ticket) and an ERP-like JSON endpoint measures what the shared process costs.
import http from 'node:http'
import { performance } from 'node:perf_hooks'
import { createGamesServer } from '../apps/api/src/games/index.js'
import { GAMES_LIMITS } from '../apps/api/src/games/core/limits.js'

const ORIGIN = process.env.LAB_ORIGIN ?? 'http://perf.lab'
let saved = 0
const games = createGamesServer({
  allowedOrigins: [ORIGIN], requireTls: false, limits: GAMES_LIMITS,
  saveResult: async () => `perf-${++saved}`,
  log: (event, data) => { if (event !== 'bump.result.save_failed') console.log(`[games] ${event} ${JSON.stringify(data)}`) },
})
const rows = Array.from({ length: 4000 }, (_, i) => ({ id: i, name: `Registro ${i}`, total: i * 1.5, tags: ['a', 'b'] }))
let elu = performance.eventLoopUtilization()

function tickStats() {
  const all = [], late = []
  for (const r of games.rooms.list()) {
    const s = r.handler.session; if (!s || r.handler.phase !== 'playing') continue
    const n = Math.min(s.metrics.ticks, s.metrics.tickMs.length)
    for (let i = 0; i < n; i++) all.push(s.metrics.tickMs[i])
    late.push(s.metrics.maxLateMs)
  }
  all.sort((a, b) => a - b)
  const q = (p) => (all.length ? all[Math.min(all.length - 1, Math.floor(p * all.length))] : 0)
  return { samples: all.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: all.at(-1) ?? 0, maxLateMs: Math.max(0, ...late) }
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), q = (k) => u.searchParams.get(k)
  const json = (o, s = 200) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)) }
  if (u.pathname === '/erp') return json({ n: JSON.stringify(rows).length })
  if (u.pathname === '/lab/room') { const o = games.createRoom({ companyId: q('company'), userId: q('user') }); return json(o, o.error ? 409 : 201) }
  if (u.pathname === '/lab/ticket') { const o = games.issueTicket({ code: q('code'), userId: q('user'), companyId: q('company'), name: q('user') }); return json(o, o.error ? 409 : 200) }
  if (u.pathname === '/lab/drain') { games.setDraining(q('on') === '1'); return json(games.stats()) }
  if (u.pathname === '/lab/close-rooms') { for (const r of games.rooms.list()) r.handler.close(4410, 'lab'); return json(games.stats()) }
  if (u.pathname === '/lab/gc') { globalThis.gc?.(); return json({ ok: !!globalThis.gc }) }
  if (u.pathname === '/lab/metrics') {
    const now = performance.eventLoopUtilization(), window = performance.eventLoopUtilization(now, elu); elu = now
    return json({ stats: games.stats(), mem: process.memoryUsage(), cpu: process.cpuUsage(), elu: window.utilization, ticks: tickStats(), saved, at: Date.now() })
  }
  res.writeHead(404); res.end()
})
games.attach(server)
server.listen(8080, '0.0.0.0', () => console.log('perf server ready'))
process.on('SIGTERM', () => { games.close(); server.close(() => process.exit(0)) })
