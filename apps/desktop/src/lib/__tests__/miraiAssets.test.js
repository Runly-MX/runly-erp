import test from "node:test";
import assert from "node:assert/strict";
import { createRegistry, resolveRenderPlan } from "../mirai/registry.js";
import { legacyPack } from "../mirai/legacyPack.js";
import { composeLayers, resolveTokens } from "../mirai/compose.js";
import { PREF_KEY, createMiraiSounds } from "../mirai/sounds.js";

const mem = (seed = {}) => { const m = new Map(Object.entries(seed)); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test("registry: legacy wardrobe stays, a real asset replaces its placeholder, duplicates are refused", async () => {
  const r = createRegistry(); r.registerPack(legacyPack);
  assert.equal(r.get("hat", "santa").legacy, true);
  assert.deepEqual(resolveRenderPlan(r, { hat: "santa", glasses: "round" }).legacy, { accessory: "santa", glasses: "round" });
  r.register({ id: "santa", kind: "hat", pack: "xmas", anchor: "hat-base", order: 100, load: async () => "<svg/>" });
  const plan = resolveRenderPlan(r, { hat: "santa", glasses: "round" });
  assert.deepEqual(plan.legacy, { glasses: "round" });
  assert.equal(plan.layered[0].id, "santa");
  assert.throws(() => r.register({ id: "santa", kind: "hat", pack: "other", load: async () => "" }), /already registered/);
  assert.equal(await r.load("hat", "santa"), "<svg/>");
});

test("registry: validates entries, loads lazily once, forgets failures, unknown ids fall back", async () => {
  const r = createRegistry(); let calls = 0;
  assert.throws(() => r.register({ id: "x", kind: "nope", pack: "p", load: async () => "" }), /unknown asset kind/);
  assert.throws(() => r.register({ id: "x", kind: "hat", pack: "p" }), /needs load/);
  r.register({ id: "a", kind: "effect", pack: "p", load: async () => { calls += 1; if (calls === 1) throw new Error("net"); return "ok"; } });
  assert.equal(calls, 0);
  await assert.rejects(r.load("effect", "a"));
  assert.equal(await r.load("effect", "a"), "ok");
  await r.load("effect", "a");
  assert.equal(calls, 2);
  assert.equal(resolveRenderPlan(r, { hat: "ghost", mood: "ghost" }).mood, "idle");
});

test("compose: layers are ordered, ids never collide between layers or avatars, tokens can be baked", () => {
  const layer = (id, order, extra = "") => ({ id, order, svg: `<svg viewBox="0 0 120 120"><defs><linearGradient id="g"/></defs><g id="${id}" fill="url(#g)">${extra}</g></svg>` });
  const a = composeLayers([layer("b", 2), layer("a", 1)], { uid: "u1" });
  const b = composeLayers([layer("b", 2), layer("a", 1)], { uid: "u2" });
  assert.ok(a.indexOf('id="u1-a-a"') < a.indexOf('id="u1-b-b"'));
  const ids = (s) => [...s.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids(a)).size, ids(a).length);
  assert.equal(ids(a).filter((i) => ids(b).includes(i)).length, 0);
  assert.match(a, /url\(#u1-a-g\)/);
  const baked = resolveTokens('stop-color="color-mix(in srgb, var(--brand-primary, #7c3aed) 50%, white)" fill="var(--brand-primary, #7c3aed)"', "#2563eb");
  assert.doesNotMatch(baked, /var\(|color-mix/);
});

function fakeAudio() {
  const made = { ctx: 0, sources: [], closed: 0 };
  const createContext = () => {
    made.ctx += 1;
    return { state: "running", destination: {}, createGain: () => ({ gain: { value: 1 }, connect() {} }), decodeAudioData: async () => ({ dur: 1 }), close: async () => { made.closed += 1; }, suspend: async () => { made.suspended = (made.suspended ?? 0) + 1; },
      createBufferSource: () => { const s = { connect() {}, disconnect() {}, start() { made.sources.push(s); }, stop() { s.onended?.(); } }; return s; } };
  };
  return { made, createContext, fetchSound: async () => new ArrayBuffer(8) };
}

test("sounds: off by default, nothing is created or fetched until a sound plays while enabled", async () => {
  const f = fakeAudio(); let fetched = 0;
  const s = createMiraiSounds({ storage: mem(), createContext: f.createContext, fetchSound: async () => { fetched += 1; return new ArrayBuffer(8); } });
  assert.equal(s.getPrefs().enabled, false);
  assert.equal(await s.play("tap"), false);
  assert.equal(f.made.ctx, 0); assert.equal(fetched, 0);
  s.setEnabled(true);
  assert.equal(await s.play("tap"), true);
  assert.equal(f.made.ctx, 1); assert.equal(fetched, 1);
});

test("sounds: channels, legacy game mute, preview, volume and persistence", async () => {
  const f = fakeAudio(); const storage = mem({ "runly.mirai.game.muted": "1" });
  const s = createMiraiSounds({ storage, createContext: f.createContext, fetchSound: f.fetchSound, minGapMs: 0 });
  s.setEnabled(true);
  assert.equal(await s.play("jump"), false, "the existing game mute still silences the game");
  assert.equal(await s.play("greeting"), true);
  s.setChannel("character", false);
  assert.equal(await s.play("greeting"), false);
  s.setEnabled(false);
  assert.equal(await s.play("greeting", { preview: true }), true, "preview works while off");
  s.setVolume(9); assert.equal(s.getPrefs().volume, 1);
  assert.equal(JSON.parse(storage.getItem(PREF_KEY)).volume, 1);
  assert.equal(await s.play("not-a-sound", { preview: true }), false);
});

test("sounds: limits simultaneous voices and repeats, disposes everything", async () => {
  const f = fakeAudio(); let t = 0;
  const s = createMiraiSounds({ storage: mem(), createContext: f.createContext, fetchSound: f.fetchSound, maxVoices: 2, minGapMs: 50, now: () => t });
  s.setEnabled(true);
  assert.equal(await s.play("tap"), true);
  assert.equal(await s.play("tap"), false, "too soon");
  t = 100; assert.equal(await s.play("jump"), true);
  t = 200; assert.equal(await s.play("land"), false, "voice limit");
  assert.equal(s.stats().voices, 2);
  s.dispose();
  assert.deepEqual(s.stats(), { voices: 0, buffers: 0, hasContext: false });
  assert.equal(f.made.closed, 1);
  t = 300; assert.equal(await s.play("tap"), true, "starts afresh after dispose");
  assert.equal(f.made.ctx, 2);
});

test("sounds: a hidden tab silences the voices and suspends the single context; the next play reuses it", async () => {
  const f = fakeAudio();
  const s = createMiraiSounds({ storage: mem(), createContext: f.createContext, fetchSound: f.fetchSound, minGapMs: 0 });
  s.setEnabled(true);
  await s.play("tap"); await s.play("jump");
  s.suspend();
  assert.equal(s.stats().voices, 0);
  assert.equal(f.made.suspended, 1);
  assert.equal(await s.play("land"), true);
  assert.equal(f.made.ctx, 1, "never a second AudioContext");
});

test("sound prefs: music/effects mix persists in the same preference, defaults to full and clamps", async () => {
  const { mixGain } = await import("../mirai/sounds.js");
  const storage = mem({ [PREF_KEY]: JSON.stringify({ enabled: true, volume: 0.5 }) });
  const s = createMiraiSounds({ storage, createContext: () => null, fetchSound: async () => new ArrayBuffer(8) });
  assert.deepEqual(s.getPrefs().mix, { music: 1, effects: 1 }, "older saved prefs read as full mix");
  s.setMix("music", 0.4); s.setMix("effects", 7); s.setMix("bogus", 0);
  assert.deepEqual(JSON.parse(storage.getItem(PREF_KEY)).mix, { music: 0.4, effects: 1 });
  assert.equal(mixGain(s.getPrefs(), "music"), 0.2);
  const again = createMiraiSounds({ storage, createContext: () => null, fetchSound: async () => new ArrayBuffer(8) });
  assert.equal(again.getPrefs().mix.music, 0.4);
});
