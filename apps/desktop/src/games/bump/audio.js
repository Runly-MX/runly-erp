// Runly Bump sound. F06-AVI: the 14 original cues of Sound Collection V1 RC1 (A08), one format per browser (OGG Opus,
// else M4A AAC-LC; picked by canPlayType and confirmed by decoding the first cue, else the other format), mixed live by
// the A08 policy (audioMix.js). The synthesized cues of M7 stay as the fallback for any cue that cannot load or decode,
// and while the files are still loading. Gated by the shared MirAI game sound preference like Orbit and Saltos: nothing
// is fetched and no AudioContext exists while the person has sound off. suspend() on pause/background, dispose() on close
// (closes the AudioContext and drops the decoded buffers).
// F06-AFI: A09 music (music.js, chosen by musicDirector.js) and one protected output for music and effects:
//   effect voices -> sfx bus (0.8 x effects level) -+
//   music chains -> duck -> music bus (0.42 x music) -+-> limiter (AudioWorklet, hard 0.75 sample ceiling, 5 ms
//   lookahead, stereo-linked, 85 ms release) -> destination.
// The bus trims are the A09 reference mix (experience-policy.json) applied under the person's shared Runly Games levels,
// which are never rewritten. Browsers without AudioWorklet get a compressor followed by a hard clip at the ceiling
// (still a sample ceiling, with distortion when it acts). Synthesized fallback cues go through the same sfx bus.
import { mixGain } from "../../lib/mirai/sounds.js";
import { MIX_POLICY, PRIORITY_CUES, createMixer } from "./audioMix.js";
import { createMusicPlayer } from "./music.js";
import { TRACKS } from "./musicDirector.js";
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

export const OUTPUT = Object.freeze({ ceiling: 0.75, lookaheadMs: 5, releaseMs: 85, sfxTrim: 0.8, musicTrim: 0.42 });
const limiterUrl = () => { try { return new URL("./limiterWorklet.js", import.meta.url).href; } catch { return null; } };
// Fallback chain: the old compressor, then a hard clip at the ceiling (WaveShaper input beyond +-1 maps to the ends).
function fallbackLimiter(ctx) {
  const comp = ctx.createDynamicsCompressor?.(), clip = ctx.createWaveShaper?.();
  if (clip) { const n = 4097, c = new Float32Array(n); for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.max(-OUTPUT.ceiling, Math.min(OUTPUT.ceiling, x)); } clip.curve = c; }
  if (comp) { for (const [k, v] of Object.entries({ threshold: -5, knee: 0, ratio: 20, attack: 0.001, release: 0.085 })) if (comp[k]) comp[k].value = v; }
  const first = comp ?? clip, last = clip ?? comp;
  if (comp && clip) comp.connect(clip);
  return first ? { input: first, output: last, nodes: [comp, clip].filter(Boolean) } : null;
}

