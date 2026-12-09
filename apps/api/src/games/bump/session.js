// Authoritative Last Bump Standing match (F04 spec §3-§5, §7). Runs the shared F03 mode and bots unchanged at 60 Hz with a
// drift-compensated loop, consumes one queued input frame per human slot per tick, sends a snapshot every 3 ticks
// (keyframe or delta per socket) and reports the result. Nothing a client sends besides input frames reaches the sim.
import { setInput, takeEvents, hashState } from "../../../../shared/games/bump/sim.js";
import { snapshot } from "../../../../shared/games/bump/snapshot.js";
import { createMatch, forfeit, stepMatch, standings } from "../../../../shared/games/bump/modes/last-bump-standing.js";
import { createBotSquad } from "../../../../shared/games/bump/bots/brain.js";
import { diff, toWire } from "../../../../shared/games/bump/net/codec.js";

export const TICK_MS = 1000 / 60;
export const SNAPSHOT_EVERY = 3;
export const QUEUE_MAX = 8;
export const STALE_MS = 250;
const MAX_CATCHUP = 5;
const SAMPLE = 600; // tick timing ring (10 s)

const fnv = (h, n) => { h ^= n & 0xffff; h = Math.imul(h, 0x01000193) >>> 0; h ^= n >>> 16; return Math.imul(h, 0x01000193) >>> 0; };

// participants: [{ characterId, name, userId|null, bot: level|null }]
export function createBumpSession({ seed, participants, roundsToWin, matchOptions = {}, recipients, onEnd, now = () => performance.now(), schedule = setTimeout, cancel = clearTimeout }) {
  const st = createMatch({ ...matchOptions, seed, participants: participants.map(({ characterId, name }) => ({ characterId, name })), roundsToWin });
  const squad = createBotSquad(seed, participants.flatMap((p, slot) => (p.bot ? [{ slot, level: p.bot }] : [])));
  const humans = participants.map((p) => !p.bot);
  const queues = participants.map(() => []);
  const lastQueued = participants.map(() => -1);
  const lastFrameAt = participants.map(() => 0);
  let inputHash = 0x811c9dc5;
  let prevWire = toWire(snapshot(st));
  let events = [];
  let timer = null, startAt = 0, ticks = 0, running = false, ended = false;
  const startedAt = new Date();
  const m = { ticks: 0, late: 0, maxLateMs: 0, skipped: 0, tickMs: new Float64Array(SAMPLE), drops: 0, starved: 0, stale: 0, deltaBytes: 0, deltas: 0, keyBytes: 0, keys: 0, maxDelta: 0 };

  function input(slot, frames) {
    if (!humans[slot] || ended) return;
    const q = queues[slot];
    for (const f of frames) {
      if (f.seq <= lastQueued[slot]) continue; // duplicate or old
      lastQueued[slot] = f.seq;
      q.push(f);
    }
    if (q.length > QUEUE_MAX) { m.drops += q.length - QUEUE_MAX; q.splice(0, q.length - QUEUE_MAX); }
    lastFrameAt[slot] = now();
  }

  function applyInputs(t) {
    for (let slot = 0; slot < queues.length; slot++) {
      if (!humans[slot]) continue;
      const q = queues[slot];
      const p = st.players[slot];
      if (q.length) { setInput(st, slot, q.shift()); continue; }
      if (t - lastFrameAt[slot] > STALE_MS) { // inert: no frames (focus lost, disconnected); keeps lastSeq so the client can resume
        if (p.input.mx || p.input.my || p.input.buttons) { p.input = { seq: p.input.seq, mx: 0, my: 0, buttons: 0 }; m.stale++; }
      } else m.starved++;
    }
  }

  function tick(t) {
    const t0 = now();
    applyInputs(t);
    squad.drive(st, setInput);
    for (const p of st.players) inputHash = fnv(fnv(fnv(inputHash, p.input.mx + 128), p.input.my + 128), p.input.buttons);
    stepMatch(st);
    events.push(...takeEvents(st));
    m.ticks++;
    if (m.ticks % SNAPSHOT_EVERY === 0) publish();
    m.tickMs[m.ticks % SAMPLE] = now() - t0;
    if (st.mode.phase === "matchEnd") finish();
  }

  function publish() {
    const next = toWire(snapshot(st));
    const d = diff(prevWire, next);
    prevWire = next;
    const ev = events; events = [];
    let deltaText = null, keyText = null;
    for (const c of recipients()) {
      if (c.needsKey) {
        keyText ??= JSON.stringify({ t: "key", s: next, e: ev });
        if (c.send(keyText)) { c.needsKey = false; m.keyBytes += keyText.length; m.keys++; }
        continue;
      }
      deltaText ??= JSON.stringify({ t: "d", k: st.mode.tick, c: d?.c ?? [], r: d?.r ?? [], e: ev });
      if (!c.send(deltaText)) c.needsKey = true; // backlog: skip, resync with a keyframe once drained
      else { m.deltaBytes += deltaText.length; m.deltas++; m.maxDelta = Math.max(m.maxDelta, deltaText.length); }
    }
  }

  function loop() {
    if (!running) return;
    const t = now();
    const due = Math.floor((t - startAt) / TICK_MS);
    let n = due - ticks;
    if (n > MAX_CATCHUP) { m.skipped += n - MAX_CATCHUP; startAt += (n - MAX_CATCHUP) * TICK_MS; n = MAX_CATCHUP; } // too far behind: drop time, never burst
    if (n > 1) { m.late++; m.maxLateMs = Math.max(m.maxLateMs, (n - 1) * TICK_MS); }
    for (let i = 0; i < n && running; i++) { ticks++; tick(t); }
    if (running) timer = schedule(loop, Math.max(0, startAt + (ticks + 1) * TICK_MS - now()));
  }

  function start() { if (running || ended) return; running = true; startAt = now(); ticks = 0; timer = schedule(loop, TICK_MS); }
  function stop() { running = false; if (timer) cancel(timer); timer = null; }

  function finish() {
    if (ended) return;
    ended = true; stop();
    if (m.ticks % SNAPSHOT_EVERY) publish(); // the matchEnd tick must reach every client
    const table = standings(st);
    onEnd?.({
      seed, roundsToWin: st.mode.roundsToWin, rounds: st.mode.rounds.length, startedAt, endedAt: new Date(),
      winnerSlot: st.mode.result?.winner ?? null, standings: table, forfeit: st.mode.forfeit ? [...st.mode.forfeit] : [],
      inputHash: inputHash.toString(16).padStart(8, "0"), finalHash: hashState(st),
    });
  }

  function timing() {
    const n = Math.min(m.ticks, SAMPLE);
    const a = Array.from(m.tickMs.subarray(0, n)).sort((x, y) => x - y);
    const q = (p) => (n ? a[Math.min(n - 1, Math.floor(p * n))] : 0);
    return { p50: q(0.5), p99: q(0.99), max: n ? a[n - 1] : 0 };
  }

  return {
    st, start, stop, input, timing, metrics: m,
    forfeit: (slot) => { const ok = forfeit(st, slot); queues[slot].length = 0; return ok; },
    lastSeq: (slot) => Math.max(st.players[slot]?.lastSeq ?? -1, lastQueued[slot] ?? -1), // a resumed client continues after this
    get ended() { return ended; }, get running() { return running; },
    // Test and lab hook: advance synchronously without the timer.
    runTicks(n) { for (let i = 0; i < n && !ended; i++) { ticks++; tick(now()); } },
  };
}
