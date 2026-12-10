// F06-AFI-C: why F06-AVI measured a 0.83 output peak against a 0.78 ceiling, and what the new chain does with the same
// material. Renders one deterministic 12 s stack of the real A08 cues (decoded from the built game assets, policy gains,
// bursts of 3-6 cues within 25 ms every 0.5 s, the busiest moments of an 8-player match) through OfflineAudioContext in
// Chromium, with:
//   A  the F06-AVI chain: 0.85 bus pre-scaled for makeup -> DynamicsCompressor (-5 dB, knee 0, ratio 20, attack 1 ms)
//   B  A with the shortest attack the node allows (0)
//   C  no protection (the raw 0.85 bus)
//   D  the F06-AFI chain: 0.8 sfx trim -> AudioWorklet lookahead limiter (ceiling 0.75)
//   E  D plus Crystal Rush at the 0.42 music trim (music and effects share the limiter)
// and measures sample peak, 4x oversampled true peak, samples above 0.75 / 0.78 / 1.0 and where the overs sit after an
// onset. Offline rendering is exact and repeatable; it is the same graph the game builds, not the game itself.
//   node scripts/bump-f06afi-ceiling.mjs [--out=.e2e/shots/runly-bump-f06afi/ceiling.json]
import { chromium } from 'playwright'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { bumpLabPreflight } from './lib/bump-lab.mjs'
import { MIX_POLICY } from '../apps/desktop/src/games/bump/audioMix.js'
import { OUTPUT } from '../apps/desktop/src/games/bump/audio.js'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const OUT = arg('out', '.e2e/shots/runly-bump-f06afi/ceiling.json')
const lab = await bumpLabPreflight(); const WEB = lab.identity.web
const assets = readdirSync('apps/desktop/dist/assets')
const pick = (re) => assets.find((f) => re.test(f))
const cues = Object.fromEntries(Object.keys(MIX_POLICY.cues).map((c) => [c, `${WEB}/assets/${pick(new RegExp(`^${c}-[\\w-]{8}\\.ogg$`))}`]))
const music = `${WEB}/assets/${pick(/^match-loop-[\w-]{8}\.ogg$/)}`
const worklet = `${WEB}/assets/${pick(/^limiterWorklet-[\w-]{8}\.js$/)}`

