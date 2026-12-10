import { test } from "node:test";
import assert from "node:assert/strict";
import { PeakLimiter } from "../limiterWorklet.js";

const SR = 48000;
function run(lim, l, r = l, block = 128) {
  const outL = new Float32Array(l.length), outR = new Float32Array(l.length);
  for (let i = 0; i < l.length; i += block) {
    const n = Math.min(block, l.length - i);
    const o = [new Float32Array(n), new Float32Array(n)];
    lim.process([l.subarray(i, i + n), r.subarray(i, i + n)], o, n);
    outL.set(o[0], i); outR.set(o[1], i);
  }
  return [outL, outR];
}
// Deterministic hard material: sine bursts up to +12 dBFS with instant onsets, plus white noise spikes.
function material(seconds, seed = 7) {
  const n = Math.round(seconds * SR), a = new Float32Array(n);
  let x = seed;
  const rnd = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; };
  for (let i = 0; i < n; i++) {
    const t = i / SR, burst = Math.floor(t * 8) % 3 === 0 ? 4 : 0.3;
    a[i] = burst * Math.sin(2 * Math.PI * 220 * t) + (rnd() < 0.002 ? (rnd() * 2 - 1) * 4 : 0);
  }
  return a;
}

test("the output never exceeds the 0.75 sample ceiling, even with instant +12 dB onsets", () => {
  const lim = new PeakLimiter({ sampleRate: SR });
  const [l, r] = run(lim, material(3), material(3, 99));
  let peak = 0; for (const v of l) peak = Math.max(peak, Math.abs(v)); for (const v of r) peak = Math.max(peak, Math.abs(v));
  assert.ok(peak <= 0.75 + 1e-6, `peak ${peak}`);
  assert.equal(lim.stats.overCeiling, 0, "the hard clamp never had to act");
  assert.equal(lim.stats.clipped, 0);
  assert.ok(lim.stats.inPeak > 3.5 && lim.stats.minGain < 0.2);
});

test("below the ceiling the signal passes untouched, delayed by the 5 ms lookahead", () => {
  const lim = new PeakLimiter({ sampleRate: SR });
  const n = 4800, x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / SR);
  const [y] = run(lim, x);
  const d = lim.L - 1;
  assert.equal(lim.L, 240);
  for (let i = d; i < n; i++) assert.ok(Math.abs(y[i] - x[i - d]) < 1e-6, `sample ${i}`);
  assert.equal(lim.stats.minGain, 1);
});

test("stereo-linked: one gain for both channels, so a loud left side also lowers the right", () => {
  const lim = new PeakLimiter({ sampleRate: SR });
  const n = 9600, l = new Float32Array(n), r = new Float32Array(n);
  for (let i = 0; i < n; i++) { l[i] = 2 * Math.sin((2 * Math.PI * 200 * i) / SR); r[i] = 0.2 * Math.sin((2 * Math.PI * 200 * i) / SR); }
  const [yl, yr] = run(lim, l, r);
  for (let i = 2000; i < n; i++) if (Math.abs(l[i - 239]) > 0.01) assert.ok(Math.abs(yl[i] / l[i - 239] - yr[i] / r[i - 239]) < 1e-4, `gain differs at ${i}`);
});

test("after a peak the gain recovers with the 85 ms release, without overshooting", () => {
  const lim = new PeakLimiter({ sampleRate: SR });
  const n = SR, x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = (i < 2400 ? 3 : 0.3) * Math.sin((2 * Math.PI * 300 * i) / SR);
  run(lim, x);
  assert.ok(lim.g > 0.99 && lim.g <= 1, `gain after 1 s: ${lim.g}`);
  const lim2 = new PeakLimiter({ sampleRate: SR });
  run(lim2, x.subarray(0, 2400 + Math.round(0.085 * SR)));
  assert.ok(lim2.g > 0.5 && lim2.g < 0.9, `about 63 % recovered after one release time: ${lim2.g}`);
});

test("44.1 kHz contexts keep 5 ms of lookahead and the same ceiling", () => {
  const lim = new PeakLimiter({ sampleRate: 44100 });
  assert.equal(lim.L, 221);
  const [y] = run(lim, material(1));
  let peak = 0; for (const v of y) peak = Math.max(peak, Math.abs(v));
  assert.ok(peak <= 0.75 + 1e-6);
});

test("the lab window is independent: reading it resets only itself, the cumulative stats keep counting", () => {
  const lim = new PeakLimiter({ sampleRate: 48000, ceiling: 0.75, lookaheadMs: 5, releaseMs: 85, channels: 2 });
  const loud = [new Float32Array(4800).fill(1.2), new Float32Array(4800).fill(1.2)], out = [new Float32Array(4800), new Float32Array(4800)];
  lim.process(loud, out, 4800);
  const w1 = { ...lim.win }; lim.resetWindow();
  assert.ok(w1.minGain < 0.7 && w1.limited > 0 && w1.frames === 4800, JSON.stringify(w1));
  assert.equal(lim.win.frames, 0);
  assert.equal(lim.stats.frames, 4800, "cumulative stats untouched by the window reset");
  assert.ok(lim.stats.minGain < 0.7);
  const quiet = [new Float32Array(48000).fill(0.1), new Float32Array(48000).fill(0.1)], out2 = [new Float32Array(48000), new Float32Array(48000)];
  lim.process(quiet, out2, 48000); // the release (85 ms constant) recovers within this second
  lim.resetWindow();
  lim.process(quiet, out2, 48000);
  assert.ok(lim.win.minGain > 0.999 && lim.win.limited === 0, `a window after the recovery is clean: ${JSON.stringify(lim.win)}`);
  assert.ok(lim.stats.minGain < 0.7, "the cumulative minimum keeps the loud moment");
});
