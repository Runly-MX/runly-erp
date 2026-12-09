import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createMatch, standings, stepMatch, MODE_DEFAULTS } from "../modes/last-bump-standing.js";
import { botInput, createBot } from "../bots.js";
import { hashState, setInput, takeEvents, STATE_VERSION } from "../sim.js";
import { restore, snapshot, SNAPSHOT_VERSION } from "../snapshot.js";

const people = (n, ids = ["splash", "berry", "mint", "grape", "sunny"]) => Array.from({ length: n }, (_, i) => ({ characterId: ids[i % ids.length], name: `P${i + 1}` }));
const until = (st, pred, max = 100000) => { const ev = []; for (let i = 0; i < max && !pred(st); i++) { stepMatch(st); ev.push(...takeEvents(st)); } return ev; };
const toPlaying = (st) => until(st, (s) => s.mode.phase === "playing");
const push = (st, slots) => { for (const s of slots) { st.players[s].x = 50; st.players[s].y = 50; } };

test("phases: countdown (sim frozen, buttons ignored) -> playing -> roundEnd -> next countdown", () => {
  const st = createMatch({ seed: 3, participants: people(3) });
  assert.equal(st.v, STATE_VERSION);
  assert.equal(st.mode.phase, "countdown");
  setInput(st, 0, { seq: 1, mx: 127, my: 0, buttons: 1 });
  const ev = toPlaying(st);
  assert.equal(st.mode.tick, MODE_DEFAULTS.countdownTicks);
  assert.equal(st.tick, 0, "no physics during the countdown");
  assert.deepEqual(ev.map((e) => e.type), ["countdown", "roundStart"]);
  stepMatch(st);
  assert.notEqual(st.players[0].state, "charge", "a button held through the countdown does not fire");
  push(st, [1, 2]);
  const e2 = until(st, (s) => s.mode.phase === "roundEnd");
  const end = e2.find((e) => e.type === "roundEnd");
  assert.equal(end.winner, 0);
  assert.deepEqual(end.placements, [1, 2, 2], "same-tick eliminations share the place");
  assert.equal(st.config.frozen, true);
  until(st, (s) => s.mode.phase === "countdown");
  assert.equal(st.mode.round, 2);
  assert.ok(st.players.every((p) => p.state === "idle" && p.alive), "fresh arena and spawns");
  assert.equal(st.config.frozen, undefined);
});

test("a round where the last participants fall on the same tick is a draw: nobody scores a win", () => {
  const st = createMatch({ seed: 5, participants: people(4) });
  toPlaying(st);
  push(st, [0]);
  until(st, (s) => s.mode.outAt[0] >= 0);
  push(st, [1, 2, 3]);
  const end = until(st, (s) => s.mode.phase === "roundEnd").find((e) => e.type === "roundEnd");
  assert.equal(end.winner, null);
  assert.equal(end.reason, "noSurvivor");
  assert.deepEqual(end.placements, [4, 1, 1, 1]);
  assert.deepEqual(st.mode.wins, [0, 0, 0, 0]);
});

test("the round cap ends a round as a draw with every survivor sharing first place", () => {
  const st = createMatch({ seed: 8, participants: people(3), roundCapTicks: 600, collapseTicks: 3600 });
  toPlaying(st);
  push(st, [2]);
  const end = until(st, (s) => s.mode.phase === "roundEnd").find((e) => e.type === "roundEnd");
  assert.equal(st.tick, 600);
  assert.equal(end.reason, "cap");
  assert.equal(end.winner, null);
  assert.deepEqual(end.placements, [1, 1, 3]);
});

test("first to roundsToWin wins the match; standings rank wins then placement points", () => {
  const st = createMatch({ seed: 11, participants: people(3), roundsToWin: 2 });
  for (let r = 0; r < 2; r++) { toPlaying(st); push(st, [0, 2]); until(st, (s) => s.mode.phase !== "playing"); }
  const ev = until(st, (s) => s.mode.phase === "matchEnd");
  const end = ev.find((e) => e.type === "matchEnd");
  assert.equal(end.winner, 1);
  assert.equal(st.mode.rounds.length, 2);
  assert.deepEqual(standings(st).map((r) => [r.slot, r.wins, r.place]), [[1, 2, 1], [0, 0, 2], [2, 0, 2]]);
  stepMatch(st);
  assert.equal(st.mode.phase, "matchEnd", "terminal");
});

