// World -> screen for the 2.5D arena. Without a view it fits the whole island (the fixed camera); with a view from
// framing.js it shows world point (wx, wy) at screen (sx, sy) with the given scale.
const SQRT3 = Math.sqrt(3);

export function createCamera(width, height, radius, { yCompression = 0.57, center = [0.5, 0.49] } = {}, view = null) {
  const yc = yCompression;
  const scale = view ? view.scale : Math.max(1e-6, Math.min(width / (3 * radius + 3.6), height / (2 * SQRT3 * radius * yc + 3.8)));
  const cx = view ? view.sx - view.wx * scale : width * center[0], cy = view ? view.sy - view.wy * scale * yc : height * center[1];
  return { scale, cx, cy, yc, toScreen: (x, y) => [cx + x * scale, cy + y * scale * yc], toWorld: (sx, sy) => [(sx - cx) / scale, (sy - cy) / (scale * yc)] };
}
