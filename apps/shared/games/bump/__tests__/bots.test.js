import { test } from "node:test";
import assert from "node:assert/strict";
import { createMatch, stepMatch } from "../modes/last-bump-standing.js";
import { createBotSquad, createBrain, createPerception, observe, think } from "../bots/brain.js";
import { BOT_LEVELS, BOT_LEVEL_IDS } from "../bots/levels.js";
import { normalizeInput } from "../input.js";
import { hashState, setInput, takeEvents } from "../sim.js";

const LEVELS = ["easy", "normal", "hard"];
const ids = ["splash", "berry", "mint", "grape", "sunny"];

// One bot-only match; returns the final state and a few behaviour counters.
function play(seed, levels, roundsToWin = 2) {
  const st = createMatch({ seed, roundsToWin, participants: levels.map((_, i) => ({ characterId: ids[i % 5], name: `B${i + 1}` })) });
  const squad = createBotSquad(seed, levels.map((level, slot) => ({ slot, level })));
  let ticks = 0, moving = 0, samples = 0;
  while (st.mode.phase !== "matchEnd" && ticks < 400000) {
    squad.drive(st, setInput); stepMatch(st); takeEvents(st); ticks++;
    if (st.mode.phase === "playing" && ticks % 30 === 0) for (const p of st.players) if (p.state !== "out" && p.state !== "falling") { samples++; if (p.vx * p.vx + p.vy * p.vy > 0.01) moving++; }
  }
  return { st, ticks, moving: moving / Math.max(1, samples) };
}

test("level tables differ in reaction, aim, danger reading and tactics", () => {
  const [e, n, h] = LEVELS.map((l) => BOT_LEVELS[l]);
  assert.deepEqual(BOT_LEVEL_IDS, LEVELS);
  assert.ok(e.reactionTicks > n.reactionTicks && n.reactionTicks > h.reactionTicks);
  assert.ok(e.aimNoise > n.aimNoise && n.aimNoise > h.aimNoise);
  assert.ok(e.braceChance < n.braceChance && n.braceChance < h.braceChance);
  assert.ok(!e.avoidWarning && n.avoidWarning && h.edgeHunter > 0);
});

test("bots only read: thinking never changes the state or the sim RNG, and outputs are valid person frames", () => {
  const st = createMatch({ seed: 4, participants: ids.map((c) => ({ characterId: c })), countdownTicks: 0 });
  stepMatch(st);
  const per = createPerception();
  const brains = st.players.map((p) => createBrain(p.slot, 4, LEVELS[p.slot % 3]));
  for (let t = 0; t < 600; t++) {
    observe(per, st);
    const before = hashState(st), rng = st.rng;
    const frames = brains.map((b) => think(b, per, st));
    assert.equal(hashState(st), before);
    assert.equal(st.rng, rng);
    frames.forEach((f, slot) => {
      // Same bounds as a person's frame: integer axes in the stick circle, only the Bump/Brace bits.
      assert.deepEqual(Object.keys(f).sort(), ["buttons", "mx", "my", "seq"]);
      assert.ok(Number.isInteger(f.mx) && Number.isInteger(f.my) && f.mx * f.mx + f.my * f.my <= 128 * 128);
      assert.equal(f.buttons & ~3, 0);
      assert.equal(normalizeInput(f).buttons, f.buttons);
      setInput(st, slot, f);
    });
    stepMatch(st); takeEvents(st);
  }
});

test("reaction delay: a bot sees opponents as they were reactionTicks ago", () => {
  const st = createMatch({ seed: 2, participants: [{}, {}], countdownTicks: 0 });
  stepMatch(st);
  const per = createPerception();
  const xs = [];
  for (let t = 0; t < 30; t++) { st.players[1].x = t; xs.push(t); observe(per, st); }
  const frame = per.frames[per.frames.length - 1 - BOT_LEVELS.hard.reactionTicks];
  assert.equal(frame.players[1].x, 29 - BOT_LEVELS.hard.reactionTicks);
});

test("M3 with bots: 200 seeded bot-only matches (2-8 players, mixed levels, first to 3) all end within the bound, nobody idles", () => {
  const t0 = performance.now();
  let maxRounds = 0, draws = 0, rounds = 0, minMoving = 1;
  for (let seed = 1; seed <= 200; seed++) {
    const n = 2 + (seed % 7);
    const levels = Array.from({ length: n }, (_, i) => LEVELS[(seed + i) % 3]);
    const { st, moving } = play(seed, levels, 3);
    assert.equal(st.mode.phase, "matchEnd", `seed ${seed} did not end`);
    assert.ok(st.mode.rounds.length <= st.mode.maxRounds);
    maxRounds = Math.max(maxRounds, st.mode.rounds.length);
    rounds += st.mode.rounds.length;
    draws += st.mode.rounds.filter((r) => r.winner === null).length;
    minMoving = Math.min(minMoving, moving);
  }
  const ms = performance.now() - t0;
  assert.ok(draws / rounds < 0.1, `too many drawn rounds: ${draws}/${rounds}`);
  assert.ok(minMoving > 0.5, `a match had mostly idle bots (${minMoving.toFixed(2)})`);
  assert.ok(ms < 10000, `200 matches took ${Math.round(ms)} ms`);
});

test("slot fairness: 200 Normal-only 4-player matches, no slot wins more than twice its fair share", () => {
  const wins = [0, 0, 0, 0];
  for (let seed = 1; seed <= 200; seed++) { const w = play(seed * 13, ["normal", "normal", "normal", "normal"]).st.mode.result.winner; if (w !== null) wins[w]++; }
  const total = wins.reduce((a, b) => a + b, 0);
  for (const w of wins) assert.ok(w <= (2 * total) / 4, `wins per slot ${wins}`);
});

test("level ordering: Hard beats Easy in most of 100 seeded 1v1 matches, from either slot", () => {
  let hard = 0;
  for (let seed = 1; seed <= 100; seed++) {
    const swap = seed % 2 === 1;
    const w = play(seed, swap ? ["easy", "hard"] : ["hard", "easy"]).st.mode.result.winner;
    if (w === (swap ? 1 : 0)) hard++;
  }
  assert.ok(hard >= 70, `hard won ${hard}/100`);
});
