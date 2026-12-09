// Input frame shared by keyboard, touch, bots and (F05) the network: { seq, mx, my, buttons }. Axes are integers in
// [-127, 127] so a local frame and one received over the wire are bit-identical; the vector length is clamped to 127.
import { INPUT } from "./constants.js";

const A = INPUT.axisMax;
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

export function normalizeInput(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  let mx = Math.max(-1e6, Math.min(1e6, num(src.mx)));
  let my = Math.max(-1e6, Math.min(1e6, num(src.my)));
  const len2 = mx * mx + my * my;
  if (len2 > A * A) { const k = A / Math.sqrt(len2); mx *= k; my *= k; }
  mx = Math.max(-A, Math.min(A, Math.round(mx)));
  my = Math.max(-A, Math.min(A, Math.round(my)));
  const seq = Number.isInteger(src.seq) && src.seq >= 0 && src.seq <= 0xffffffff ? src.seq : 0;
  const buttons = (num(src.buttons) & INPUT.MASK) >>> 0;
  return { seq, mx: mx || 0, my: my || 0, buttons };
}

// Axes in [-1, 1] (stick or keys) to a frame.
export const inputFromAxes = (x, y, buttons, seq) => normalizeInput({ mx: num(x) * A, my: num(y) * A, buttons, seq });

export const EMPTY_INPUT = Object.freeze({ seq: 0, mx: 0, my: 0, buttons: 0 });
