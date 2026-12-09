// Runly Bump simulation. Pure and deterministic: plain-data state, seeded RNG, fixed 60 Hz tick, no DOM, clock or I/O.
// The same code runs the offline lab now and the authoritative server in F05. Callers feed input frames per slot, call
// step() once per tick and drain events; nothing here trusts a position or result coming from a client.
import { BODY, BRACE, BUMP, DT, FALL, INPUT, MAX_PLAYERS, MOVE } from "./constants.js";
import { EMPTY_INPUT, normalizeInput } from "./input.js";
import { arenaById } from "./arenas.js";
import { buildTiles, collapseRing, crystalActive, isSupported, restoreArena, ringTiles, stepArena, suddenMultiplier, toggleTile } from "./arena.js";
import { capSpeed, collidable, resolveContacts, resolveObstacle, steer } from "./physics.js";

export { collapseRing, restoreArena, toggleTile, suddenMultiplier };
// 2: st.mode (match rules, F03) and config.frozen join the state.
export const STATE_VERSION = 2;

export function rand(st) {
  let x = st.rng >>> 0 || 1;
  x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
  st.rng = x;
  return x / 4294967296;
}

const spawnRing = (R) => (R >= 3 ? R - 1 : R);

function newPlayer(slot, info, tile) {
  return {
    slot, characterId: String(info?.characterId ?? "splash"), name: String(info?.name ?? `Jugador ${slot + 1}`),
    x: tile.x, y: tile.y, vx: 0, vy: 0, fx: 0, fy: 1, state: "idle", stateTicks: 0, stun: 0,
    bumpCooldown: 0, braceCooldown: 0, alive: true, falls: 0, spawn: 0, hit: [],
    input: { ...EMPTY_INPUT }, lastSeq: -1, prevButtons: 0,
  };
}

// participants: [{ characterId, name }] (1-8). Options are part of the state, so a snapshot carries them.
export function create({ seed = 1, arenaId = "crystal-islands", radius, participants = [{}], crystal = true, autoCollapseTicks = 0, respawn = false } = {}) {
  const def = arenaById(arenaId);
  if (!def) throw new Error(`unknown arena ${arenaId}`);
  const R = def.radiusOptions.includes(radius) ? radius : def.defaultRadius;
  const list = participants.slice(0, MAX_PLAYERS);
  if (!list.length) throw new Error("at least one participant");
  const st = {
    v: STATE_VERSION, arenaId, contractVersion: def.contractVersion, seed: seed >>> 0, rng: (seed >>> 0) || 1, tick: 0,
    config: { respawn: !!respawn, autoCollapseTicks: Math.max(0, autoCollapseTicks | 0) },
    arena: { radius: R, minRing: def.minRing, crystalRadius: def.crystal.radius, tiles: buildTiles(R), crystal: { enabled: !!crystal, state: crystal ? "active" : "off", t: 0 } },
    collapse: { next: autoCollapseTicks > 0 ? autoCollapseTicks | 0 : 0 },
    sudden: { active: false, since: 0 },
    players: [], events: [],
  };
  const ring = ringTiles(R, spawnRing(R));
  const offset = Math.floor(rand(st) * ring.length);
  list.forEach((info, slot) => {
    const spawn = (offset + Math.floor((slot * ring.length) / list.length)) % ring.length;
    const p = newPlayer(slot, info, st.arena.tiles[ring[spawn]]);
    p.spawn = spawn;
    faceCentre(p);
    st.players.push(p);
  });
  return st;
}

function faceCentre(p) {
  const d = Math.sqrt(p.x * p.x + p.y * p.y);
  if (d > 1e-9) { p.fx = -p.x / d; p.fy = -p.y / d; } else { p.fx = 0; p.fy = 1; }
}

// Accepts a frame for a slot; stale or duplicated sequence numbers are ignored. -> true when accepted.
export function setInput(st, slot, raw) {
  const p = st.players[slot];
  if (!p) return false;
  const inp = normalizeInput(raw);
  if (inp.seq <= p.lastSeq) return false;
  p.input = inp; p.lastSeq = inp.seq;
  return true;
}

export function takeEvents(st) { const e = st.events; st.events = []; return e; }

function enter(p, state) { p.state = state; p.stateTicks = 0; }

function respawnPlayer(st, p) {
  const ring = ringTiles(st.arena.radius, spawnRing(st.arena.radius));
  for (let k = 0; k < ring.length; k++) {
    const t = st.arena.tiles[ring[(p.spawn + k) % ring.length]];
    if (!isSupported(st.arena, t.x, t.y)) continue;
    if (st.players.some((o) => o !== p && collidable(o) && (o.x - t.x) * (o.x - t.x) + (o.y - t.y) * (o.y - t.y) < 1)) continue;
    p.x = t.x; p.y = t.y; p.vx = 0; p.vy = 0; p.alive = true; p.hit = [];
    faceCentre(p); enter(p, "respawn");
    st.events.push({ type: "respawn", slot: p.slot });
    return;
  }
  // No free supported spawn: the centre if it holds, otherwise wait.
  if (isSupported(st.arena, 0, 1.1)) { p.x = 0; p.y = 1.1; p.vx = 0; p.vy = 0; p.alive = true; p.hit = []; enter(p, "respawn"); st.events.push({ type: "respawn", slot: p.slot }); }
}

