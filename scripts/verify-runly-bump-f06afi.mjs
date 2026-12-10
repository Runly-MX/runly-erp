// F06-AFI certification of Runly Bump's A09 music and protected output on the PRIVATE web + API pair (never the shared
// dev servers). Every result here is browser automation on this machine: "decode verified", "automated playback",
// "captured output" (the limiter output recorded inside the page) or "offline simulation". None of it is human listening,
// a physical phone, or Safari (the Windows WebKit build is not Safari).
//   Private pair and its identity: node scripts/bump-lab.mjs prepare, then the two commands it prints (F06-AFI-A).
//   node scripts/verify-runly-bump-f06afi.mjs [--shots=<dir>] [--only=journey|online|prefs|loops|firefox|webkit]
// Writes WAV captures, report.json and PNGs under the shots dir. Uses the E2E user from .env (never printed).
import { chromium, firefox, webkit, devices } from 'playwright'
import { bumpLabPreflight } from './lib/bump-lab.mjs'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const SHOTS = arg('shots', '.e2e/shots/runly-bump-f06afi/verify'); const WAVS = join(SHOTS, '..', 'audio')
mkdirSync(SHOTS, { recursive: true }); mkdirSync(WAVS, { recursive: true })
const ONLY = arg('only', '')
const lab = await bumpLabPreflight()
const WEB = lab.identity.web
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]))
const ENGINES = { chromium, firefox, webkit }
let checks = 0; const failures = []; const report = { kind: {}, cases: {} }
const check = (name, ok, detail = '') => { checks += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ` (${typeof detail === 'string' ? detail : JSON.stringify(detail)})` : ''}`); if (!ok) failures.push(name) }
const BUMP_RE = /BumpGame|games\/bump|assets\/games\/bump|-loop-[\w-]{6,}\.(ogg|m4a)$/
const MUSIC_RE = /\/assets\/(menu|lobby|match)-loop-[\w-]{6,}\.(ogg|m4a)$/
const TRACK = { menu: { seconds: 80, samples: 3840000 }, lobby: { seconds: 64, samples: 3072000 }, match: { seconds: 60, samples: 2880000 } }
const CEILING = 0.75
const dist = readdirSync('apps/desktop/dist/assets').filter((f) => /-loop-[\w-]+\.(ogg|m4a)$/.test(f))

// ---------- output analysis (Node) ----------
function wav(name, rec) {
  const data = Buffer.from(rec.b64, 'base64'); const h = Buffer.alloc(44)
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22)
  h.writeUInt32LE(rec.sampleRate, 24); h.writeUInt32LE(rec.sampleRate * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40)
  writeFileSync(join(WAVS, `${name}.wav`), Buffer.concat([h, data]))
  return analyse(new Int16Array(data.buffer, data.byteOffset, data.length / 2), rec.sampleRate)
}
// Sample peak and 4x oversampled true peak (Hann-windowed sinc, 12 taps per phase), RMS, clipped samples (|x| >= 1).
function analyse(pcm, sr) {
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
  const db = (v) => (v > 0 ? +(20 * Math.log10(v)).toFixed(2) : -Infinity)
  return { seconds: +(frames / sr).toFixed(2), sampleRate: sr, peak: +peak.toFixed(4), peakDbfs: db(peak), truePeakDbtp: db(tp), rmsDbfs: db(Math.sqrt(sum / (frames * 2 || 1))), clipped, silent: peak < 1e-4 }
}

// ---------- page helpers ----------
const home = (page) => page.waitForFunction(() => document.body.innerText.includes('Mi espacio'), null, { timeout: 150000 })
async function choose(page, label, option) {
  const group = page.getByRole('radiogroup', { name: label, exact: true })
  if (await group.isVisible().catch(() => false)) await group.getByRole('radio', { name: option, exact: true }).click()
  else { await page.getByRole('button', { name: new RegExp(`^${label}:`) }).click(); await page.getByRole('menuitemradio', { name: new RegExp(`^${option}`) }).click() }
  await page.waitForTimeout(150)
}
async function openBump(page) {
  const box = page.getByLabel('Buscar o ir a cualquier parte de Runly')
  await box.click(); await box.fill('/jugar'); await page.waitForTimeout(500); await page.keyboard.press('Enter')
  await page.getByTestId('game-bump').click()
  await page.getByTestId('bump-menu').waitFor({ timeout: 60000 })
}
const SOUND = { enabled: true, volume: 1, channels: { character: true, game: true }, mix: { music: 1, effects: 1 } }
const browsers = {}
async function newPage(engine, { ctx = { viewport: { width: 1280, height: 800 } }, sound = SOUND, noOgg = false } = {}) {
  browsers[engine] ??= lab.wrap(await ENGINES[engine].launch(engine === 'chromium' ? { args: ['--autoplay-policy=no-user-gesture-required'] } : {}))
  const context = await browsers[engine].newContext({ ...ctx, locale: 'es-MX', storageState: state, serviceWorkers: 'block' })
  const page = await context.newPage()
  const errors = [], requests = []
  page.on('pageerror', (e) => { if (!/LockManager lock/.test(e.message)) errors.push(e.message.slice(0, 200)) })
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource|ERR_ABORTED|ERR_FAILED|WebSocket|realtime|interactive-widget|LockManager lock|NS_BINDING_ABORTED/i.test(m.text())) errors.push(m.text().slice(0, 200)) })
  page.on('request', (r) => requests.push(r.url()))
  await page.addInitScript(([s, noOgg]) => {
    localStorage.setItem('runly.games.labs', '1')
    localStorage.setItem('runly.mirai.sound.v1', JSON.stringify(s))
    if (noOgg) { const cp = HTMLMediaElement.prototype.canPlayType; HTMLMediaElement.prototype.canPlayType = function (t) { return /ogg/.test(t) ? '' : cp.call(this, t) } }
    // Count every AudioContext the page creates and closes (Bump must hold at most one at a time).
    const AC = globalThis.AudioContext
    if (AC) {
      globalThis.__ac = { made: 0, closed: 0, by: [] }
      globalThis.AudioContext = class extends AC { constructor(...a) { super(...a); globalThis.__ac.made++; globalThis.__ac.by.push((new Error().stack ?? '').split('\n').slice(2, 4).map((l) => l.trim().split('/').pop()).join(' < ')) } close() { globalThis.__ac.closed++; return super.close() } }
      if (globalThis.webkitAudioContext) globalThis.webkitAudioContext = globalThis.AudioContext
    }
  }, [sound, noOgg])
  const ds = (k) => page.getByTestId('bump-canvas').evaluate((el, key) => el.dataset[key], k).catch(() => null)
  const waitD = (k, v, timeout = 30000) => page.waitForFunction(([key, val]) => { const d = document.querySelector('[data-testid="bump-canvas"]')?.dataset; return Array.isArray(val) ? val.includes(d?.[key]) : d?.[key] === val }, [k, v], { timeout, polling: 100 }).then(() => true, () => false)
  const stats = () => page.evaluate(() => globalThis.__bumpAudio?.stats() ?? null)
  const waitMusic = (t, timeout = 15000) => page.waitForFunction((tr) => globalThis.__bumpAudio?.stats().music?.playing === tr, t, { timeout, polling: 100 }).then(() => true, () => false)
  const recStart = () => page.evaluate(() => globalThis.__bumpAudio?.record(true) ?? null)
  const recStop = () => page.evaluate(async () => {
    const r = await globalThis.__bumpAudio?.record(false); if (!r) return null
    const u8 = new Uint8Array(r.pcm.buffer); let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000))
    return { sampleRate: r.sampleRate, frames: r.frames, b64: btoa(s) }
  })
  const shot = (id, name) => page.screenshot({ path: join(SHOTS, `${id}-${name}.png`) })
  return { page, context, errors, requests, ds, waitD, stats, waitMusic, recStart, recStop, shot }
}
async function capture(p, name, ms, during) {
  await p.recStart(); const work = during ? during() : null; await p.page.waitForTimeout(ms); await work; const r = await p.recStop()
  if (!r || !r.frames) { check(`capture ${name}: recorded`, false, 'no frames'); return null }
  const a = wav(name, r); report.captures ??= {}; report.captures[name] = a
  check(`capture ${name}: not silent, no clipped samples, true peak <= -1 dBTP`, !a.silent && a.clipped === 0 && a.truePeakDbtp <= -1, a)
  return a
}
const limiterCheck = async (p, id) => {
  const s = await p.page.evaluate(() => globalThis.__bumpAudio?.limiterStats(false))
  report.cases[id].limiter = s
  check(`${id}: limiter output never above the ${CEILING} ceiling (worklet stats)`, s && !s.fallback && s.outPeak <= CEILING + 1e-6 && s.overCeiling === 0 && s.clipped === 0, s)
}

// ---------- journey (Chromium desktop, solo 8 players) ----------
async function journey() {
  const id = 'journey'; const out = (report.cases[id] = {}); const p = await newPage('chromium')
  await p.page.goto(WEB + '/'); await home(p.page); await p.page.waitForTimeout(2500)
  check(`${id}: Runly start fetches no Bump file and no music`, !p.requests.some((u) => BUMP_RE.test(u)), p.requests.filter((u) => BUMP_RE.test(u)).slice(0, 3))
  check(`${id}: no AudioContext before Bump opens`, (await p.page.evaluate(() => globalThis.__ac?.made)) === 0)
  p.requests.length = 0
  await openBump(p.page)
  check(`${id}: menu plays Jelly World`, await p.waitMusic('menu'))
  let s = await p.stats(); out.menu = { limiter: s.limiter, load: s.music.loads.menu, latency: s.latency, sampleRate: s.sampleRate }
  check(`${id}: protected output is the AudioWorklet limiter`, s.limiter === 'worklet', s.limiter)
  check(`${id}: menu track decoded at its exact length (no padding)`, s.music.loads.menu?.extraFrames === 0, s.music.loads.menu)
  await p.page.evaluate(() => globalThis.__bumpAudio.limiterStats(true))
  await p.shot(id, 'menu')

  // Menu -> lobby screen (together), captured.
  await capture(p, '1-menu-to-lobby', 4500, async () => { await p.page.waitForTimeout(1500); await p.page.getByTestId('bump-menu-together').click() })
  check(`${id}: together screen plays Jelly Friends`, await p.waitMusic('lobby'))
  s = await p.stats(); out.afterLobby = { transitions: s.music.transitions, maxSources: s.music.maxSources }
  check(`${id}: crossfade never above 2 music sources`, s.music.maxSources <= 2, s.music)
  // Rapid switches: back and forth without waiting.
  for (let i = 0; i < 4; i++) { await p.page.getByTestId('bump-back').click(); await p.page.getByTestId('bump-menu-together').click() }
  await p.page.getByTestId('bump-back').click()
  check(`${id}: after rapid switches the menu track wins`, await p.waitMusic('menu'))
  await p.page.waitForTimeout(1200)
  s = await p.stats(); out.rapid = { transitions: s.music.transitions, superseded: s.music.superseded, maxSources: s.music.maxSources, sources: s.music.sources }
  check(`${id}: rapid switches: at most 2 sources ever, 1 at rest`, s.music.maxSources <= 2 && s.music.sources === 1, out.rapid)
  const fetched = p.requests.filter((u) => MUSIC_RE.test(u)).map((u) => u.split('/').pop())
  out.musicRequests = fetched
  check(`${id}: one format, each track fetched once`, new Set(fetched.map((u) => u.split('.').pop())).size === 1 && fetched.length === new Set(fetched).size, fetched)

  // Solo, 7 bots: countdown keeps the menu, play switches to Crystal Rush.
  await p.page.getByTestId('bump-menu-solo').click(); await p.page.getByTestId('bump-setup').waitFor()
  await choose(p.page, 'Bots rivales', '7'); await choose(p.page, 'Rondas para ganar', '2')
  await p.recStart()
  await p.page.getByTestId('bump-play').click()
  check(`${id}: countdown`, await p.waitD('phase', 'countdown', 60000))
  check(`${id}: the countdown keeps Jelly World`, (await p.stats()).music.playing === 'menu')
  check(`${id}: playing`, await p.waitD('phase', 'playing', 15000))
  check(`${id}: play switches to Crystal Rush`, await p.waitMusic('match', 5000))
  await p.page.waitForTimeout(3000)
  { const r = await p.recStop(); if (r?.frames) { const a = wav('2-countdown-to-combat', r); (report.captures ??= {})['2-countdown-to-combat'] = a; check('capture 2-countdown-to-combat: not silent, no clipped samples, true peak <= -1 dBTP', !a.silent && a.clipped === 0 && a.truePeakDbtp <= -1, a) } }
  check(`${id}: 8 participants`, (await p.ds('players')) === '8')
  await p.shot(id, 'combat')
  if ((await p.ds('phase')) === 'playing') await capture(p, '3-combat-8-players', 6000)
  s = await p.stats(); out.combat = { mixer: s.mixer, ducks: s.music.ducks, duckOverlaps: s.music.duckOverlaps, voices: s.voices, physical: s.physical, nodes: s.nodes }
  check(`${id}: priority cues ducked the music`, s.music.ducks > 0, { ducks: s.music.ducks })
  check(`${id}: voices within policy (8 logical, 5 non-critical)`, s.mixer.maxVoices <= 8 && s.mixer.maxNonCritical <= 5, s.mixer)

  // Sudden death if the arena gets there; otherwise warnings and the sudden cue are injected, and labelled so.
  const sudden = await p.waitD('sudden', '1', 90000)
  out.suddenReached = sudden
  if (sudden) await capture(p, '4-sudden-death-and-warnings', 5000)
  else {
    const phase = await p.ds('phase'); out.suddenFallback = `not reached (phase ${phase}): cues injected`
    await capture(p, '4-sudden-death-and-warnings-injected', 4000, async () => { for (const c of ['warning', 'sudden', 'warning', 'fallMe', 'warning']) { await p.page.evaluate((cue) => globalThis.__bumpAudio.play(cue), c); await p.page.waitForTimeout(500) } })
  }
  check(`${id}: match ends`, await p.waitD('phase', 'matchEnd', 240000))
  const resultTitle = await p.page.getByTestId('bump-results').innerText().then((t) => t.split('\n')[0]).catch(() => '')
  out.result = /Ganaste/.test(resultTitle) ? 'win' : 'defeat or draw'
  const t0 = Date.now()
  await capture(p, `5-${out.result === 'win' ? 'victory' : 'result'}-and-return-to-menu`, 5500)
  check(`${id}: results hold Crystal Rush, then Jelly World returns`, (await p.stats()).music.playing === 'menu', { afterMs: Date.now() - t0 })
  await p.shot(id, 'results')
  // Rematch inside the hold keeps Crystal Rush without a new transition.
  await p.page.getByTestId('bump-rematch').click()
  check(`${id}: rematch`, await p.waitD('phase', ['countdown', 'playing'], 10000))
  check(`${id}: rematch plays Crystal Rush once play starts`, await p.waitMusic('match', 15000))
  await p.page.waitForTimeout(2500)
  // Stress: a burst of every cue, priority ones included, as fast as the page can post them.
  const before = (await p.stats()).mixer
  await p.page.evaluate(() => { const cues = ['bump', 'hit', 'hitFar', 'blocked', 'fall', 'tick', 'warning', 'sudden', 'fallMe', 'go', 'win', 'matchWin', 'roundEnd']; for (let i = 0; i < 300; i++) globalThis.__bumpAudio.play(cues[i % cues.length]) })
  await p.page.waitForTimeout(1500)
  s = await p.stats(); out.stress = { before, after: s.mixer, voices: s.voices, tails: s.tails, physical: s.physical, nodes: s.nodes, musicSources: s.music.sources }
  check(`${id}: stress burst: <= 8 logical voices, <= 5 non-critical, <= 2 music sources`, s.mixer.maxVoices <= 8 && s.mixer.maxNonCritical <= 5 && s.music.maxSources <= 2, s.mixer)
  await limiterCheck(p, id)

  // Hidden tab suspends the context; visible again resumes it.
  await p.page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')) })
  await p.page.waitForTimeout(600)
  out.hiddenState = (await p.stats()).state
  check(`${id}: hidden tab suspends audio`, out.hiddenState === 'suspended', out.hiddenState)
  await p.page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')) })
  await p.page.waitForTimeout(600)
  // Solo pauses when the tab hides: audio stays suspended until the person resumes the match.
  const paused = await p.page.getByTestId('bump-resume').isVisible().catch(() => false)
  out.pausedOnHide = paused
  if (paused) {
    check(`${id}: visible but still paused: audio stays suspended`, (await p.stats()).state === 'suspended')
    await p.page.getByTestId('bump-resume').click(); await p.page.waitForTimeout(600)
  }
  check(`${id}: visible ${paused ? 'and resumed ' : ''}resumes audio`, (await p.stats()).state === 'running')

  // Close and reopen three times: one live AudioContext at most, decoded tracks freed.
  const heap = async () => p.page.evaluate(() => performance.memory?.usedJSHeapSize ?? null)
  out.heap = [await heap()]
  for (let i = 0; i < 3; i++) {
    await p.page.getByTestId('bump-close').click(); await p.page.waitForTimeout(800)
    check(`${id}: close ${i + 1}: no handle, no loop`, await p.page.evaluate(() => !globalThis.__bumpAudio && !globalThis.__bumpLoops))
    await openBump(p.page); check(`${id}: reopen ${i + 1}: menu music`, await p.waitMusic('menu'))
    await p.page.evaluate(() => globalThis.gc?.()); out.heap.push(await heap())
  }
  const ac = await p.page.evaluate(() => globalThis.__ac); out.audioContexts = ac
  // Runly's shared sound singleton (callSounds, used by the shared MirAI/game sounds) is created once and never closed.
  const bumpMade = ac.by.filter((b) => /BumpGame|audio-/.test(b)).length, shared = ac.by.filter((b) => /callSounds/.test(b)).length
  out.audioContexts = { ...ac, bumpMade, shared }
  check(`${id}: Bump holds one live AudioContext after 3 close/reopen cycles (4 opens, 3 closed), shared singleton once`, bumpMade === 4 && ac.closed === 3 && shared <= 1 && ac.made === bumpMade + shared, { bumpMade, closed: ac.closed, shared })
  check(`${id}: no page errors`, p.errors.length === 0, p.errors.slice(0, 3))
  await p.context.close()
}

// ---------- online: lobby track, results return to the lobby ----------
async function online() {
  const id = 'online'; const out = (report.cases[id] = {}); const p = await newPage('chromium')
  await p.page.goto(WEB + '/'); await home(p.page); await openBump(p.page)
  await p.page.getByTestId('bump-menu-together').click(); await p.page.getByTestId('bump-online-entry').waitFor({ timeout: 10000 })
  await p.page.getByTestId('bump-room-create').click(); await p.page.getByTestId('bump-lobby').waitFor({ timeout: 20000 })
  check(`${id}: lobby plays Jelly Friends`, await p.waitMusic('lobby'))
  await p.page.getByRole('radiogroup', { name: 'Bots', exact: true }).getByRole('radio', { name: '3', exact: true }).click().catch(async () => { await p.page.getByRole('button', { name: /^Bots:/ }).click(); await p.page.getByRole('menuitemradio', { name: /^3/ }).click() })
  await p.page.getByRole('radiogroup', { name: 'Rondas para ganar', exact: true }).getByRole('radio', { name: '1', exact: true }).click().catch(async () => { await p.page.getByRole('button', { name: /^Rondas para ganar:/ }).click(); await p.page.getByRole('menuitemradio', { name: /^1/ }).click() })
  await p.page.getByTestId('bump-ready').click()
  await p.page.waitForFunction(() => !document.querySelector('[data-testid="bump-start"]')?.disabled, null, { timeout: 10000 })
  await p.page.getByTestId('bump-start').click()
  check(`${id}: 4 participants`, await p.waitD('players', '4', 60000))
  check(`${id}: countdown keeps Jelly Friends`, (await p.waitD('phase', 'countdown', 15000)) && (await p.stats()).music.playing === 'lobby')
  check(`${id}: play switches to Crystal Rush`, (await p.waitD('phase', 'playing', 15000)) && (await p.waitMusic('match', 5000)))
  check(`${id}: match ends`, await p.waitD('phase', 'matchEnd', 240000))
  check(`${id}: results return to Jelly Friends after the hold`, await p.waitMusic('lobby', 8000))
  const s = await p.stats(); out.music = { transitions: s.music.transitions, maxSources: s.music.maxSources, ducks: s.music.ducks }
  check(`${id}: never above 2 music sources`, s.music.maxSources <= 2, out.music)
  await limiterCheck(p, id)
  await p.page.getByTestId('bump-room-leave').click().catch(() => {})
  check(`${id}: no page errors`, p.errors.length === 0, p.errors.slice(0, 3))
  await p.context.close()
}

// ---------- preferences: mute and music 0 stay silent and fetch no music ----------
async function prefs() {
  for (const [id, sound] of [['muted', { ...SOUND, enabled: false }], ['music-zero', { ...SOUND, mix: { music: 0, effects: 1 } }], ['volume-zero', { ...SOUND, volume: 0 }]]) {
    const out = (report.cases[id] = {}); const p = await newPage('chromium', { sound })
    await p.page.goto(WEB + '/'); await home(p.page); await openBump(p.page); await p.page.waitForTimeout(2500)
    await p.page.getByTestId('bump-menu-together').click(); await p.page.waitForTimeout(1500)
    const s = await p.stats(); out.music = s?.music ?? null
    check(`${id}: no music fetched`, !p.requests.some((u) => MUSIC_RE.test(u)), p.requests.filter((u) => MUSIC_RE.test(u)))
    check(`${id}: nothing playing`, !s?.music?.playing, s?.music?.playing)
    if (id === 'muted') check(`${id}: no AudioContext at all`, !s?.hasContext)
    await p.context.close()
  }
}

// ---------- loops: decode, exact lengths, two full cycles, seam (offline simulation) ----------
async function loops(engine = 'chromium') {
  const id = `loops-${engine}`; const out = (report.cases[id] = {}); const p = await newPage(engine)
  await p.page.goto(WEB + '/'); await home(p.page)
  for (const file of dist) {
    const [track, fmt] = [file.split('-')[0], file.split('.').pop()]
    for (const rate of [48000, 44100]) {
      const r = await p.page.evaluate(async ([url, seconds, rate]) => {
        try {
          const bytes = await (await fetch(url)).arrayBuffer()
          const t0 = performance.now(); const buf = await new OfflineAudioContext(2, 1, rate).decodeAudioData(bytes); const decodeMs = performance.now() - t0
          const nominal = Math.round(seconds * rate); const loopFrames = Math.min(nominal, buf.length)
          // Two full cycles plus 0.5 s, rendered with the player's loop bounds (music.js: loopEnd = min(seconds, duration)).
          const len = loopFrames * 2 + rate / 2; const oc = new OfflineAudioContext(buf.numberOfChannels, len, rate)
          const src = oc.createBufferSource(); src.buffer = buf; src.loop = true; src.loopStart = 0; src.loopEnd = Math.min(seconds, buf.duration); src.connect(oc.destination); src.start(0)
          const out = await oc.startRendering()
          let seamJump = 0, typical = 0, mismatch = 0
          for (let c = 0; c < out.numberOfChannels; c++) {
            const x = out.getChannelData(c), b = buf.getChannelData(c)
            for (const s of [loopFrames, loopFrames * 2]) { seamJump = Math.max(seamJump, Math.abs(x[s] - x[s - 1])); for (let i = 0; i < 64; i++) mismatch = Math.max(mismatch, Math.abs(x[s + i] - b[i])) }
            const d = []; for (let i = 1; i < loopFrames; i += 7) d.push(Math.abs(b[i] - b[i - 1])); d.sort((a, z) => a - z); typical = Math.max(typical, d[Math.floor(d.length * 0.999)])
          }
          return { frames: buf.length, rate: buf.sampleRate, channels: buf.numberOfChannels, extraFrames: buf.length - nominal, decodeMs: Math.round(decodeMs), seamJump: +seamJump.toFixed(5), p999Step: +typical.toFixed(5), seamMismatch: +mismatch.toFixed(6) }
        } catch (e) { return { error: String(e).slice(0, 160) } }
      }, [`${WEB}/assets/${file}`, TRACK[track].seconds, rate])
      const key = `${track}.${fmt}@${rate}`; out[key] = r
      if (r.error) { check(`${id}: ${key} decodes`, false, r.error); continue }
      // A resampling decoder may hand back one frame less than the nominal length (Chromium at 44.1 kHz): the cycle is then
      // one frame (22.7 us) short, reported here, never a gap. More than one frame missing would cut the music.
      check(`${id}: ${key} decodes within one frame of the nominal loop (extra ${r.extraFrames}, padding beyond loopEnd excluded)`, r.extraFrames >= -1 && r.extraFrames <= 1024, r)
      check(`${id}: ${key} two cycles, the seam restarts at sample 0 and its step stays within the track's own p99.9`, r.seamMismatch < 1e-4 && r.seamJump <= r.p999Step * 1.5 + 1e-4, { seamJump: r.seamJump, p999Step: r.p999Step, seamMismatch: r.seamMismatch })
    }
  }
  await p.context.close()
}

