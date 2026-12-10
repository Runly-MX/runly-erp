// Runly Bump lab diagnostics (F06-FRC). On only inside the authorised device lab: its runtime-config.js carries
// RUNLY_LAB_ID, which no real instance serves. Off everywhere else: no collector, no panel, no listeners.
// Cost: frame() and sim() are a few array writes per frame into fixed rings; the panel reads snapshot() at 2 Hz.
// Nothing here changes the match: it only reads timings and the stats the audio, sync and connection already keep.
// The JSON report never carries ids of people, companies or rooms, tokens or cookies.
import { runtimeConfig } from "../../lib/runtimeConfig.js";

export const labDiagnosticsOn = () => {
  try { return Boolean(runtimeConfig?.RUNLY_LAB_ID) && globalThis.localStorage?.getItem("runly.games.labs") === "1"; } catch { return false; }
};

const RING = 600; // about 10 s of frames at 60 fps
const LONG_FRAME_MS = 50;
const pct = (arr, n, p) => { if (!n) return null; const s = Array.from(arr.subarray(0, n)).sort((a, b) => a - b); return s[Math.min(n - 1, Math.floor((n - 1) * p))]; };
const round = (v, d = 1) => (Number.isFinite(v) ? +v.toFixed(d) : null);

export function createDiagnostics({ now = () => performance.now(), clock = () => Date.now() } = {}) {
  const frames = new Float32Array(RING), sims = new Float32Array(RING), renders = new Float32Array(RING);
  let fi = 0, fn = 0, si = 0, sn = 0, ri = 0, rn = 0;
  const startedAt = clock(), t0 = now();
  const total = { frames: 0, frameMs: 0, longFrames: 0, simSteps: 0, maxFrameMs: 0 };
  const errors = [], net = [], audio = [];
  let lastSnapshots = -1, lastServerAt = null, netStatus = null, snapRate = 0, snapWindow = { at: t0, count: null };

  const onError = (e) => { if (errors.length < 50) errors.push({ at: round((now() - t0) / 1000, 2), kind: e.type, message: String(e.message ?? e.reason?.message ?? e.reason ?? "").slice(0, 160) }); };
  globalThis.addEventListener?.("error", onError);
  globalThis.addEventListener?.("unhandledrejection", onError);

  return {
    // ms since the previous animation frame (only while a match is on screen).
    frame(ms) {
      if (!(ms > 0 && ms < 2000)) return;
      frames[fi] = ms; fi = (fi + 1) % RING; fn = Math.min(RING, fn + 1);
      total.frames++; total.frameMs += ms; total.maxFrameMs = Math.max(total.maxFrameMs, ms);
      if (ms > LONG_FRAME_MS) total.longFrames++;
    },
    sim(ms, steps = 1) { sims[si] = ms; si = (si + 1) % RING; sn = Math.min(RING, sn + 1); total.simSteps += steps; },
    render(ms) { renders[ri] = ms; ri = (ri + 1) % RING; rn = Math.min(RING, rn + 1); },
    // Sampled at 2 Hz by the panel: connection and sync stats of the online run, if any.
    observeNet(run) {
      const conn = run?.conn, sync = run?.sync, t = now();
      const status = conn?.status ?? null;
      if (status !== netStatus) { if (net.length < 200) net.push({ at: round((t - t0) / 1000, 2), status, reason: conn?.reason ?? null }); netStatus = status; }
      const snaps = sync?.stats?.snapshots ?? 0;
      if (snaps !== lastSnapshots) { if (lastSnapshots >= 0 && snaps > lastSnapshots) lastServerAt = t; lastSnapshots = snaps; }
      if (snapWindow.count === null) snapWindow = { at: t, count: snaps };
      else if (t - snapWindow.at >= 1000) { snapRate = (snaps - snapWindow.count) / ((t - snapWindow.at) / 1000); snapWindow = { at: t, count: snaps }; }
    },
    noteAudio(entry) { if (audio.length < 200) audio.push({ at: round((now() - t0) / 1000, 2), ...entry }); },
    snapshot(ctx = {}) {
      const avgFrame = total.frames ? total.frameMs / total.frames : 0;
      const recentFps = fn ? 1000 / (Array.from(frames.subarray(0, fn)).reduce((a, b) => a + b, 0) / fn) : null;
      const run = ctx.run, conn = run?.conn, sync = run?.sync?.stats;
      const t = now();
      return {
        seconds: round((t - t0) / 1000, 1),
        graphics: {
          fps: round(recentFps), fpsAvg: round(avgFrame ? 1000 / avgFrame : null), p50: round(pct(frames, fn, 0.5)), p95: round(pct(frames, fn, 0.95)), p99: round(pct(frames, fn, 0.99)),
          longFrames: total.longFrames, maxFrameMs: round(total.maxFrameMs), renderP95Ms: round(pct(renders, rn, 0.95), 2),
          ...ctx.graphics,
        },
        simulation: { stepP95Ms: round(pct(sims, sn, 0.95), 3), steps: total.simSteps, ...ctx.simulation },
        network: run?.online ? {
          status: conn?.status ?? null, rttMs: round(conn?.stats?.rtt ?? null, 0), reconnects: conn?.stats?.reconnects ?? 0, connects: conn?.stats?.connects ?? 0,
          snapshotsPerSecond: round(snapRate), snapshots: sync?.snapshots ?? 0, corrections: sync?.corrections ?? 0, correctionMax: round(sync?.correctionMax ?? 0, 3),
          snaps: sync?.snaps ?? 0, ackAvgMs: sync?.acks ? round(sync.ackMsSum / sync.acks, 0) : null, ackMaxMs: round(sync?.ackMsMax ?? null, 0),
          lastServerMsAgo: lastServerAt === null ? null : round(t - lastServerAt, 0),
        } : null,
        audio: ctx.audio ?? null,
      };
    },
    // human: the manual observations form, kept apart from every automatic value.
    report({ ctx = {}, human = null, env = {} } = {}) {
      return {
        format: "runly-bump-lab-session/1",
        note: "Automatic values were measured by this browser on this device. 'human' holds what the tester wrote; nothing in it is measured.",
        candidate: { version: env.version ?? null, sha: env.sha ?? null, labId: env.labId ?? null },
        startedAt: new Date(startedAt).toISOString(), exportedAt: new Date(clock()).toISOString(),
        device: env.device ?? null,
        automatic: this.snapshot(ctx),
        events: { network: net, audio, errors },
        unavailable: env.unavailable ?? [],
        human,
      };
    },
    dispose() { globalThis.removeEventListener?.("error", onError); globalThis.removeEventListener?.("unhandledrejection", onError); },
  };
}

// What the browser lets us know about the device, without fingerprinting beyond what the report needs.
export async function deviceInfo() {
  const n = globalThis.navigator ?? {}, s = globalThis.screen ?? {};
  const ua = n.userAgentData;
  let battery = null;
  try { if (n.getBattery) { const b = await n.getBattery(); battery = { level: round(b.level, 2), charging: b.charging }; } } catch { /* not allowed */ }
  return {
    userAgent: String(n.userAgent ?? "").slice(0, 200),
    platform: ua?.platform ?? n.platform ?? null, mobile: ua?.mobile ?? /Mobi|Android|iPhone|iPad/.test(n.userAgent ?? ""),
    viewport: { width: globalThis.innerWidth ?? null, height: globalThis.innerHeight ?? null }, screen: { width: s.width ?? null, height: s.height ?? null },
    dpr: globalThis.devicePixelRatio ?? 1, orientation: s.orientation?.type ?? null, cores: n.hardwareConcurrency ?? null, memoryGb: n.deviceMemory ?? null,
    touch: (n.maxTouchPoints ?? 0) > 0, secureContext: Boolean(globalThis.isSecureContext), audioWorklet: typeof globalThis.AudioWorkletNode === "function",
    battery,
  };
}
