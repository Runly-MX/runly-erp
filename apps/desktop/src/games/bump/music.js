// Runly Bump music player (F06-AFI-B). Plays the A09 loops given by musicDirector.js on the music bus.
// - Loop bounds are explicit (loopStart 0, loopEnd 80/64/60 s), never the container duration: an AAC decoder that hands
//   back encoder padding (FFmpeg gives 512 extra samples on match-loop.m4a) never reaches the seam. Seconds keep the
//   bounds right at any context sample rate (decodeAudioData resamples to the context).
// - Crossfade: 750 ms, equal power (sin/cos curves), at most two sources: a third request kills the one already leaving
//   (20 ms) and starts the new one only after it is gone. Every change carries a sequence number, so a load that finishes
//   after another change is dropped (rapid switches, close while loading, company change).
// - Ducking under priority cues: 0.38 (-8.4 dB), 35 ms attack from the moment the cue starts (no anticipation in
//   realtime), held while the cue sounds, 260 ms recovery; overlaps keep the lowest gain and the latest end.
// - Memory: decoded buffers of the live and requested tracks only; with `tight` (phones) nothing else is kept, otherwise
//   one recent track stays while fewer than two are live (a menu -> lobby -> menu round trip does not decode again).
//   Close releases everything.
// - A track that cannot be fetched or decoded leaves silence (the current track fades out); the game is never blocked.
import { TRACKS } from "./musicDirector.js";

export const XFADE_S = 0.75, KILL_S = 0.02;
export const DUCK = Object.freeze({ gain: 0.38, attackS: 0.035, releaseS: 0.26 });
const CURVE_IN = new Float32Array(65).map((_, i) => Math.sin((i / 64) * (Math.PI / 2)));
const CURVE_OUT = new Float32Array(65).map((_, i) => Math.cos((i / 64) * (Math.PI / 2)));