const browser = lab.wrap(await chromium.launch())
const page = await (await browser.newContext()).newPage()
await page.goto(`${WEB}/runtime-config.js`)
const result = await page.evaluate(async ({ cues, music, worklet, policy, output }) => {
  const SR = 48000, DUR = 12, N = SR * DUR
  const probe = new OfflineAudioContext(2, SR, SR)
  const dec = async (u) => probe.decodeAudioData(await (await fetch(u)).arrayBuffer())
  const bufs = {}; for (const [k, u] of Object.entries(cues)) bufs[k] = await dec(u)
  const musicBuf = await dec(music)
  // Deterministic schedule: a burst every 0.5 s, 3-6 cues, offsets 0-25 ms, loud cues weighted in.
  let x = 1234567; const rnd = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296 }
  const pool = ['hit', 'hit', 'hitFar', 'bump', 'blocked', 'fall', 'fallMe', 'warning', 'sudden', 'win', 'matchWin', 'go', 'roundEnd', 'tick']
  const events = []; const onsets = []
  for (let t = 0.3; t < DUR - 1; t += 0.5) { const n = 3 + Math.floor(rnd() * 4); onsets.push(t); for (let i = 0; i < n; i++) events.push([t + rnd() * 0.025, pool[Math.floor(rnd() * pool.length)]]) }
  const MAKEUP_DB = 4.75 * 0.6, OLD_BUS = policy.busGain * 10 ** (-MAKEUP_DB / 20)
  async function render(variant) {
    const oc = new OfflineAudioContext(2, N, SR)
    let head, tail
    if (variant === 'A' || variant === 'B') {
      head = oc.createGain(); head.gain.value = OLD_BUS
      const comp = oc.createDynamicsCompressor()
      comp.threshold.value = -5; comp.knee.value = 0; comp.ratio.value = 20; comp.attack.value = variant === 'A' ? 0.001 : 0; comp.release.value = 0.085
      head.connect(comp); tail = comp
    } else if (variant === 'C') { head = oc.createGain(); head.gain.value = policy.busGain; tail = head }
    else {
      await oc.audioWorklet.addModule(worklet)
      const master = oc.createGain()
      const lim = new AudioWorkletNode(oc, 'runly-peak-limiter', { outputChannelCount: [2], processorOptions: { ceiling: output.ceiling, lookaheadMs: output.lookaheadMs, releaseMs: output.releaseMs } })
      head = oc.createGain(); head.gain.value = output.sfxTrim; head.connect(master); master.connect(lim); tail = lim
      if (variant === 'E') { const m = oc.createBufferSource(); m.buffer = musicBuf; m.loop = true; m.loopEnd = 60; const mg = oc.createGain(); mg.gain.value = output.musicTrim; m.connect(mg); mg.connect(master); m.start(0) }
    }
    tail.connect(oc.destination)
    for (const [t, c] of events) { const s = oc.createBufferSource(); s.buffer = bufs[c]; const g = oc.createGain(); g.gain.value = policy.cues[c][2]; s.connect(g); g.connect(head); s.start(t) }
    const out = await oc.startRendering()
    return [out.getChannelData(0), out.getChannelData(1)]
  }
  // 4x oversampled true-peak estimate: 32-tap Hann-windowed sinc at the three intermediate phases.
  const taps = 16, ph = [0.25, 0.5, 0.75].map((f) => { const k = []; for (let i = -taps + 1; i <= taps; i++) { const d = i - f, w = 0.5 + 0.5 * Math.cos((Math.PI * d) / taps); k.push(d === 0 ? 1 : (Math.sin(Math.PI * d) / (Math.PI * d)) * w) } return k })
  function measure(chs) {
    let sp = 0, tp = 0, over75 = 0, over78 = 0, clip = 0; const late = []
    for (const a of chs) {
      for (let i = 0; i < a.length; i++) {
        const v = Math.abs(a[i]); if (v > sp) sp = v; if (v > 0.75 + 1e-6) over75++; if (v > 0.78) { over78++; if (late.length < 2000) late.push(i) } if (v >= 1) clip++
        if (i >= taps && i < a.length - taps && v > 0.5) for (const k of ph) { let s = 0; for (let j = 0; j < k.length; j++) s += a[i - taps + 1 + j] * k[j]; const av = Math.abs(s); if (av > tp) tp = av }
      }
    }
    // Where the overs sit: ms after the latest burst onset.
    const after = late.map((i) => { const t = i / SR; const o = onsets.filter((x) => x <= t).pop() ?? 0; return (t - o) * 1000 })
    const dB = (v) => +(20 * Math.log10(Math.max(v, 1e-9))).toFixed(2)
    return { samplePeak: +sp.toFixed(4), samplePeakDbfs: dB(sp), truePeakDbtp: dB(Math.max(sp, tp)), over075: over75, over078: over78, clipped: clip, oversAtMsAfterOnset: after.length ? { min: +Math.min(...after).toFixed(1), median: +after.sort((p, q) => p - q)[Math.floor(after.length / 2)].toFixed(1), max: +Math.max(...after).toFixed(1) } : null }
  }
  const res = { events: events.length, bursts: onsets.length, seconds: DUR }
  for (const v of ['A', 'B', 'C', 'D', 'E']) res[v] = measure(await render(v))
  return res
}, { cues, music, worklet, policy: MIX_POLICY, output: OUTPUT })
await browser.close()
mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(OUT, JSON.stringify(result, null, 2))
console.log(JSON.stringify(result, null, 1))
if (lab.violations.length) { console.log(`FAIL lab guard: ${JSON.stringify(lab.violations.slice(0, 5))}`); process.exitCode = 1 }
