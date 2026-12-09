// Animation selection, derived from sim state only (never the reverse). Pure, so it is tested without a canvas.
import { DT } from "../../../../../shared/games/bump/constants.js";

export const DIRECTIONS = Object.freeze(["front", "front_right", "right", "back_right", "back", "back_left", "left", "front_left"]);

// Facing (x right, y toward the camera) to the 8 contract sectors: front = toward the camera, right = screen right.
export function directionOf(fx, fy) {
  const a = Math.atan2(fx, fy); // 0 = front, +pi/2 = right
  const i = Math.round(a / (Math.PI / 4));
  return DIRECTIONS[((i % 8) + 8) % 8];
}

const HIT_CLIP = { hit: "heavy_hit", blocked: "light_hit", clash: "light_hit" };

// hit = { kind, ageMs } of the latest hit/blocked/clash this body took part in, or null.
export function clipFor(p, hit) {
  switch (p.state) {
    case "falling": return "falling";
    case "respawn": return "respawn";
    case "charge": return "bump_charge";
    case "dash": return "bump_dash";
    case "brace": return "brace";
    case "stunned": {
      const clip = hit && HIT_CLIP[hit.kind];
      if (clip && hit.ageMs < (clip === "heavy_hit" ? 350 : 180)) return clip;
      return "stunned";
    }
    default: {
      const speed = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
      return speed < 0.15 ? "idle" : speed < 2.2 ? "walk" : "run";
    }
  }
}

const LOOPING_BY_WORLD_TIME = new Set(["idle", "walk", "run", "stunned"]);

// Milliseconds into the clip: loops follow world time, one-shot clips start with their state (or the hit).
export function clipTimeMs(clip, p, worldMs, alpha, hit) {
  if (LOOPING_BY_WORLD_TIME.has(clip)) return worldMs;
  if (clip === "heavy_hit" || clip === "light_hit") return hit?.ageMs ?? 0;
  return (p.stateTicks + alpha) * DT * 1000;
}

export function keyframeAt(clip, ms) {
  const frames = clip.frames;
  let t = clip.loop ? ((ms % clip.durationMs) + clip.durationMs) % clip.durationMs : Math.min(Math.max(ms, 0), clip.durationMs - 1e-6);
  for (const f of frames) { if (t < f.durationMs) return f; t -= f.durationMs; }
  return frames[frames.length - 1];
}

export function bodyRegion(id, clip, dir) {
  return clip.body === "directional" ? `${id}_direction_${dir}` : clip.body;
}

export const NEUTRAL_FRAME = Object.freeze({ sx: 1, sy: 1, dy: 0, rotation: 0, opacity: 1, fxOpacity: 0 });

// F03: the pose a participant shows from the mode phase (never the reverse). At a round end the winner cheers and the
// eliminated ones look defeated; at the match end the match winner cheers and the rest are defeated. null = play the
// clip of the sim state. A draw (no winner) cheers nobody.
export function matchPose(mode, slot) {
  if (!mode || (mode.phase !== "roundEnd" && mode.phase !== "matchEnd")) return null;
  if (mode.phase === "matchEnd") return mode.result?.winner === slot ? "victory" : "defeat";
  const last = mode.rounds[mode.rounds.length - 1];
  if (last?.winner === slot) return "victory";
  return mode.outAt[slot] >= 0 ? "defeat" : null;
}
