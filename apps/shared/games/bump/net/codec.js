// Snapshot wire codec for bump-net/1 (F04 spec §4.3). The server sends a keyframe (the full F03 snapshot, floats rounded
// to WIRE_STEP) and then deltas against the previous message on the same socket: WebSocket is ordered and reliable, so a
// delta always applies to the state the client already holds. A delta has scalar changes by leaf index (leaf order =
// depth-first walk of the previous wire state) and subtree replacements by path when a shape changed (an array grew, a
// key appeared); after a replacement both sides rebuild the leaf table from the new state.

export const WIRE_DECIMALS = 4;
const SCALE = 10 ** WIRE_DECIMALS;

const isObj = (v) => v !== null && typeof v === "object";
const round = (v) => (Number.isInteger(v) ? v || 0 : Math.round(v * SCALE) / SCALE || 0);

// Deep copy with floats rounded: what the wire carries and what both sides keep as "the server state".
export function toWire(v) {
  if (typeof v === "number") return round(v);
  if (Array.isArray(v)) return v.map(toWire);
  if (isObj(v)) { const o = {}; for (const k of Object.keys(v)) o[k] = toWire(v[k]); return o; }
  return v;
}

function sameShape(a, b) {
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length;
  if (isObj(a)) {
    if (!isObj(b) || Array.isArray(b)) return false;
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k, i) => k === kb[i]);
  }
  return !isObj(b);
}

function countLeaves(v) {
  if (!isObj(v)) return 1;
  let n = 0;
  for (const k of Object.keys(v)) n += countLeaves(v[k]);
  return n;
}

// prev, next: wire states. -> { c: [leaf, value, ...], r: [[path, subtree], ...] } or null when equal.
export function diff(prev, next) {
  const c = [], r = [];
  let leaf = 0;
  const walk = (a, b, path) => {
    if (!sameShape(a, b)) { r.push([path, b]); leaf += countLeaves(a); return; }
    if (!isObj(a)) { if (a !== b) c.push(leaf, b); leaf++; return; }
    for (const k of Object.keys(a)) walk(a[k], b[k], [...path, Array.isArray(a) ? Number(k) : k]);
  };
  walk(prev, next, []);
  return c.length || r.length ? { c, r } : null;
}

// Client side: holds the server state and applies deltas in place.
export function createWireState(keyframe) {
  let state = keyframe;
  let leaves = null;
  const index = () => {
    leaves = [];
    const walk = (v) => { for (const k of Object.keys(v)) { if (isObj(v[k])) walk(v[k]); else leaves.push([v, k]); } };
    walk(state);
  };
  index();
  return {
    get state() { return state; },
    apply(d) {
      if (!d) return state;
      const c = d.c ?? [];
      for (let i = 0; i < c.length; i += 2) {
        const ref = leaves[c[i]];
        if (!ref) throw new Error("delta leaf out of range");
        ref[0][ref[1]] = c[i + 1];
      }
      const r = d.r ?? [];
      for (const [path, value] of r) {
        if (!path.length) { state = value; continue; }
        let o = state;
        for (let i = 0; i < path.length - 1; i++) o = o[path[i]];
        o[path[path.length - 1]] = value;
      }
      if (r.length) index();
      return state;
    },
  };
}
