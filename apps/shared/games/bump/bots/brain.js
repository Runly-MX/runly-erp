// Bot brain for Runly Bump modes (F03). Fair by construction (decision M5):
// - output is the same input frame a person sends ({ seq, mx, my, buttons }), fed through setInput like any other slot;
// - perception is the public state only (positions, velocities, facings, states, tile states), read through a ring
//   buffer so a bot sees opponents and terrain `reactionTicks` old: it can never react faster than its level, and it never
//   sees an input before the sim has applied it;
// - its own body is read live (you know where you are), which is also all a person sees of themselves;
// - random choices use the bot's own xorshift, never st.rng, so bots cannot change the simulation's random sequence;
// - it does not know which slot is a person: targets come only from positions and states.
// Pure and deterministic (no clock, DOM or unseeded randomness, no trigonometry): the F04 server can run the same bots.
import { BUMP, INPUT } from "../constants.js";
import { inputFromAxes } from "../input.js";
import { outerRing, tilesAt } from "../arena.js";
import { BOT_LEVELS, MAX_REACTION_TICKS } from "./levels.js";

const BUFFER = MAX_REACTION_TICKS + 2;
const CONTROLLABLE = new Set(["idle", "move", "brace"]);
const gone = (s) => s === "falling" || s === "out";
const TILE_CODE = { stable: "s", warning: "w", breaking: "b", gone: "g" };

function rnd(b) {
  let x = b.rng; x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; b.rng = x;
  return x / 4294967296;
}

export function createBrain(slot, seed, level = "normal") {
  const L = BOT_LEVELS[level] ? level : "normal";
  const b = { slot, level: L, rng: ((seed >>> 0) ^ Math.imul(slot + 7, 0x9e3779b1)) >>> 0 || 1, seq: 0, held: 0, target: -1, rethink: 0, goal: null, noise: [0, 0], noiseUntil: 0, braced: {}, temper: 1 };
  b.temper = 0.8 + rnd(b) * 0.4; // per-bot aggression, so two bots of one level do not play alike
  return b;
}

// Shared perception for every bot of one match: one frame of public state per tick.
export function createPerception() {
  return { frames: [], round: -1 };
}

export function observe(per, st) {
  const round = st.mode?.round ?? 0;
  if (round !== per.round) { per.frames.length = 0; per.round = round; }
  const frame = {
    tick: st.tick,
    players: st.players.map((p) => ({ x: p.x, y: p.y, vx: p.vx, vy: p.vy, fx: p.fx, fy: p.fy, state: p.state, stateTicks: p.stateTicks })),
    tiles: st.arena.tiles.map((t) => TILE_CODE[t.state]).join(""),
    outer: outerRing(st.arena),
  };
  per.frames.push(frame);
  if (per.frames.length > BUFFER) per.frames.shift();
}

// The frame `delay` ticks old (the oldest one at the start of a round).
const seen = (per, delay) => per.frames[Math.max(0, per.frames.length - 1 - delay)];

// 2 stable, 1 warning, 0 no support (breaking tiles are already lost), as the bot saw it.
function ground(st, view, x, y) {
  let g = 0;
  for (const i of tilesAt(st.arena, x, y)) { const c = view.tiles[i]; g = Math.max(g, c === "s" ? 2 : c === "w" ? 1 : 0); }
  return g;
}

// Nearest tile centre the bot considers safe, preferring inner rings.
function refuge(st, view, x, y, L) {
  let best = null, bd = Infinity;
  st.arena.tiles.forEach((t, i) => {
    const c = view.tiles[i];
    if (c !== "s" && !(c === "w" && !L.avoidWarning)) return;
    const d = (t.x - x) ** 2 + (t.y - y) ** 2 + t.ring * t.ring * (0.4 + L.centreBias);
    if (d < bd) { bd = d; best = t; }
  });
  return best ?? { x: 0, y: 0 };
}

function wanderGoal(b, st, view, L) {
  const ring = Math.max(1, view.outer - 1);
  const pool = st.arena.tiles.filter((t, i) => view.tiles[i] === "s" && t.ring <= ring);
  const t = pool.length ? pool[Math.floor(rnd(b) * pool.length)] : { x: 0, y: 0 };
  const k = 1 - L.centreBias * 0.5;
  return { x: t.x * k + (rnd(b) - 0.5) * 0.5, y: t.y * k + (rnd(b) - 0.5) * 0.5 };
}

function pickTarget(b, me, view, L) {
  if (rnd(b) > L.engage * b.temper) return -1;
  const rim = Math.max(1, view.outer) * 1.5;
  let best = -1, score = Infinity;
  view.players.forEach((o, slot) => {
    if (slot === b.slot || gone(o.state)) return;
    const d = Math.sqrt((o.x - me.x) ** 2 + (o.y - me.y) ** 2);
    if (b.level === "easy" && d > 3.5) return;
    const edge = Math.sqrt(o.x * o.x + o.y * o.y) / rim;
    const s = d - L.edgeHunter * edge + rnd(b) * 0.8; // jitter spreads bots over targets
    if (s < score) { score = s; best = slot; }
  });
  return best;
}

