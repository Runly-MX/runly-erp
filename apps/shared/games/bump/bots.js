// Lab test participants. Not the definitive bots (F04): they only produce the same input frames a person does, read the
// public state and keep their own RNG, so they never change the simulation's random sequence.
import { INPUT } from "./constants.js";
import { inputFromAxes } from "./input.js";
import { isSupported, ringOf } from "./arena.js";

export const BOT_BEHAVIOURS = Object.freeze(["still", "wander", "bump"]);

export function createBot(slot, seed, behaviour = "wander") {
  return { slot, rng: ((seed >>> 0) ^ Math.imul(slot + 1, 0x9e3779b1)) >>> 0 || 1, behaviour, tx: 0, ty: 0, retarget: 0, seq: 0, held: 0 };
}

function rnd(b) {
  let x = b.rng; x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; b.rng = x;
  return x / 4294967296;
}

function pickTarget(b, st) {
  const safe = st.arena.tiles.filter((t) => t.state === "stable" && ringOf(t.q, t.r) <= Math.max(1, st.arena.radius - 1));
  const pool = safe.length ? safe : st.arena.tiles.filter((t) => t.state === "stable");
  const t = pool[Math.floor(rnd(b) * pool.length)] ?? { x: 0, y: 0 };
  b.tx = t.x + (rnd(b) - 0.5) * 0.6; b.ty = t.y + (rnd(b) - 0.5) * 0.6;
  b.retarget = st.tick + 90 + Math.floor(rnd(b) * 90);
}

// -> input frame for this tick.
export function botInput(b, st) {
  const p = st.players[b.slot];
  b.seq += 1;
  if (!p || b.behaviour === "still" || p.state === "out" || p.state === "falling") return inputFromAxes(0, 0, 0, b.seq);
  let buttons = 0;
  let mx = 0, my = 0;
  // Danger: the tile under the bot is collapsing or the next step leaves the arena -> head to the centre.
  const ahead = !isSupported(st.arena, p.x + p.vx * 0.25, p.y + p.vy * 0.25);
  const here = st.arena.tiles.find((t) => (t.x - p.x) ** 2 + (t.y - p.y) ** 2 < 1);
  if (ahead || (here && here.state !== "stable")) { b.tx = 0; b.ty = 1.2; b.retarget = st.tick + 60; }
  else if (st.tick >= b.retarget || (b.tx - p.x) ** 2 + (b.ty - p.y) ** 2 < 0.2) pickTarget(b, st);
  if (b.behaviour === "bump") {
    let best = null, bd = Infinity;
    for (const o of st.players) {
      if (o === p || !o.alive || o.state === "falling" || o.state === "out") continue;
      const d = (o.x - p.x) ** 2 + (o.y - p.y) ** 2;
      if (d < bd) { bd = d; best = o; }
    }
    if (best && bd < 9 && !ahead) {
      b.tx = best.x; b.ty = best.y;
      const d = Math.sqrt(bd), dot = ((best.x - p.x) * p.fx + (best.y - p.y) * p.fy) / Math.max(d, 1e-9);
      if (d < 1.9 && dot > 0.85 && p.bumpCooldown === 0 && rnd(b) < 0.25) buttons |= INPUT.BUMP;
      if (best.state === "charge" || best.state === "dash") { if (d < 2 && p.braceCooldown === 0 && rnd(b) < 0.3) buttons |= INPUT.BRACE; }
    }
  }
  const dx = b.tx - p.x, dy = b.ty - p.y, l = Math.sqrt(dx * dx + dy * dy);
  if (l > 0.15) { const s = l > 1 ? 1 : 0.6; mx = (dx / l) * s; my = (dy / l) * s; }
  // Buttons are edge-triggered in the sim: release between presses.
  if (b.held & buttons) buttons = 0;
  b.held = buttons;
  return inputFromAxes(mx, my, buttons, b.seq);
}
