import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BODY, BRACE, BUMP, DT, FALL, INPUT, MOVE, TILE } from "../constants.js";
import { normalizeInput } from "../input.js";
import { buildTiles, collapseRing, isSupported, outerRing, ringOf, tileCount, tileIndex } from "../arena.js";
import { alivePlayers, create, hashState, setInput, step, suddenMultiplier, takeEvents } from "../sim.js";
import { restore, snapshot } from "../snapshot.js";
import { botInput, createBot } from "../bots.js";

const contract = JSON.parse(readFileSync(new URL("../../../../desktop/src/assets/games/bump/arenas/crystal-islands/arena-contract.json", import.meta.url)));
const FIVE = ["splash", "berry", "mint", "grape", "sunny"];
const people = (n, ids = FIVE) => Array.from({ length: n }, (_, i) => ({ characterId: ids[i % ids.length], name: `P${i}` }));
let seq = 1;
const press = (st, slot, mx, my, buttons = 0) => setInput(st, slot, { seq: seq++, mx: mx * 127, my: my * 127, buttons });
const run = (st, n, each) => { for (let i = 0; i < n; i++) { each?.(st, i); step(st); } return st; };
const place = (st, slot, x, y) => Object.assign(st.players[slot], { x, y, vx: 0, vy: 0 });
const finite = (st) => st.players.every((p) => [p.x, p.y, p.vx, p.vy].every(Number.isFinite));

test("geometry matches the E09 arena contract (counts, centres, rings)", () => {
  for (const [R, n] of Object.entries(contract.geometry.tileCounts)) { assert.equal(tileCount(+R), n); assert.equal(buildTiles(+R).length, n); }
  const tiles = buildTiles(3);
  assert.equal(new Set(tiles.map((t) => `${t.q},${t.r}`)).size, 37);
  tiles.forEach((t, i) => {
    assert.equal(tileIndex(3, t.q, t.r), i);
    assert.equal(t.x, 1.5 * t.q); assert.ok(Math.abs(t.y - Math.sqrt(3) * (t.r + t.q / 2)) < 1e-12);
    assert.equal(t.ring, ringOf(t.q, t.r));
  });
  assert.equal(tiles.filter((t) => t.ring === 3).length, 18);
});

test("support: centre sample, shared edge prefers any supported tile, outside falls", () => {
  const st = create({ participants: people(1) });
  const a = st.arena;
  assert.ok(isSupported(a, 0, 0));
  assert.ok(!isSupported(a, 20, 0));
  // Edge shared by (0,0) and (1,0): midpoint of their centres lies on it.
  const e = { x: 0.75, y: Math.sqrt(3) / 4 };
  a.tiles[tileIndex(3, 0, 0)].state = "gone";
  assert.ok(isSupported(a, e.x, e.y), "neighbour still supports the shared edge");
  a.tiles[tileIndex(3, 1, 0)].state = "breaking";
  assert.ok(!isSupported(a, e.x, e.y), "breaking does not support");
});

test("collapse order, refusal while collapsing, stop at ring 1, P9 crystal and sudden death", () => {
  const st = create({ participants: people(1) });
  st.players[0].x = 0; st.players[0].y = 1.2; // centre tile, clear of the crystal
  assert.equal(st.arena.crystal.state, "active");
  assert.ok(collapseRing(st));
  assert.ok(!collapseRing(st), "a ring is already collapsing");
  run(st, TILE.warningTicks + TILE.breakingTicks);
  assert.equal(outerRing(st.arena), 2);
  assert.ok(collapseRing(st));
  assert.equal(st.arena.crystal.state, "retiring");
  let goneAt = -1, ringGoneAt = -1, suddenAt = -1;
  run(st, TILE.warningTicks + TILE.breakingTicks + 2, (s) => {
    for (const e of s.events) { if (e.type === "crystalGone") goneAt = s.tick; if (e.type === "suddenDeath") suddenAt = s.tick; }
    if (ringGoneAt < 0 && s.arena.tiles.filter((t) => t.ring === 2).every((t) => t.state === "gone")) ringGoneAt = s.tick;
    s.events.length = 0;
  });
  assert.equal(goneAt, ringGoneAt, "crystal gone on the tick ring 2 is gone");
  assert.equal(suddenAt, goneAt);
  assert.equal(st.arena.tiles.filter((t) => t.state !== "gone").length, 7);
  assert.ok(!collapseRing(st), "never below ring 1");
  // L4: the centre tile holds a body now that the crystal is gone.
  place(st, 0, 0, 0); run(st, 30);
  assert.ok(st.players[0].alive && st.players[0].state !== "falling");
  assert.equal(suddenMultiplier(st), 1);
  run(st, 300);
  assert.equal(suddenMultiplier(st), 1.25);
});