// ---------- Firefox subset and the WebKit build ----------
async function firefoxCase(noOgg) {
  const id = `firefox-${noOgg ? 'm4a' : 'ogg'}`; const out = (report.cases[id] = {}); const p = await newPage('firefox', { noOgg })
  await p.page.goto(WEB + '/'); await home(p.page); await openBump(p.page)
  check(`${id}: menu plays Jelly World`, await p.waitMusic('menu', 30000))
  await p.page.getByTestId('bump-menu-together').click()
  check(`${id}: crossfade to Jelly Friends`, await p.waitMusic('lobby', 30000))
  const s = await p.stats(); out.music = { loads: s.music.loads, maxSources: s.music.maxSources }; out.limiter = s.limiter
  const fmts = [...new Set(p.requests.filter((u) => MUSIC_RE.test(u)).map((u) => u.split('.').pop()))]
  check(`${id}: only ${noOgg ? 'M4A' : 'OGG'} fetched`, fmts.length === 1 && fmts[0] === (noOgg ? 'm4a' : 'ogg'), fmts)
  check(`${id}: limiter worklet, at most 2 sources`, s.limiter === 'worklet' && s.music.maxSources <= 2, { limiter: s.limiter, maxSources: s.music.maxSources })
  await p.page.waitForTimeout(1500); await limiterCheck(p, id)
  check(`${id}: no page errors`, p.errors.length === 0, p.errors.slice(0, 3))
  await p.context.close()
}
async function webkitCase() {
  const id = 'webkit-iphone13'; const out = (report.cases[id] = {}); const p = await newPage('webkit', { ctx: devices['iPhone 13'] })
  await p.page.goto(WEB + '/'); await home(p.page); await openBump(p.page); await p.page.waitForTimeout(3000)
  out.webAudio = await p.page.evaluate(() => typeof (globalThis.AudioContext ?? globalThis.webkitAudioContext) === 'function')
  const s = await p.stats(); out.music = s?.music?.playing ?? null; out.limiter = s?.limiter ?? null
  if (!out.webAudio) check(`${id}: no Web Audio in this build: no music fetched, game opens`, !p.requests.some((u) => MUSIC_RE.test(u)))
  else check(`${id}: menu music path runs (Windows WebKit, not Safari)`, await p.waitMusic('menu', 30000), out)
  check(`${id}: no page errors`, p.errors.length === 0, p.errors.slice(0, 3))
  await p.context.close()
}