// getCtx() -> AudioContext | null; out: AudioNode the music feeds; load(track) -> Promise<{ buf, bytes, ms, format }>.
export function createMusicPlayer({ getCtx, out, load, tight = false }) {
  const chains = []; // { track, src, inG, outG, killG, state: "on" | "out" | "killed", startAt, stopAt }
  const buffers = new Map(), pending = new Map(), lru = [];
  let seq = 0, want = null, duckNode = null, duckUntil = 0, duckTarget = 1;
  const stats = { transitions: 0, superseded: 0, failures: [], loads: {}, maxSources: 0, ducks: 0, duckOverlaps: 0, released: 0 };

  function duckGain(ctx) {
    if (!duckNode) { duckNode = ctx.createGain(); duckNode.gain.value = 1; duckNode.connect(out); }
    return duckNode;
  }
  const live = () => chains.filter((c) => c.state !== "killed" && c.state !== "ended");
  const current = () => chains.find((c) => c.state === "on") ?? null;

  function getBuffer(track) {
    if (buffers.has(track)) return Promise.resolve(buffers.get(track));
    if (!pending.has(track)) {
      pending.set(track, load(track).then((r) => {
        pending.delete(track);
        const b = r.buf;
        stats.loads[track] = { bytes: r.bytes, fetched: r.fetched ?? true, decodeMs: Math.round(r.ms), format: r.format, frames: b.length, sampleRate: b.sampleRate, channels: b.numberOfChannels, expectedFrames: Math.round(TRACKS[track].seconds * b.sampleRate), extraFrames: b.length - Math.round(TRACKS[track].seconds * b.sampleRate) };
        buffers.set(track, b); touch(track);
        return b;
      }, (e) => { pending.delete(track); throw e; }));
    }
    return pending.get(track);
  }
  function touch(track) { const i = lru.indexOf(track); if (i >= 0) lru.splice(i, 1); lru.push(track); }
  function prune() {
    const keep = new Set(live().map((c) => c.track));
    if (want) keep.add(want);
    // Desktop keeps one recent track beside the live ones, two decoded tracks at most (about 55 MB at 48 kHz stereo).
    if (!tight && keep.size < 2) { const extra = [...lru].reverse().find((t) => !keep.has(t)); if (extra) keep.add(extra); }
    for (const t of [...buffers.keys()]) if (!keep.has(t)) { buffers.delete(t); lru.splice(lru.indexOf(t), 1); stats.released++; }
  }

  function startChain(ctx, track, buf, at) {
    const src = ctx.createBufferSource(), inG = ctx.createGain(), outG = ctx.createGain(), killG = ctx.createGain();
    src.buffer = buf; src.loop = true; src.loopStart = 0; src.loopEnd = Math.min(TRACKS[track].seconds, buf.duration);
    src.connect(inG); inG.connect(outG); outG.connect(killG); killG.connect(duckGain(ctx));
    inG.gain.setValueAtTime(0, at); inG.gain.setValueCurveAtTime(CURVE_IN, at, XFADE_S);
    const c = { track, src, inG, outG, killG, state: "on", startAt: at, stopAt: Infinity };
    src.onended = () => { c.state = "ended"; for (const n of [src, inG, outG, killG]) { try { n.disconnect(); } catch { /* gone */ } } chains.splice(chains.indexOf(c), 1); prune(); };
    src.start(at, 0);
    chains.push(c);
    return c;
  }
  function fadeOut(c, at) {
    c.state = "out"; c.stopAt = at + XFADE_S;
    c.outG.gain.setValueCurveAtTime(CURVE_OUT, at, XFADE_S);
    try { c.src.stop(c.stopAt + 0.01); } catch { /* not started */ }
  }
  function kill(c, t) {
    c.state = "killed"; c.stopAt = t + KILL_S;
    c.killG.gain.setValueAtTime(1, t); c.killG.gain.linearRampToValueAtTime(0, t + KILL_S);
    try { c.src.stop(t + KILL_S + 0.002); } catch { /* not started */ }
  }

  // track: "menu" | "lobby" | "match" | null. -> Promise<boolean> (true when this call changed what plays).
  async function set(track) {
    const my = ++seq;
    want = track;
    const ctx = getCtx();
    if (!ctx) return false;
    if (!track) { const t = ctx.currentTime; for (const c of live()) if (c.state === "on") fadeOut(c, t); return true; }
    if (current()?.track === track) return false;
    let buf;
    try { buf = await getBuffer(track); } catch (e) {
      stats.failures.push(`${track}: ${String(e?.message ?? e).slice(0, 60)}`);
      if (my === seq) { const t = ctx.currentTime; for (const c of live()) if (c.state === "on") fadeOut(c, t); } // silent fallback
      return false;
    }
    if (my !== seq || getCtx() !== ctx) { stats.superseded++; return false; }
    if (current()?.track === track) return false;
    const t = ctx.currentTime;
    let at = t;
    for (const c of live()) if (c.state === "out") { kill(c, t); at = t + KILL_S + 0.005; }
    const cur = current();
    if (cur) fadeOut(cur, at);
    startChain(ctx, track, buf, at);
    touch(track);
    stats.transitions++;
    stats.maxSources = Math.max(stats.maxSources, chains.filter((c) => c.stopAt > at).length);
    prune();
    return true;
  }

  // A priority cue started now and lasts `seconds`.
  function duck(seconds, gain = DUCK.gain) {
    const ctx = getCtx();
    if (!ctx || !live().length) return;
    const g = duckGain(ctx).gain, t = ctx.currentTime, v = g.value;
    const ducked = duckUntil > t;
    if (ducked) stats.duckOverlaps++;
    stats.ducks++;
    duckTarget = ducked ? Math.min(duckTarget, gain) : gain;
    duckUntil = Math.max(duckUntil, t + seconds);
    g.cancelScheduledValues(t); g.setValueAtTime(v, t);
    if (v > duckTarget) g.linearRampToValueAtTime(duckTarget, t + Math.max(0.001, (DUCK.attackS * (v - duckTarget)) / (1 - duckTarget)));
    g.setValueAtTime(duckTarget, duckUntil); g.linearRampToValueAtTime(1, duckUntil + DUCK.releaseS);
  }

  // Stop at once and free every buffer (close, company change). The player stays usable.
  function release() {
    seq++; want = null;
    const ctx = getCtx(), t = ctx?.currentTime ?? 0;
    for (const c of live()) kill(c, t);
    for (const c of [...chains]) { try { c.src.stop(); } catch { /* ended */ } }
    stats.released += buffers.size; buffers.clear(); lru.length = 0; pending.clear();
    if (duckNode) { try { duckNode.disconnect(); } catch { /* gone */ } duckNode = null; }
    duckUntil = 0; duckTarget = 1;
  }

  return {
    set, duck, release,
    want: () => want,
    stats: () => ({
      ...stats, failures: [...stats.failures], loads: { ...stats.loads },
      playing: current()?.track ?? null, ducked: duckUntil > (getCtx()?.currentTime ?? 0), sources: live().length, nodes: live().length * 4 + (duckNode ? 1 : 0),
      buffers: [...buffers.keys()], decodedBytes: [...buffers.values()].reduce((n, b) => n + b.length * b.numberOfChannels * 4, 0),
    }),
  };
}
