// Tiny synthesized sound effects for MirAI's game (Web Audio, no files). The audio context is created on the
// first call, which always follows a tap or key press, as browsers require. The mute choice is kept on the device.
const KEY = "runly.mirai.game.muted";
let ctx = null;
let muted = false;
try { muted = globalThis.localStorage?.getItem(KEY) === "1"; } catch { muted = false; }

export const isMuted = () => muted;
export function setMuted(value) {
  muted = Boolean(value);
  try { globalThis.localStorage?.setItem(KEY, muted ? "1" : "0"); } catch { /* storage unavailable: the choice lasts this session */ }
}

function audio() {
  if (!ctx) {
    const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (AC) ctx = new AC();
  }
  if (ctx?.state === "suspended") ctx.resume().catch(() => {});
  return ctx;
}

function tone({ freq, to = freq, dur = 0.1, type = "sine", gain = 0.14, at = 0 }) {
  const c = muted ? null : audio();
  if (!c) return;
  const t0 = c.currentTime + at;
  const osc = c.createOscillator();
  const amp = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (to !== freq) osc.frequency.exponentialRampToValueAtTime(to, t0 + dur);
  amp.gain.setValueAtTime(0.0001, t0);
  amp.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(amp).connect(c.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

// Each landing is a note a semitone higher than the last while the combo lasts, like climbing a keyboard.
export const sfx = {
  hop: () => tone({ freq: 480, to: 720, dur: 0.07, type: "triangle", gain: 0.08 }),
  land: (combo = 0) => tone({ freq: 330 * 2 ** (Math.min(combo, 14) / 12), dur: 0.14, type: "sine", gain: 0.18 }),
  fall: () => tone({ freq: 360, to: 60, dur: 0.5, type: "sawtooth", gain: 0.1 }),
  record: () => [523, 659, 784, 1046].forEach((f, i) => tone({ freq: f, dur: 0.16, type: "triangle", gain: 0.12, at: i * 0.09 })),
};
