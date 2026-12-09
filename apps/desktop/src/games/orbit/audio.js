// Orbit sound: short effects and one ambient loop per region, Web Audio. Gated by the shared MirAI sound preference (off by
// default, the same "game" channel Saltos uses), so one switch rules every game. Nothing is fetched until sound is on and a
// sound is played after a gesture. suspend() on pause/background, dispose() on close (closes the AudioContext).
import { assetUrl } from "./assets.js";
import { mixGain } from "../../lib/mirai/sounds.js";

const EFFECTS = { launch: "launch", capture: "capture", perfect: "perfect", star: "star", crystal: "crystal", shield: "shield", shieldHit: "shield", magnet: "magnet", warp: "time-warp", impact: "impact", defeat: "defeat", record: "record", region: "region", lowEnergy: "low-energy", pause: "pause", resume: "resume" };
const AMBIENT_GAIN = 0.28;
// Ogg Vorbis where the browser plays it (Chromium, Firefox); MP3 elsewhere (older Safari/iOS). Only one set is fetched.
const canOgg = () => { try { return Boolean(globalThis.Audio && new Audio().canPlayType('audio/ogg; codecs="vorbis"')); } catch { return false; } };
// Length of the WAV masters of the loops: an MP3 decoder that keeps the encoder delay gets explicit loop points.
const LOOP_S = 16;
const MP3_DELAY_S = 1105 / 22050; // LAME delay at the masters 22.05 kHz
const FADE_S = 1.5;

export function createOrbitAudio(prefsSource, { createContext = () => { const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext; return AC ? new AC() : null; } } = {}) {
  // Two buses under the destination: effects and the ambient music, each at general volume x its mix level.
  let ctx = null, master = null, music = null, ambient = null, disposed = false, ext = null;
  const buffers = new Map(), lastAt = new Map(), voices = new Set();
  const on = () => { const p = prefsSource.getPrefs(); return p.enabled && p.channels?.game !== false; };

  function context() {
    if (disposed) return null;
    if (!ctx) { ctx = createContext(); if (!ctx) return null; master = ctx.createGain(); music = ctx.createGain(); master.connect(ctx.destination); music.connect(ctx.destination); applyVolume(); }
    if (ctx.state !== "running") ctx.resume?.().catch?.(() => {}); // "suspended", or iOS "interrupted" after a call
    return ctx;
  }
  function buffer(file) {
    if (!buffers.has(file)) {
      ext ??= canOgg() ? "ogg" : "mp3";
      const url = assetUrl(`audio/${file}.${ext}`);
      const p = (url ? fetch(url).then((r) => r.arrayBuffer()) : Promise.reject(new Error("missing")))
        .then((bytes) => new Promise((resolve, reject) => { const d = ctx.decodeAudioData(bytes, resolve, reject); d?.then?.(resolve, reject); }))
        .catch(() => { buffers.delete(file); return null; }); // undecodable (e.g. no Ogg support): silent, retried later
      buffers.set(file, p);
    }
    return buffers.get(file);
  }

  async function play(event) {
    const file = EFFECTS[event];
    if (!file || !on() || document.hidden) return;
    const now = performance.now();
    if (now - (lastAt.get(file) ?? -1e9) < 60 || voices.size >= 4) return;
    lastAt.set(file, now);
    if (!context()) return;
    const buf = await buffer(file);
    if (!buf || !ctx || disposed) return;
    const src = ctx.createBufferSource();
    src.buffer = buf; src.connect(master); voices.add(src);
    src.onended = () => { voices.delete(src); try { src.disconnect(); } catch { /* gone */ } };
    src.start();
  }

  function fadeOut(a, seconds) {
    if (!a || !ctx) return;
    const t = ctx.currentTime;
    try { a.gain.gain.cancelScheduledValues(t); a.gain.gain.setValueAtTime(a.gain.gain.value, t); a.gain.gain.linearRampToValueAtTime(0, t + seconds); a.src.stop(t + seconds + 0.05); } catch { /* already stopped */ }
  }

  // Starts (or crossfades to) the ambient loop of a region; same region = no-op.
  async function setAmbient(region) {
    if (!on() || document.hidden || ambient?.region === region) return;
    if (!context()) return;
    const prev = ambient;
    ambient = { region, src: null, gain: null };
    const mine = ambient;
    const buf = await buffer(`ambient-${region}`);
    if (!buf || disposed || ambient !== mine) return;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(AMBIENT_GAIN, ctx.currentTime + FADE_S);
    gain.connect(music);
    const src = ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    if (buf.duration - LOOP_S > 0.02) { src.loopStart = MP3_DELAY_S; src.loopEnd = MP3_DELAY_S + LOOP_S; } // no click at the seam
    src.connect(gain); src.start();
    mine.src = src; mine.gain = gain;
    fadeOut(prev, FADE_S);
  }

  function applyVolume() { const p = prefsSource.getPrefs(); if (master) master.gain.value = mixGain(p, "effects"); if (music) music.gain.value = mixGain(p, "music"); }

  function stopAll() {
    for (const v of voices) { try { v.stop(); } catch { /* not started */ } }
    voices.clear();
    if (ambient) { fadeOut(ambient, 0.2); ambient = null; }
  }

  return {
    play,
    setAmbient,
    stopAll,
    applyVolume,
    suspend() { stopAll(); ctx?.suspend?.().catch?.(() => {}); },
    dispose() { disposed = true; stopAll(); buffers.clear(); const c = ctx; ctx = null; master = null; music = null; c?.close?.().catch?.(() => {}); },
    stats: () => ({ hasContext: Boolean(ctx), voices: voices.size, ambient: ambient?.region ?? null, buffers: buffers.size }),
  };
}
