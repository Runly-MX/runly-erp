import { test } from "node:test";
import assert from "node:assert/strict";
import { COLORS } from "../../../lib/miraiCostume.js";
import { SUITS, recolorPixels, resolveLook, suitForColor } from "../suit.js";

test("every V2 MirAI color maps to a suit; greys and no color keep the original", () => {
  const map = Object.fromEntries(COLORS.map((c) => [c, suitForColor(c)]));
  assert.equal(map["#7c3aed"], "violet");
  assert.equal(map["#059669"], "mint");
  assert.equal(map["#d97706"], "gold");
  assert.equal(map["#2563eb"], "default");
  assert.equal(suitForColor("#475569"), "default");
  assert.equal(suitForColor(null), "default");
  for (const v of Object.values(map)) assert.ok(SUITS.some((s) => s.id === v));
});

test("stored Orbit choice wins over the V2 color; unknown values fall back", () => {
  assert.deepEqual(resolveLook({}, "#7c3aed"), { suit: "violet", accessory: "none", followsMirai: true });
  assert.deepEqual(resolveLook({ suit: "gold", accessory: "halo" }, "#7c3aed"), { suit: "gold", accessory: "halo", followsMirai: false });
  assert.deepEqual(resolveLook({ suit: "<script>", accessory: "crown" }, null), { suit: "default", accessory: "none", followsMirai: true });
});

test("recolor shifts the body accents and the flame; the head area and greys are kept", () => {
  const w = 320;
  const data = new Uint8ClampedArray(w * 320 * 4);
  const put = (x, y, rgba) => data.set(rgba, (y * w + x) * 4);
  put(60, 250, [40, 190, 230, 255]); // body cyan accent (hue ~194)
  put(228, 112, [40, 190, 230, 255]); // visor eye (inside the head ellipse)
  put(40, 200, [40, 230, 170, 255]); // flame green-cyan (hue ~160)
  put(70, 260, [230, 230, 235, 255]); // white shell
  assert.equal(recolorPixels(data, w, 270), 2);
  const at = (x, y) => [...data.slice((y * w + x) * 4, (y * w + x) * 4 + 3)];
  const [r, g, b] = at(60, 250);
  assert.ok(b > g && r > g, `violet expected, got ${r},${g},${b}`);
  assert.deepEqual(at(228, 112), [40, 190, 230]);
  assert.notDeepEqual(at(40, 200), [40, 230, 170]);
  assert.deepEqual(at(70, 260), [230, 230, 235]);
});
