// Bodies on the arena plane: velocity steering, integration, body-body contacts (with Bump/Brace resolution) and the
// static crystal. Only + - * / and Math.sqrt: results are bit-identical across JavaScript engines.
import { BODY, BRACE, BUMP, CONTACT, DT, MOVE } from "./constants.js";

export const collidable = (p) => p.state !== "falling" && p.state !== "out" && p.state !== "respawn";
const len = (x, y) => Math.sqrt(x * x + y * y);

// Moves the velocity toward the target with a bounded change per tick.
export function steer(p, tx, ty) {
  const speed = len(p.vx, p.vy);
  const hasInput = tx !== 0 || ty !== 0;
  const rate = speed > MOVE.maxSpeed + 1e-9 ? MOVE.knockDecel + (hasInput ? MOVE.accel * 0.25 : 0) : hasInput ? MOVE.accel : MOVE.friction;
  const dx = tx - p.vx, dy = ty - p.vy;
  const d = len(dx, dy), lim = rate * DT;
  if (d <= lim) { p.vx = tx; p.vy = ty; } else { p.vx += (dx / d) * lim; p.vy += (dy / d) * lim; }
}

export function capSpeed(p) {
  const s = len(p.vx, p.vy);
  if (s > MOVE.maxAbsSpeed) { p.vx = (p.vx / s) * MOVE.maxAbsSpeed; p.vy = (p.vy / s) * MOVE.maxAbsSpeed; }
}

// A new stun never shortens one already running.
function stun(p, ticks) {
  const remaining = p.state === "stunned" ? p.stun - p.stateTicks : 0;
  p.state = "stunned"; p.stateTicks = 0; p.stun = Math.max(ticks, remaining);
}

function dashHit(st, d, t, nx, ny, mul) {
  d.hit.push(t.slot);
  if (t.state === "brace") {
    const k = BUMP.knock * BRACE.knockFactor * mul;
    t.vx += nx * k; t.vy += ny * k;
    d.vx = -nx * BRACE.recoil; d.vy = -ny * BRACE.recoil;
    stun(d, BRACE.blockedStunTicks);
    st.events.push({ type: "blocked", by: d.slot, target: t.slot, impulse: k, nx, ny });
    return;
  }
  const k = BUMP.knock * mul;
  t.vx = nx * k; t.vy = ny * k;
  stun(t, BUMP.stunTicks);
  d.vx = -nx * BUMP.recoil; d.vy = -ny * BUMP.recoil;
  d.state = "idle"; d.stateTicks = 0;
  st.events.push({ type: "hit", by: d.slot, target: t.slot, impulse: k, nx, ny });
}

function respond(st, a, b, nx, ny, mul) {
  const aDash = a.state === "dash" && !a.hit.includes(b.slot);
  const bDash = b.state === "dash" && !b.hit.includes(a.slot);
  if (aDash && bDash) {
    const k = BUMP.knock * BUMP.clashFactor * mul;
    a.hit.push(b.slot); b.hit.push(a.slot);
    a.vx = -nx * k; a.vy = -ny * k; b.vx = nx * k; b.vy = ny * k;
    stun(a, BUMP.clashStunTicks); stun(b, BUMP.clashStunTicks);
    st.events.push({ type: "clash", a: a.slot, b: b.slot, impulse: k, nx, ny });
  } else if (aDash) dashHit(st, a, b, nx, ny, mul);
  else if (bDash) dashHit(st, b, a, -nx, -ny, mul);
  else {
    const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    if (vn < 0) {
      const j = (-(1 + CONTACT.restitution) * vn) / 2;
      a.vx -= j * nx; a.vy -= j * ny; b.vx += j * nx; b.vy += j * ny;
    }
  }
}

// Pairs in slot order; positional relaxation over a few iterations, one velocity response per pair per tick.
export function resolveContacts(st, mul) {
  const ps = st.players;
  const min = BODY.radius * 2;
  const responded = new Set();
  for (let it = 0; it < CONTACT.iterations; it++) {
    for (let i = 0; i < ps.length; i++) {
      const a = ps[i];
      if (!collidable(a)) continue;
      for (let j = i + 1; j < ps.length; j++) {
        const b = ps[j];
        if (!collidable(b)) continue;
        let dx = b.x - a.x, dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min) continue;
        let d = Math.sqrt(d2);
        if (d < 1e-9) { dx = 1; dy = 0; d = 0; } else { dx /= d; dy /= d; } // coincident bodies: deterministic normal
        const push = (min - d) / 2;
        a.x -= dx * push; a.y -= dy * push; b.x += dx * push; b.y += dy * push;
        const key = i * 64 + j;
        if (!responded.has(key)) { responded.add(key); respond(st, a, b, dx, dy, mul); }
      }
    }
  }
}

export function resolveObstacle(p, ox, oy, radius) {
  const min = BODY.radius + radius;
  let dx = p.x - ox, dy = p.y - oy;
  const d2 = dx * dx + dy * dy;
  if (d2 >= min * min) return false;
  let d = Math.sqrt(d2);
  if (d < 1e-9) { dx = 0; dy = -1; d = 0; } else { dx /= d; dy /= d; }
  p.x = ox + dx * min; p.y = oy + dy * min;
  const vn = p.vx * dx + p.vy * dy;
  if (vn < 0) { p.vx -= (1 + CONTACT.obstacleRestitution) * vn * dx; p.vy -= (1 + CONTACT.obstacleRestitution) * vn * dy; }
  return true;
}
