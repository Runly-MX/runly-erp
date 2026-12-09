// Client sync for bump-net/1 (F04 spec §5), DOM-free so the browser client and the network lab run the same code.
// Own player: predicted world = last server state + replay of own inputs the server has not acknowledged yet; the visible
// position carries a correction offset that decays, so a correction never jumps. Remote players: interpolated between
// the two server snapshots around (newest - INTERP_TICKS). The renderer reads compose(); it never sees the wire.
import { restore } from "../snapshot.js";
import { setInput, takeEvents } from "../sim.js";
import { stepMatch } from "../modes/last-bump-standing.js";

export const INTERP_TICKS = 6; // 100 ms at 60 Hz
const TICK_MS = 1000 / 60;
const CORRECTION_TAU_MS = 100;
const SNAP_DISTANCE = 1.5; // bigger corrections (round start, respawn) are applied at once
const MAX_PENDING = 120;
const MAX_HISTORY = 12;

export function createSync({ slot = null } = {}) {
  let world = null; // predicted world (own slot) or the server state (spectator)
  let pending = []; // own input frames not acknowledged yet
  const history = []; // [{ tick, at, players }]
  let clockOffset = null; // local ms - server tick * TICK_MS, lowest seen (least delayed sample)
  let ox = 0, oy = 0, lastDecay = null;
  const stats = { snapshots: 0, corrections: 0, correctionSum: 0, correctionMax: 0, snaps: 0, replayed: 0, replayMax: 0, acks: 0, ackMsSum: 0, ackMsMax: 0 };

  const own = () => (slot !== null && world ? world.players[slot] : null);

  function onServer(serverState, nowMs) {
    stats.snapshots++;
    history.push({ tick: serverState.mode?.tick ?? serverState.tick, at: nowMs, players: serverState.players.map((p) => ({ ...p })) });
    if (history.length > MAX_HISTORY) history.shift();
    const sample = nowMs - history[history.length - 1].tick * TICK_MS;
    clockOffset = clockOffset === null || sample < clockOffset ? sample : clockOffset + 0.02 * (sample - clockOffset);

    const before = own();
    const bx = before?.x, by = before?.y;
    const prevRound = world?.mode?.round;
    world = restore(serverState);
    if (slot === null || !world.players[slot]) return;
    const ack = world.players[slot].lastSeq;
    // Input-to-confirmation: how long an own input waits for the server to include it (the prediction shows it at once).
    const t = performance.now();
    for (const f of pending) if (f.seq <= ack) { const d = t - f.at; stats.acks++; stats.ackMsSum += d; stats.ackMsMax = Math.max(stats.ackMsMax, d); }
    pending = pending.filter((f) => f.seq > ack);
    for (const f of pending) { setInput(world, slot, f); stepMatch(world); }
    takeEvents(world);
    stats.replayed += pending.length; stats.replayMax = Math.max(stats.replayMax, pending.length);
    const p = world.players[slot];
    if (bx === undefined) return;
    const dx = bx + ox - p.x, dy = by + oy - p.y;
    const d = Math.hypot(bx - p.x, by - p.y);
    // Round-start placement and falls are server teleports, not prediction errors.
    const teleport = prevRound !== world.mode?.round || p.state === "falling" || p.state === "out" || p.state === "respawn";
    if (teleport) { ox = 0; oy = 0; return; }
    if (d > 1e-3) { stats.corrections++; stats.correctionSum += d; stats.correctionMax = Math.max(stats.correctionMax, d); }
    if (Math.hypot(dx, dy) > SNAP_DISTANCE) { ox = 0; oy = 0; stats.snaps++; } else { ox = dx; oy = dy; }
  }

  // One local 60 Hz tick with the own frame. -> local events (prediction only, for immediate feedback).
  function localTick(frame) {
    if (!world || slot === null || !world.players[slot]) return [];
    pending.push({ ...frame, at: performance.now() });
    if (pending.length > MAX_PENDING) pending.shift();
    setInput(world, slot, frame);
    stepMatch(world);
    return takeEvents(world);
  }

  function interpolated(nowMs) {
    if (!history.length) return null;
    const renderTick = (nowMs - clockOffset) / TICK_MS - INTERP_TICKS;
    let a = history[0], b = history[0];
    for (let i = 0; i < history.length; i++) {
      if (history[i].tick <= renderTick) a = history[i];
      if (history[i].tick >= renderTick) { b = history[i]; break; }
      b = history[i];
    }
    const span = b.tick - a.tick;
    const k = span > 0 ? Math.min(1, Math.max(0, (renderTick - a.tick) / span)) : 1;
    return a.players.map((pa, i) => {
      const pb = b.players[i] ?? pa;
      return { ...pa, x: pa.x + (pb.x - pa.x) * k, y: pa.y + (pb.y - pa.y) * k, fx: pa.fx + (pb.fx - pa.fx) * k, fy: pa.fy + (pb.fy - pa.fy) * k };
    });
  }

  // State for the renderer: predicted world, own body with its decaying correction, remote bodies interpolated.
  function compose(nowMs) {
    if (!world) return null;
    if (lastDecay !== null) { const f = Math.exp(-(nowMs - lastDecay) / CORRECTION_TAU_MS); ox *= f; oy *= f; }
    lastDecay = nowMs;
    const remote = interpolated(nowMs);
    const players = world.players.map((p, i) => {
      if (i === slot) return Math.abs(ox) + Math.abs(oy) > 1e-4 ? { ...p, x: p.x + ox, y: p.y + oy } : p;
      return remote?.[i] ?? p;
    });
    return { ...world, players };
  }

  // Focus came back or the socket resumed: forget prediction, start again from the next server state.
  function reset() { pending = []; ox = 0; oy = 0; history.length = 0; clockOffset = null; }

  return { onServer, localTick, compose, reset, stats, slot, get world() { return world; }, get pending() { return pending.length; } };
}
