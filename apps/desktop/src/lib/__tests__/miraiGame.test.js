import test from "node:test";
import assert from "node:assert/strict";
import { H, createGame, nextRow, playerPos, readBest, saveBest, step, tap } from "../miraiGame.js";

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const rng = () => 0.5;

test("tapping the lane of the next platform hops there and scores on landing", () => {
  let g = createGame(rng);
  const target = nextRow(g);
  g = tap(g, target.lane);
  assert.ok(g.hop);
  g = step(g, 0.2, rng);
  assert.equal(g.cur, target.id);
  assert.equal(g.score, 1);
  assert.equal(g.over, null);
});

test("tapping an empty lane ends the run", () => {
  const g = createGame(rng);
  const wrong = (nextRow(g).lane + 1) % 4;
  assert.equal(tap(g, wrong).over, "wrong");
});

test("a quick chain builds a combo, a tap during a hop waits for the landing", () => {
  let g = createGame(rng);
  g = tap(g, nextRow(g).lane);
  const after = nextRow({ ...g, cur: g.hop.to }); // the platform above the one being reached
  g = tap(g, after.lane); // queued
  assert.equal(g.queued, after.lane);
  g = step(g, 0.2, rng);
  assert.ok(g.hop || g.score >= 1);
  g = step(g, 0.2, rng);
  assert.equal(g.score >= 2, true);
  assert.equal(g.over, null);
});

test("being pushed off the bottom ends the run; a crumbling platform falls", () => {
  let g = createGame(rng);
  for (let i = 0; i < 200 && !g.over; i += 1) g = step(g, 0.1, rng);
  assert.equal(g.over, "bottom");
  let c = createGame(rng);
  c = { ...c, rows: c.rows.map((r) => (r.id === c.cur ? { ...r, kind: "crumble", crumble: 0.05 } : r)) };
  c = step(c, 0.1, rng);
  assert.equal(c.over, "crumble");
});

test("player is drawn on its platform and keeps the personal best", () => {
  const g = createGame(rng);
  assert.equal(playerPos(g).hopping, false);
  assert.ok(playerPos(g).y < H);
  const s = mem();
  assert.equal(saveBest("u1", 30, s), true);
  assert.equal(saveBest("u1", 10, s), false);
  assert.equal(readBest("u1", s), 30);
});
