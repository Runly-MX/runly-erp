// MirAI Orbit rules. Pure and deterministic: plain-data state, seeded RNG, fixed step. No DOM, no time source, no I/O.
// The view feeds steps and the one input (launch); it reads state and drains `events`.
//
// Geometry: MirAI circles the current planet at radius r + ORBIT_GAP. The perfect exit is the orbit point whose tangent
// passes through the target's center. Inside the exit window a bounded correction steers toward the target; near the
// target a gentle gravity capture bends the flight in. Every hop is validated by simulating perfect launches before it is
// accepted, so a skilled player always has a route (hazards and timing only punish imprecision).
export const W = 420;
export const H = 740;
export const DT = 1 / 120;
export const TAU = Math.PI * 2;
export const ORBIT_GAP = 26;
export const PLAYER_R = 14;
export const SPEED = 435;
export const REGIONS = ["cradle", "crystal", "solar"];
export const REGION_EVERY = 6;
export const KINDS = { cradle: ["garden", "ocean", "ice", "moon"], crystal: ["crystal", "gas", "ringed", "moon"], solar: ["volcanic", "station", "ringed", "gas"] };
export const SCORE = Object.freeze({ planet: 100, perfect: 75, comboStep: 15, comboCap: 5, star: 10, crystal: 50, region: 500 });
export const ENERGY = Object.freeze({ start: 100, drain: 1.25, drainMax: 0.6, launch: 6, capture: 14, perfect: 4, crystal: 6, low: 25 });
export const HAZARD_FROM = Object.freeze({ asteroid: 4, comet: 10, blackHole: 16 });
export const POWER_FROM = 3;
export const POWERS = ["shield", "magnet", "warp"];
export const HITBOX = Object.freeze({ asteroid: 20, comet: 17, blackHole: 24 });
export const WELL_R = 125;
export const PICKUP = Object.freeze({ star: 40, crystal: 26, power: 30, magnet: 34 });
export const WARP = Object.freeze({ seconds: 6, scale: 0.6 });
export const MAGNET_FLIGHTS = 3;
export const PRACTICE = 3;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
export const orbitRadius = (p) => p.r + ORBIT_GAP;

function rand(s) {
  let x = s.rng >>> 0 || 1;
  x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
  s.rng = x;
  return x / 4294967296;
}

export function difficulty(s) { return clamp(s.visited / 40, 0, 1); }
export function params(s) {
  const d = difficulty(s);
  return {
    omega: 1.65 + 0.8 * d, window: 0.34 - 0.12 * d, perfect: 0.11 - 0.03 * d, assist: 0.3 - 0.2 * d, capture: 2.2 - 0.5 * d, captureRate: 2.4 - 0.9 * d,
    drain: ENERGY.drain + ENERGY.drainMax * d, gapMin: 195 + 20 * d, gapMax: 250 + 40 * d,
  };
}

export function create(seed = 1, { practice = 0 } = {}) {
  const s = {
    seed: seed >>> 0, rng: (seed >>> 0) || 1, mode: "orbit", over: null, time: 0, score: 0, energy: ENERGY.start, combo: 0, visited: 0,
    region: 0, practice, angle: Math.PI, nextId: 1, planet: null, target: null, hop: null, x: 0, y: 0, vx: 0, vy: 0, flightTime: 0,
    flightLimit: 0, launchFrom: null, perfect: false, shield: false, magnet: 0, warp: 0, sim: false, lowWarned: false,
    stats: { perfects: 0, stars: 0, crystals: 0, maxCombo: 0, powers: 0 }, events: [],
  };
  s.planet = { id: 0, x: W / 2, y: 0, r: 57, kind: "garden", dir: 1 };
  locate(s);
  newTarget(s);
  return s;
}

function locate(s) { const r = orbitRadius(s.planet); s.x = s.planet.x + Math.cos(s.angle) * r; s.y = s.planet.y + Math.sin(s.angle) * r; }
function emit(s, type, extra) { if (!s.sim) s.events.push({ type, t: s.time, ...extra }); }

