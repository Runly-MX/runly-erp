// Runly Bump sound (decision M7): short cues synthesized with Web Audio, no audio files (Bump has no audio package yet).
// Gated by the shared MirAI game sound preference like Orbit and Saltos, so one switch rules every game and nothing
// sounds until the person turns it on. suspend() on pause/background, dispose() on close (closes the AudioContext).
// The cue table is pure data (tested); play() only schedules oscillators and noise.
import { mixGain } from "../../lib/mirai/sounds.js";

// Event of the mode or the sim -> cue. Only the person's own falls and wins get the heavier cues.
export function cueFor(e, me = 0) {
  switch (e.type) {
    case "countdown": return null;
    case "roundStart": return "go";
    case "bump": return e.slot === me ? "bump" : null;
    case "hit": return e.by === me || e.target === me ? "hit" : "hitFar";
    case "blocked": return "blocked";
    case "clash": return "blocked";
    case "eliminated": return e.slot === me ? "fallMe" : "fall";
    case "ringWarning": return "warning";
    case "suddenDeath": return "sudden";
    case "roundEnd": return e.winner === me ? "win" : "roundEnd";
    case "matchEnd": return e.winner === me ? "matchWin" : "matchEnd";
    default: return null;
  }
}

// Each cue: notes [type, startHz, endHz, startS, lengthS, gain] or noise [ "noise", filterHz, 0, startS, lengthS, gain ].
export const CUES = Object.freeze({
  tick: [["sine", 660, 660, 0, 0.09, 0.25]],
  go: [["triangle", 880, 1320, 0, 0.18, 0.3]],
  bump: [["noise", 900, 0, 0, 0.12, 0.18], ["triangle", 220, 330, 0, 0.1, 0.12]],
  hit: [["sine", 180, 70, 0, 0.16, 0.45], ["noise", 1800, 0, 0, 0.06, 0.15]],
  hitFar: [["sine", 160, 80, 0, 0.12, 0.16]],
  blocked: [["square", 520, 480, 0, 0.08, 0.12], ["square", 780, 720, 0.02, 0.08, 0.08]],
  fall: [["sine", 520, 180, 0, 0.35, 0.14]],
  fallMe: [["triangle", 600, 120, 0, 0.6, 0.3]],
  warning: [["sine", 300, 300, 0, 0.08, 0.1], ["sine", 300, 300, 0.14, 0.08, 0.1]],
  sudden: [["sawtooth", 220, 440, 0, 0.4, 0.12]],
  win: [["triangle", 523, 523, 0, 0.12, 0.3], ["triangle", 659, 659, 0.12, 0.12, 0.3], ["triangle", 784, 784, 0.24, 0.24, 0.3]],
  roundEnd: [["triangle", 392, 392, 0, 0.14, 0.22], ["triangle", 330, 330, 0.14, 0.22, 0.22]],
  matchWin: [["triangle", 523, 523, 0, 0.12, 0.3], ["triangle", 659, 659, 0.12, 0.12, 0.3], ["triangle", 784, 784, 0.24, 0.12, 0.3], ["triangle", 1047, 1047, 0.36, 0.4, 0.3]],
  matchEnd: [["triangle", 440, 440, 0, 0.16, 0.22], ["triangle", 349, 349, 0.16, 0.3, 0.22]],
});

const MAX_VOICES = 6;

export function createBumpAudio(prefsSource, { createContext = () => { const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext; return AC ? new AC() : null; } } = {}) {
  let ctx = null, master = null, noise = null, disposed = false;
  const voices = new Set(), lastAt = new Map();
  const on = () => { const p = prefsSource.getPrefs(); return p.enabled && p.channels?.game !== false; };
  // Bump has effects only (no music yet): general volume x effects level, followed live (applyVolume).
  const level = () => mixGain(prefsSource.getPrefs(), "effects");

  function context() {
    if (disposed) return null;
    if (!ctx) { ctx = createContext(); if (!ctx) return null; master = ctx.createGain(); master.gain.value = level(); master.connect(ctx.destination); }
    if (ctx.state !== "running") ctx.resume?.().catch?.(() => {});
    return ctx;
  }
  function noiseBuffer() {
    if (noise) return noise;
    const len = Math.round(ctx.sampleRate * 0.4);
    noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noise.getChannelData(0);
    let x = 22222; // fixed seed: the same hiss every time
    for (let i = 0; i < len; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; d[i] = ((x >>> 0) / 4294967296) * 2 - 1; }
    return noise;
  }
  function voice([type, f0, f1, at, len, gain]) {
    const t = ctx.currentTime + at;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    g.connect(master);
    let src;
    if (type === "noise") {
      src = ctx.createBufferSource(); src.buffer = noiseBuffer();
      const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = f0; src.connect(f); f.connect(g);
    } else {
      src = ctx.createOscillator(); src.type = type;
      src.frequency.setValueAtTime(f0, t); if (f1 !== f0) src.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + len);
      src.connect(g);
    }
    voices.add(src);
    src.onended = () => { voices.delete(src); try { src.disconnect(); g.disconnect(); } catch { /* gone */ } };
    src.start(t); src.stop(t + len + 0.02);
  }

  function play(cue) {
    const notes = CUES[cue];
    if (!notes || !on() || globalThis.document?.hidden) return false;
    const now = globalThis.performance?.now?.() ?? 0;
    if (now - (lastAt.get(cue) ?? -1e9) < 70 || voices.size >= MAX_VOICES) return false;
    lastAt.set(cue, now);
    if (!context()) return false;
    for (const n of notes) voice(n);
    return true;
  }

  function stopAll() { for (const v of voices) { try { v.stop(); } catch { /* not started */ } } voices.clear(); }

  return {
    play,
    event(e, me = 0) { const c = cueFor(e, me); return c ? play(c) : false; },
    stopAll,
    applyVolume() { if (master) master.gain.value = level(); },
    suspend() { stopAll(); ctx?.suspend?.().catch?.(() => {}); },
    dispose() { disposed = true; stopAll(); const c = ctx; ctx = null; master = null; noise = null; c?.close?.().catch?.(() => {}); },
    stats: () => ({ hasContext: Boolean(ctx), voices: voices.size }),
  };
}
