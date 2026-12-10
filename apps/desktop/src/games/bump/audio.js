// Runly Bump sound. F06-AVI: the 14 original cues of Sound Collection V1 RC1 (A08), one format per browser (OGG Opus,
// else M4A AAC-LC; picked by canPlayType and confirmed by decoding the first cue, else the other format), mixed live by
// the A08 policy (audioMix.js). The synthesized cues of M7 stay as the fallback for any cue that cannot load or decode,
// and while the files are still loading. Gated by the shared MirAI game sound preference like Orbit and Saltos: nothing
// is fetched and no AudioContext exists while the person has sound off. suspend() on pause/background, dispose() on close
// (closes the AudioContext and drops the decoded buffers).
// A09 music: setMusic(track) is wired (lazy load, seamless Web Audio loop, crossfade, ducking under critical cues, own
// volume) but no track exists yet, so it requests nothing until the files land at audio/<track>.{ogg,m4a}.
import { mixGain } from "../../lib/mirai/sounds.js";
import { MIX_POLICY, createMixer, isCritical } from "./audioMix.js";
import { eventKey } from "./render/vfx.js";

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

// Synthesized fallback. Each cue: notes [type, startHz, endHz, startS, lengthS, gain] or noise [ "noise", filterHz, 0, startS, lengthS, gain ].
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

// Formats this browser says it plays, best first. Only the first is fetched; the second is a decoding fallback.
const FORMATS = [["ogg", 'audio/ogg; codecs="opus"'], ["m4a", 'audio/mp4; codecs="mp4a.40.2"']];
export const pickFormats = (canPlay) => FORMATS.filter(([, type]) => { try { return canPlay(type) !== ""; } catch { return false; } }).map(([f]) => f);
const defaultCanPlay = (type) => (typeof Audio === "undefined" ? "" : new Audio().canPlayType?.(type) ?? "");

// Safety limiter after the cue gains and the 0.85 bus: a hard-knee compressor at -5 dBFS. Web Audio adds automatic
// makeup gain ((1 / full-range gain)^0.6, about +2.85 dB here), so the bus is pre-scaled by the same amount: below the
// threshold the cues play at the policy level, and the output tops out near the policy ceiling (0.78, -2.16 dBFS).
const LIMIT = { threshold: -5, knee: 0, ratio: 20, attack: 0.001, release: 0.085 };
const MAKEUP_DB = -(LIMIT.threshold - LIMIT.threshold / LIMIT.ratio) * 0.6;
const BUS = MIX_POLICY.busGain * 10 ** (-MAKEUP_DB / 20);
const MUSIC_FADE_S = 0.6, DUCK = 0.55;