test("input normalization: NaN, huge vectors, unknown bits, stale sequence", () => {
  assert.deepEqual(normalizeInput({ mx: NaN, my: "x", buttons: 255, seq: -1 }), { seq: 0, mx: 0, my: 0, buttons: 3 });
  const big = normalizeInput({ mx: 1e9, my: 1e9, seq: 4 });
  assert.ok(big.mx * big.mx + big.my * big.my <= 127 * 127 + 254);
  assert.equal(big.mx, big.my);
  assert.deepEqual(normalizeInput(null), { seq: 0, mx: 0, my: 0, buttons: 0 });
  const st = create({ participants: people(1) });
  assert.ok(setInput(st, 0, { seq: 5, mx: 10 }));
  assert.ok(!setInput(st, 0, { seq: 5, mx: 99 }));
  assert.ok(!setInput(st, 0, { seq: 3, mx: 99 }));
  assert.ok(!setInput(st, 7, { seq: 9 }));
  assert.equal(st.players[0].input.mx, 10);
});

test("movement reaches max speed, friction stops it, speed independent of the character", () => {
  const ends = FIVE.map((id) => {
    const st = create({ participants: [{ characterId: id }], crystal: false });
    place(st, 0, -1.5, 0);
    run(st, 60, (s) => press(s, 0, 1, 0));
    const sp = Math.hypot(st.players[0].vx, st.players[0].vy);
    assert.ok(Math.abs(sp - MOVE.maxSpeed) < 1e-9, `speed ${sp}`);
    run(st, 30, (s) => press(s, 0, 0, 0));
    assert.equal(st.players[0].vx, 0);
    return JSON.stringify(st.players.map((p) => [p.x, p.y, p.vx, p.vy, p.state]));
  });
  assert.equal(new Set(ends).size, 1, "every character moves identically");
});

function duel({ brace = false, clash = false } = {}) {
  const st = create({ participants: people(2), crystal: false });
  place(st, 0, -1.6, 1.2); place(st, 1, 0.2, 1.2);
  Object.assign(st.players[0], { fx: 1, fy: 0 }); Object.assign(st.players[1], { fx: -1, fy: 0 });
  if (brace) press(st, 1, 0, 0, INPUT.BRACE);
  press(st, 0, 1, 0, INPUT.BUMP);
  if (clash) press(st, 1, -1, 0, INPUT.BUMP);
  const events = [];
  run(st, 40, (s) => { events.push(...takeEvents(s)); });
  return { st, events: [...events, ...takeEvents(st)] };
}

test("Bump hits, Brace blocks, head-on dashes clash", () => {
  const hit = duel();
  const h = hit.events.find((e) => e.type === "hit");
  assert.ok(h && h.by === 0 && h.target === 1 && h.impulse === BUMP.knock);
  assert.ok(hit.st.players[1].x > 1.5, "target knocked away");

  const blocked = duel({ brace: true });
  const b = blocked.events.find((e) => e.type === "blocked");
  assert.ok(b, "brace blocks");
  assert.ok(Math.abs(b.impulse - BUMP.knock * BRACE.knockFactor) < 1e-12);
  assert.ok(!blocked.events.some((e) => e.type === "hit"));
  assert.ok(blocked.st.players[1].x < hit.st.players[1].x, "braced target moves less");

  const clash = duel({ clash: true });
  assert.ok(clash.events.some((e) => e.type === "clash"));
});

test("cooldowns: a second Bump or Brace is refused until ready", () => {
  const st = create({ participants: people(1), crystal: false });
  place(st, 0, 0, 1.2);
  press(st, 0, 0, 0, INPUT.BUMP); step(st); takeEvents(st);
  let bumps = 1;
  for (let i = 0; i < BUMP.cooldownTicks - 2; i++) { press(st, 0, 0, 0, i % 2 ? INPUT.BUMP : 0); step(st); bumps += takeEvents(st).filter((e) => e.type === "bump").length; }
  assert.equal(bumps, 1);
  run(st, 10, (s) => press(s, 0, 0, 0, s.tick % 2 ? INPUT.BUMP : 0));
  assert.ok(takeEvents(st).some((e) => e.type === "bump"));
});

