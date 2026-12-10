import { test } from "node:test";
import assert from "node:assert/strict";
import { CUES, createBumpAudio, cueFor, pickFormats } from "../audio.js";
import { MIX_POLICY, createMixer } from "../audioMix.js";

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
  const node = () => ({ connect() {}, disconnect() {}, gain: { value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {}, setValueCurveAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} }, frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, start() {}, stop() {} });
  const c = { state: "running", currentTime: 0, sampleRate: 8000, destination: {}, made: 0, closed: false, suspended: false,
    createGain: () => node(), createOscillator: () => { c.made++; return node(); }, createBufferSource: () => { c.made++; return node(); }, createBiquadFilter: () => node(),
    createBuffer: (_, len) => ({ getChannelData: () => new Float32Array(len) }), resume: async () => {}, suspend: async () => { c.suspended = true; }, close: async () => { c.closed = true; },
    decodeAudioData: async (bytes) => { if (c.undecodable?.(bytes)) throw new Error("decode"); return { duration: 0.2, bytes }; } };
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

const ON = { enabled: true, channels: { game: true }, volume: 1 };

test("one format per browser: only OGG is fetched where it plays; M4A when OGG does not decode; synth when nothing does", async () => {
  const urlFor = (name, f) => `/${name}.${f}`;
  const run = async (canPlay, undecodable) => {
    const fetched = [], ctx = fakeCtx(); ctx.undecodable = undecodable;
    const a = createBumpAudio({ getPrefs: () => ON }, { createContext: () => ctx, urlFor, canPlay, fetchBytes: async (u) => { fetched.push(u); return { byteLength: 100, u }; } });
    await a.prepare();
    return { fetched, stats: a.stats() };
  };
  const all = () => "probably";
  let r = await run(all, () => false);
  assert.equal(r.stats.load.format, "ogg"); assert.equal(r.fetched.length, 14); assert.ok(r.fetched.every((u) => u.endsWith(".ogg")));
  r = await run(all, (b) => b.u.endsWith(".ogg"));
  assert.equal(r.stats.load.format, "m4a", "OGG claimed but not decodable"); assert.equal(r.fetched.filter((u) => u.endsWith(".ogg")).length, 1);
  r = await run((t) => (t.includes("mp4") ? "maybe" : ""), () => false);
  assert.equal(r.stats.load.format, "m4a"); assert.ok(r.fetched.every((u) => u.endsWith(".m4a")));
  r = await run(all, () => true);
  assert.equal(r.stats.load.state, "failed"); assert.equal(r.stats.buffers, 0);
  assert.deepEqual(pickFormats(() => ""), []);
});

test("no request and no context while muted or with the music level at 0", async () => {
  let made = 0; const fetched = [];
  const a = createBumpAudio({ getPrefs: () => ({ ...ON, enabled: false }) }, { createContext: () => { made++; return fakeCtx(); }, urlFor: (n, f) => `/${n}.${f}`, canPlay: () => "probably", fetchBytes: async (u) => { fetched.push(u); return { byteLength: 1 }; } });
  await a.prepare();
  assert.equal(await a.setMusic("menu"), false);
  assert.equal(made, 0); assert.equal(fetched.length, 0);
  const b = createBumpAudio({ getPrefs: () => ({ ...ON, mix: { music: 0, effects: 1 } }) }, { createContext: () => { made++; return fakeCtx(); }, urlFor: (n, f) => `/${n}.${f}`, canPlay: () => "probably", fetchBytes: async (u) => { fetched.push(u); return { byteLength: 1 }; } });
  assert.equal(await b.setMusic("menu"), false);
  assert.equal(made, 0, "music at 0: no AudioContext"); assert.equal(fetched.length, 0, "and no track fetched");
});

test("a phone frees the decoded track it leaves but never downloads it again (compressed bytes kept)", async () => {
  const fetched = []; let ctx = null;
  const a = createBumpAudio({ getPrefs: () => ON }, { createContext: () => { ctx = fakeCtx(); const mk = ctx.createBufferSource; ctx.createBufferSource = () => { const n = mk(); n.stop = () => queueMicrotask(() => n.onended?.()); return n; }; return ctx; }, tight: true, worklet: null, urlFor: (n, f) => `/${n}.${f}`, canPlay: () => "probably",
    fetchBytes: async (u) => { fetched.push(u); return { byteLength: 10, slice() { return this; } }; } });
  for (const t of ["menu", "lobby", "menu", "lobby", "menu"]) { await a.setMusic(t); ctx.currentTime += 2; }
  assert.deepEqual(fetched, ["/menu-loop.ogg", "/lobby-loop.ogg"]);
  const m = a.stats().music;
  assert.ok(m.buffers.length <= 2, "decoded tracks stay bounded");
  assert.equal(m.loads.menu.fetched, false, "the last menu load came from the kept bytes");
  a.dispose();
});

test("mix policy: warnings keep their reserved voices, duplicates and cooldowns are dropped, fade tails stay bounded", () => {
  const m = createMixer();
  let t = 0;
  for (let i = 0; i < 40; i++) { m.admit(["hitFar", "bump", "blocked", "hit", "fall"][i % 5], t, 300); t += 12; }
  assert.ok(m.stats().maxNonCritical <= MIX_POLICY.maxNonCritical);
  for (const cue of ["warning", "sudden", "fallMe"]) assert.equal(m.admit(cue, t, 300).ok, true, `${cue} gets a voice`);
  assert.equal(m.admit("matchWin", t + 1, 900).ok, true);
  assert.ok(m.stats().maxVoices <= MIX_POLICY.maxVoices);
  assert.equal(m.admit("hit", t + 100, 200).reason, "capacity", "local group full of hits: no lower-priority victim");
  assert.equal(m.admit("hit", t + 400, 200, "k1").ok, true);
  assert.equal(m.admit("hit", t + 500, 200, "k1").reason, "duplicate");
  assert.equal(m.admit("sudden", t + 50, 300).reason, "cooldown");
  const tails = createMixer(MIX_POLICY, { maxTails: 2 });
  for (let i = 0; i < 30; i++) tails.admit(i % 2 ? "warning" : "hitFar", i * 300, 5000);
  assert.ok(tails.stats().maxPhysical <= MIX_POLICY.maxVoices + 2, "physical voices incl. fading tails");
});
