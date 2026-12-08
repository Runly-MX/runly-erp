// Rolling frame timing for Runly games and the controlled-degradation decision. Keeps the last ~2 s of frame intervals,
// reports p95 and average, and steps the quality tier down (never up within a run) when p95 stays over budget.
export const TIERS = Object.freeze(["high", "medium", "low"]);

export function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

export function createFrameStats({ window = 120, budgetMs = 22, minSamples = 90, warmup = 60 } = {}) {
  let samples = [];
  let tier = 0;
  let seen = 0;
  return {
    // `ms` = interval since the previous frame. Ignores gaps of 100 ms or more (tab switch, a one-off stall such as image
    // decoding): only sustained slowness degrades. -> the tier name now in force.
    push(ms) {
      // The first frames of a run (decoding, first draws) are not representative: they are skipped.
      if (ms > 0 && ms < 100 && ++seen > warmup) { samples.push(ms); if (samples.length > window) samples.shift(); }
      if (samples.length >= minSamples && percentile(samples, 95) > budgetMs && tier < TIERS.length - 1) { tier += 1; samples = []; }
      return TIERS[tier];
    },
    tier: () => TIERS[tier],
    setTier(name) { const i = TIERS.indexOf(name); if (i >= 0) tier = i; },
    summary: () => ({ n: samples.length, p95: +percentile(samples, 95).toFixed(1), avg: samples.length ? +(samples.reduce((a, b) => a + b, 0) / samples.length).toFixed(1) : 0, tier: TIERS[tier] }),
    reset() { samples = []; },
  };
}
