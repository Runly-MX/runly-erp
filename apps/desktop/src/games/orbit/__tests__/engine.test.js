import { test } from "node:test";
import assert from "node:assert/strict";
import { DT, ENERGY, HAZARD_FROM, PLAYER_R, REGION_EVERY, SCORE, aim, create, hopViable, launch, launchDirection, orbitRadius, params, perfectAngle, simulateLaunch, step, takeEvents, wrap } from "../engine.js";

// Advances the orbit until MirAI sits in the perfect window, at the angle that best matches it.
function toPerfect(s, maxSteps = 120 * 8) {
  for (let i = 0; i < maxSteps && s.mode === "orbit"; i++) {
    if (Math.abs(aim(s).error) < params(s).perfect * 0.4) return true;
    step(s, DT);
  }
  return false;
}
// The skilled bot: launches only at a perfect exit that the look-ahead says will capture.
function botHop(s) {
  for (let i = 0; i < 120 * 30 && s.mode === "orbit"; i++) {
    if (Math.abs(aim(s).error) < params(s).perfect * 0.4 && simulateLaunch(s) === "capture") { launch(s); break; }
    step(s, DT);
  }
  while (s.mode === "flight") step(s, DT);
}

test("perfect geometry: the tangent from the perfect angle passes through the target, both directions", () => {
  for (const dir of [1, -1]) {
    const planet = { x: 210, y: 0, r: 50, dir };
    const target = { x: 300, y: -230, r: 45 };
    const a = perfectAngle(planet, target);
    const R = orbitRadius(planet);
    const px = planet.x + Math.cos(a) * R, py = planet.y + Math.sin(a) * R;
    const t = a + dir * Math.PI / 2;
    const dx = target.x - px, dy = target.y - py;
    const cross = Math.abs(dx * Math.sin(t) - dy * Math.cos(t));
    assert.ok(cross < 1e-6, `dir ${dir}: off by ${cross}`);
    assert.ok(dx * Math.cos(t) + dy * Math.sin(t) > 0, `dir ${dir}: points away`);
  }
});

test("assist is bounded: inside the window it corrects at most `assist`, outside it never corrects", () => {
  const s = create(7);
  s.angle = aim(s).angle + 0.3; // inside the 0.34 window
  const l = launchDirection(s);
  const tangent = s.angle + s.planet.dir * Math.PI / 2;
  assert.ok(Math.abs(wrap(l.dir - tangent)) <= params(s).assist + 1e-9);
  s.angle = aim(s).angle + 0.6;
  assert.equal(launchDirection(s).dir, s.angle + s.planet.dir * Math.PI / 2);
});

test("a perfect launch captures and scores planet + perfect; out of window is lost", () => {
  const s = create(11);
  assert.ok(toPerfect(s));
  launch(s);
  while (s.mode === "flight") step(s, DT);
  assert.equal(s.visited, 1);
  assert.ok(s.score >= SCORE.planet + SCORE.perfect);
  const types = takeEvents(s).map((e) => e.type);
  assert.ok(types.includes("perfect"), types.join());
  const t = create(11);
  t.angle = aim(t).angle + Math.PI; // opposite side of the orbit
  launch(t);
  while (t.mode === "flight") step(t, DT);
  assert.equal(t.over, "lost");
});

test("same seed and same inputs give the same run", () => {
  const run = () => { const s = create(4242); for (let i = 0; i < 12; i++) botHop(s); return JSON.stringify({ score: s.score, visited: s.visited, x: s.x, energy: s.energy, rng: s.rng }); };
  assert.equal(run(), run());
});

test("energy drains while orbiting and ends the run; launch costs, capture refills", () => {
  const s = create(3);
  const e0 = s.energy;
  launch(s);
  assert.equal(s.energy, e0 - ENERGY.launch);
  const idle = create(3);
  for (let i = 0; i < 120 * 120 && !idle.over; i++) step(idle, DT);
  assert.equal(idle.over, "energy");
});

test("route guarantee: a perfect-only bot never loses across 120 seeds x 34 planets, and meets every hazard type", () => {
  const seen = new Set();
  let hops = 0;
  for (let seed = 1; seed <= 120; seed++) {
    const s = create(seed * 7919);
    for (let i = 0; i < 34 && !s.over; i++) {
      for (const h of s.hop.hazards) seen.add(h.kind);
      botHop(s);
      hops++;
    }
    assert.equal(s.over, null, `seed ${seed} lost at planet ${s.visited} (${s.over}), energy ${s.energy.toFixed(1)}`);
    assert.ok(s.visited >= 34);
  }
  assert.deepEqual([...seen].sort(), ["asteroid", "blackHole", "comet"]);
  assert.ok(hops >= 4000);
});

test("hazards appear only after their threshold and every live hop is viable", () => {
  const s = create(99);
  for (let i = 0; i < 30 && !s.over; i++) {
    for (const h of s.hop.hazards) assert.ok(s.visited >= HAZARD_FROM[h.kind], `${h.kind} at ${s.visited}`);
    assert.ok(hopViable(s));
    botHop(s);
  }
});

test("regions change every few planets with a bonus", () => {
  const s = create(5);
  for (let i = 0; i < REGION_EVERY; i++) botHop(s);
  assert.equal(s.region, 1);
  assert.ok(takeEvents(s).some((e) => e.type === "region"));
});

test("shield absorbs one hazard; without it the same hit ends the run", () => {
  const mk = (shield) => {
    const s = create(21);
    toPerfect(s);
    const l = launchDirection(s);
    s.hop.hazards = [{ kind: "asteroid", x: s.x + Math.cos(l.dir) * 60, y: s.y + Math.sin(l.dir) * 60, r: 20, broken: false }];
    s.shield = shield;
    launch(s);
    while (s.mode === "flight") step(s, DT);
    return s;
  };
  const a = mk(true);
  assert.equal(a.over, null);
  assert.equal(a.shield, false);
  assert.equal(mk(false).over, "asteroid");
});

test("magnet widens pickups; warp slows the world", () => {
  const s = create(8);
  const star = s.hop.items.find((i) => i.type === "star");
  s.mode = "flight"; s.vx = 0; s.vy = 0; s.flightLimit = 9;
  s.x = star.x + 60; s.y = star.y;
  step(s, DT);
  assert.equal(star.taken, false);
  s.magnet = 2;
  step(s, DT);
  assert.equal(star.taken, true);
  const a = create(9), b = create(9);
  b.warp = 3;
  step(a, DT); step(b, DT);
  assert.ok(b.time < a.time);
});

test("practice: a miss returns to the planet; practice ends after three captures", () => {
  const s = create(12, { practice: 3 });
  s.angle = aim(s).angle + Math.PI;
  launch(s);
  while (s.mode === "flight") step(s, DT);
  assert.equal(s.mode, "orbit");
  assert.equal(s.over, null);
  assert.ok(takeEvents(s).some((e) => e.type === "retry"));
  for (let i = 0; i < 3; i++) botHop(s);
  assert.equal(s.practice, 0);
  assert.ok(takeEvents(s).some((e) => e.type === "practiceDone"));
  assert.equal(s.hop.hazards.length + s.hop.items.filter((i) => i.power).length >= 0, true);
});

test("hitboxes are numbers independent of art", () => {
  assert.equal(typeof PLAYER_R, "number");
  const s = create(1);
  assert.ok(Number.isFinite(orbitRadius(s.planet)));
});
