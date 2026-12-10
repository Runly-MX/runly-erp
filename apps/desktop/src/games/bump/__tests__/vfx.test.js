import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FX, createVfx, fxFrame } from "../render/vfx.js";
import { markerSvg, parseMarkers } from "../render/markers.js";
import { SHAPES } from "../render/identity.js";
import { IDENTITY, backdropChoice } from "../catalog.js";

test("effect frames follow elapsed time at any frame rate, never stretched; Brace loops", () => {
  for (const fps of [15, 30, 60, 144]) {
    const seen = [];
    for (let t = 0; t < 200; t += 1000 / fps) seen.push(fxFrame("impact", t));
    assert.equal(seen.filter((f) => f >= 0).length, Math.ceil(100 / (1000 / fps)), `${fps} fps: drawn only inside 100 ms`);
    assert.ok(seen.filter((f) => f >= 0).every((f, i, a) => i === 0 || f >= a[i - 1]), "frames never go back");
  }
  assert.equal(fxFrame("impact", 16.6), 0); assert.equal(fxFrame("impact", 16.7), 1); assert.equal(fxFrame("impact", 99.9), 5); assert.equal(fxFrame("impact", 100), -1);
  assert.equal(fxFrame("brace", 0), 0); assert.equal(fxFrame("brace", 125), 0); assert.equal(fxFrame("brace", 119), 5);
  assert.equal(fxFrame("celebration", 799), 7); assert.equal(fxFrame("celebration", 800), -1);
  assert.equal(FX.celebration.frames, 8);
});

test("an event plays one effect even if delivered twice; one celebration per winner per round", () => {
  const v = createVfx();
  const hit = { type: "hit", by: 1, target: 2, k: 500 };
  v.onEvent(hit, 0); v.onEvent({ ...hit }, 5);
  assert.equal(v.live(10).filter((f) => f.kind === "impact").length, 1, "same tick, same pair: one burst");
  v.onEvent({ ...hit, k: 530 }, 20);
  assert.equal(v.live(25).filter((f) => f.kind === "impact").length, 2);
  assert.equal(v.live(200).length, 0, "bursts end after 100 ms");
  v.onEvent({ type: "roundEnd", round: 2, winner: 0, k: 900 }, 1000);
  v.onEvent({ type: "matchEnd", winner: 0, k: 1080 }, 2400);
  assert.equal(v.live(2400).filter((f) => f.kind === "celebration").length, 0, "match winner already celebrated for the final round");
  v.onEvent({ type: "roundEnd", round: 3, winner: null, k: 1500 }, 3000);
  v.onEvent({ type: "matchEnd", winner: 0, k: 1600 }, 3100);
  assert.equal(v.live(3100).filter((f) => f.kind === "celebration").length, 1, "draw in the last round: the match winner gets one");
  for (let i = 0; i < 600; i++) v.onEvent({ type: "hit", by: 0, target: 1, k: 2000 + i }, 4000 + i);
  assert.ok(v.stats().seen <= 256 && v.stats().active <= 24, "dedupe keys and live effects stay bounded");
});

test("A5 sprite: the eight symbols of identity.js, coloured per slot, with a halo for the local player", () => {
  const text = readFileSync(new URL("../../../assets/games/bump/brand/markers.svg", import.meta.url), "utf8");
  const parsed = parseMarkers(text);
  assert.deepEqual(Object.keys(parsed.symbols).sort(), [...SHAPES].sort());
  const svg = markerSvg(parsed, IDENTITY[1].shape, IDENTITY[1].color, false);
  assert.ok(svg.includes(`color="${IDENTITY[1].color}"`) && svg.includes("marker-sheen") && !svg.includes('stroke-width="9"'));
  assert.ok(markerSvg(parsed, "star", "#06b6d4", true).includes('stroke-width="9"'));
  assert.equal(markerSvg(parsed, "star", "red;x", false), null, "colours are hex only");
  assert.equal(parseMarkers("<svg/>"), null);
});

test("menu backdrop: orientation from the viewport, high tier only when the low one would be upscaled", () => {
  assert.deepEqual(backdropChoice(1280, 720, 1, "standard"), { orientation: "landscape", tier: "light" });
  assert.deepEqual(backdropChoice(1920, 1080, 1, "standard"), { orientation: "landscape", tier: "standard" });
  assert.deepEqual(backdropChoice(1280, 720, 2, "standard"), { orientation: "landscape", tier: "standard" });
  assert.deepEqual(backdropChoice(390, 844, 3, "light"), { orientation: "portrait", tier: "light" }, "phone: DPR capped at 1.25");
  assert.deepEqual(backdropChoice(820, 1180, 2, "standard"), { orientation: "portrait", tier: "standard" });
});