function control(st, p) {
  const inp = p.input;
  const pressed = inp.buttons & ~p.prevButtons;
  p.prevButtons = inp.buttons;
  if (p.bumpCooldown > 0) p.bumpCooldown--;
  if (p.braceCooldown > 0) p.braceCooldown--;
  p.stateTicks++;
  let ax = inp.mx / INPUT.axisMax, ay = inp.my / INPUT.axisMax;
  const al = Math.sqrt(ax * ax + ay * ay);
  if (al > 1) { ax /= al; ay /= al; }
  const steering = al > 1e-9;

  switch (p.state) {
    case "out":
      if (st.config.respawn && p.stateTicks >= FALL.respawnTicks) respawnPlayer(st, p);
      return;
    case "falling":
      p.vx *= MOVE.fallDamping; p.vy *= MOVE.fallDamping;
      if (p.stateTicks >= FALL.ticks) { enter(p, "out"); p.alive = false; p.vx = 0; p.vy = 0; st.events.push({ type: "out", slot: p.slot }); }
      return;
    case "respawn":
      if (p.stateTicks >= FALL.respawnStateTicks) enter(p, "idle");
      break;
    case "stunned":
      if (p.stateTicks >= p.stun) enter(p, "idle");
      break;
    case "charge":
      if (p.stateTicks >= BUMP.chargeTicks) { enter(p, "dash"); p.hit = []; p.vx = p.fx * BUMP.dashSpeed; p.vy = p.fy * BUMP.dashSpeed; }
      break;
    case "dash":
      if (p.stateTicks >= BUMP.dashTicks) enter(p, "idle");
      break;
    case "brace":
      if (p.stateTicks >= BRACE.ticks) enter(p, "idle");
      break;
    default:
      break;
  }

  if (p.state === "idle" || p.state === "move") {
    if (pressed & INPUT.BUMP && p.bumpCooldown === 0) {
      enter(p, "charge"); p.bumpCooldown = BUMP.cooldownTicks;
      st.events.push({ type: "bump", slot: p.slot });
    } else if (pressed & INPUT.BRACE && p.braceCooldown === 0) {
      enter(p, "brace"); p.braceCooldown = BRACE.cooldownTicks;
      st.events.push({ type: "brace", slot: p.slot });
    } else p.state = steering ? "move" : "idle";
  }

  // Facing follows the stick except while dashing (direction locked) or without control.
  const canAim = p.state === "idle" || p.state === "move" || p.state === "brace" || p.state === "charge";
  if (canAim && steering) { const l = Math.sqrt(ax * ax + ay * ay); p.fx = ax / l; p.fy = ay / l; }

  if (p.state === "dash") { p.vx = p.fx * BUMP.dashSpeed; p.vy = p.fy * BUMP.dashSpeed; return; }
  const free = p.state === "idle" || p.state === "move" || p.state === "brace";
  const k = free ? MOVE.maxSpeed * (p.state === "brace" ? MOVE.braceFactor : 1) : 0;
  steer(p, free ? ax * k : 0, free ? ay * k : 0);
}

export function step(st) {
  st.tick++;
  const mul = suddenMultiplier(st);
  for (const p of st.players) control(st, p);
  for (const p of st.players) {
    if (p.state === "out") continue;
    capSpeed(p);
    p.x += p.vx * DT; p.y += p.vy * DT;
  }
  if (crystalActive(st.arena)) for (const p of st.players) if (collidable(p)) resolveObstacle(p, 0, 0, st.arena.crystalRadius);
  resolveContacts(st, mul);
  // Frozen (between rounds of a mode): bodies settle and falls finish, but terrain and new falls stop.
  if (st.config.frozen) return;
  if (st.config.autoCollapseTicks > 0 && st.collapse.next > 0 && st.tick >= st.collapse.next) {
    if (collapseRing(st)) st.collapse.next = st.tick + st.config.autoCollapseTicks;
  }
  stepArena(st);
  for (const p of st.players) {
    if (!collidable(p) || p.state === "respawn") continue;
    if (!isSupported(st.arena, p.x, p.y)) {
      enter(p, "falling"); p.falls++;
      st.events.push({ type: "fall", slot: p.slot });
    }
  }
}

export const alivePlayers = (st) => st.players.filter((p) => p.alive && p.state !== "falling");

// FNV-1a over the canonical JSON of the state without events: equal hashes = equal simulations.
export function hashState(st) {
  const { events, ...rest } = st;
  const s = JSON.stringify(rest);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

export const BODY_RADIUS = BODY.radius;
