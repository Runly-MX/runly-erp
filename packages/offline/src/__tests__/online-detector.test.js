import { test } from 'node:test'
import assert from 'node:assert/strict'
import { OnlineDetector, backoffDelay, classifyProbe } from '../online-detector.js'

// Manual clock: timers only fire when the test advances them.
function fakeTimers() {
  let now = 0, seq = 0
  const pending = new Map()
  return {
    now: () => now,
    timers: {
      setTimeout: (fn, ms) => { const id = ++seq; pending.set(id, { at: now + ms, fn }); return id },
      clearTimeout: (id) => pending.delete(id),
    },
    async advance(ms) {
      const target = now + ms
      for (;;) {
        const next = [...pending.entries()].sort((a, b) => a[1].at - b[1].at)[0]
        if (!next || next[1].at > target) break
        pending.delete(next[0]); now = next[1].at; next[1].fn()
        await new Promise(setImmediate)
      }
      now = target
    },
    scheduled: () => [...pending.values()].map((t) => t.at - now),
  }
}

function detectorWith({ answer, navigatorOnline = () => true, clock = fakeTimers() }) {
  const probes = []
  const fetchImpl = async (url, init) => { probes.push(init?.method); return answer() }
  const detector = new OnlineDetector({ getNavigatorOnline: navigatorOnline, probeUrl: 'http://lan-server:4010/health', fetchImpl, timers: clock.timers, now: clock.now, random: () => 0.5 })
  return { detector, probes, clock }
}

test('a server error page is degraded, a gateway error or no answer is unreachable', () => {
  assert.equal(classifyProbe({ status: 200 }), 'online')
  assert.equal(classifyProbe({ status: 404 }), 'online')
  assert.equal(classifyProbe({ status: 503 }), 'degraded')
  assert.equal(classifyProbe({ status: 502 }), 'unreachable')
  assert.equal(classifyProbe({ status: 504 }), 'unreachable')
  assert.equal(classifyProbe(null), 'unreachable')
})

test('scenario 1: internet up, instance down -> unreachable although navigator.onLine is true', async () => {
  const { detector } = detectorWith({ answer: () => { throw new TypeError('Failed to fetch') } })
  assert.equal(await detector.checkNow(), false)
  assert.equal(detector.status(), 'unreachable')
  detector.destroy()
})

test('scenario 2: a LAN server without internet is online (the probe targets the instance, not the internet)', async () => {
  const { detector } = detectorWith({ answer: () => ({ status: 200 }) })
  assert.equal(await detector.checkNow(), true)
  assert.equal(detector.status(), 'online')
  detector.destroy()
})

test('no network interface: offline without sending a probe', async () => {
  const { detector, probes } = detectorWith({ answer: () => ({ status: 200 }), navigatorOnline: () => false })
  assert.equal(await detector.checkNow(), false)
  assert.equal(detector.status(), 'offline')
  assert.equal(probes.length, 0)
  detector.destroy()
})

test('scenario 3: recovery after an outage is detected by the backoff probes, which grow and are jittered', async () => {
  let up = false
  const { detector, probes, clock } = detectorWith({ answer: () => { if (!up) throw new TypeError('down'); return { status: 200 } } })
  const changes = []
  detector.onChange((online, status) => changes.push(status))
  await detector.checkNow()
  assert.deepEqual(clock.scheduled(), [5_000])
  await clock.advance(5_000)
  assert.deepEqual(clock.scheduled(), [10_000])
  up = true
  await clock.advance(10_000)
  assert.equal(detector.status(), 'online')
  assert.deepEqual(changes, ['unreachable', 'online'])
  assert.deepEqual(clock.scheduled(), [60_000], 'back to the slow heartbeat')
  assert.equal(probes.length, 3)
  assert.equal(backoffDelay(20, () => 0.5), 60_000, 'capped')
  assert.equal(backoffDelay(1, () => 0), 4_000, 'jitter -20%')
  assert.equal(backoffDelay(1, () => 1), 6_000, 'jitter +20%')
  detector.destroy()
})

test('a burst of failed requests causes at most one probe per gap', async () => {
  const { detector, probes, clock } = detectorWith({ answer: () => { throw new TypeError('down') } })
  await detector.checkNow()
  for (let i = 0; i < 10; i++) detector.reportFailure()
  await clock.advance(1_999)
  assert.equal(probes.length, 1)
  await clock.advance(1)
  assert.equal(probes.length, 2)
  detector.destroy()
})

test('a successful request restores online without waiting for the next probe', async () => {
  const { detector } = detectorWith({ answer: () => { throw new TypeError('down') } })
  await detector.checkNow()
  detector.reportSuccess()
  assert.equal(detector.status(), 'online')
  detector.destroy()
})

test('losing the network interface is immediate; regaining it probes before declaring online', async () => {
  let iface = true
  const listeners = {}
  const realWindow = globalThis.window
  globalThis.window = { addEventListener: (e, fn) => { listeners[e] = fn }, removeEventListener: () => {} }
  try {
    const { detector, probes } = detectorWith({ answer: () => ({ status: 200 }), navigatorOnline: () => iface })
    iface = false
    listeners.offline()
    assert.equal(detector.status(), 'offline')
    iface = true
    listeners.online()
    await new Promise(setImmediate)
    assert.equal(probes.length, 1)
    assert.equal(detector.status(), 'online')
    detector.destroy()
  } finally {
    globalThis.window = realWindow
  }
})

test('hidden tabs skip the heartbeat and probe once when shown again', async () => {
  const realDocument = globalThis.document
  const listeners = {}
  let visibilityState = 'hidden'
  globalThis.document = { get visibilityState() { return visibilityState }, addEventListener: (e, fn) => { listeners[e] = fn }, removeEventListener: () => {} }
  try {
    const { detector, probes, clock } = detectorWith({ answer: () => ({ status: 200 }) })
    await clock.advance(60_000 * 3)
    assert.equal(probes.length, 0)
    visibilityState = 'visible'
    listeners.visibilitychange()
    await new Promise(setImmediate)
    assert.equal(probes.length, 1)
    detector.destroy()
  } finally {
    globalThis.document = realDocument
  }
})

test('destroy cancels a probe still in flight and nothing fires afterwards', async () => {
  const clock = fakeTimers(); let signal = null; const changes = []
  const fetchImpl = (url, init) => { signal = init.signal; return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))) }
  const detector = new OnlineDetector({ getNavigatorOnline: () => true, probeUrl: 'http://lan-server:4010/health', fetchImpl, timers: clock.timers, now: clock.now, random: () => 0.5 })
  detector.onChange((online, status) => changes.push(status))
  const probing = detector.checkNow()
  assert.ok(signal && !signal.aborted)
  detector.destroy()
  assert.equal(signal.aborted, true, 'the in-flight probe is aborted')
  await probing
  await clock.advance(120_000)
  assert.deepEqual(changes, [], 'no status change and no new probe after destroy')
  assert.deepEqual(clock.scheduled(), [])
})