// Angle on the current orbit whose tangent (in the orbit's direction) passes through the target center.
export function perfectAngle(planet, target) {
  const dx = target.x - planet.x, dy = target.y - planet.y;
  const phi = Math.acos(clamp(orbitRadius(planet) / Math.hypot(dx, dy), -1, 1));
  return Math.atan2(dy, dx) - planet.dir * phi;
}

export function aim(s) {
  const p = params(s);
  const angle = perfectAngle(s.planet, s.target);
  const error = wrap(s.angle - angle);
  return { angle, error, ready: Math.abs(error) < p.window, perfect: Math.abs(error) < p.perfect };
}

// The flight direction a launch from here would take (tangent + bounded assist when inside the window).
export function launchDirection(s) {
  const p = params(s);
  const a = aim(s);
  const tangent = s.angle + s.planet.dir * Math.PI / 2;
  if (!a.ready) return { dir: tangent, ...a };
  const want = Math.atan2(s.target.y - s.y, s.target.x - s.x);
  return { dir: tangent + clamp(wrap(want - tangent), -p.assist, p.assist), ...a };
}

export function launch(s) {
  if (s.mode !== "orbit" || s.over) return false;
  const l = launchDirection(s);
  s.mode = "flight";
  s.perfect = l.perfect;
  s.flightTime = 0;
  s.vx = Math.cos(l.dir) * SPEED; s.vy = Math.sin(l.dir) * SPEED;
  s.flightLimit = Math.hypot(s.target.x - s.x, s.target.y - s.y) / SPEED * 1.7 + 0.35;
  s.launchFrom = { angle: s.angle, energy: s.energy };
  s.energy = Math.max(0, s.energy - ENERGY.launch);
  emit(s, "launch", { perfect: l.perfect, ready: l.ready });
  return true;
}

// Comet x at world time t (it crosses, then waits off screen until its next pass).
export function cometX(c, t) { return -60 + (((t + c.phase) % c.period) + c.period) % c.period * c.speed; }

function makePlanet(s, from) {
  const p = params(s);
  const region = REGIONS[Math.floor((s.visited + 1) / REGION_EVERY) % REGIONS.length];
  const kinds = KINDS[region];
  const r = 40 + rand(s) * 17;
  const x = 85 + rand(s) * 250;
  const y = from.y - (p.gapMin + rand(s) * (p.gapMax - p.gapMin));
  const dir = s.visited >= 8 && rand(s) < 0.35 ? -from.dir : from.dir;
  return { id: s.nextId++, x, y, r, kind: kinds[Math.floor(rand(s) * kinds.length)], dir };
}

// Ideal path of the coming hop: from the perfect exit point to the target center.
function idealPath(s) {
  const a = perfectAngle(s.planet, s.target);
  const r = orbitRadius(s.planet);
  const from = { x: s.planet.x + Math.cos(a) * r, y: s.planet.y + Math.sin(a) * r };
  const to = { x: s.target.x, y: s.target.y };
  const len = Math.hypot(to.x - from.x, to.y - from.y);
  return { from, to, len, ux: (to.x - from.x) / len, uy: (to.y - from.y) / len };
}
const along = (path, f, side = 0) => ({ x: path.from.x + path.ux * path.len * f - path.uy * side, y: path.from.y + path.uy * path.len * f + path.ux * side });

function newTarget(s) {
  s.target = makePlanet(s, s.planet);
  const path = idealPath(s);
  const items = [{ type: "star", ...along(path, 0.5), taken: false }, { type: "crystal", ...along(path, 0.69, 22), taken: false }];
  const hop = { items, hazards: [] };
  s.hop = hop;
  const live = s.practice <= 0 && !s.sim;
  if (live && s.visited >= POWER_FROM && rand(s) < 0.28) {
    const options = POWERS.filter((p) => !(p === "shield" && s.shield) && !(p === "magnet" && s.magnet > 0) && !(p === "warp" && s.warp > 0));
    if (options.length) items.push({ type: options[Math.floor(rand(s) * options.length)], power: true, ...along(path, 0.3), taken: false });
  }
  if (!live) return;
  const candidates = [];
  if (s.visited >= HAZARD_FROM.asteroid && rand(s) < 0.55) candidates.push("asteroid");
  if (s.visited >= HAZARD_FROM.comet && rand(s) < 0.4) candidates.push("comet");
  if (s.visited >= HAZARD_FROM.blackHole && rand(s) < 0.3) candidates.push("blackHole");
  for (const kind of candidates) {
    for (let tryN = 0; tryN < 3; tryN++) {
      const h = makeHazard(s, kind, path, tryN);
      hop.hazards.push(h);
      if (hopViable(s)) break;
      hop.hazards.pop();
    }
  }
}

