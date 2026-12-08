// Fixed-timestep accumulator shared by Runly games. The rules advance in equal steps whatever the display rate, so the same
// inputs give the same run on a 60 Hz phone and a 144 Hz monitor. A long frame (tab switch, GC pause) is capped instead of
// replayed: the game slows for that frame rather than jumping. Pure: the caller owns requestAnimationFrame.
export function createFixedStep({ dt = 1 / 120, maxFrame = 0.08, maxSteps = 12 } = {}) {
  let acc = 0;
  return {
    dt,
    // Feeds the real elapsed seconds; calls step() zero or more times. -> number of steps run.
    advance(elapsed, step) {
      acc += Math.min(Math.max(0, elapsed), maxFrame);
      let n = 0;
      while (acc >= dt - 1e-9 && n < maxSteps) { n += 1; if (step(dt) === false) { acc = 0; break; } acc -= dt; }
      if (n === maxSteps) acc = 0;
      return n;
    },
    // Fraction of a step left over, for render interpolation.
    alpha: () => Math.max(0, acc / dt),
    reset() { acc = 0; },
  };
}