test("falling: off the edge -> falling -> out; respawn when enabled", () => {
  for (const respawn of [false, true]) {
    const st = create({ participants: people(1), respawn });
    place(st, 0, 5.2, 0);
    run(st, 60, (s) => press(s, 0, 1, 0));
    const ev = takeEvents(st);
    assert.ok(ev.some((e) => e.type === "fall"));
    assert.ok(ev.some((e) => e.type === "out") || !st.players[0].alive);
    run(st, FALL.respawnTicks + 5);
    assert.equal(st.players[0].alive, respawn);
  }
});

test("eight bodies stacked on one point separate without NaN or tunnelling", () => {
  const st = create({ participants: people(8), crystal: false });
  for (let i = 0; i < 8; i++) place(st, i, 0, 1.0);
  run(st, 120);
  assert.ok(finite(st));
  const ps = st.players.filter((p) => p.alive && p.state !== "falling");
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) assert.ok(Math.hypot(ps[i].x - ps[j].x, ps[i].y - ps[j].y) > 2 * BODY.radius - 0.05);
});

test("no tunnelling at the worst-case speed (max knockback)", () => {
  assert.ok(MOVE.maxAbsSpeed * DT < BODY.radius, "max displacement per tick below the radius");
  const st = create({ participants: people(2), crystal: false });
  place(st, 0, -1.5, 1.2); place(st, 1, 0.2, 1.2);
  st.players[0].vx = MOVE.maxAbsSpeed;
  run(st, 4);
  assert.ok(st.players[0].x < st.players[1].x, "the fast body never passes through");
});

test("simultaneous elimination: a whole ring falls on the same tick", () => {
  const st = create({ participants: people(6), crystal: false });
  const outer = st.arena.tiles.filter((t) => t.ring === 3);
  for (let i = 0; i < 6; i++) place(st, i, outer[i * 3].x, outer[i * 3].y);
  collapseRing(st);
  const fallTicks = new Set();
  run(st, TILE.warningTicks + TILE.breakingTicks + 2, (s) => { for (const e of takeEvents(s)) if (e.type === "fall") fallTicks.add(s.tick); });
  for (const e of takeEvents(st)) if (e.type === "fall") fallTicks.add(st.tick);
  assert.equal(fallTicks.size, 1);
  run(st, FALL.ticks + 2);
  assert.equal(alivePlayers(st).length, 0);
});

function botMatch(seed, ids, ticks = 900) {
  const st = create({ seed, participants: people(8, ids), autoCollapseTicks: 240 });
  const bots = st.players.map((p) => createBot(p.slot, seed, "bump"));
  for (let t = 0; t < ticks; t++) { for (const b of bots) setInput(st, b.slot, botInput(b, st)); step(st); takeEvents(st); }
  return st;
}

test("determinism: same seed and inputs give the same hash; snapshot/restore continues identically", () => {
  const a = botMatch(42, FIVE), b = botMatch(42, FIVE);
  assert.equal(hashState(a), hashState(b));
  assert.notEqual(hashState(botMatch(43, FIVE)), hashState(a));
  // Restore mid-run and continue with the same bot inputs.
  const st = create({ seed: 7, participants: people(8), autoCollapseTicks: 240 });
  const bots = st.players.map((p) => createBot(p.slot, 7, "bump"));
  const tick = () => { for (const b of bots) setInput(st, b.slot, botInput(b, st)); step(st); takeEvents(st); };
  for (let i = 0; i < 300; i++) tick();
  const copy = restore(JSON.parse(JSON.stringify(snapshot(st))));
  const botsCopy = JSON.parse(JSON.stringify(bots));
  for (let i = 0; i < 300; i++) { tick(); for (const b of botsCopy) setInput(copy, b.slot, botInput(b, copy)); step(copy); takeEvents(copy); }
  assert.equal(hashState(copy), hashState(st));
});

test("character choice does not change the outcome (swapped characters, same seed)", () => {
  const strip = (st) => hashState({ ...st, players: st.players.map((p) => ({ ...p, characterId: "", name: "" })) });
  assert.equal(strip(botMatch(9, FIVE)), strip(botMatch(9, ["grape", "sunny", "splash", "mint", "berry"])));
});

test("the sim imports nothing from the DOM, the renderer or the network", () => {
  for (const f of ["constants", "input", "arena", "arenas", "physics", "sim", "snapshot", "bots"]) {
    const src = readFileSync(new URL(`../${f}.js`, import.meta.url), "utf8");
    assert.ok(!/document\.|window\.|requestAnimationFrame|performance\.now|Date\.now|Math\.random|fetch\(|WebSocket/.test(src), f);
    if (f !== "bots") assert.ok(!/Math\.(hypot|sin|cos|atan2|pow|exp)/.test(src), `${f} uses engine-dependent math`);
  }
});
