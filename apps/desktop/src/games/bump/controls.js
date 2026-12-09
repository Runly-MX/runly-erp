// Keyboard and touch to one input frame. Pure helpers (tested); the components only feed events in. Key codes are
// physical (KeyW...), so WASD works on every keyboard layout.
import { INPUT } from "../../../../shared/games/bump/constants.js";
import { inputFromAxes } from "../../../../shared/games/bump/input.js";

const MOVE = { ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1], ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0] };
const BUMP = new Set(["Space"]);
const BRACE = new Set(["KeyE", "ShiftLeft", "ShiftRight"]);

export const isGameKey = (code) => code in MOVE || BUMP.has(code) || BRACE.has(code);

export function createControls() {
  return { keys: new Set(), stick: [0, 0], touch: { bump: false, brace: false }, pulse: 0, seq: 0 };
}

// A key press also leaves a pulse, so a tap shorter than one tick (16 ms) still reaches the sim.
export function keyDown(c, code) {
  c.keys.add(code);
  if (BUMP.has(code)) c.pulse |= INPUT.BUMP;
  if (BRACE.has(code)) c.pulse |= INPUT.BRACE;
}
export const keyUp = (c, code) => c.keys.delete(code);

export function clearControls(c) { c.keys.clear(); c.stick = [0, 0]; c.touch.bump = false; c.touch.brace = false; c.pulse = 0; }

// Joystick: offset from the base centre in CSS px -> unit vector with a dead zone, rescaled so motion starts at 0.
export function stickVector(dx, dy, radius, dead = 0.14) {
  const l = Math.sqrt(dx * dx + dy * dy) / radius;
  if (!(l > dead)) return [0, 0];
  const k = Math.min(1, (l - dead) / (1 - dead)) / l;
  return [(dx / radius) * k, (dy / radius) * k];
}

export function axesOf(c) {
  if (c.stick[0] || c.stick[1]) return c.stick;
  let x = 0, y = 0;
  for (const code of c.keys) { const v = MOVE[code]; if (v) { x += v[0]; y += v[1]; } }
  x = Math.max(-1, Math.min(1, x)); y = Math.max(-1, Math.min(1, y));
  const l = Math.sqrt(x * x + y * y);
  return l > 1 ? [x / l, y / l] : [x, y];
}

export function buttonsOf(c) {
  let b = c.pulse;
  for (const code of c.keys) { if (BUMP.has(code)) b |= INPUT.BUMP; if (BRACE.has(code)) b |= INPUT.BRACE; }
  if (c.touch.bump) b |= INPUT.BUMP;
  if (c.touch.brace) b |= INPUT.BRACE;
  return b;
}

// The frame for this tick. A pulse (keyboard activation of an on-screen button) lasts one frame, then a release frame,
// because the sim triggers on the rising edge.
export function frameOf(c) {
  const [x, y] = axesOf(c);
  const f = inputFromAxes(x, y, buttonsOf(c), ++c.seq);
  c.pulse = 0;
  return f;
}
