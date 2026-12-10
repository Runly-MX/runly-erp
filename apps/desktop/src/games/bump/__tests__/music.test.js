import { test } from "node:test";
import assert from "node:assert/strict";
import { RESULTS_HOLD_MS, TRACKS, musicTarget } from "../musicDirector.js";
import { DUCK, XFADE_S, createMusicPlayer } from "../music.js";

// Fake Web Audio: records automation per param and the life of every source; time moves with ctx.advance().
function fakeAudio() {
  const sources = [];
  const param = (v = 1) => {
    const p = { value: v, events: [] };
    for (const k of ["setValueAtTime", "linearRampToValueAtTime", "setValueCurveAtTime", "cancelScheduledValues"]) p[k] = (...a) => { p.events.push([k, ...a]); if (k === "setValueAtTime") p.value = a[0]; };
    return p;
  };
  const node = () => ({ connect() {}, disconnect() {}, gain: param() });
  const ctx = {
    currentTime: 0, sampleRate: 48000,
    createGain: node,
    createBufferSource() {
      const s = { ...node(), loop: false, loopStart: 0, loopEnd: 0, startAt: null, stopAt: Infinity, onended: null,
        start(at, offset) { s.startAt = at; s.offset = offset; }, stop(at = ctx.currentTime) { s.stopAt = Math.min(s.stopAt, at); } };
      sources.push(s); return s;
    },
    advance(dt) { ctx.currentTime += dt; for (const s of sources) if (!s.ended && s.stopAt <= ctx.currentTime) { s.ended = true; s.onended?.(); } },
  };
  const playing = () => sources.filter((s) => s.startAt !== null && s.startAt <= ctx.currentTime && !s.ended);
  return { ctx, sources, playing };
}
const buffer = (seconds, extraFrames = 0) => ({ duration: seconds + extraFrames / 48000, length: seconds * 48000 + extraFrames, sampleRate: 48000, numberOfChannels: 2 });
function deferredLoads() {
  const waiting = {};
  const load = (track) => new Promise((ok, fail) => { waiting[track] = { ok: () => ok({ buf: buffer(TRACKS[track].seconds, track === "match" ? 512 : 0), bytes: 700000, ms: 50, format: "m4a" }), fail }; });
  return { waiting, load };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test("director: one answer per game state", () => {
  const base = { open: true, audible: true };
  assert.equal(musicTarget({ ...base, open: false, screen: "menu" }), null, "closed");
  assert.equal(musicTarget({ ...base, audible: false, screen: "menu" }), null, "sound off or music at 0");
  for (const screen of ["menu", "setup", "stats", "settings", "lab"]) assert.equal(musicTarget({ ...base, screen }), "menu", screen);
  assert.equal(musicTarget({ ...base, screen: "together" }), "lobby");
  assert.equal(musicTarget({ ...base, screen: "match", phase: "countdown", prev: "lobby", online: true }), "lobby", "the countdown keeps the lobby music");
  assert.equal(musicTarget({ ...base, screen: "match", phase: "countdown", prev: "menu" }), "menu", "and the menu music solo");
  assert.equal(musicTarget({ ...base, screen: "match", phase: "countdown", prev: "match" }), "match", "round 2 countdown keeps the battle");
  for (const phase of ["playing", "roundEnd"]) assert.equal(musicTarget({ ...base, screen: "match", phase, prev: "menu" }), "match", phase);
  assert.equal(musicTarget({ ...base, screen: "match", phase: "matchEnd", prev: "match" }), "match", "the celebration lands on the battle music");
  assert.equal(musicTarget({ ...base, screen: "match", phase: "matchEnd", resultsSettled: true, online: true }), "lobby", "then online returns to the lobby");
  assert.equal(musicTarget({ ...base, screen: "match", phase: "matchEnd", resultsSettled: true }), "menu", "and solo to the menu");
  assert.ok(RESULTS_HOLD_MS >= 1600, "hold covers the 800 ms celebration and the win cue");
});

test("player: explicit loop bounds exclude AAC padding; one track loads once", async () => {
  const { ctx, sources } = fakeAudio(); const { waiting, load } = deferredLoads();
  const p = createMusicPlayer({ getCtx: () => ctx, out: {}, load });
  const done = p.set("match"); waiting.match.ok(); await done;
  const s = sources[0];
  assert.equal(s.loop, true); assert.equal(s.loopStart, 0); assert.equal(s.loopEnd, 60, "loopEnd 60 s although the buffer carries 512 extra samples");
  assert.equal(p.stats().loads.match.extraFrames, 512);
  assert.equal(await p.set("match"), false, "same track twice: no restart");
  assert.equal(sources.length, 1);
});

test("player: rapid switches start only the last request and never three sources", async () => {
  const { ctx, sources, playing } = fakeAudio(); const { waiting, load } = deferredLoads();
  const p = createMusicPlayer({ getCtx: () => ctx, out: {}, load });
  const a = p.set("menu"), b = p.set("lobby"), c = p.set("match");
  waiting.menu.ok(); waiting.lobby.ok(); waiting.match.ok(); await Promise.all([a, b, c]);
  assert.deepEqual(sources.map((s) => s.buffer.duration), [60 + 512 / 48000], "only Crystal Rush started");
  assert.equal(p.stats().superseded, 2);
  // Menu -> lobby -> menu again while the first crossfade runs: the leaving track is killed, two sources at most.
  const f2 = fakeAudio();
  const q = createMusicPlayer({ getCtx: () => f2.ctx, out: {}, load: async (t) => ({ buf: buffer(TRACKS[t].seconds), bytes: 1, ms: 1, format: "ogg" }) });
  await q.set("menu"); f2.ctx.advance(0.2); await q.set("lobby"); f2.ctx.advance(0.2); await q.set("menu"); f2.ctx.advance(0.03);
  assert.ok(f2.playing().length <= 2, `${f2.playing().length} sources`);
  assert.ok(q.stats().maxSources <= 2);
  f2.ctx.advance(XFADE_S + 0.1);
  assert.equal(f2.playing().length, 1, "after the crossfade only the new track plays");
  assert.equal(playing().length, 1, "the first player still plays Crystal Rush alone");
});

test("player: equal-power crossfade, cancel on close, silent fallback when a track cannot load", async () => {
  const { ctx, sources, playing } = fakeAudio();
  let fail = false;
  const p = createMusicPlayer({ getCtx: () => ctx, out: {}, load: async (t) => { if (fail) throw new Error("decode"); return { buf: buffer(TRACKS[t].seconds), bytes: 1, ms: 1, format: "ogg" }; } });
  await p.set("menu"); ctx.advance(1); await p.set("lobby");
  assert.equal(playing().length, 2);
  fail = true;
  assert.equal(await p.set("match"), false);
  assert.match(p.stats().failures[0], /match/);
  ctx.advance(XFADE_S + 0.1);
  assert.equal(playing().length, 0, "the failed track leaves silence, the game goes on");
  fail = false; await p.set("menu"); p.release();
  ctx.advance(0.1);
  assert.equal(playing().length, 0, "release stops everything");
  assert.equal(p.stats().buffers.length, 0, "and frees every decoded track");
});

test("player: phones keep only the live track decoded; desktop keeps one recent track", async () => {
  for (const [tight, expected] of [[true, ["lobby"]], [false, ["menu", "lobby"]]]) {
    const { ctx } = fakeAudio();
    const p = createMusicPlayer({ getCtx: () => ctx, out: {}, tight, load: async (t) => ({ buf: buffer(TRACKS[t].seconds), bytes: 1, ms: 1, format: "ogg" }) });
    await p.set("menu"); ctx.advance(1); await p.set("lobby"); ctx.advance(XFADE_S + 0.1);
    assert.deepEqual(p.stats().buffers.sort(), expected.sort(), tight ? "phone" : "desktop");
  }
});

test("ducking: 0.38 with a 35 ms attack, held while cues overlap, 260 ms recovery from the latest end", async () => {
  const { ctx } = fakeAudio();
  let duckParam = null;
  const out = {}, createGain = ctx.createGain;
  ctx.createGain = () => { const g = createGain(); g.connect = (to) => { if (to === out) duckParam = g.gain; }; return g; };
  const p = createMusicPlayer({ getCtx: () => ctx, out, load: async (t) => ({ buf: buffer(TRACKS[t].seconds), bytes: 1, ms: 1, format: "ogg" }) });
  await p.set("match");
  ctx.currentTime = 10; p.duck(0.5);
  const ramp = duckParam.events.find((e) => e[0] === "linearRampToValueAtTime");
  assert.equal(ramp[1], DUCK.gain); assert.ok(Math.abs(ramp[2] - (10 + DUCK.attackS)) < 1e-9);
  ctx.currentTime = 10.2; duckParam.value = DUCK.gain; duckParam.events.length = 0; p.duck(0.8);
  const hold = duckParam.events.filter((e) => e[0] === "setValueAtTime").pop();
  assert.ok(Math.abs(hold[2] - 11.0) < 1e-9, "held until the later cue ends");
  const up = duckParam.events.pop();
  assert.equal(up[1], 1); assert.ok(Math.abs(up[2] - (11.0 + DUCK.releaseS)) < 1e-9);
  assert.equal(p.stats().duckOverlaps, 1);
  await tick();
});
