// Dynamic framing for the Bump camera (F06-P U1). Pure: given the canvas, the space the HUD and touch controls cover and
// the points that must stay visible, it returns the view { scale, wx, wy, sx, sy } that createCamera accepts. Visual only:
// the sim, collision radius and mode rules never read it.
const SQRT3 = Math.sqrt(3);
// World margins around each point: sideways a body plus room to see the edge; upwards the sprite and its badge (in world y,
// the projection compresses y by yc); downwards the contact shadow and one row of ground.
export const FRAME_MARGIN = Object.freeze({ side: 1.6, up: 2.9, down: 1.8 });
export const MAX_ZOOM = 1.7;
// Framing only helps small views: past this size (device px per world unit, ~75 css px characters) the whole island
// shows instead, so a large screen never loses sight of the outer ring.
export const maxScaleFor = (ratio) => 60 * ratio;

// Full-island scale for a usable area (same formula the fixed camera has always used).
export const fitScale = (uw, uh, radius, yc) => Math.max(1e-6, Math.min(uw / (3 * radius + 3.6), uh / (2 * SQRT3 * radius * yc + 3.8)));

const clamp = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
// Quantised targets keep the cached tile layer valid between small moves: 4 % scale steps (rounded down, never tighter
// than the box), 0.25 world centre steps.
const qScale = (s) => Math.exp(Math.floor(Math.log(s) / 0.04) * 0.04);
const qPos = (v) => Math.round(v * 4) / 4;

// insets in device px { top, bottom, left, right }; points [[x, y], ...] in world units. Empty points frame the island.
export function frameTarget({ width, height, radius, yc, insets = {}, points = [], maxScale = Infinity }) {
  const { top = 0, bottom = 0, left = 0, right = 0 } = insets;
  const uw = Math.max(1, width - left - right), uh = Math.max(1, height - top - bottom);
  const sx = left + uw / 2, sy = top + uh / 2;
  const base = fitScale(uw, uh, radius, yc);
  if (!points.length || base >= maxScale) return { scale: base, wx: 0, wy: 0, sx, sy };
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of points) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  x0 -= FRAME_MARGIN.side; x1 += FRAME_MARGIN.side; y0 -= FRAME_MARGIN.up; y1 += FRAME_MARGIN.down;
  const fit = Math.min(uw / (x1 - x0), uh / ((y1 - y0) * yc));
  const scale = Math.max(base, qScale(Math.min(base * MAX_ZOOM, maxScale, fit)));
  // Keep the island centre when the box allows it, otherwise slide just enough to keep the box inside the view.
  const hw = uw / (2 * scale), hh = uh / (2 * scale * yc);
  const place = (lo, hi) => { const c = clamp(0, lo, hi), q = qPos(c); return q >= lo && q <= hi ? q : c; };
  return { scale, wx: place(x1 - hw, x0 + hw), wy: place(y1 - hh, y0 + hh), sx, sy };
}

// Eases the shown view toward the target (time constant tau seconds); snaps when close or when reduced motion is on.
export function easeView(cur, target, dtSec, { tau = 0.18, snap = false } = {}) {
  if (!cur || snap) return target;
  const k = 1 - Math.exp(-Math.max(0, dtSec) / tau);
  const next = { ...target };
  for (const key of ["scale", "wx", "wy", "sx", "sy"]) next[key] = cur[key] + (target[key] - cur[key]) * k;
  const close = Math.abs(next.scale / target.scale - 1) < 0.004 && Math.abs(next.wx - target.wx) < 0.01 && Math.abs(next.wy - target.wy) < 0.01 && Math.abs(next.sx - target.sx) < 0.5 && Math.abs(next.sy - target.sy) < 0.5;
  return close ? target : next;
}
