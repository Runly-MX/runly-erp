// Runly Bump output limiter (F06-AFI-C). Realtime adaptation of the A09 reference limiter: stereo-linked, sample ceiling
// 0.75, 85 ms release, 5 ms lookahead (the reference uses 5 ms blocks with future knowledge; here the future is a 5 ms
// delay line, so the limiter adds 5 ms of latency and never needs to guess).
// Gain: r[n] = min(1, ceiling / peak[n]) per sample (peak = max over channels); h = minimum of the last L values of r;
// b = mean of the last L values of h; output x[n-L+1] * g, with g following b down at once and up with the release.
// Every h in the mean covers the delayed sample, so b <= r of that sample and |output| <= ceiling holds exactly: the
// limiter is a hard sample ceiling, not a compressor. The ramp into a peak takes L samples (no gain steps), the recovery
// is exponential. True peak between samples can still exceed the sample ceiling slightly; it is measured, not assumed.
// Self-contained (no imports): loaded with audioWorklet.addModule(url), and imported by Node tests through PeakLimiter.
export class PeakLimiter {
  constructor({ sampleRate = 48000, ceiling = 0.75, lookaheadMs = 5, releaseMs = 85, channels = 2 } = {}) {
    this.L = Math.max(1, Math.round((sampleRate * lookaheadMs) / 1000));
    this.ceiling = ceiling;
    this.rel = 1 - Math.exp(-1 / ((sampleRate * releaseMs) / 1000));
    this.ch = channels;
    this.delay = Array.from({ length: channels }, () => new Float32Array(this.L));
    this.pos = 0;
    // Sliding minimum of r over the last L samples: monotonic deque in a ring of L + 1 slots.
    this.qv = new Float64Array(this.L + 1); this.qi = new Float64Array(this.L + 1); this.qh = 0; this.qt = 0; this.n = 0;
    this.hr = new Float64Array(this.L).fill(1); this.hp = 0; this.sum = this.L;
    this.g = 1;
    this.resetStats();
  }

  resetStats() { this.stats = { inPeak: 0, outPeak: 0, minGain: 1, overCeiling: 0, clipped: 0, frames: 0 }; this.resetWindow(); }
  // A second, independent window for the lab diagnostics panel: reading it never resets the cumulative stats above.
  resetWindow() { this.win = { inPeak: 0, outPeak: 0, minGain: 1, limited: 0, frames: 0 }; }

  // Processes `frames` samples of `inp` (array of channel Float32Arrays, may be empty = silence) into `out`.
  process(inp, out, frames) {
    const { L, ceiling, ch, delay, qv, qi, hr } = this, s = this.stats, w = this.win, cap = L + 1;
    for (let k = 0; k < frames; k++) {
      let peak = 0;
      for (let c = 0; c < ch; c++) { const x = inp[c] ? inp[c][k] : (inp[0] ? inp[0][k] : 0); const a = x < 0 ? -x : x; if (a > peak) peak = a; delay[c][this.pos] = x; }
      if (peak > s.inPeak) s.inPeak = peak;
      if (peak > w.inPeak) w.inPeak = peak;
      const r = peak > ceiling ? ceiling / peak : 1;
      const n = this.n++;
      while (this.qt !== this.qh && qv[(this.qt - 1 + cap) % cap] >= r) this.qt = (this.qt - 1 + cap) % cap;
      qv[this.qt] = r; qi[this.qt] = n; this.qt = (this.qt + 1) % cap;
      while (qi[this.qh] <= n - L) this.qh = (this.qh + 1) % cap;
      const h = qv[this.qh];
      this.sum += h - hr[this.hp]; hr[this.hp] = h; this.hp = (this.hp + 1) % L;
      let b = this.sum / L; if (b > 1) b = 1;
      this.g = b < this.g ? b : this.g + (b - this.g) * this.rel;
      if (this.g < s.minGain) s.minGain = this.g;
      if (this.g < w.minGain) w.minGain = this.g;
      if (this.g < 0.999) w.limited++;
      const rd = (this.pos + 1) % L;
      for (let c = 0; c < ch; c++) {
        let y = delay[c][rd] * this.g;
        const a = y < 0 ? -y : y;
        if (a > ceiling + 1e-6) { s.overCeiling++; y = y < 0 ? -ceiling : ceiling; } // never expected: counted, then held
        if (a >= 1) s.clipped++;
        if (a > s.outPeak) s.outPeak = Math.min(a, ceiling);
        if (a > w.outPeak) w.outPeak = Math.min(a, ceiling);
        if (out[c]) out[c][k] = y;
      }
      this.pos = rd;
      // Re-sum the mean now and then so floating error can never creep above the minimum.
      if ((n & 0xffff) === 0) { let t = 0; for (let i = 0; i < L; i++) t += hr[i]; this.sum = t; }
    }
    s.frames += frames; w.frames += frames;
  }
}

if (typeof registerProcessor === "function" && typeof AudioWorkletProcessor === "function") {
  // eslint-disable-next-line no-undef
  class RunlyPeakLimiter extends AudioWorkletProcessor {
    constructor(options) {
      super();
      const o = options?.processorOptions ?? {};
      // eslint-disable-next-line no-undef
      this.lim = new PeakLimiter({ sampleRate, ceiling: o.ceiling, lookaheadMs: o.lookaheadMs, releaseMs: o.releaseMs, channels: 2 });
      this.rec = null;
      this.port.onmessage = (e) => {
        const m = e.data ?? {};
        if (m.type === "stats") { this.port.postMessage({ type: "stats", id: m.id, stats: { ...this.lim.stats } }); if (m.reset) this.lim.resetStats(); }
        else if (m.type === "window") { this.port.postMessage({ type: "window", stats: { ...this.lim.win } }); this.lim.resetWindow(); }
        else if (m.type === "record") this.rec = m.on ? { buf: [], frames: 0 } : (this.flush(), null);
      };
    }
    // Recording (labs only): interleaved 16-bit PCM of the limiter output, posted in chunks of about 0.1 s.
    flush() {
      if (!this.rec || !this.rec.frames) return;
      const out = new Int16Array(this.rec.frames * 2); let o = 0;
      for (const [l, r] of this.rec.buf) for (let i = 0; i < l.length; i++) { out[o++] = Math.round(Math.max(-1, Math.min(1, l[i])) * 32767); out[o++] = Math.round(Math.max(-1, Math.min(1, r[i])) * 32767); }
      this.port.postMessage({ type: "pcm", pcm: out }, [out.buffer]);
      this.rec.buf = []; this.rec.frames = 0;
    }
    process(inputs, outputs) {
      const inp = inputs[0] ?? [], out = outputs[0] ?? [];
      const frames = out[0]?.length ?? 128;
      this.lim.process(inp, out, frames);
      if (this.rec) {
        this.rec.buf.push([out[0].slice(), (out[1] ?? out[0]).slice()]); this.rec.frames += frames;
        // eslint-disable-next-line no-undef
        if (this.rec.frames >= sampleRate / 10) this.flush();
      }
      return true;
    }
  }
  // eslint-disable-next-line no-undef
  registerProcessor("runly-peak-limiter", RunlyPeakLimiter);
}