export function createBumpAudio(prefsSource, {
  createContext = () => { const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext; return AC ? new AC() : null; },
  urlFor = () => null, canPlay = defaultCanPlay, fetchBytes = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.arrayBuffer(); }),
  now = () => globalThis.performance?.now?.() ?? Date.now(), measure = false,
} = {}) {
  let ctx = null, fxOut = null, bus = null, musicOut = null, duck = null, meter = null, noise = null, disposed = false;
  const mixer = createMixer();
  const nodes = new Map(); // mixer voice -> { gain, srcs, left }
  const buffers = new Map();
  const load = { state: "idle", format: null, bytes: 0, decodeMs: 0, wallMs: 0, failed: [] };
  const music = { want: null, cur: null, buffers: new Map() };
  let peak = 0;
  const on = () => { const p = prefsSource.getPrefs(); return p.enabled && p.channels?.game !== false; };
  const level = (kind) => mixGain(prefsSource.getPrefs(), kind);

  function context() {
    if (disposed) return null;
    if (!ctx) {
      ctx = createContext(); if (!ctx) return null;
      fxOut = ctx.createGain(); fxOut.gain.value = level("effects"); fxOut.connect(ctx.destination);
      const lim = ctx.createDynamicsCompressor?.();
      bus = ctx.createGain(); bus.gain.value = lim ? BUS : MIX_POLICY.busGain;
      if (lim) { for (const [k, v] of Object.entries(LIMIT)) if (lim[k]) lim[k].value = v; bus.connect(lim); lim.connect(fxOut); } else bus.connect(fxOut);
      if (measure && ctx.createAnalyser) { meter = ctx.createAnalyser(); meter.fftSize = 2048; (lim ?? bus).connect(meter); }
      musicOut = ctx.createGain(); musicOut.gain.value = level("music");
      duck = ctx.createGain(); duck.gain.value = 1; duck.connect(musicOut); musicOut.connect(ctx.destination);
    }
    if (ctx.state !== "running") ctx.resume?.().catch?.(() => {});
    return ctx;
  }

  const decode = (bytes) => new Promise((resolve, reject) => { const p = ctx.decodeAudioData(bytes, resolve, reject); p?.then?.(resolve, reject); });
  async function fetchDecode(url) {
    const bytes = await fetchBytes(url);
    const size = bytes.byteLength, t = now();
    const buf = await decode(bytes);
    return { buf, size, ms: now() - t };
  }

  // Fetches and decodes the 14 cues in one format (called at match start and when sound is turned on). The first cue
  // proves the format decodes here; if not, the other format is tried; if neither, everything stays synthesized.
  async function prepare() {
    if (load.state !== "idle" || !on() || !context()) return load.state;
    const formats = pickFormats(canPlay).filter((f) => urlFor("sfx/go", f));
    if (!formats.length) { load.state = "none"; return load.state; }
    load.state = "loading";
    const t0 = now();
    for (const f of formats) {
      try { const r = await fetchDecode(urlFor("sfx/go", f)); if (disposed) return "disposed"; buffers.set("go", r.buf); load.format = f; load.bytes += r.size; load.decodeMs += r.ms; break; }
      catch { load.failed.push(`go.${f}`); }
    }
    if (!load.format) { load.state = "failed"; return load.state; }
    await Promise.all(Object.keys(CUES).filter((n) => n !== "go").map(async (n) => {
      const url = urlFor(`sfx/${n}`, load.format);
      if (!url) { load.failed.push(n); return; }
      try { const r = await fetchDecode(url); if (!disposed) { buffers.set(n, r.buf); load.bytes += r.size; load.decodeMs += r.ms; } } catch { load.failed.push(n); }
    }));
    load.wallMs = now() - t0;
    load.state = disposed ? "disposed" : "ready";
    return load.state;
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
  function synthNote(out, [type, f0, f1, at, len, gain]) {
    const t = ctx.currentTime + at;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    g.connect(out);
    let src;
    if (type === "noise") {
      src = ctx.createBufferSource(); src.buffer = noiseBuffer();
      const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = f0; src.connect(f); f.connect(g);
    } else {
      src = ctx.createOscillator(); src.type = type;
      src.frequency.setValueAtTime(f0, t); if (f1 !== f0) src.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + len);
      src.connect(g);
    }
    src.start(t); src.stop(t + len + 0.02);
    return src;
  }

  function stopVoice(v, fadeS) {
    const n = nodes.get(v);
    if (!n || !ctx) return;
    const t = ctx.currentTime;
    if (fadeS > 0) { n.gain.gain.cancelScheduledValues?.(t); n.gain.gain.setValueAtTime(n.gain.gain.value, t); n.gain.gain.linearRampToValueAtTime(0, t + fadeS); }
    for (const s of n.srcs) { try { s.stop(t + fadeS + 0.002); } catch { /* ended */ } }
  }

  function start(cue, voice) {
    const buf = buffers.get(cue);
    const gain = ctx.createGain();
    let srcs;
    if (buf) {
      gain.gain.value = MIX_POLICY.cues[cue][2]; gain.connect(bus);
      const s = ctx.createBufferSource(); s.buffer = buf; s.connect(gain); s.start(); srcs = [s];
    } else { gain.gain.value = 1; gain.connect(fxOut); srcs = CUES[cue].map((n) => synthNote(gain, n)); } // fallback, levels as before
    const n = { gain, srcs, left: srcs.length };
    nodes.set(voice, n);
    for (const s of srcs) s.onended = () => { try { s.disconnect(); } catch { /* gone */ } if (--n.left === 0) { nodes.delete(voice); mixer.release(voice); try { gain.disconnect(); } catch { /* gone */ } } };
  }

  function duckMusic() {
    if (!duck || !music.cur) return;
    const t = ctx.currentTime, g = duck.gain;
    g.cancelScheduledValues?.(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(DUCK, t + 0.05); g.linearRampToValueAtTime(DUCK, t + 0.45); g.linearRampToValueAtTime(1, t + 0.8);
  }

  // key: the confirmed event's key (one sound per event, even if delivered twice). -> played?
  function play(cue, key = null) {
    if (!CUES[cue] || !on() || globalThis.document?.hidden) return false;
    const buf = buffers.get(cue);
    const durMs = buf ? buf.duration * 1000 : Math.max(...CUES[cue].map((n) => n[3] + n[4])) * 1000 + 20;
    const a = mixer.admit(cue, now(), durMs, key);
    if (!a.ok) return false;
    if (!context()) { mixer.release(a.voice); return false; }
    for (const v of a.victims) stopVoice(v, MIX_POLICY.fadeMs / 1000);
    for (const v of a.cut) { stopVoice(v, 0); nodes.delete(v); }
    start(cue, a.voice);
    if (isCritical(cue)) duckMusic();
    return true;
  }

  function stopAll() { for (const v of [...nodes.keys()]) { stopVoice(v, 0); nodes.delete(v); } mixer.reset(); }

  function stopMusic(fadeS = MUSIC_FADE_S) {
    const c = music.cur; music.cur = null;
    if (!c || !ctx) return;
    const t = ctx.currentTime;
    c.gain.gain.cancelScheduledValues?.(t); c.gain.gain.setValueAtTime(c.gain.gain.value, t); c.gain.gain.linearRampToValueAtTime(0, t + fadeS);
    try { c.src.stop(t + fadeS + 0.02); } catch { /* ended */ }
  }

  // A09: menu-loop | lobby-loop | match-loop | null. Crossfades to the track (Web Audio loop, sample-exact), keeps at most
  // the current and the previous buffers, never plays while sound or the music level is off.
  async function setMusic(track) {
    music.want = track;
    const f = load.format ?? pickFormats(canPlay)[0];
    const url = track && f ? urlFor(track, f) : null;
    if (!url || !on() || level("music") <= 0) { stopMusic(); return false; }
    if (music.cur?.track === track || !context()) return false;
    let buf = music.buffers.get(track);
    if (!buf) {
      try { buf = (await fetchDecode(url)).buf; } catch { return false; }
      if (disposed || music.want !== track) return false;
      music.buffers.set(track, buf);
      for (const k of music.buffers.keys()) if (music.buffers.size > 2 && k !== track && k !== music.cur?.track) music.buffers.delete(k);
    }
    stopMusic();
    const gain = ctx.createGain(), src = ctx.createBufferSource(), t = ctx.currentTime;
    gain.gain.setValueAtTime(0, t); gain.gain.linearRampToValueAtTime(1, t + MUSIC_FADE_S); gain.connect(duck);
    src.buffer = buf; src.loop = true; src.connect(gain); src.start();
    music.cur = { track, src, gain };
    return true;
  }

  return {
    play, prepare, setMusic, stopAll,
    event(e, me = 0) { const c = cueFor(e, me); return c ? play(c, e.k !== undefined ? eventKey(e) : null) : false; },
    applyVolume() {
      if (fxOut) fxOut.gain.value = level("effects");
      if (musicOut) musicOut.gain.value = level("music");
      if (level("music") <= 0) stopMusic(0.05); else if (music.want && !music.cur) setMusic(music.want);
    },
    suspend() { stopAll(); ctx?.suspend?.().catch?.(() => {}); },
    dispose() { disposed = true; stopAll(); stopMusic(0); buffers.clear(); music.buffers.clear(); const c = ctx; ctx = null; fxOut = bus = musicOut = duck = meter = noise = null; c?.close?.().catch?.(() => {}); },
    // Highest absolute sample at the limiter output since the last call (only with measure: true; checks and the lab).
    peak() { if (!meter) return null; const a = new Float32Array(meter.fftSize); meter.getFloatTimeDomainData(a); for (const x of a) peak = Math.max(peak, Math.abs(x)); const p = peak; peak = 0; return p; },
    stats: () => ({ hasContext: Boolean(ctx), state: ctx?.state ?? null, voices: mixer.active(now()), physical: nodes.size, load: { ...load, failed: [...load.failed] }, buffers: buffers.size, decodedBytes: [...buffers.values()].reduce((n, b) => n + (b.length * b.numberOfChannels * 4 || 0), 0), music: music.cur?.track ?? null, mixer: mixer.stats() }),
  };
}
