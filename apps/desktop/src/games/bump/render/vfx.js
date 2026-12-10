// Runly Bump premium effects (F06-AVI, A07 VFX Collection V1 RC1): impact burst (A4), universal Brace shimmer (A4b) and
// winner celebration (A6). Cosmetic only: fed by the same confirmed sim events as the sounds (offline ticks, server
// events online; the client prediction emits none), never writes the state. Timing is real elapsed time, never a count
// of rendered frames, so a low frame rate skips frames instead of stretching an effect. No React and no DOM here.

// Contract timings (manifest.json of the collection): frames per strip, duration, loop.
export const FX = Object.freeze({
  impact: { frames: 6, ms: 100, loop: false },
  brace: { frames: 6, ms: 120, loop: true },
  celebration: { frames: 8, ms: 800, loop: false },
});

// Strip frame for an effect `elapsedMs` after it started -> index, or -1 when it is over (one-shot effects).
export function fxFrame(kind, elapsedMs) {
  const d = FX[kind];
  if (!d || !(elapsedMs >= 0)) return -1;
  if (d.loop) elapsedMs %= d.ms;
  else if (elapsedMs >= d.ms) return -1;
  return Math.min(d.frames - 1, Math.floor((elapsedMs * d.frames) / d.ms));
}

// One key per confirmed event: the tick it happened on (stamped by the caller) plus its type and the slots involved.
export const eventKey = (e) => `${e.k ?? ""}|${e.type}|${e.by ?? e.slot ?? e.a ?? ""}|${e.target ?? e.b ?? e.winner ?? ""}|${e.round ?? ""}`;

const SEEN_MAX = 256, SEEN_TTL_MS = 10000;

export function createVfx() {
  const seen = new Map(); // event key -> time, pruned by age and size (never grows for the whole match)
  const active = []; // { kind, at, a, b, slot, pos }
  let lastRoundWinner = null;

  function admit(e, nowMs) {
    const key = eventKey(e);
    if (seen.has(key)) return false;
    seen.set(key, nowMs);
    if (seen.size > SEEN_MAX) for (const [k, t] of seen) if (nowMs - t > SEEN_TTL_MS || seen.size > SEEN_MAX) seen.delete(k); else break;
    return true;
  }

  // A confirmed sim event. Impacts on a Bump that connects (hit) or two Bumps meeting (clash). Celebration for the
  // winner of a round, and at the match end only when the match winner is not the one just celebrated for that round.
  function onEvent(e, nowMs) {
    if (e.type === "countdown") { active.length = 0; return; }
    if (e.type !== "hit" && e.type !== "clash" && e.type !== "roundEnd" && e.type !== "matchEnd") return;
    if (!admit(e, nowMs)) return;
    if (e.type === "hit" || e.type === "clash") active.push({ kind: "impact", at: nowMs, a: e.by ?? e.a, b: e.target ?? e.b, pos: null });
    else {
      const winner = Number.isInteger(e.winner) && e.winner >= 0 ? e.winner : null;
      const repeat = e.type === "matchEnd" && winner === lastRoundWinner; // the final round already celebrated them
      if (e.type === "roundEnd") lastRoundWinner = winner;
      if (winner === null || repeat) return;
      for (let i = active.length - 1; i >= 0; i--) if (active[i].kind === "celebration") active.splice(i, 1);
      active.push({ kind: "celebration", at: nowMs, created: nowMs, slot: winner });
    }
    if (active.length > 24) active.splice(0, active.length - 24);
  }

  // Live effects at `nowMs` (finished ones are dropped). Impacts freeze their contact point on first use.
  function live(nowMs) {
    for (let i = active.length - 1; i >= 0; i--) if (fxFrame(active[i].kind, nowMs - active[i].at) < 0) active.splice(i, 1);
    return active;
  }

  return {
    onEvent, live,
    hasCelebration: () => active.some((f) => f.kind === "celebration"),
    reset() { active.length = 0; seen.clear(); lastRoundWinner = null; },
    stats: () => ({ active: active.length, seen: seen.size }),
  };
}