function makeHazard(s, kind, path, tryN) {
  const side = rand(s) < 0.5 ? -1 : 1;
  // Close to the ideal line on purpose: the perfect route clears it (checked by hopViable), sloppy exits may not.
  if (kind === "asteroid") return { kind, ...along(path, 0.3 + rand(s) * 0.4, side * (HITBOX.asteroid + PLAYER_R + 3 + rand(s) * 14 + tryN * 14)), r: HITBOX.asteroid, broken: false };
  if (kind === "blackHole") return { kind, ...along(path, 0.4 + rand(s) * 0.25, side * (WELL_R * 0.5 + rand(s) * 25 + tryN * 25)), r: HITBOX.blackHole, broken: false };
  const p = along(path, 0.4 + rand(s) * 0.25);
  const speed = 170 + rand(s) * 70;
  return { kind: "comet", y: p.y, speed, period: (W + 120) / speed + 0.8 + rand(s) * 0.6, phase: rand(s) * 4, r: HITBOX.comet, broken: false };
}

// Clone for look-ahead simulations: no events, no hazard generation (no recursion), same RNG state.
function simClone(s) { const c = structuredClone({ ...s, events: [] }); c.sim = true; return c; }

// -> "capture" | "miss" | "hit" for a launch right now (does not touch `s`).
export function simulateLaunch(s) {
  const c = simClone(s);
  if (!launch(c)) return "miss";
  const id = c.target.id;
  for (let i = 0; i < 1200; i++) {
    step(c, DT);
    if (c.over) return c.over === "lost" || c.over === "energy" ? "miss" : "hit";
    if (c.mode === "orbit") return c.planet.id === id ? "capture" : "miss";
  }
  return "miss";
}

// A hop is viable when, among the next four perfect exits, at least two (and one of the first two) capture.
export function hopViable(s) {
  const c = simClone(s);
  c.practice = 1; // the look-ahead never loses on energy while it waits
  const results = [];
  let wasIn = false;
  for (let i = 0; i < 120 * 16 && results.length < 4; i++) {
    const a = aim(c);
    const inside = Math.abs(a.error) < params(c).perfect * 0.4;
    if (inside && !wasIn) results.push(simulateLaunch(c) === "capture");
    wasIn = inside;
    step(c, DT);
  }
  return results.filter(Boolean).length >= 2 && (results[0] || results[1]);
}

function lose(s, cause) {
  if (s.practice > 0 && cause !== "energy") {
    // Practice: back to the planet, as it was before the launch.
    s.mode = "orbit"; s.angle = s.launchFrom?.angle ?? s.angle; s.energy = s.launchFrom?.energy ?? s.energy; locate(s);
    emit(s, "retry", { cause }); // items taken stay taken: a practice miss never farms points
    return;
  }
  s.mode = "defeat"; s.over = cause;
  emit(s, "defeat", { cause });
}

function capture(s) {
  const t = s.target;
  s.planet = t;
  s.angle = Math.atan2(s.y - t.y, s.x - t.x);
  s.visited += 1;
  s.combo = s.perfect ? s.combo + 1 : 0;
  let gain = SCORE.planet;
  if (s.perfect) { gain += SCORE.perfect + Math.min(SCORE.comboCap, s.combo - 1) * SCORE.comboStep; s.stats.perfects += 1; }
  s.stats.maxCombo = Math.max(s.stats.maxCombo, s.combo);
  s.energy = clamp(s.energy + ENERGY.capture + (s.perfect ? ENERGY.perfect : 0), 0, 100);
  if (s.energy >= ENERGY.low) s.lowWarned = false;
  const practiceDone = s.practice === 1;
  if (s.practice > 0) s.practice -= 1;
  const region = Math.floor(s.visited / REGION_EVERY) % REGIONS.length;
  const regionChanged = region !== s.region;
  if (regionChanged) { s.region = region; gain += SCORE.region; }
  s.score += gain;
  if (s.magnet > 0) s.magnet -= 1;
  s.mode = "orbit";
  locate(s);
  emit(s, s.perfect ? "perfect" : "capture", { gain, combo: s.combo, x: s.x, y: s.y });
  if (regionChanged) emit(s, "region", { region: REGIONS[region] });
  if (practiceDone) emit(s, "practiceDone");
  newTarget(s);
}

