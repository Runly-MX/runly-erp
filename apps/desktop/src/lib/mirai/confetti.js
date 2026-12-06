// A finite confetti burst on a throwaway canvas (Canvas 2D, no library). Loaded on demand with import("./confetti.js"); it
// draws for about 1.6 s, removes its canvas and never loops. Reduced motion: nothing is drawn. This replaces the endless
// CSS confetti of the birthday; Home 2.2 evaluated canvas-confetti and kept this instead because the game already needs
// a Canvas 2D particle loop and the extra dependency would add weight for the same result.
const COLORS = ["#f43f5e", "#f59e0b", "#22c55e", "#3b82f6", "#a855f7", "#ec4899"];

// Pure: the particles of a burst. `rng` is injected for tests.
export function makeParticles(count = 36, rng = Math.random) {
  return Array.from({ length: count }, (_, i) => {
    const angle = -Math.PI / 2 + (rng() - 0.5) * 2.1;
    const speed = 160 + rng() * 260;
    return { vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, spin: (rng() - 0.5) * 12, rot: rng() * 6.28, w: 4 + rng() * 4, h: 6 + rng() * 5, color: COLORS[i % COLORS.length], life: 1.1 + rng() * 0.5 };
  });
}

export function burst(origin = { x: innerWidth / 2, y: innerHeight / 2 }, { count = 36, reduced = matchMedia?.("(prefers-reduced-motion: reduce)").matches } = {}) {
  if (reduced || typeof document === "undefined") return () => {};
  const canvas = document.createElement("canvas");
  canvas.width = innerWidth; canvas.height = innerHeight;
  Object.assign(canvas.style, { position: "fixed", inset: "0", pointerEvents: "none", zIndex: "80" });
  canvas.setAttribute("aria-hidden", "true");
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  const ps = makeParticles(count).map((p) => ({ ...p, x: origin.x, y: origin.y, age: 0 }));
  let raf = 0, last = performance.now(), done = false;
  const stop = () => { if (done) return; done = true; cancelAnimationFrame(raf); canvas.remove(); };
  const frame = (now) => {
    const dt = Math.min((now - last) / 1000, 0.05); last = now;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let alive = 0;
    for (const p of ps) {
      p.age += dt; if (p.age >= p.life) continue;
      alive += 1;
      p.vy += 620 * dt; p.vx *= 0.985; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.spin * dt;
      ctx.save(); ctx.globalAlpha = Math.min(1, (p.life - p.age) * 2); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.color; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore();
    }
    if (alive) raf = requestAnimationFrame(frame); else stop();
  };
  raf = requestAnimationFrame(frame);
  setTimeout(stop, 2500); // hard stop even if the tab was hidden mid-burst
  return stop;
}
