import test from "node:test";
import assert from "node:assert/strict";
import { DEFEAT_MS, DEFEAT_REDUCED_MS, crumbleStage, defeatFrame, makeDebris, makeParticles, scrollOf, spriteMood, stepDebris, stepParticles } from "../miraiGameView.js";
import { createGame, step, tap } from "../miraiGame.js";

test("crumble stage: three states from the countdown", () => {
  assert.equal(crumbleStage(null, 1), 0);
  assert.equal(crumbleStage(0.9, 1), 0);
  assert.equal(crumbleStage(0.5, 1), 1);
  assert.equal(crumbleStage(0.2, 1), 2);
  assert.equal(crumbleStage(0.1, 0), 0);
});

test("defeat: about 700 ms, differs by cause, ends at done, reduced motion is 150 ms and still", () => {
  assert.equal(DEFEAT_MS, 700);
  for (const kind of ["wrong", "bottom", "crumble"]) {
    assert.equal(defeatFrame(kind, 0).done, false);
    assert.equal(defeatFrame(kind, 699).done, false);
    assert.equal(defeatFrame(kind, 700).done, true);
  }
  assert.equal(defeatFrame("wrong", 10).flash > 0.8, true, "a wrong tap flashes its lane");
  assert.equal(defeatFrame("bottom", 10).flash, 0);
  assert.equal(defeatFrame("bottom", 10).mood, "dizzy");
  assert.equal(defeatFrame("wrong", 10).mood, "wow");
  assert.equal(defeatFrame("crumble", 10).debris, true);
  assert.equal(defeatFrame("wrong", 10).debris, false);
  const early = defeatFrame("wrong", 200), late = defeatFrame("wrong", 500);
  assert.ok(late.drop > early.drop && early.drop > 0, "it accelerates downward");
  assert.equal(defeatFrame("wrong", 600).alpha < 1, true, "it fades at the end");
  const r = defeatFrame("wrong", 100, true);
  assert.deepEqual([r.drop, r.spin, r.shake, r.flash], [0, 0, 0, 0]);
  assert.equal(defeatFrame("wrong", DEFEAT_REDUCED_MS, true).done, true);
});

test("the view never changes the rules: after the run ends step() returns the same game and the score stays", () => {
  let g = createGame(() => 0.5);
  g = tap(g, (g.rows[1].lane + 1) % 4);
  assert.equal(g.over, "wrong");
  const score = g.score;
  assert.equal(step(g, 0.5), g);
  assert.equal(g.score, score);
});

test("particles and debris are bounded and finish", () => {
  let ps = makeParticles(0, 0, 100, {}, () => 0.5);
  ps = stepParticles(ps, 0.01);
  assert.ok(ps.length <= 60);
  for (let i = 0; i < 100; i += 1) ps = stepParticles(ps, 0.05);
  assert.equal(ps.length, 0);
  let d = makeDebris(100, 100, () => 0.5);
  assert.equal(d.length, 4);
  for (let i = 0; i < 200 && d.length; i += 1) d = stepDebris(d, 0.02);
  assert.equal(d.length, 0);
});

test("parallax scrolls the far layer slower than the mid one and stops with reduced motion; sprite mood follows what MirAI does", () => {
  assert.ok(scrollOf("far", 10, false) < scrollOf("mid", 10, false));
  assert.equal(scrollOf("mid", 10, true), 0);
  assert.equal(spriteMood({ hopping: true, landed: 0, over: null }), "wow");
  assert.equal(spriteMood({ hopping: false, landed: 0.6, over: null }), "happy");
  assert.equal(spriteMood({ hopping: false, landed: 0, over: "wrong" }), "defeated");
  assert.equal(spriteMood({ hopping: false, landed: 0, over: null }), "idle");
});