function steer(s, toX, toY, rate) {
  const cur = Math.atan2(s.vy, s.vx);
  const turn = clamp(wrap(Math.atan2(toY - s.y, toX - s.x) - cur), -rate, rate);
  const a = cur + turn;
  const v = Math.hypot(s.vx, s.vy);
  s.vx = Math.cos(a) * v; s.vy = Math.sin(a) * v;
}

export function step(s, realDt = DT) {
  if (s.mode === "defeat") return;
  if (s.warp > 0) s.warp = Math.max(0, s.warp - realDt);
  const dt = realDt * (s.warp > 0 ? WARP.scale : 1);
  const p = params(s);
  s.time += dt;
  if (s.mode === "orbit") {
    s.angle += s.planet.dir * p.omega * dt;
    locate(s);
    if (s.practice <= 0) s.energy = clamp(s.energy - p.drain * dt, 0, 100);
    if (!s.lowWarned && s.energy < ENERGY.low) { s.lowWarned = true; emit(s, "lowEnergy"); }
    if (s.energy === 0) lose(s, "energy");
    return;
  }
  s.flightTime += dt;
  const t = s.target;
  const capR = orbitRadius(t) + (s.magnet > 0 ? 18 : 0);
  const dist = Math.hypot(s.x - t.x, s.y - t.y);
  // Gravity capture: near the target the flight bends toward it at a bounded turn rate (both shrink with difficulty).
  const influence = capR * p.capture;
  if (dist < influence) steer(s, t.x, t.y, p.captureRate * (1 - dist / influence) * dt);
  for (const h of s.hop.hazards) {
    if (h.kind !== "blackHole" || h.broken) continue;
    const d = Math.hypot(s.x - h.x, s.y - h.y);
    if (d < WELL_R) steer(s, h.x, h.y, 2.6 * (1 - d / WELL_R) * dt);
  }
  s.x += s.vx * dt; s.y += s.vy * dt;
  const pick = s.magnet > 0 ? PICKUP.magnet : 0;
  for (const it of s.hop.items) {
    if (it.taken) continue;
    const reach = (it.power ? PICKUP.power : PICKUP[it.type]) + pick;
    if (Math.hypot(s.x - it.x, s.y - it.y) > reach) continue;
    it.taken = true;
    if (it.type === "star") { s.score += SCORE.star; s.stats.stars += 1; }
    else if (it.type === "crystal") { s.score += SCORE.crystal; s.energy = clamp(s.energy + ENERGY.crystal, 0, 100); s.stats.crystals += 1; }
    else {
      s.stats.powers += 1;
      if (it.type === "shield") s.shield = true;
      if (it.type === "magnet") s.magnet = MAGNET_FLIGHTS + 1; // this flight counts
      if (it.type === "warp") s.warp = WARP.seconds;
    }
    emit(s, it.type, { x: it.x, y: it.y });
  }
  for (const h of s.hop.hazards) {
    if (h.broken) continue;
    const hx = h.kind === "comet" ? cometX(h, s.time) : h.x;
    if (Math.hypot(s.x - hx, s.y - h.y) > h.r + PLAYER_R) continue;
    if (s.shield) { s.shield = false; h.broken = true; emit(s, "shieldHit", { kind: h.kind, x: hx, y: h.y }); continue; }
    emit(s, "impact", { kind: h.kind, x: s.x, y: s.y });
    lose(s, h.kind);
    return;
  }
  if (Math.hypot(s.x - t.x, s.y - t.y) <= capR) { capture(s); return; }
  if (s.flightTime > s.flightLimit || s.x < -60 || s.x > W + 60 || s.y > s.planet.y + 220) lose(s, "lost");
}

// Drains the events produced since the last call.
export function takeEvents(s) { const e = s.events; s.events = []; return e; }
