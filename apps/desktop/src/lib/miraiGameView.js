// "Saltos" view helpers: everything the art needs that is NOT a game rule. Pure and deterministic (rng injected), so it is
// tested with node. The rules (collision, score, difficulty) stay in miraiGame.js and are never touched from here.
export const DEFEAT_MS = 700;
export const DEFEAT_REDUCED_MS = 150;
const HIT_MS = 120;
const FALL_END_MS = 520;
const GRAVITY = 2200; // px/s2, from the art brief

// Three states of a crumbling platform from how much of its countdown is left (0 intact, 1 cracked, 2 about to fall).
export function crumbleStage(remaining, initial) {
  if (remaining == null || !(initial > 0)) return 0;
  const r = remaining / initial;
  return r > 0.66 ? 0 : r > 0.33 ? 1 : 2;
}

// The defeat sequence for one cause ("wrong" | "bottom" | "crumble"), by milliseconds since the run ended.
//   0 to 120 ms   hit: the lane flashes (wrong), MirAI shakes, face wow (dizzy when pushed off the bottom), the platform breaks (crumble)
//   120 to 520 ms MirAI falls with a spin, accelerating, face defeated
//   520 to 700 ms it fades out; the game-over card appears at `done`
// Reduced motion: no motion, the defeated face for 150 ms.
export function defeatFrame(kind, ms, reduced = false) {
  const total = reduced ? DEFEAT_REDUCED_MS : DEFEAT_MS;
  const done = ms >= total;
  if (reduced) return { done, mood: "defeated", shake: 0, flash: 0, drop: 0, spin: 0, alpha: 1, debris: false, trail: false };
  if (ms < HIT_MS) {
    const k = 1 - ms / HIT_MS;
    return { done: false, mood: kind === "bottom" ? "dizzy" : "wow", shake: Math.sin(ms * 0.9) * 3 * k, flash: kind === "wrong" ? k : 0, drop: 0, spin: 0, alpha: 1, debris: kind === "crumble", trail: false };
  }
  const s = (Math.min(ms, total) - HIT_MS) / 1000;
  const fade = ms <= FALL_END_MS ? 1 : Math.max(0, 1 - (ms - FALL_END_MS) / (total - FALL_END_MS));
  return { done, mood: "defeated", shake: 0, flash: 0, drop: 0.5 * GRAVITY * s * s, spin: s * 9, alpha: fade, debris: kind === "crumble", trail: true };
}

// Small particle bursts (land dust motes, combo sparks, appear sparkle). Capped so a long combo never piles them up.
const MAX_PARTICLES = 60;
export function makeParticles(x, y, count, { color = "#fbbf24", speed = 90, up = 1 } = {}, rng = Math.random) {
  return Array.from({ length: count }, () => {
    const a = rng() * Math.PI * 2;
    const v = speed * (0.4 + rng() * 0.6);
    return { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.6 - 40 * up, age: 0, life: 0.35 + rng() * 0.3, size: 1.5 + rng() * 2.2, color };
  });
}
export function stepParticles(list, dt) {
  return list.map((p) => ({ ...p, age: p.age + dt, x: p.x + p.vx * dt, y: p.y + p.vy * dt, vy: p.vy + 260 * dt })).filter((p) => p.age < p.life).slice(-MAX_PARTICLES);
}

// Pieces of a platform that gave way (the 4 debris sprites), thrown outward and falling.
export function makeDebris(x, y, rng = Math.random) {
  return [1, 2, 3, 4].map((n, i) => ({ id: n, x: x + (i - 1.5) * 16, y, vx: (i - 1.5) * 55 + (rng() - 0.5) * 30, vy: -90 - rng() * 70, rot: 0, spin: (rng() - 0.5) * 14 }));
}
export function stepDebris(list, dt) {
  return list.map((d) => ({ ...d, x: d.x + d.vx * dt, y: d.y + d.vy * dt, vy: d.vy + GRAVITY * 0.5 * dt, rot: d.rot + d.spin * dt })).filter((d) => d.y < 700);
}

// Parallax: how far each background layer has scrolled. Far moves slowest, mid faster; both tile mirrored so there is no seam.
export const PARALLAX = Object.freeze({ far: 9, mid: 26 });
export const scrollOf = (layer, gameTime, reduced) => (reduced ? 0 : gameTime * PARALLAX[layer]);

// Which mood the sprite wears, from what it is doing (the composed avatar keeps its color and outfit).
export function spriteMood({ hopping, landed, over }) {
  if (over) return "defeated";
  if (hopping) return "wow";
  if (landed > 0.15) return "happy";
  return "idle";
}