export function createBumpAudio(prefsSource, {
  createContext = () => { const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext; return AC ? new AC() : null; },
  urlFor = () => null, canPlay = defaultCanPlay, fetchBytes = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.arrayBuffer(); }),
  now = () => globalThis.performance?.now?.() ?? Date.now(), measure = false,
  tight = Boolean(globalThis.navigator?.deviceMemory <= 4 || globalThis.matchMedia?.("(pointer: coarse)").matches),
  worklet = limiterUrl(),
} = {}) {
  let ctx = null, sfxBus = null, musicBus = null, master = null, limiter = null, fallback = null, meter = null, noise = null, disposed = false, player = null;
  let hidden = false, limiterStats = null, recording = null, statsWaiters = [], windowWaiters = [];
  const mixer = createMixer();
  const nodes = new Map(); // mixer voice -> { gain, srcs, left }
  const buffers = new Map();
  const load = { state: "idle", format: null, bytes: 0, decodeMs: 0, wallMs: 0, failed: [] };
  let peak = 0;
  const on = () => { const p = prefsSource.getPrefs(); return p.enabled && p.channels?.game !== false; };
  const level = (kind) => mixGain(prefsSource.getPrefs(), kind);

  function context() {
    if (disposed) return null;
    if (!ctx) {
      ctx = createContext(); if (!ctx) return null;
      master = ctx.createGain(); master.gain.value = 1;
      sfxBus = ctx.createGain(); sfxBus.gain.value = OUTPUT.sfxTrim * level("effects"); sfxBus.connect(master);
      musicBus = ctx.createGain(); musicBus.gain.value = OUTPUT.musicTrim * level("music"); musicBus.connect(master);
      fallback = fallbackLimiter(ctx);
      const tail = fallback ? fallback.output : master;
      if (fallback) master.connect(fallback.input);
      tail.connect(ctx.destination);
      if (measure && ctx.createAnalyser) { meter = ctx.createAnalyser(); meter.fftSize = 2048; tail.connect(meter); }
      if (worklet && ctx.audioWorklet && typeof globalThis.AudioWorkletNode === "function") {
        const c = ctx;
        c.audioWorklet.addModule(worklet).then(() => {
          if (disposed || ctx !== c) return;
          limiter = new globalThis.AudioWorkletNode(c, "runly-peak-limiter", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { ceiling: OUTPUT.ceiling, lookaheadMs: OUTPUT.lookaheadMs, releaseMs: OUTPUT.releaseMs } });
          limiter.port.onmessage = (e) => onLimiterMessage(e.data);
          master.disconnect(); master.connect(limiter); limiter.connect(c.destination);
          if (meter) { try { fallback?.output.disconnect(meter); } catch { /* not connected */ } limiter.connect(meter); }
          if (fallback) { try { fallback.output.disconnect(); } catch { /* gone */ } }
        }).catch(() => { /* fallback chain stays */ });
      }
      player = createMusicPlayer({ getCtx: () => (disposed ? null : ctx), out: musicBus, load: loadTrack, tight });
    }
    if (ctx.state !== "running" && !hidden) ctx.resume?.().catch?.(() => {});
    return ctx;
  }

  function onLimiterMessage(m) {
    if (m?.type === "stats") { limiterStats = m.stats; const w = statsWaiters; statsWaiters = []; for (const f of w) f(m.stats); }
    else if (m?.type === "window") { const w = windowWaiters; windowWaiters = []; for (const f of w) f(m.stats); }
    else if (m?.type === "pcm" && recording) { recording.chunks.push(m.pcm); recording.frames += m.pcm.length / 2; }
  }

  const decode = (bytes) => new Promise((resolve, reject) => { const p = ctx.decodeAudioData(bytes, resolve, reject); p?.then?.(resolve, reject); });
  // keep: music. The compressed loop stays (0.7-1 MB each, 2.2-2.5 MB for all three) so a phone that frees the decoded
  // track (24-31 MB) when it leaves it decodes it again from memory instead of downloading it again.
  const encoded = new Map();
  async function fetchDecode(url, keep = false) {
    const hit = keep ? encoded.get(url) : null;
    const bytes = hit ?? await fetchBytes(url);
    const size = bytes.byteLength, t = now();
    let buf;
    try { buf = await decode(keep ? bytes.slice(0) : bytes); } catch (e) { encoded.delete(url); throw e; }
    if (keep) encoded.set(url, bytes);
    return { buf, size, ms: now() - t, fetched: !hit };
  }

  // A09 track in the format the cues proved (else the browser's first), then the other one if decoding fails here.
  async function loadTrack(track) {
    const order = load.format ? [load.format, ...pickFormats(canPlay).filter((f) => f !== load.format)] : pickFormats(canPlay);
    let last = new Error("no format");
    for (const f of order) {
      const url = urlFor(TRACKS[track].file, f);
      if (!url) continue;
      try { const r = await fetchDecode(url, true); return { ...r, bytes: r.size, format: f }; } catch (e) { last = e; }
    }
    throw last;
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
      gain.gain.value = MIX_POLICY.cues[cue][2]; gain.connect(sfxBus);
      const s = ctx.createBufferSource(); s.buffer = buf; s.connect(gain); s.start(); srcs = [s];
    } else { gain.gain.value = 1; gain.connect(sfxBus); srcs = CUES[cue].map((n) => synthNote(gain, n)); } // fallback, through the same protected bus
    const n = { gain, srcs, left: srcs.length };
    nodes.set(voice, n);
    for (const s of srcs) s.onended = () => { try { s.disconnect(); } catch { /* gone */ } if (--n.left === 0) { nodes.delete(voice); mixer.release(voice); try { gain.disconnect(); } catch { /* gone */ } } };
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
    // A09 ducking starts with the cue itself: realtime has no look-ahead, and a warning is never delayed to fake one.
    if (PRIORITY_CUES.includes(cue)) player?.duck(durMs / 1000);
    return true;
  }

  function stopAll() { for (const v of [...nodes.keys()]) { stopVoice(v, 0); nodes.delete(v); } mixer.reset(); }

  // A09 track from musicDirector.js ("menu" | "lobby" | "match" | null). Never plays, nor fetches, while sound is off or
  // the music level is 0; never creates the AudioContext on its own (that waits for the first gesture-driven call).
  function setMusic(track) {
    const t = track && on() && level("music") > 0 && !hidden ? track : null;
    if (!ctx && !t) return Promise.resolve(false);
    if (!context()) return Promise.resolve(false);
    return player.set(t);
  }

  function limiterSnapshot(reset = false) {
    if (!limiter) return Promise.resolve(fallback ? { fallback: true } : null);
    return new Promise((ok) => { statsWaiters.push(ok); limiter.port.postMessage({ type: "stats", reset }); setTimeout(() => ok(limiterStats), 500); });
  }

  return {
    play, prepare, setMusic, stopAll,
    event(e, me = 0) { const c = cueFor(e, me); return c ? play(c, e.k !== undefined ? eventKey(e) : null) : false; },
    applyVolume() {
      if (sfxBus) sfxBus.gain.value = OUTPUT.sfxTrim * level("effects");
      if (musicBus) musicBus.gain.value = OUTPUT.musicTrim * level("music");
      if (player && (!on() || level("music") <= 0)) player.set(null);
    },
    // Pause (solo) and backgrounding: the context freezes, the music resumes where it was.
    suspend() { stopAll(); ctx?.suspend?.().catch?.(() => {}); },
    resume() { if (ctx && !hidden && on()) ctx.resume?.().catch?.(() => {}); },
    setHidden(h, stayPaused = false) { hidden = Boolean(h); if (!ctx) return; if (hidden) { stopAll(); ctx.suspend?.().catch?.(() => {}); } else if (on() && !stayPaused) ctx.resume?.().catch?.(() => {}); },
    // Company change or a fresh session: every source stops and every decoded track is freed; the context stays.
    reset() { stopAll(); player?.release(); },
    dispose() { disposed = true; stopAll(); player?.release(); buffers.clear(); encoded.clear(); const c = ctx; ctx = null; sfxBus = musicBus = master = limiter = fallback = meter = noise = player = null; c?.close?.().catch?.(() => {}); },
    // Highest absolute sample at the limiter output since the last call (only with measure: true; checks and the lab).
    peak() { if (!meter) return null; const a = new Float32Array(meter.fftSize); meter.getFloatTimeDomainData(a); for (const x of a) peak = Math.max(peak, Math.abs(x)); const p = peak; peak = 0; return p; },
    limiterStats: limiterSnapshot,
    // Lab panel: limiter activity since the previous call (its own window; the cumulative stats are untouched).
    limiterWindow() {
      if (!limiter) return Promise.resolve(fallback ? { fallback: true } : null);
      return new Promise((ok) => { windowWaiters.push(ok); limiter.port.postMessage({ type: "window" }); setTimeout(() => ok(null), 500); });
    },
    // Labs only: records the limiter output (16-bit PCM, context rate). stop -> { sampleRate, frames, pcm: Int16Array }.
    record(onOff) {
      if (!limiter) return null;
      if (onOff) { recording = { chunks: [], frames: 0 }; limiter.port.postMessage({ type: "record", on: true }); return true; }
      limiter.port.postMessage({ type: "record", on: false });
      return new Promise((ok) => setTimeout(() => {
        const r = recording; recording = null;
        const pcm = new Int16Array((r?.frames ?? 0) * 2); let o = 0; for (const c of r?.chunks ?? []) { pcm.set(c, o); o += c.length; }
        ok({ sampleRate: ctx?.sampleRate ?? 48000, frames: r?.frames ?? 0, pcm });
      }, 250));
    },
    stats: () => {
      const c = mixer.counts(now()), m = player?.stats() ?? null;
      return {
        hasContext: Boolean(ctx), state: ctx?.state ?? null, sampleRate: ctx?.sampleRate ?? null,
        voices: c.logical, tails: c.tails, physical: nodes.size, load: { ...load, failed: [...load.failed] }, buffers: buffers.size,
        decodedBytes: [...buffers.values()].reduce((n, b) => n + (b.length * b.numberOfChannels * 4 || 0), 0),
        music: m, nodes: nodes.size * 2 + (m?.nodes ?? 0) + (ctx ? 4 : 0), mixer: mixer.stats(),
        limiter: limiter ? "worklet" : fallback ? "fallback" : ctx ? "none" : null, limiterStats,
        latency: ctx ? { lookaheadMs: limiter ? OUTPUT.lookaheadMs : 0, baseMs: (ctx.baseLatency ?? 0) * 1000, outputMs: (ctx.outputLatency ?? 0) * 1000 } : null,
      };
    },
  };
}
