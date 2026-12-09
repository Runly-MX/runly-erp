import { test } from "node:test";
import assert from "node:assert/strict";
import { matchPose } from "../render/animation.js";
import { clipEffect } from "../catalog.js";
import { shapeSvgPath, SHAPES } from "../render/identity.js";
import { SETUP_DEFAULTS, cleanSetup, createRun, hudOf, lineup, tickRun } from "../match.js";
import { DT } from "../../../../../shared/games/bump/constants.js";

const idle = { seq: 0, mx: 0, my: 0, buttons: 0 };
let seq = 0;
const runUntil = (r, pred, max = 200000) => { for (let i = 0; i < max && !pred(r.st); i++) tickRun(r, { ...idle, seq: ++seq }); };

test("round end: the winner plays victory, eliminated players defeat; D6 keeps Grape and Sunny without the separate splash", () => {
  const r = createRun({ ...SETUP_DEFAULTS, character: "grape", bots: 2 }, 77);
  runUntil(r, (st) => st.mode.phase === "playing");
  for (const s of [1, 2]) { r.st.players[s].x = 40; r.st.players[s].y = 40; }
  runUntil(r, (st) => st.mode.phase === "roundEnd");
  const m = r.st.mode;
  assert.equal(matchPose(m, 0), "victory");
  assert.equal(matchPose(m, 1), "defeat");
  assert.equal(clipEffect("grape", "victory", { effect: "grape_fx_splash_center_small" }), null);
  assert.equal(clipEffect("sunny", "victory", { effect: "sunny_fx_splash_center_small" }), null);
  assert.equal(clipEffect("berry", "victory", { effect: "berry_fx_splash_center_small" }), "berry_fx_splash_center_small", "Berry keeps the separate effect (no baked splash)");
  assert.equal(matchPose({ ...m, phase: "playing" }, 0), null);
  // A draw cheers nobody.
  assert.equal(matchPose({ ...m, rounds: [{ winner: null }], outAt: [-1, 5, 5] }, 0), null);
});

test("lineup: the person is slot 0, bots repeat characters only past five and repeated names are numbered", () => {
  const l = lineup({ ...SETUP_DEFAULTS, bots: 7 }, 3);
  assert.equal(l.length, 8);
  assert.equal(l[0].name, "Tú");
  const names = l.slice(1).map((p) => p.name);
  assert.equal(new Set(names).size, names.length, names.join());
  assert.equal(new Set(l.slice(1, 6).map((p) => p.characterId)).size, 5);
});

test("setup from storage is sanitised", () => {
  assert.deepEqual(cleanSetup({ character: "nope", bots: 99, level: "god", roundsToWin: 9, quality: "8k", reduced: "x" }), SETUP_DEFAULTS);
  assert.equal(cleanSetup({ bots: 7, reduced: true }).bots, 7);
});

test("a full match with 8 participants ends and the HUD follows it; a rematch is an independent run", () => {
  const r = createRun({ ...SETUP_DEFAULTS, bots: 7, level: "hard", roundsToWin: 1 }, 5);
  runUntil(r, (st) => st.mode.phase === "matchEnd");
  const h = hudOf(r.st);
  assert.equal(h.phase, "matchEnd");
  assert.equal(h.total, 8);
  assert.ok(r.st.mode.result.standings.length === 8);
  const again = createRun(r.setup, 6);
  assert.equal(again.st.mode.round, 1);
  assert.notEqual(again.st, r.st);
  assert.equal(again.prev.size, 0);
});

test("simulation speed is independent of frame rate: same real time, same ticks at 30, 60 and 144 fps", () => {
  const ticksAt = (fps) => {
    const r = createRun({ ...SETUP_DEFAULTS, bots: 3 }, 9);
    let n = 0;
    for (let f = 0; f < fps * 5; f++) r.fixed.advance(1 / fps, () => { tickRun(r, { ...idle, seq: ++seq }); n++; });
    return n;
  };
  const want = Math.round(5 / DT);
  for (const fps of [30, 60, 144]) assert.ok(Math.abs(ticksAt(fps) - want) <= 1, `${fps} fps`);
});

test("HUD badge shapes are SVG paths for every slot", () => {
  for (const s of SHAPES) assert.match(shapeSvgPath(s), /^M[\d.\- ]+/);
});
