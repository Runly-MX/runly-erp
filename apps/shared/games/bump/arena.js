// Crystal Islands geometry and terrain rules. Flat-top axial hexes of circumradius 1 computed from (q, r) only: art never
// decides support or collision. Tiles live in a canonical order (q ascending, then r) so a tile index is pure arithmetic
// and a snapshot can carry tile states as one character each.
import { TILE, SUDDEN } from "./constants.js";

export const SQRT3 = Math.sqrt(3);
const HALF_H = SQRT3 / 2; // inradius
const EPS = 1e-6;
export const AXIAL_DIRS = Object.freeze([[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]]);

export const tileCenter = (q, r) => ({ x: 1.5 * q, y: SQRT3 * (r + q / 2) });
export const ringOf = (q, r) => Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
export const tileCount = (radius) => 3 * radius * (radius + 1) + 1;

const rMin = (q, R) => Math.max(-R, -q - R);
const rMax = (q, R) => Math.min(R, -q + R);

export function tileIndex(R, q, r) {
  if (ringOf(q, r) > R) return -1;
  let i = 0;
  for (let qq = -R; qq < q; qq++) i += rMax(qq, R) - rMin(qq, R) + 1;
  return i + r - rMin(q, R);
}

export function buildTiles(R) {
  const tiles = [];
  for (let q = -R; q <= R; q++) for (let r = rMin(q, R); r <= rMax(q, R); r++) {
    const c = tileCenter(q, r);
    tiles.push({ q, r, ring: ringOf(q, r), x: c.x, y: c.y, state: "stable", t: 0 });
  }
  return tiles;
}

// Tiles of one ring in walking order (deterministic, no trigonometry).
export function ringTiles(R, ring) {
  if (ring === 0) return [tileIndex(R, 0, 0)];
  const out = [];
  let q = AXIAL_DIRS[4][0] * ring, r = AXIAL_DIRS[4][1] * ring;
  for (let side = 0; side < 6; side++) for (let k = 0; k < ring; k++) { out.push(tileIndex(R, q, r)); q += AXIAL_DIRS[side][0]; r += AXIAL_DIRS[side][1]; }
  return out;
}

export function containsPoint(tile, x, y) {
  const dx = Math.abs(x - tile.x), dy = Math.abs(y - tile.y);
  return dy <= HALF_H + EPS && SQRT3 * dx + dy <= SQRT3 + EPS;
}

function axialRound(x, y) {
  const fq = (2 / 3) * x, fr = y / SQRT3 - x / 3, fs = -fq - fr;
  let q = Math.round(fq), r = Math.round(fr); const s = Math.round(fs);
  const dq = Math.abs(q - fq), dr = Math.abs(r - fr), ds = Math.abs(s - fs);
  if (dq > dr && dq > ds) q = -r - s; else if (dr > ds) r = -q - s;
  return [q || 0, r || 0];
}

export const supports = (tile) => tile.state === "stable" || tile.state === "warning";

// Tiles that contain the point: the rounded tile and, on a shared edge, its neighbours.
export function tilesAt(arena, x, y) {
  const [q, r] = axialRound(x, y);
  const out = [];
  for (const [dq, dr] of [[0, 0], ...AXIAL_DIRS]) {
    const i = tileIndex(arena.radius, q + dq, r + dr);
    if (i >= 0 && containsPoint(arena.tiles[i], x, y)) out.push(i);
  }
  return out;
}

// Centre-sample support; on a shared edge any supporting tile wins (contract rule).
export const isSupported = (arena, x, y) => tilesAt(arena, x, y).some((i) => supports(arena.tiles[i]));

const collapsing = (arena) => arena.tiles.some((t) => t.state === "warning" || t.state === "breaking");
export const outerRing = (arena) => arena.tiles.reduce((m, t) => (t.state !== "gone" && t.ring > m ? t.ring : m), 0);

// Starts the warning of the outermost ring above minRing. Refused while another ring is collapsing or when exhausted.
export function collapseRing(st) {
  const a = st.arena;
  if (collapsing(a)) return false;
  const ring = outerRing(a);
  if (ring <= a.minRing) return false;
  for (const t of a.tiles) if (t.ring === ring && t.state === "stable") { t.state = "warning"; t.t = 0; }
  st.events.push({ type: "ringWarning", ring });
  // P9: the last collapsible ring retires the crystal over the same ticks, so it is gone when that ring is.
  if (ring === a.minRing + 1 && a.crystal.state === "active") { a.crystal.state = "retiring"; a.crystal.t = 0; st.events.push({ type: "crystalRetiring" }); }
  return true;
}

// Lab command: one tile starts collapsing (the centre included); a gone tile is restored.
export function toggleTile(st, i) {
  const t = st.arena.tiles[i];
  if (!t) return false;
  if (t.state === "gone") { t.state = "stable"; t.t = 0; } else if (t.state === "stable") { t.state = "warning"; t.t = 0; } else return false;
  return true;
}

export function restoreArena(st) {
  for (const t of st.arena.tiles) { t.state = "stable"; t.t = 0; }
  st.arena.crystal.state = st.arena.crystal.enabled ? "active" : "off";
  st.arena.crystal.t = 0;
  st.sudden = { active: false, since: 0 };
}

export function stepArena(st) {
  const a = st.arena;
  for (const t of a.tiles) {
    if (t.state === "warning") { if (++t.t >= TILE.warningTicks) { t.state = "breaking"; t.t = 0; } }
    else if (t.state === "breaking") { if (++t.t >= TILE.breakingTicks) { t.state = "gone"; t.t = 0; st.events.push({ type: "tileGone", q: t.q, r: t.r }); } }
  }
  if (a.crystal.state === "retiring") {
    a.crystal.t++;
    if (!a.tiles.some((t) => t.ring === a.minRing + 1 && t.state !== "gone")) { a.crystal.state = "gone"; st.events.push({ type: "crystalGone" }); }
  }
  if (!st.sudden.active && outerRing(a) <= a.minRing && !collapsing(a) && a.tiles.some((t) => t.ring > a.minRing)) {
    st.sudden = { active: true, since: st.tick };
    st.events.push({ type: "suddenDeath" });
  }
}

export function suddenMultiplier(st) {
  if (!st.sudden.active) return 1;
  return Math.min(SUDDEN.maxMul, 1 + SUDDEN.stepMul * Math.floor((st.tick - st.sudden.since) / SUDDEN.stepTicks));
}

// The crystal blocks only while active/retiring and its tile supports it (contract: activeOnlyWhileSupported).
export function crystalActive(arena) {
  const c = arena.crystal;
  return (c.state === "active" || c.state === "retiring") && supports(arena.tiles[tileIndex(arena.radius, 0, 0)]);
}
