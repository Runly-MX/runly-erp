import { test } from "node:test";
import assert from "node:assert/strict";
import { CUES, createBumpAudio, cueFor } from "../audio.js";

test("cue map: every mapped event has notes; the person's own falls and wins get their own cues", () => {
  const events = [{ type: "roundStart" }, { type: "bump", slot: 0 }, { type: "hit", by: 0, target: 1 }, { type: "hit", by: 2, target: 1 }, { type: "blocked" }, { type: "clash" },
    { type: "eliminated", slot: 0 }, { type: "eliminated", slot: 3 }, { type: "ringWarning" }, { type: "suddenDeath" }, { type: "roundEnd", winner: 0 }, { type: "roundEnd", winner: null }, { type: "matchEnd", winner: 0 }, { type: "matchEnd", winner: 2 }];
  for (const e of events) assert.ok(CUES[cueFor(e)], JSON.stringify(e));
  assert.equal(cueFor({ type: "eliminated", slot: 0 }), "fallMe");
  assert.equal(cueFor({ type: "bump", slot: 4 }), null, "other players' Bump charges stay quiet");
  assert.equal(cueFor({ type: "tileGone" }), null);
  assert.ok(CUES.tick);
});

function fakeCtx() {
  const node = () => ({ connect() {}, disconnect() {}, gain: { value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, start() {}, stop() {} });
  const c = { state: "running", currentTime: 0, sampleRate: 8000, destination: {}, made: 0, closed: false, suspended: false,
    createGain: () => node(), createOscillator: () => { c.made++; return node(); }, createBufferSource: () => { c.made++; return node(); }, createBiquadFilter: () => node(),
    createBuffer: (_, len) => ({ getChannelData: () => new Float32Array(len) }), resume: async () => {}, suspend: async () => { c.suspended = true; }, close: async () => { c.closed = true; } };
  return c;
}

test("sound is gated by the shared game preference, and dispose closes the context", () => {
  let prefs = { enabled: false, channels: { game: true }, volume: 0.3 };
  const ctx = fakeCtx();
  const a = createBumpAudio({ getPrefs: () => prefs }, { createContext: () => ctx });
  assert.equal(a.play("hit"), false);
  assert.equal(a.stats().hasContext, false, "no AudioContext while muted");
  prefs = { ...prefs, enabled: true, channels: { game: false } };
  assert.equal(a.play("hit"), false, "game channel off");
  prefs = { ...prefs, channels: { game: true } };
  assert.equal(a.play("hit"), true);
  assert.ok(ctx.made >= 2);
  a.suspend(); assert.equal(ctx.suspended, true);
  a.dispose(); assert.equal(ctx.closed, true);
  assert.equal(a.play("go"), false, "nothing after dispose");
});
