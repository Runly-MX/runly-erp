import test from "node:test";
import assert from "node:assert/strict";
import { PLAYER_Y, createGame, readBest, saveBest, step } from "../miraiGame.js";

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const drop = (type, x) => ({ ...createGame(), spawn: 99, items: [{ id: 1, type, x, y: PLAYER_Y - 4, r: 12 }] });

test("catching sparks scores with a growing combo; a miss breaks it", () => {
  let g = drop("spark", 180);
  g = step(g, 0.016, 180);
  assert.equal(g.score, 10);
  g = { ...g, items: [{ id: 2, type: "spark", x: 180, y: PLAYER_Y - 4, r: 12 }] };
  g = step(g, 0.016, 180);
  assert.equal(g.score, 10 + 20);
  g = step({ ...g, items: [{ id: 3, type: "spark", x: 20, y: 600, r: 12 }] }, 0.016, 180);
  assert.equal(g.combo, 0);
});

test("bugs cost lives, hearts give one back (never above three), zero lives ends the game", () => {
  let g = step(drop("bug", 180), 0.016, 180);
  assert.equal(g.lives, 2);
  g = step({ ...g, items: [{ id: 9, type: "heart", x: 180, y: PLAYER_Y - 4, r: 14 }] }, 0.016, 180);
  assert.equal(g.lives, 3);
  g = step({ ...g, items: [{ id: 9, type: "heart", x: 180, y: PLAYER_Y - 4, r: 14 }] }, 0.016, 180);
  assert.equal(g.lives, 3);
  let dead = { ...createGame(), lives: 1, spawn: 99, items: [{ id: 1, type: "bug", x: 180, y: PLAYER_Y - 4, r: 14 }] };
  dead = step(dead, 0.016, 180);
  assert.equal(dead.over, true);
});

test("it spawns and keeps the personal best", () => {
  const g = step(createGame(), 1, 100, () => 0.5);
  assert.ok(g.items.length > 0);
  const s = mem();
  assert.equal(saveBest("u1", 120, s), true);
  assert.equal(saveBest("u1", 80, s), false);
  assert.equal(readBest("u1", s), 120);
  assert.equal(readBest("u2", s), 0);
});
