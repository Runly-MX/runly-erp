import { test } from "node:test";
import assert from "node:assert/strict";
import { createFixedStep } from "../fixedStep.js";
import { createGameStore, gameKey } from "../gameStore.js";
import { createFrameStats, percentile } from "../frameStats.js";

const memory = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m }; };

test("fixed step runs the same number of steps whatever the frame split", () => {
  const a = createFixedStep({ dt: 0.01 }); const b = createFixedStep({ dt: 0.01 });
  let na = 0, nb = 0;
  for (let i = 0; i < 60; i++) a.advance(1 / 60, () => { na++; });
  for (let i = 0; i < 144; i++) b.advance(1 / 144, () => { nb++; });
  assert.ok(Math.abs(na - 100) <= 1 && Math.abs(nb - 100) <= 1, `${na} ${nb}`);
});

test("fixed step caps a long frame and stops when the step asks", () => {
  const f = createFixedStep({ dt: 0.01, maxFrame: 0.05 });
  assert.equal(f.advance(3, () => {}), 5);
  assert.equal(f.advance(0.05, () => false), 1);
  assert.equal(f.alpha(), 0);
});

test("game store isolates company and user", () => {
  const s = memory();
  const a = createGameStore("orbit", { companyId: "c1", userId: "u1" }, s);
  const b = createGameStore("orbit", { companyId: "c2", userId: "u1" }, s);
  const c = createGameStore("orbit", { companyId: "c1", userId: "u2" }, s);
  assert.equal(a.saveBest(300), true);
  assert.equal(a.saveBest(200), false);
  assert.equal(a.best(), 300);
  assert.equal(b.best(), 0);
  assert.equal(c.best(), 0);
  assert.notEqual(gameKey("orbit", { companyId: "c1", userId: "u1" }), gameKey("saltos", { companyId: "c1", userId: "u1" }));
});

test("game store survives corrupt or hostile values", () => {
  const s = memory();
  const g = createGameStore("orbit", { companyId: "c", userId: "u" }, s);
  s.setItem(g.key, "{not json");
  assert.equal(g.best(), 0);
  s.setItem(g.key, JSON.stringify({ best: "1e99", prefs: [1] }));
  assert.equal(g.best(), 0);
  assert.deepEqual(g.prefs(), {});
  assert.equal(g.saveBest(Infinity), false);
  g.savePrefs({ suit: "mint" }); g.setFlag("tutorial");
  assert.equal(g.prefs().suit, "mint");
  assert.equal(g.flag("tutorial"), true);
  const broken = createGameStore("orbit", {}, { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } });
  assert.equal(broken.best(), 0);
  assert.equal(broken.saveBest(10), true); // reported as a best even though it could not be kept
});

test("frame stats step the tier down on slow frames only", () => {
  assert.equal(percentile([1, 2, 3, 4, 100], 95), 100);
  const f = createFrameStats({ minSamples: 40, window: 40, warmup: 20 });
  for (let i = 0; i < 20; i++) f.push(60); // warm-up frames do not count
  for (let i = 0; i < 60; i++) f.push(16.7);
  f.push(40); // one spike is not a slow device
  assert.equal(f.tier(), "high");
  let n = 0;
  while (f.tier() === "high" && n < 40) { f.push(40); n++; }
  assert.equal(f.tier(), "medium");
  assert.ok(n <= 4, `degraded after ${n} slow frames`);
  for (let i = 0; i < 5; i++) f.push(1000); // tab switches are ignored
  assert.equal(f.tier(), "medium");
});
