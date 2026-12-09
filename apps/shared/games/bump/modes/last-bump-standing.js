// Last Bump Standing (F03): a match of rounds over the F02 sim; the last Bumpy on the island wins the round. Pure and
// deterministic like the sim (no clock, DOM or unseeded randomness), so the F04 server runs this same file. The whole match lives
// in the sim state: st.mode holds the rules and the score, and each round rebuilds the arena in place (same object), so
// snapshot/restore and hashState cover the match. Callers set input frames per slot, call stepMatch() once per 60 Hz tick
// and drain events with takeEvents().
//
// Phases: countdown (inputs ignored, sim not stepped) -> playing -> roundEnd (frozen arena, inputs zeroed)
//   -> countdown of the next round | matchEnd.
// Decisions M1-M4 (docs/superpowers/specs/2026-12-08-runly-bump-f03-last-bump-standing-design.md).
import { create, step } from "../sim.js";

export const MODE_ID = "last-bump-standing";

export const MODE_DEFAULTS = Object.freeze({
  roundsToWin: 2, // M1: 1, 2 or 3
  collapseTicks: 480, // M4: a ring every 8 s from the end of the countdown
  roundCapTicks: 7200, // M2/M3: 120 s, then the round is a draw
  countdownTicks: 180,
  roundEndTicks: 150,
});
const ROUNDS_TO_WIN = [1, 2, 3];

// Seed of round n from the match seed (integer mix, engine-independent).
export function roundSeed(seed, round) {
  let h = (seed >>> 0) ^ Math.imul(round + 1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0 || 1;
}

const clampInt = (v, lo, hi, d) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);

// participants: [{ characterId, name }] (2-8). -> sim state with st.mode, in the countdown of round 1.
export function createMatch({ seed = 1, participants, roundsToWin, collapseTicks, roundCapTicks, countdownTicks, roundEndTicks, radius, crystal = true } = {}) {
  if (!Array.isArray(participants) || participants.length < 2) throw new Error("a match needs at least two participants");
  const d = MODE_DEFAULTS;
  const list = participants.slice(0, 8).map((p) => ({ characterId: String(p?.characterId ?? "splash"), name: String(p?.name ?? "") }));
  const rtw = ROUNDS_TO_WIN.includes(roundsToWin) ? roundsToWin : d.roundsToWin;
  const n = list.length;
  const mode = {
    id: MODE_ID, seed: seed >>> 0, participants: list, radius: radius ?? null, crystal: !!crystal,
    roundsToWin: rtw, maxRounds: 2 * rtw + 1, // M3: the match always ends within this many rounds
    collapseTicks: clampInt(collapseTicks, 60, 3600, d.collapseTicks),
    roundCapTicks: clampInt(roundCapTicks, 600, 36000, d.roundCapTicks),
    countdownTicks: clampInt(countdownTicks, 0, 600, d.countdownTicks),
    roundEndTicks: clampInt(roundEndTicks, 1, 600, d.roundEndTicks),
    round: 0, phase: "countdown", phaseTicks: 0, tick: 0,
    wins: Array(n).fill(0), points: Array(n).fill(0), outAt: Array(n).fill(-1),
    rounds: [], // [{ round, winner|null, reason, placements[] }]
    result: null, // { winner|null, standings[] } once decided
  };
  const st = { mode };
  startRound(st);
  return st;
}

function startRound(st) {
  const m = st.mode;
  m.round += 1;
  const fresh = create({ seed: roundSeed(m.seed, m.round), participants: m.participants, radius: m.radius ?? undefined, crystal: m.crystal, autoCollapseTicks: m.collapseTicks, respawn: false });
  const pending = st.events ?? [];
  // Same object, same key order as restore() builds (hashState compares canonical JSON).
  for (const k of Object.keys(st)) delete st[k];
  Object.assign(st, fresh);
  st.events = pending;
  st.mode = m;
  m.phase = "countdown"; m.phaseTicks = 0;
  m.outAt = m.outAt.map(() => -1);
  if (m.forfeit) m.forfeit.forEach((f, slot) => { if (f) knockOut(st, slot); });
  st.events.push({ type: "countdown", round: m.round, ticks: m.countdownTicks });
}

function knockOut(st, slot) {
  const p = st.players[slot];
  p.state = "out"; p.stateTicks = 0; p.alive = false; p.vx = 0; p.vy = 0; p.hit = [];
  p.input = { seq: p.input.seq, mx: 0, my: 0, buttons: 0 };
  st.mode.outAt[slot] = st.tick;
}

