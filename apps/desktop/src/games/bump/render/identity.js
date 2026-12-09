// Participant markers: a shape per slot, so eight players stay distinct without relying on colour (colour-blind safe).
export const SHAPES = Object.freeze(["circle", "square", "triangle", "diamond", "pentagon", "hexagon", "star", "cross"]);

function polygon(ctx, x, y, r, n, rot = -Math.PI / 2, inner = 0) {
  const pts = inner ? n * 2 : n;
  for (let i = 0; i < pts; i++) {
    const rr = inner && i % 2 ? inner : r;
    const a = rot + (i * Math.PI * 2) / pts;
    if (i === 0) ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); else ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
}

// Path of the shape centred at (x, y) with outer radius r. The caller fills/strokes.
export function shapePath(ctx, shape, x, y, r) {
  ctx.beginPath();
  switch (shape) {
    case "square": ctx.rect(x - r * 0.82, y - r * 0.82, r * 1.64, r * 1.64); break;
    case "triangle": polygon(ctx, x, y + r * 0.15, r * 1.15, 3); break;
    case "diamond": polygon(ctx, x, y, r * 1.1, 4); break;
    case "pentagon": polygon(ctx, x, y, r * 1.02, 5); break;
    case "hexagon": polygon(ctx, x, y, r, 6, 0); break;
    case "star": polygon(ctx, x, y, r * 1.18, 5, -Math.PI / 2, r * 0.55); break;
    case "cross": {
      const a = r * 0.36, b = r;
      ctx.moveTo(x - a, y - b); ctx.lineTo(x + a, y - b); ctx.lineTo(x + a, y - a); ctx.lineTo(x + b, y - a); ctx.lineTo(x + b, y + a);
      ctx.lineTo(x + a, y + a); ctx.lineTo(x + a, y + b); ctx.lineTo(x - a, y + b); ctx.lineTo(x - a, y + a); ctx.lineTo(x - b, y + a);
      ctx.lineTo(x - b, y - a); ctx.lineTo(x - a, y - a); ctx.closePath();
      break;
    }
    default: ctx.arc(x, y, r, 0, Math.PI * 2);
  }
}

// Dark or light text over a badge colour (WCAG relative luminance threshold).
export function textOn(hex) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] > 0.4 ? "#0b1020" : "#ffffff";
}

// De-collides over-head badges (F06-P U3). items [{ x, y, w, h }]: x the centre, y the bottom of the badge stack, w its
// width, h its height. Items lower on screen keep their place; one that would overlap an already placed item is lifted just
// above it, so a cluster becomes a readable column (the renderer draws a stem back to the head). Returns the new bottoms.
export function stackBadges(items, gap = 2) {
  const order = items.map((it, i) => i).sort((a, b) => items[b].y - items[a].y || items[a].x - items[b].x);
  const placed = [], out = items.map((it) => it.y);
  for (const i of order) {
    const it = items[i];
    let y = it.y;
    for (let moved = true; moved;) {
      moved = false;
      for (const j of placed) {
        const q = items[j];
        if (Math.abs(it.x - q.x) >= (it.w + q.w) / 2 + gap) continue;
        if (y <= out[j] - q.h - gap || y - it.h >= out[j] + gap) continue;
        y = out[j] - q.h - gap; moved = true;
      }
    }
    out[i] = y; placed.push(i);
  }
  return out;
}

// The same shape as an SVG path (HUD badges), recorded from shapePath so canvas and DOM never drift apart.
export function shapeSvgPath(shape, r = 10) {
  let d = "";
  const n = (v) => Math.round(v * 100) / 100;
  const rec = {
    beginPath() {}, closePath() { d += "Z"; },
    moveTo(x, y) { d += `M${n(x)} ${n(y)}`; }, lineTo(x, y) { d += `L${n(x)} ${n(y)}`; },
    rect(x, y, w, h) { d += `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}Z`; },
    arc(x, y, rr) { d += `M${n(x - rr)} ${n(y)}a${n(rr)} ${n(rr)} 0 1 0 ${n(2 * rr)} 0a${n(rr)} ${n(rr)} 0 1 0 ${n(-2 * rr)} 0Z`; },
  };
  shapePath(rec, shape, 0, 0, r);
  return d;
}
