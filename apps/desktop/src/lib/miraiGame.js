// "Chispas": MirAI's easter-egg game. Catch the sparks, grab hearts, dodge the bugs; it speeds up
// until the three lives run out. Pure rules (no canvas, no clock): the component feeds `step` a
// delta time, the pointer target and an rng, and draws the state. node --test.
export const W = 360;
export const H = 480;
export const PLAYER_Y = 430;
export const PLAYER_R = 24;
export const MAX_LIVES = 3;
const MAX_COMBO = 5;

export function createGame() {
  return { x: W / 2, t: 0, spawn: 0.6, id: 0, items: [], score: 0, combo: 0, lives: MAX_LIVES, over: false, events: [] };
}

const fallSpeed = (t) => Math.min(130 + t * 6, 390);
const spawnEvery = (t) => Math.max(0.95 - t * 0.012, 0.34);

// rng() in [0,1). target: x the player heads for (pointer / keys), clamped to the field.
export function step(game, dt, target, rng = Math.random) {
  if (game.over) return game;
  const g = { ...game, events: [], items: [] };
  g.t += dt;
  const goal = Math.max(PLAYER_R, Math.min(W - PLAYER_R, target ?? g.x));
  g.x += (goal - g.x) * Math.min(1, dt * 14);
  g.spawn -= dt;
  const carried = [...game.items];
  while (g.spawn <= 0) {
    const roll = rng();
    const type = roll < 0.2 ? "bug" : roll < 0.26 && g.lives < MAX_LIVES ? "heart" : "spark";
    carried.push({ id: ++g.id, type, x: 16 + rng() * (W - 32), y: -16, r: type === "spark" ? 12 : 14 });
    g.spawn += spawnEvery(g.t);
  }
  const v = fallSpeed(g.t);
  for (const item of carried) {
    const next = { ...item, y: item.y + v * dt };
    const hit = Math.hypot(next.x - g.x, next.y - PLAYER_Y) < next.r + PLAYER_R - 4;
    if (hit) {
      if (next.type === "spark") { g.combo = Math.min(g.combo + 1, MAX_COMBO); g.score += 10 * g.combo; g.events.push({ type: "catch", x: next.x, y: next.y }); }
      else if (next.type === "heart") { g.lives = Math.min(g.lives + 1, MAX_LIVES); g.events.push({ type: "life", x: next.x, y: next.y }); }
      else { g.lives -= 1; g.combo = 0; g.events.push({ type: "hit", x: next.x, y: next.y }); }
      continue;
    }
    if (next.y > H + 20) {
      if (next.type === "spark") g.combo = 0; // a missed spark breaks the streak
      continue;
    }
    g.items.push(next);
  }
  if (g.lives <= 0) g.over = true;
  return g;
}

const key = (userId) => `runly.mirai.game.best.${userId || "local"}`;
export function readBest(userId, storage = globalThis.localStorage) {
  try { return Number(storage?.getItem(key(userId))) || 0; } catch { return 0; }
}
// -> true when the score is a new personal best.
export function saveBest(userId, score, storage = globalThis.localStorage) {
  if (score <= readBest(userId, storage)) return false;
  try { storage?.setItem(key(userId), String(score)); } catch { /* storage unavailable: the best just is not kept */ }
  return true;
}
