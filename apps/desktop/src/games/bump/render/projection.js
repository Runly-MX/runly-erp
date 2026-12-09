// 2.5D orthographic camera from the E09 arena contract: y compressed by 0.57, arena centre at (0.5, 0.49) of the canvas,
// scale fitted so the whole arena and a margin show in portrait and landscape. Pure: canvas pixels in, canvas pixels out.
const SQRT3 = Math.sqrt(3);

export function createCamera(width, height, radius, { yCompression = 0.57, center = [0.5, 0.49] } = {}) {
  const scale = Math.max(1e-6, Math.min(width / (3 * radius + 3.6), height / (2 * SQRT3 * radius * yCompression + 3.8)));
  const cx = width * center[0], cy = height * center[1];
  return {
    scale, cx, cy, yc: yCompression,
    toScreen: (x, y) => [cx + x * scale, cy + y * scale * yCompression],
    toWorld: (sx, sy) => [(sx - cx) / scale, (sy - cy) / (scale * yCompression)],
  };
}
