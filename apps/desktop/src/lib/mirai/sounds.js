// Shared MirAI sound service (character + game). Off by default; nothing is fetched or decoded until a sound is actually
// played after a user gesture. Preferences live on the device; the existing game mute key (`runly.mirai.game.muted`) still
// silences the game channel. Pure core: the AudioContext, storage and file loader are injected, so it is testable.
export const PREF_KEY = "runly.mirai.sound.v1";
export const LEGACY_MUTE_KEY = "runly.mirai.game.muted";

export const CHANNELS = Object.freeze(["character", "game"]);
export const SOUNDS = Object.freeze({
  greeting: { channel: "character", label: "Saludo" }, tap: { channel: "character", label: "Toque" },
  success: { channel: "character", label: "Éxito" }, celebration: { channel: "character", label: "Celebración" },
  error: { channel: "character", label: "Error" },
  jump: { channel: "game", label: "Salto" }, land: { channel: "game", label: "Aterrizaje" }, combo: { channel: "game", label: "Combo" },
  defeat: { channel: "game", label: "Derrota" }, record: { channel: "game", label: "Récord" },
});

// mix: per-kind levels inside the game channel (Runly Games, F06-P): music loops and effects. Games without music ignore it.
export const MIX_KINDS = Object.freeze(["music", "effects"]);
const DEFAULTS = Object.freeze({ enabled: false, volume: 0.35, channels: { character: true, game: true }, mix: { music: 1, effects: 1 } });
const clamp01 = (n, d = DEFAULTS.volume) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : d);
// Gain a game applies for one kind: the general volume times that kind's level.
export const mixGain = (prefs, kind) => (prefs?.volume ?? DEFAULTS.volume) * (prefs?.mix?.[kind] ?? 1);

export function createMiraiSounds({ storage = globalThis.localStorage, createContext, fetchSound, maxVoices = 3, minGapMs = 70, now = () => Date.now() }) {
  let prefs = readPrefs();
  let ctx = null, master = null, buffers = new Map(), decoding = new Map(), voices = new Set(), lastAt = new Map();
  const listeners = new Set();
  const emit = () => listeners.forEach((l) => l());

  function readPrefs() {
    try {
      const p = JSON.parse(storage?.getItem(PREF_KEY) ?? "null") ?? {};
      return { enabled: p.enabled === true, volume: clamp01(p.volume ?? DEFAULTS.volume), channels: { character: p.channels?.character !== false, game: p.channels?.game !== false }, mix: { music: clamp01(p.mix?.music, 1), effects: clamp01(p.mix?.effects, 1) } };
    } catch { return { ...DEFAULTS, channels: { ...DEFAULTS.channels }, mix: { ...DEFAULTS.mix } }; }
  }
  function save() { try { storage?.setItem(PREF_KEY, JSON.stringify(prefs)); } catch { /* storage unavailable: the choice lasts this session */ } }
  const legacyMuted = () => { try { return storage?.getItem(LEGACY_MUTE_KEY) === "1"; } catch { return false; } };

  const channelOn = (channel) => prefs.channels[channel] && !(channel === "game" && legacyMuted());
  const audible = (id) => Boolean(SOUNDS[id]) && prefs.enabled && channelOn(SOUNDS[id].channel);

  // Created on the first play, which always follows a click or key press (autoplay policy).
  function audio() {
    if (!ctx) {
      ctx = createContext?.() ?? null;
      if (ctx) { master = ctx.createGain(); master.gain.value = prefs.volume; master.connect(ctx.destination); }
    }
    if (ctx?.state === "suspended") ctx.resume?.().catch?.(() => {});
    return ctx;
  }

  async function buffer(id) {
    if (buffers.has(id)) return buffers.get(id);
    if (!decoding.has(id)) {
      decoding.set(id, (async () => {
        const bytes = await fetchSound(id);
        // Older Safari only supports the callback form of decodeAudioData.
        const decoded = await new Promise((resolve, reject) => { const p = ctx.decodeAudioData(bytes, resolve, reject); p?.then?.(resolve, reject); });
        buffers.set(id, decoded);
        return decoded;
      })().finally(() => decoding.delete(id)));
    }
    return decoding.get(id);
  }

  // `preview` is an explicit click on a sound in a settings screen: it plays even while sounds are off, still at the chosen volume.
  async function play(id, { preview = false } = {}) {
    if (!SOUNDS[id] || (!preview && !audible(id))) return false;
    const t = now();
    if (t - (lastAt.get(id) ?? -Infinity) < minGapMs) return false;
    if (voices.size >= maxVoices) return false;
    if (!audio()) return false;
    lastAt.set(id, t);
    let buf;
    try { buf = await buffer(id); } catch { return false; }
    if (!ctx) return false; // disposed while decoding
    const src = ctx.createBufferSource();
    src.buffer = buf;
    // Game sounds (Saltos) are effects: their level rides on top of the general volume.
    const fx = SOUNDS[id].channel === "game" && prefs.mix.effects < 1 ? ctx.createGain() : null;
    if (fx) { fx.gain.value = prefs.mix.effects; fx.connect(master); src.connect(fx); } else src.connect(master);
    voices.add(src);
    src.onended = () => { voices.delete(src); try { src.disconnect(); fx?.disconnect(); } catch { /* already gone */ } };
    src.start();
    return true;
  }

  function stopAll() { for (const v of voices) { try { v.stop(); } catch { /* not started */ } } voices.clear(); }
  // Frees the decoded audio and the context (leaving the screen, logging out). A later play() starts afresh.
  function dispose() {
    stopAll(); buffers = new Map(); decoding = new Map(); lastAt = new Map();
    const c = ctx; ctx = null; master = null;
    c?.close?.().catch?.(() => {});
  }

  // Tab in the background: silence the voices and let the context sleep; the next play() resumes it.
  function suspend() { stopAll(); ctx?.suspend?.().catch?.(() => {}); }

  return {
    play, stopAll, dispose, suspend,
    getPrefs: () => prefs,
    isAudible: audible,
    setEnabled(v) { prefs = { ...prefs, enabled: Boolean(v) }; if (!prefs.enabled) stopAll(); save(); emit(); },
    setVolume(v) { prefs = { ...prefs, volume: clamp01(v) }; if (master) master.gain.value = prefs.volume; save(); emit(); },
    setMix(kind, v) { if (!MIX_KINDS.includes(kind)) return; prefs = { ...prefs, mix: { ...prefs.mix, [kind]: clamp01(v, 1) } }; save(); emit(); },
    setChannel(channel, v) { if (!CHANNELS.includes(channel)) return; if (v && channel === "game") { try { storage?.removeItem?.(LEGACY_MUTE_KEY); } catch { /* ignore */ } } prefs = { ...prefs, channels: { ...prefs.channels, [channel]: Boolean(v) } }; if (!v) stopAll(); save(); emit(); },
    subscribe(l) { listeners.add(l); return () => listeners.delete(l); },
    stats: () => ({ voices: voices.size, buffers: buffers.size, hasContext: Boolean(ctx) }),
  };
}