// F04: a participant leaves the match (voluntary leave, or the disconnect grace expired). Eliminated now if still in the
// round, out of every later round; points and wins already earned stay. The forfeit list joins st.mode on first use, so
// matches without a forfeit keep the F03 state and hashes.
export function forfeit(st, slot) {
  const m = st.mode;
  if (!Number.isInteger(slot) || slot < 0 || slot >= m.participants.length || m.phase === "matchEnd") return false;
  if (!m.forfeit) m.forfeit = Array(m.participants.length).fill(false);
  if (m.forfeit[slot]) return false;
  m.forfeit[slot] = true;
  if (m.phase !== "roundEnd" && m.outAt[slot] < 0) {
    knockOut(st, slot);
    st.events.push({ type: "eliminated", slot, round: m.round, reason: "forfeit" });
  }
  return true;
}

// Competition ranking: place = 1 + participants that outlasted you. Ties (same tick, or still standing) share a place.
function placementsOf(m) {
  const last = (t) => (t < 0 ? Infinity : t);
  return m.outAt.map((t) => 1 + m.outAt.filter((o) => last(o) > last(t)).length);
}

function endRound(st, reason) {
  const m = st.mode;
  const standing = m.outAt.map((t, slot) => (t < 0 ? slot : -1)).filter((s) => s >= 0);
  const winner = reason === "lastStanding" && standing.length === 1 ? standing[0] : null; // M2: otherwise a draw
  const placements = placementsOf(m);
  const n = m.participants.length;
  placements.forEach((place, slot) => { m.points[slot] += n - place; });
  if (winner !== null) m.wins[winner] += 1;
  const entry = { round: m.round, winner, reason: winner === null ? (reason === "cap" ? "cap" : "noSurvivor") : "lastStanding", placements };
  m.rounds.push(entry);
  st.events.push({ type: "roundEnd", ...entry, placements: [...placements] });
  m.phase = "roundEnd"; m.phaseTicks = 0;
  st.config.frozen = true;
  for (const p of st.players) if (p.state !== "falling" && p.state !== "out") { p.vx = 0; p.vy = 0; }
  if (winner !== null && m.wins[winner] >= m.roundsToWin) m.result = { winner, standings: standings(st) };
  else if (m.round >= m.maxRounds) {
    const table = standings(st);
    m.result = { winner: table[0].place === 1 && table.filter((r) => r.place === 1).length === 1 ? table[0].slot : null, standings: table };
  }
}

// Match table: round wins, then placement points; equal on both = shared place (never an arbitrary winner).
export function standings(st) {
  const m = st.mode;
  const rows = m.participants.map((p, slot) => ({ slot, characterId: p.characterId, name: p.name, wins: m.wins[slot], points: m.points[slot] }));
  rows.sort((a, b) => b.wins - a.wins || b.points - a.points || a.slot - b.slot);
  rows.forEach((r) => { r.place = 1 + rows.filter((o) => o.wins > r.wins || (o.wins === r.wins && o.points > r.points)).length; });
  return rows;
}

// One 60 Hz tick of the match.
export function stepMatch(st) {
  const m = st.mode;
  if (m.phase === "matchEnd") return;
  m.tick++; m.phaseTicks++;
  if (m.phase === "countdown") {
    // Inputs are ignored; a button held through the countdown does not fire on the first playing tick.
    for (const p of st.players) p.prevButtons = p.input.buttons;
    if (m.phaseTicks >= m.countdownTicks) { m.phase = "playing"; m.phaseTicks = 0; st.events.push({ type: "roundStart", round: m.round }); }
    return;
  }
  if (m.phase === "roundEnd") {
    for (const p of st.players) p.input = { seq: p.input.seq, mx: 0, my: 0, buttons: 0 };
    step(st);
    if (m.phaseTicks < m.roundEndTicks) return;
    if (m.result) { m.phase = "matchEnd"; m.phaseTicks = 0; st.events.push({ type: "matchEnd", winner: m.result.winner, standings: m.result.standings.map((r) => ({ ...r })) }); }
    else startRound(st);
    return;
  }
  const from = st.events.length;
  step(st);
  for (let i = from; i < st.events.length; i++) {
    const e = st.events[i];
    if (e.type === "fall" && m.outAt[e.slot] < 0) { m.outAt[e.slot] = st.tick; st.events.push({ type: "eliminated", slot: e.slot, round: m.round }); }
  }
  const left = m.outAt.filter((t) => t < 0).length;
  if (left <= 1) endRound(st, "lastStanding");
  else if (st.tick >= m.roundCapTicks) endRound(st, "cap");
}

// Read helpers for clients (renderer, HUD, bots) - never write state.
export const matchPhase = (st) => st.mode.phase;
export const isEliminated = (st, slot) => st.mode.outAt[slot] >= 0;
export const hasForfeited = (st, slot) => !!st.mode.forfeit?.[slot];
export const standingCount = (st) => st.mode.outAt.filter((t) => t < 0).length;
// Seconds of the countdown left (3, 2, 1), or 0 outside it.
export const countdownLeft = (st) => (st.mode.phase === "countdown" ? Math.ceil((st.mode.countdownTicks - st.mode.phaseTicks) / 60) : 0);
