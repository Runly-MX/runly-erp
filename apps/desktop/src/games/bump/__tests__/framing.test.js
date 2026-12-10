import { test } from "node:test";
import assert from "node:assert/strict";
import { FRAME_MARGIN, MAX_ZOOM, easeView, fitScale, frameTarget } from "../render/framing.js";
import { createCamera } from "../render/projection.js";
import { stackBadges } from "../render/identity.js";

const YC = 0.57;
const ring2 = Array.from({ length: 8 }, (_, i) => [2 * 1.5 * Math.cos((i * Math.PI) / 4), 2 * Math.sqrt(3) * Math.sin((i * Math.PI) / 4)]);

test("framing never zooms out past the whole island nor in past MAX_ZOOM, and keeps every point (with margins) in view", () => {
  for (const [w, h] of [[390, 844], [844, 390], [1440, 900], [360, 640]]) {
    const insets = h > w ? { top: 90, bottom: 180 } : { top: 70 };
    const base = fitScale(w, h - (insets.top ?? 0) - (insets.bottom ?? 0), 3, YC);
    for (const points of [ring2, ring2.slice(0, 2), [[0.4, -0.2]], [[2.5, 1], [-2.5, -1]]]) {
      const v = frameTarget({ width: w, height: h, radius: 3, yc: YC, insets, points });
      assert.ok(v.scale >= base * 0.98 && v.scale <= base * MAX_ZOOM * 1.02, `${w}x${h} scale ${v.scale}`);
      if (v.scale <= base * 1.02) continue; // the whole-island fit: the island may be smaller than the margin box
      const cam = createCamera(w, h, 3, { yCompression: YC }, v);
      for (const [x, y] of points) {
        const [l] = cam.toScreen(x - FRAME_MARGIN.side, y), [r] = cam.toScreen(x + FRAME_MARGIN.side, y);
        const [, t] = cam.toScreen(x, y - FRAME_MARGIN.up), [, b] = cam.toScreen(x, y + FRAME_MARGIN.down);
        assert.ok(l >= -1 && r <= w + 1 && t >= (insets.top ?? 0) - 1 && b <= h - (insets.bottom ?? 0) + 1, `${w}x${h} point ${x},${y}`);
      }
    }
  }
});

test("portrait phones get bigger characters once players cluster, and no points means the whole island", () => {
  const whole = frameTarget({ width: 390, height: 844, radius: 3, yc: YC });
  assert.equal(whole.wx, 0); assert.equal(whole.wy, 0);
  const cluster = frameTarget({ width: 390, height: 844, radius: 3, yc: YC, points: [[1, 0.5], [1.6, 0.9]] });
  assert.ok(cluster.scale / whole.scale > 1.5, `zoom ${cluster.scale / whole.scale}`);
  const desk = frameTarget({ width: 1280, height: 800, radius: 3, yc: YC, points: [[1, 0.5]], maxScale: 60 });
  assert.equal(desk.scale, fitScale(1280, 800, 3, YC), "large views keep the whole island");
});

test("easeView converges, snaps when asked and keeps the target object once close", () => {
  const a = { scale: 30, wx: 0, wy: 0, sx: 100, sy: 100 }, b = { scale: 45, wx: 1, wy: 0.5, sx: 100, sy: 120 };
  assert.equal(easeView(a, b, 0.016, { snap: true }), b);
  let v = a;
  for (let i = 0; i < 120; i++) v = easeView(v, b, 1 / 60);
  assert.equal(v, b);
  const mid = easeView(a, b, 0.05);
  assert.ok(mid.scale > a.scale && mid.scale < b.scale);
});

test("frameTarget keeps the previous target while the box still fits (no chatter), and leaves it once a point would be cut", () => {
  const args = { width: 390, height: 844, radius: 3, yc: YC, insets: { top: 90, bottom: 180 } };
  let prev = frameTarget({ ...args, points: [[1, 0.5], [1.6, 0.9]] });
  let changes = 0;
  for (let i = 1; i <= 60; i++) {
    const d = 0.15 * Math.sin(i / 3);
    const next = frameTarget({ ...args, points: [[1 + d, 0.5 - d], [1.6 - d, 0.9 + d]], prev });
    if (next !== prev) changes++;
    prev = next;
  }
  assert.ok(changes <= 2, `target changed ${changes} times for small wobble`);
  const far = frameTarget({ ...args, points: [[-2.5, -1], [2.5, 1]], prev });
  assert.notEqual(far, prev);
});

test("stackBadges lifts overlapping badges into a column and leaves separate ones alone", () => {
  const items = [{ x: 100, y: 200, w: 20, h: 20 }, { x: 104, y: 198, w: 20, h: 20 }, { x: 96, y: 202, w: 20, h: 20 }, { x: 300, y: 200, w: 20, h: 20 }];
  const out = stackBadges(items, 2);
  assert.equal(out[3], 200);
  const col = [0, 1, 2].map((i) => out[i]).sort((p, q) => q - p);
  assert.equal(col[0], 202);
  for (let i = 1; i < col.length; i++) assert.ok(col[i - 1] - col[i] >= 22, "no overlap");
});
