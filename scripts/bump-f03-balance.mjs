// Runly Bump F03 balance probe: full Last Bump Standing matches over many seeds, headless (node, no browser).
//   node scripts/bump-f03-balance.mjs [--seeds=200]
// Reports, per lineup: matches that hit the M3 round bound, drawn rounds (by cap or simultaneous falls), round length,
// share of idle bot samples, how players go out (pushed vs walked off) and win share per slot or level. A second table
// plays scripted "person" strategies in slot 0 against Normal bots to look for a dominant simple strategy. Everything
// is seeded and reproducible.
import { createMatch, stepMatch } from '../apps/shared/games/bump/modes/last-bump-standing.js'
import { createBotSquad } from '../apps/shared/games/bump/bots/brain.js'
import { INPUT } from '../apps/shared/games/bump/constants.js'
import { inputFromAxes } from '../apps/shared/games/bump/input.js'
import { setInput, takeEvents } from '../apps/shared/games/bump/sim.js'

const SEEDS = Number(process.argv.find((a) => a.startsWith('--seeds='))?.slice(8) ?? 200)
const IDS = ['splash', 'berry', 'mint', 'grape', 'sunny']

// Scripted person policies (slot 0). Not bots: fixed rules that probe for degenerate play.
const POLICIES = {
  idle: () => [0, 0, 0],
  centre: (st, p) => [-p.x, -p.y, 0], // camp the middle
  centreBrace: (st, p, t) => [-p.x, -p.y, t % 80 === 0 ? INPUT.BRACE : 0], // camp and brace on cooldown
  chase: (st, p, t) => { // run at the nearest and Bump on cooldown
    let best = null, bd = Infinity
    for (const o of st.players) if (o !== p && o.state !== 'out' && o.state !== 'falling') { const d = (o.x - p.x) ** 2 + (o.y - p.y) ** 2; if (d < bd) { bd = d; best = o } }
    if (!best) return [0, 0, 0]
    return [best.x - p.x, best.y - p.y, bd < 4 && t % 2 === 0 ? INPUT.BUMP : 0]
  },
}

function play(seed, levels, { policy = null, roundsToWin = 2 } = {}) {
  const n = levels.length
  const st = createMatch({ seed, roundsToWin, participants: levels.map((_, i) => ({ characterId: IDS[i % 5], name: `P${i + 1}` })) })
  const bots = levels.map((level, slot) => ({ slot, level })).filter((b) => !(policy && b.slot === 0))
  const squad = createBotSquad(seed, bots)
  const s = { idle: 0, samples: 0, pushed: 0, self: 0, roundTicks: [], draws: 0, caps: 0 }
  const lastHit = new Map()
  let seq = 0, t = 0
  while (st.mode.phase !== 'matchEnd' && t < 2_000_000) {
    t++
    if (policy) { const p = st.players[0]; const [x, y, b] = POLICIES[policy](st, p, t); const l = Math.hypot(x, y) || 1; setInput(st, 0, inputFromAxes(x / l, y / l, b, ++seq)) }
    squad.drive(st, setInput)
    stepMatch(st)
    if (st.mode.phase === 'playing' && t % 20 === 0) for (const b of bots) { const p = st.players[b.slot]; if (p.state === 'out' || p.state === 'falling') continue; s.samples++; if (p.vx * p.vx + p.vy * p.vy < 0.01) s.idle++ }
    for (const e of takeEvents(st)) {
      if (e.type === 'roundStart') lastHit.clear()
      if (e.type === 'hit' || e.type === 'blocked') lastHit.set(e.target, st.tick)
      if (e.type === 'clash') { lastHit.set(e.a, st.tick); lastHit.set(e.b, st.tick) }
      if (e.type === 'eliminated') { if (st.tick - (lastHit.get(e.slot) ?? -1e9) < 90) s.pushed++; else s.self++ }
      if (e.type === 'roundEnd') { s.roundTicks.push(st.tick); if (e.winner === null) s.draws++; if (e.reason === 'cap') s.caps++ }
    }
  }
  return { st, n, s, ended: st.mode.phase === 'matchEnd' }
}

const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : '-')
const q = (arr, k) => { const v = [...arr].sort((a, b) => a - b); return v.length ? +(v[Math.min(v.length - 1, Math.floor(v.length * k))] / 60).toFixed(1) : 0 }

const LINEUPS = [
  ['easy', 'easy'], ['normal', 'normal'], ['hard', 'hard'],
  ['normal', 'normal', 'normal', 'normal'], ['easy', 'normal', 'hard', 'normal'],
  Array(8).fill('easy'), Array(8).fill('normal'), Array(8).fill('hard'),
  ['hard', 'easy'], ['easy', 'hard'], ['hard', 'normal'], ['normal', 'easy'],
]
const t0 = Date.now()
console.log(`Runly Bump F03 balance, ${SEEDS} seeds per lineup (first to 2)\n`)
console.log('lineup | unfinished | at round bound | rounds | drawn rounds (cap) | round s p50/p90/max | idle bots | pushed/self out | wins by slot')
for (const lv of LINEUPS) {
  let unfinished = 0, bound = 0, rounds = 0, draws = 0, caps = 0, idle = 0, samples = 0, pushed = 0, self = 0, rt = [], wins = Array(lv.length).fill(0), matchDraws = 0
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = play(seed * 101 + lv.length, lv)
    if (!r.ended) unfinished++
    if (r.st.mode.rounds.length >= r.st.mode.maxRounds) bound++
    rounds += r.st.mode.rounds.length; draws += r.s.draws; caps += r.s.caps; idle += r.s.idle; samples += r.s.samples; pushed += r.s.pushed; self += r.s.self; rt.push(...r.s.roundTicks)
    const w = r.st.mode.result?.winner; if (w == null) matchDraws++; else wins[w]++
  }
  console.log(`${lv.join(',')} | ${unfinished} | ${bound} | ${rounds} | ${draws} (${caps}) ${pct(draws, rounds)} | ${q(rt, 0.5)}/${q(rt, 0.9)}/${q(rt, 1)} | ${pct(idle, samples)} | ${pushed}/${self} | ${wins.join(' ')}${matchDraws ? ` (+${matchDraws} drawn matches)` : ''}`)
}

console.log('\nScripted person in slot 0 vs 3 bots of one level (fair share 25%)')
console.log('level | policy | person wins | drawn matches | rounds p50 s')
for (const level of ['easy', 'normal', 'hard']) for (const policy of Object.keys(POLICIES)) {
  let w0 = 0, d = 0; const rt = []
  for (let seed = 1; seed <= SEEDS; seed++) { const r = play(seed * 7 + 3, [level, level, level, level], { policy }); if (r.st.mode.result?.winner === 0) w0++; if (r.st.mode.result?.winner == null) d++; rt.push(...r.s.roundTicks) }
  console.log(`${level} | ${policy} | ${pct(w0, SEEDS)} | ${d} | ${q(rt, 0.5)}`)
}
console.log(`\n${((Date.now() - t0) / 1000).toFixed(1)} s`)
