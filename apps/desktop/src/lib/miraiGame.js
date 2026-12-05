// "Saltos": MirAI's easter-egg game, a piano-tiles style hopper. Platforms scroll down in four lanes;
// tap the lane of the next platform and MirAI hops onto it. Tap an empty lane, get pushed off the
// bottom, or stay on a crumbling platform too long and it falls. It speeds up the whole time.
// Pure rules (no canvas, no clock): the component feeds `step` a delta time and `tap` a lane. node --test.
export const W = 360;
export const H = 520;
export const LANES = 4;
export const LANE_W = W / LANES;
export const GAP = 108; // vertical distance between platforms
export const HOP_S = 0.15;
const COMBO_WINDOW = 0.45;

const speedAt = (t) => Math.min(95 + t * 7.5, 400);
const crumbleFor = (t) => Math.max(0.5, 1 - t * 0.01);
export const laneX = (lane) => lane * LANE_W + LANE_W / 2;

let nextId = 0;
const makeRow = (lane, y, t, rng) => ({ id: ++nextId, lane, y, kind: t > 12 && rng() < 0.28 ? "crumble" : "normal", crumble: null });

export function createGame(rng = Math.random) {
  const rows = [{ id: ++nextId, lane: 1, y: H - 130, kind: "normal", crumble: null }];
  while (rows[rows.length - 1].y > -GAP) {
    const last = rows[rows.length - 1];
    rows.push(makeRow(Math.floor(rng() * LANES), last.y - GAP, 0, rng));
  }
  return { t: 0, rows, cur: rows[0].id, hop: null, queued: null, score: 0, combo: 0, sinceLand: 99, over: null, events: [] };
}

const rowOf = (g, id) => g.rows.find((r) => r.id === id);

// The platform just above the one MirAI stands on.
export function nextRow(g) {
  const i = g.rows.findIndex((r) => r.id === g.cur);
  return i >= 0 ? g.rows[i + 1] ?? null : null;
}

function startHop(g, target) {
  const from = rowOf(g, g.cur);
  return { ...g, hop: { to: target.id, t: 0, fromX: laneX(from.lane), fromY: from.y }, events: [...g.events, { type: "hop" }] };
}

// lane: 0..LANES-1. While hopping, the latest tap waits and runs on landing (fast chains feel instant).
export function tap(game, lane) {
  if (game.over) return game;
  if (game.hop) return { ...game, queued: lane };
  const target = nextRow(game);
  if (!target || target.lane !== lane) return { ...game, over: "wrong", events: [...game.events, { type: "fall" }] };
  return startHop(game, target);
}

export function step(game, dt, rng = Math.random) {
  if (game.over) return game;
  let g = { ...game, events: [], t: game.t + dt, sinceLand: game.sinceLand + dt };
  const v = speedAt(g.t);
  let rows = g.rows.map((r) => ({ ...r, y: r.y + v * dt, crumble: r.crumble == null ? null : r.crumble - dt }));
  while (rows[rows.length - 1].y > -GAP) rows.push(makeRow(Math.floor(rng() * LANES), rows[rows.length - 1].y - GAP, g.t, rng));
  g.rows = rows;
  if (g.hop) {
    const hop = { ...g.hop, t: g.hop.t + dt / HOP_S };
    if (hop.t >= 1) {
      // Landing: combo for quick chains, a platform that crumbles starts its countdown.
      const combo = g.sinceLand < COMBO_WINDOW ? g.combo + 1 : 0;
      g = { ...g, hop: null, cur: hop.to, combo, sinceLand: 0, score: g.score + 1 + Math.floor(combo / 4) };
      g.rows = g.rows.map((r) => (r.id === hop.to && r.kind === "crumble" ? { ...r, crumble: crumbleFor(g.t) } : r));
      g.events.push({ type: "land", combo });
      if (g.queued != null) {
        const queued = g.queued;
        g = tap({ ...g, queued: null }, queued);
      }
    } else g.hop = hop;
  }
  const here = rowOf(g, g.cur);
  if (!g.over && !g.hop && (here.y > H + 10 || (here.crumble != null && here.crumble <= 0))) g = { ...g, over: here.y > H + 10 ? "bottom" : "crumble", events: [...g.events, { type: "fall" }] };
  // Rows far below the screen are gone.
  g.rows = g.rows.filter((r) => r.y < H + 140 || r.id === g.cur || g.hop?.to === r.id);
  return g;
}

// Where to draw MirAI: standing on its platform, or on the arc of a hop toward the platform's current spot.
export function playerPos(g) {
  if (g.hop) {
    const to = rowOf(g, g.hop.to);
    const k = g.hop.t;
    const e = 1 - (1 - k) * (1 - k);
    const tx = laneX(to.lane);
    return { x: g.hop.fromX + (tx - g.hop.fromX) * e, y: g.hop.fromY + (to.y - g.hop.fromY) * e - Math.sin(Math.PI * k) * 46, hopping: true };
  }
  const here = rowOf(g, g.cur);
  return { x: laneX(here.lane), y: here.y, hopping: false };
}

const key = (userId) => `runly.mirai.game.saltos.${userId || "local"}`;
export function readBest(userId, storage = globalThis.localStorage) {
  try { return Number(storage?.getItem(key(userId))) || 0; } catch { return 0; }
}
// -> true when the score is a new personal best.
export function saveBest(userId, score, storage = globalThis.localStorage) {
  if (score <= readBest(userId, storage)) return false;
  try { storage?.setItem(key(userId), String(score)); } catch { /* storage unavailable: the best just is not kept */ }
  return true;
}