// -> input frame for this tick. Call observe(per, st) once per tick before asking every bot.
export function think(b, per, st) {
  const L = BOT_LEVELS[b.level];
  const me = st.players[b.slot];
  b.seq += 1;
  const phase = st.mode?.phase ?? "playing";
  const round = st.mode?.round ?? 0;
  if (b.round !== round) { b.round = round; b.target = -1; b.rethink = 0; b.goal = null; b.noiseUntil = 0; b.braced = {}; }
  if (!me || gone(me.state) || phase !== "playing" || !per.frames.length) { b.held = 0; return inputFromAxes(0, 0, 0, b.seq); }
  const view = seen(per, L.reactionTicks);
  let buttons = 0;

  // 1. Danger: leave a collapsing tile (all levels) or a line that runs off the island (normal, hard).
  const here = ground(st, view, me.x, me.y);
  const aheadX = me.x + me.vx * L.lookahead, aheadY = me.y + me.vy * L.lookahead;
  const danger = here < (L.avoidWarning ? 2 : 1) || (L.lookahead > 0 && ground(st, view, aheadX, aheadY) < (L.avoidWarning ? 2 : 1));
  // Hard keeps off the outer ring when it can.
  const rim = Math.sqrt(me.x * me.x + me.y * me.y) > (view.outer - 0.35) * 1.5 && view.outer > 1 && L.centreBias >= 0.5;

  if (danger || rim) {
    b.goal = refuge(st, view, me.x, me.y, L);
    b.target = -1;
    b.rethink = st.tick + 12;
  } else if (st.tick >= b.rethink || (b.target >= 0 && gone(view.players[b.target]?.state ?? "out"))) {
    b.target = pickTarget(b, me, view, L);
    b.goal = b.target < 0 ? wanderGoal(b, st, view, L) : null;
    b.rethink = st.tick + L.thinkTicks + Math.floor(rnd(b) * L.thinkTicks);
  }

  // 2. Approach the target (hard comes from the centre side so its Bump pushes outward).
  let gx = b.goal?.x ?? me.x, gy = b.goal?.y ?? me.y;
  const t = b.target >= 0 && !danger && !rim ? view.players[b.target] : null;
  let dist = Infinity, ux = 0, uy = 0;
  if (t) {
    const lead = L.edgeHunter > 0 ? 0.2 : 0.1;
    gx = t.x + t.vx * lead; gy = t.y + t.vy * lead;
    dist = Math.sqrt((gx - me.x) ** 2 + (gy - me.y) ** 2);
    if (L.edgeHunter > 0 && dist > 2.4) {
      const r = Math.sqrt(gx * gx + gy * gy);
      if (r > 1e-6) { gx -= (gx / r) * 0.9; gy -= (gy / r) * 0.9; }
    }
    if (L.avoidWarning && ground(st, view, gx, gy) < 2) { gx *= 0.75; gy *= 0.75; }
  }
  let dx = gx - me.x, dy = gy - me.y;
  const dl = Math.sqrt(dx * dx + dy * dy);
  let mx = 0, my = 0;
  if (dl > 0.12) {
    dx /= dl; dy /= dl;
    if (st.tick >= b.noiseUntil) { b.noise = [(rnd(b) - 0.5) * 2 * L.aimNoise, 0]; b.noiseUntil = st.tick + 15; }
    // Sideways error without trigonometry: add a perpendicular component, then renormalise.
    let ex = dx - dy * b.noise[0], ey = dy + dx * b.noise[0];
    const el = Math.sqrt(ex * ex + ey * ey); ex /= el; ey /= el;
    const s = dl > 1 || t ? 1 : 0.6;
    mx = ex * s; my = ey * s;
    if (t) { ux = dx; uy = dy; }
  }

  // 3. Bump when close, facing the target and (normal, hard) the dash lands on the island.
  if (t && CONTROLLABLE.has(me.state) && me.state !== "brace" && me.bumpCooldown === 0 && dist < L.bumpRange) {
    const facing = me.fx * ux + me.fy * uy;
    const reach = (BUMP.dashSpeed * BUMP.dashTicks) / 60 + 0.4;
    const safe = !L.checkLanding || ground(st, view, me.x + me.fx * reach, me.y + me.fy * reach) >= (L.avoidWarning ? 2 : 1);
    if (facing > L.aimDot && safe && rnd(b) < L.bumpRate * b.temper) buttons |= INPUT.BUMP;
  }

  // 4. Brace against a Bump coming at it, decided once per incoming dash.
  if (L.braceChance > 0 && me.braceCooldown === 0 && CONTROLLABLE.has(me.state) && !(buttons & INPUT.BUMP)) {
    view.players.forEach((o, slot) => {
      if (slot === b.slot || (o.state !== "charge" && o.state !== "dash")) return;
      const ox = me.x - o.x, oy = me.y - o.y, d = Math.sqrt(ox * ox + oy * oy);
      if (d > 2.6 || d < 1e-6 || (o.fx * ox + o.fy * oy) / d < 0.75) return;
      const id = view.tick - o.stateTicks - (o.state === "dash" ? BUMP.chargeTicks : 0);
      if (b.braced[slot] === id) return;
      b.braced[slot] = id;
      if (rnd(b) < L.braceChance) buttons |= INPUT.BRACE;
    });
  }

  // Buttons are edge-triggered in the sim: release between presses.
  if (b.held & buttons) buttons = 0;
  b.held = buttons;
  return inputFromAxes(mx, my, buttons, b.seq);
}

// Convenience for clients and tests: every bot slot of a match, one perception, one call per tick.
export function createBotSquad(seed, bots) {
  const per = createPerception();
  const brains = bots.map(({ slot, level }) => createBrain(slot, seed, level));
  return {
    brains,
    // Sets each bot's frame through the same door a person uses.
    drive(st, setInput) { observe(per, st); for (const b of brains) setInput(st, b.slot, think(b, per, st)); },
  };
}