// ---------- run ----------
const b0 = lab.wrap(await chromium.launch()); browsers.chromium = b0
const c0 = await b0.newContext({ locale: 'es-MX' }); const p0 = await c0.newPage()
await p0.goto(WEB + '/'); await p0.locator('#identifier').fill(env.E2E_USER_EMAIL); await p0.locator('input[type="password"]').fill(env.E2E_USER_PASSWORD); await p0.locator('button[type="submit"]').click()
await home(p0); const state = await c0.storageState(); await c0.close(); await b0.close(); delete browsers.chromium
report.kind = { journey: 'automated playback + captured output (chromium, headless)', online: 'automated playback', prefs: 'automated playback', loops: 'decode verified + offline simulation', firefox: 'automated playback', webkit: 'Windows WebKit build, not Safari', listening: 'none: no human listening in this run' }
const STEPS = { journey, online, prefs, loops: () => loops('chromium'), 'loops-firefox': () => loops('firefox'), firefox: async () => { await firefoxCase(false); await firefoxCase(true) }, webkit: webkitCase }
for (const [name, fn] of Object.entries(STEPS)) { if (ONLY && !name.includes(ONLY)) continue; try { await fn() } catch (e) { check(`${name}: ran`, false, e.message.split('\n')[0]) } }
for (const b of Object.values(browsers)) await b.close()
if (lab.violations.length) { console.log(`FAIL lab guard: requests outside the lab were blocked ${JSON.stringify(lab.violations.slice(0, 5))}`); failures.push('lab guard') }
writeFileSync(join(SHOTS, 'report.json'), JSON.stringify({ checks, failures, ...report }, null, 2))
console.log(`\n${checks - failures.length}/${checks} checks passed`)
process.exitCode = failures.length ? 1 : 0
