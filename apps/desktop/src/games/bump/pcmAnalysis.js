// Measurements of a limiter-output recording (interleaved stereo Int16, as audio.record() returns it). Shared by the
// F06-AFI verification script and the F06-FRC lab panel, so a phone and the emulated runs are measured the same way.
// This is the digital output before the device's DAC and speaker: it says nothing about what a person hears.

// Sample peak and 4x oversampled true peak (Hann-windowed sinc, 12 taps per phase), RMS, clipped samples (|x| >= 1),
// and the sounding segments (above -40 dBFS, split by 50 ms of quiet): with the music level at 0 they are the cues.
export function analysePcm(pcm, sr) {
  const frames = pcm.length / 2; const taps = 6; let peak = 0, tp = 0, sum = 0, clipped = 0
  const h = (t) => (t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t)) * (0.5 + 0.5 * Math.cos((Math.PI * t) / (taps + 1)))
  const coef = [1, 2, 3].map((p) => Array.from({ length: 2 * taps }, (_, i) => h(i - taps + 1 - p / 4)))
  for (let ch = 0; ch < 2; ch++) {
    const x = (n) => (n < 0 || n >= frames ? 0 : pcm[n * 2 + ch] / 32768)
    for (let n = 0; n < frames; n++) {
      const v = x(n), a = Math.abs(v); peak = Math.max(peak, a); sum += v * v; if (a >= 32767 / 32768) clipped++
      for (const c of coef) { let y = 0; for (let i = 0; i < c.length; i++) y += c[i] * x(n + i - taps + 1); tp = Math.max(tp, Math.abs(y)) }
      tp = Math.max(tp, a)
    }
  }
  const segments = [], gap = Math.round(sr * 0.05), on = 0.01 * 32768
  let start = -1, quiet = 0
  for (let n = 0; n < frames; n++) {
    const loud = Math.max(Math.abs(pcm[n * 2]), Math.abs(pcm[n * 2 + 1])) > on
    if (loud) { if (start < 0) start = n; quiet = 0 } else if (start >= 0 && ++quiet >= gap) { segments.push([start, n - quiet + 1]); start = -1; quiet = 0 }
  }
  if (start >= 0) segments.push([start, frames])
  const db = (v) => (v > 0 ? +(20 * Math.log10(v)).toFixed(2) : -Infinity)
  return {
    seconds: +(frames / sr).toFixed(2), sampleRate: sr, peak: +peak.toFixed(4), peakDbfs: db(peak), truePeakDbtp: db(tp), rmsDbfs: db(Math.sqrt(sum / (frames * 2 || 1))), clipped, silent: peak < 1e-4,
    segments: { count: segments.length, durationsMs: segments.slice(0, 50).map(([a, b]) => Math.round(((b - a) * 1000) / sr)) },
  }
}

// 16-bit stereo WAV file bytes for a recording.
export function wavBytes(pcm, sr) {
  const data = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength), out = new Uint8Array(44 + data.length), v = new DataView(out.buffer)
  const str = (o, s) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i) }
  str(0, 'RIFF'); v.setUint32(4, 36 + data.length, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true)
  v.setUint32(24, sr, true); v.setUint32(28, sr * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, data.length, true)
  out.set(data, 44)
  return out
}
