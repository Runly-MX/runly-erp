// Snapshot contract for the future authoritative server (F05): plain JSON, no events, tile states one character each in
// canonical order. restore(snapshot(s)) steps exactly like s. Server plan: 60 Hz step, a snapshot every 3 ticks (20 Hz),
// client input frames at most 30 per second.
import { buildTiles } from "./arena.js";
import { STATE_VERSION } from "./sim.js";

export const SNAPSHOT_VERSION = 2; // 2: carries st.mode (F03); v1 snapshots (no mode) still restore
export const SNAPSHOT_EVERY_TICKS = 3;
export const MAX_INPUT_RATE_HZ = 30;

const CODE = { stable: "s", warning: "w", breaking: "b", gone: "g" };
const STATE = { s: "stable", w: "warning", b: "breaking", g: "gone" };

export function snapshot(st) {
  const a = st.arena;
  return {
    v: SNAPSHOT_VERSION, arenaId: st.arenaId, contractVersion: st.contractVersion, seed: st.seed, rng: st.rng, tick: st.tick,
    config: { ...st.config }, radius: a.radius, minRing: a.minRing, crystalRadius: a.crystalRadius,
    tiles: a.tiles.map((t) => CODE[t.state]).join(""), tileTicks: a.tiles.map((t) => t.t),
    crystal: { ...a.crystal }, collapse: { ...st.collapse }, sudden: { ...st.sudden },
    players: st.players.map((p) => ({ ...p, input: { ...p.input }, hit: [...p.hit] })),
    ...(st.mode ? { mode: JSON.parse(JSON.stringify(st.mode)) } : {}),
  };
}

export function restore(snap) {
  if (!snap || (snap.v !== SNAPSHOT_VERSION && snap.v !== 1)) throw new Error("unsupported snapshot");
  const tiles = buildTiles(snap.radius);
  if (snap.tiles.length !== tiles.length) throw new Error("snapshot tiles do not match the arena");
  tiles.forEach((t, i) => { t.state = STATE[snap.tiles[i]] ?? "stable"; t.t = snap.tileTicks[i] | 0; });
  return {
    v: STATE_VERSION, arenaId: snap.arenaId, contractVersion: snap.contractVersion, seed: snap.seed, rng: snap.rng, tick: snap.tick,
    config: { ...snap.config },
    arena: { radius: snap.radius, minRing: snap.minRing, crystalRadius: snap.crystalRadius, tiles, crystal: { ...snap.crystal } },
    collapse: { ...snap.collapse }, sudden: { ...snap.sudden },
    players: snap.players.map((p) => ({ ...p, input: { ...p.input }, hit: [...p.hit] })),
    events: [],
    ...(snap.mode ? { mode: JSON.parse(JSON.stringify(snap.mode)) } : {}),
  };
}
