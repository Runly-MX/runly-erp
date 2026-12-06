// What the avatar draws, as data: the body layers, the expression and the worn pieces, read from the registry.
// `parts` is complete only when every needed asset is in memory; `missing` lists the lazy ones still to load.
import { composeInner } from "./compose.js";

export const BODY_LAYERS = ["orbit-back", "orb", "shine", "orbit-front", "visor", "spark"];
const WRAP = { "orbit-back": "mirai-orbit", "orbit-front": "mirai-orbit", spark: "mirai-spark" };
// Level of detail by rendered size (px). Thresholds are guidance tuned on the lab: micro keeps the planet, orbit, face and a
// simplified outfit; compact thickens strokes a little; full is the art as drawn.
export const TIERS = Object.freeze({ microMax: 40, compactMax: 80 });
export const detailOf = (size) => (size <= TIERS.microMax ? "micro" : size <= TIERS.compactMax ? "compact" : "full");

export const MOODS = ["idle", "happy", "love", "sleepy", "wow", "dizzy", "sad", "defeated"];

export function characterParts(registry, { hat = null, glasses = null, extra = null, mood = "idle", micro = false } = {}) {
  const parts = [];
  const missing = [];
  const want = (kind, id) => { const svg = registry.peek(kind, id); if (svg == null) missing.push({ kind, id }); return svg; };

  // The micro body is a whole avatar with its own idle face, only for tiny sizes and only while idle.
  const useMicro = micro && mood === "idle" && registry.has("layer", "micro");
  if (useMicro) {
    const svg = want("layer", "micro");
    if (svg) parts.push({ id: "micro", order: 20, svg, wrap: "mirai-orbit-body" });
  } else {
    for (const id of BODY_LAYERS) { const svg = want("layer", id); if (svg) parts.push({ id, order: registry.get("layer", id).order, svg, wrap: WRAP[id] }); }
    const moodId = registry.has("mood", mood) && !registry.get("mood", mood).legacy ? mood : "idle";
    const face = want("mood", moodId);
    if (face) parts.push({ id: `mood-${moodId}`, order: registry.get("mood", moodId).order, svg: face, wrap: "mirai-gaze" });
  }
  for (const [kind, id] of [["hat", hat], ["glasses", glasses], ["extra", extra]]) {
    if (!id) continue;
    const entry = registry.get(kind, id);
    if (!entry || entry.legacy) continue; // still the legacy drawing: the caller falls back to the classic avatar
    const svg = want(kind, id);
    if (svg) parts.push({ id: `${kind}-${id}`, order: entry.order, svg, wrap: `mirai-piece mirai-${kind}` });
  }
  return { parts, missing, legacy: [["hat", hat], ["glasses", glasses], ["extra", extra]].some(([kind, id]) => id && (registry.get(kind, id)?.legacy ?? false)) };
}

export const characterInner = (parts, uid) => composeInner(parts, { uid });
