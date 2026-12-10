// F06-FRC reproducible sudden-death scenario under the real rules: the shipped mode (Last Bump Standing), the shipped
// arena and the shipped bot brain, no injected event and no rule change. Every seat is driven by a bot brain (the person
// seat too, through the same setInput door a person uses), so a seed fixes the whole match. The script searches seeds
// where the arena's collapse reaches sudden death, then replays each one and checks the state hash at that tick matches.
// Injected cue tests (verify-runly-bump-f06afi.mjs) are separate and labelled there; nothing here injects.
//   node scripts/bump-sudden-scenario.mjs [--players=4] [--level=normal] [--seeds=200] [--want=5]
import { createRun, tickRun } from '../apps/desktop/src/games/bump/match.js'
import { createBotSquad } from '../apps/shared/games/bump/bots/brain.js'
import { hashState } from '../apps/shared/games/bump/sim.js'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const PLAYERS = Number(arg('players', '4')), LEVEL = arg('level', 'normal'), SEEDS = Number(arg('seeds', '200')), WANT = Number(arg('want', '5'))
const MAX_TICKS = 60 * 60 * 6 // six simulated minutes per match

function play(seed) {
  const r = createRun({ character: 'splash', bots: PLAYERS - 1, level: LEVEL, roundsToWin: 2, quality: 'auto', reduced: null }, seed)
  const seat0 = createBotSquad(seed ^ 0x5eed, [{ slot: 0, level: LEVEL }])
  let frame0 = {}
  for (let t = 0; t < MAX_TICKS; t++) {
    seat0.drive(r.st, (_st, _slot, f) => { frame0 = f })
    const events = tickRun(r, frame0)
    if (events.some((e) => e.type === 'suddenDeath')) return { seed, tick: r.st.tick, round: r.st.mode.round, hash: hashState(r.st) }
    if (r.st.mode.phase === 'matchEnd') return null
  }
  return null
}

const found = []
let tried = 0
for (let seed = 1; seed <= SEEDS && found.length < WANT; seed++) { tried++; const s = play(seed); if (s) found.push(s) }
let replayed = 0
for (const s of found) { const again = play(s.seed); if (again && again.tick === s.tick && again.hash === s.hash) replayed++ }
console.log(JSON.stringify({ players: PLAYERS, level: LEVEL, tried, reached: found.length, note: 'tick counts from the start of the round (the arena collapse schedule is fixed per round): sudden death begins at the same round tick whenever two or more are still standing', scenarios: found.map((s) => ({ ...s, roundSeconds: +(s.tick / 60).toFixed(1) })) }, null, 2))
console.log(`${found.length ? 'PASS' : 'FAIL'} sudden death reached under the real rules in ${found.length}/${tried} seeds`)
console.log(`${replayed === found.length ? 'PASS' : 'FAIL'} every scenario replays to the same tick and state hash (${replayed}/${found.length})`)
process.exit(found.length && replayed === found.length ? 0 : 1)