test("M3: all-draw matches stop at 2*roundsToWin+1 rounds with a shared first place, never an arbitrary winner", () => {
  const st = createMatch({ seed: 13, participants: people(2), roundsToWin: 1, roundCapTicks: 600, collapseTicks: 3600 });
  until(st, (s) => s.mode.phase === "matchEnd");
  assert.equal(st.mode.rounds.length, 3);
  assert.equal(st.mode.result.winner, null);
  assert.deepEqual(standings(st).map((r) => r.place), [1, 1]);
  // Unequal placement points break the tie at the bound.
  const b = createMatch({ seed: 13, participants: people(3), roundsToWin: 1, roundCapTicks: 600, collapseTicks: 3600 });
  toPlaying(b); push(b, [2]); until(b, (s) => s.mode.phase === "matchEnd");
  assert.equal(b.mode.result.winner, null, "slots 0 and 1 stay tied");
  assert.deepEqual(standings(b).map((r) => r.place), [1, 1, 3]);
});

// Driven by the F02 lab bots (plain data, JSON-cloneable); the F03 brain has its own tests.
function botMatch(seed, participants) {
  const st = createMatch({ seed, participants, roundsToWin: 2 });
  const bots = st.players.map((p) => createBot(p.slot, seed, "bump"));
  for (let i = 0; i < 60000 && st.mode.phase !== "matchEnd"; i++) { for (const b of bots) setInput(st, b.slot, botInput(b, st)); stepMatch(st); takeEvents(st); }
  return { st };
}

test("replay: (seed, inputs) gives the same hash across rounds, and a JSON snapshot carries the match", () => {
  const a = botMatch(21, people(5)).st, b = botMatch(21, people(5)).st;
  assert.ok(a.mode.rounds.length >= 2);
  assert.equal(hashState(a), hashState(b));
  assert.notEqual(hashState(botMatch(22, people(5)).st), hashState(a));
  const snap = snapshot(a);
  assert.equal(snap.v, SNAPSHOT_VERSION);
  assert.equal(hashState(restore(JSON.parse(JSON.stringify(snap)))), hashState(a));
});

test("snapshot/restore mid-match (round 2+) continues bit-identically", () => {
  const run = (st, bots, n) => { for (let i = 0; i < n && st.mode.phase !== "matchEnd"; i++) { for (const b of bots) setInput(st, b.slot, botInput(b, st)); stepMatch(st); takeEvents(st); } };
  const st = createMatch({ seed: 31, participants: people(4) });
  const bots = st.players.map((p) => createBot(p.slot, 31, "bump"));
  run(st, bots, 2500);
  assert.ok(st.mode.round >= 2 || st.mode.phase !== "countdown");
  const copy = restore(JSON.parse(JSON.stringify(snapshot(st)))), botsCopy = structuredClone(bots);
  run(st, bots, 4000); run(copy, botsCopy, 4000);
  assert.equal(hashState(copy), hashState(st));
});

test("characters are cosmetic: permuting characterIds gives identical per-slot outcomes", () => {
  const strip = (st) => hashState({ ...st, players: st.players.map((p) => ({ ...p, characterId: "" })), mode: { ...st.mode, participants: [], result: st.mode.result?.standings.map((r) => [r.slot, r.wins, r.points, r.place]) } });
  const x = botMatch(9, people(5)).st, y = botMatch(9, people(5, ["grape", "sunny", "splash", "mint", "berry"])).st;
  assert.equal(strip(x), strip(y));
  assert.deepEqual(x.mode.wins, y.mode.wins);
});

test("the mode and bots import nothing from the DOM, the clock or the network", () => {
  for (const f of ["modes/last-bump-standing", "bots/brain", "bots/levels"]) {
    const src = readFileSync(new URL(`../${f}.js`, import.meta.url), "utf8");
    assert.ok(!/document\.|window\.|requestAnimationFrame|performance\.now|Date\.now|Math\.random|fetch\(|WebSocket/.test(src), f);
    assert.ok(!/Math\.(hypot|sin|cos|atan2|pow|exp)/.test(src), `${f} uses engine-dependent math`);
  }
});
