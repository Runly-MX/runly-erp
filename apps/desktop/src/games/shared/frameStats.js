// Rolling frame timing for Runly games and the controlled-degradation decision. Keeps the last frame intervals, reports
// p95 and average, and steps the quality tier down (never up within a run: the strongest hysteresis, quality never
// oscillates) when p95 stays over budget.
export const TIERS = Object.freeze(["ultra", "high", "balanced", "low"]);

export function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

// Decides after `minSamples` frames or `minTimeMs` of frames (a device at 5 fps must not wait 30 s to degrade).
// Intervals of `gapMs` or more are stalls (tab switch, a debugger), not slowness. The first `warmupMs` of a run and
// `settleMs` after each change (decoding, canvas resize) are skipped.
export function createFrameStats({ window = 120, budgetMs = 22, minSamples = 90, minTimeMs = 2500, warmupMs = 1000, settleMs = 500, gapMs = 1000 } = {}) {
  let samples = [];
  let sum = 0;
  let tier = 0;
  let skip = warmupMs;
  return {
    // `ms` = interval since the previous frame. -> the tier name now in force.
    push(ms) {
      if (!(ms > 0 && ms < gapMs)) return TIERS[tier];
      if (skip > 0) { skip -= ms; return TIERS[tier]; }
      samples.push(ms); sum += ms;
      if (samples.length > window) sum -= samples.shift();
      const enough = samples.length >= minSamples || (sum >= minTimeMs && samples.length >= 10);
      if (enough && tier < TIERS.length - 1 && percentile(samples, 95) > budgetMs) { tier += 1; samples = []; sum = 0; skip = settleMs; }
      return TIERS[tier];
    },
    tier: () => TIERS[tier],
    setTier(name) { const i = TIERS.indexOf(name); if (i >= 0) tier = i; },
    summary: () => ({ n: samples.length, p95: +percentile(samples, 95).toFixed(1), avg: samples.length ? +(sum / samples.length).toFixed(1) : 0, tier: TIERS[tier] }),
    reset() { samples = []; sum = 0; },
  };
}
