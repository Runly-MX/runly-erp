import test from 'node:test'
import assert from 'node:assert/strict'
import { createScanEngine, attachKeyboard, normalizeValue, checkRaw, checkProfile, DEFAULT_PROFILE, SCAN_EVENT_VERSION } from '../scan/index.js'

let n = 0
const mk = (o = {}) => createScanEngine({ terminalId: 't1', appId: 'runly.pos', clock: () => 1000, uuid: () => `id-${++n}`, ...o })
const ctx = (id, onScan = async () => ({ status: 'ADDED' }), x = {}) => ({ id, kind: 'ADD_PRODUCT', consumer: 'pos', onScan, ...x })

test('the raw value is kept; normalization never turns a code into a number nor changes case unless asked', () => {
  assert.deepEqual(normalizeValue('  0075012345678\r\n'), { value: '0075012345678', changed: true })
  assert.equal(normalizeValue('sn-ab12', { upper: true }).value, 'SN-AB12')
  assert.equal(normalizeValue('Sn-ab12').value, 'Sn-ab12', 'serials keep their case by default')
  assert.equal(normalizeValue('X1234', { stripPrefix: 'X' }).value, '1234')
  assert.equal(checkRaw('ab\u0007cd').reason, 'CONTROL_CHARS')
  assert.equal(checkRaw('01\u001d10ABC').ok, true, 'GS1 group separator is data')
  assert.equal(checkRaw('x'.repeat(257)).reason, 'TOO_LONG')
  assert.equal(checkProfile({ ...DEFAULT_PROFILE, name: 'Lector caja', maxGapMs: 1 }).reason, 'INVALID_ARG:maxGapMs')
  assert.equal(checkProfile({ ...DEFAULT_PROFILE, name: 'Lector caja', suffix: 'CRLF' }).reason, 'INVALID_ARG:suffix')
})

test('one consumer: the topmost context; re-acquiring the same id replaces it; release and identity change drop it', async () => {
  const e = mk(); const got = []
  const relA = e.acquire(ctx('pos.sale', async (ev) => { got.push(['A', ev.value]) }))
  e.acquire(ctx('pos.sale', async (ev) => { got.push(['A2', ev.value]) }))
  assert.deepEqual(e.contexts(), ['pos.sale'], 'no duplicate subscription after a remount')
  const relB = e.acquire(ctx('hub.test', async (ev) => { got.push(['B', ev.value]) }, { kind: 'TEST' }))
  await e.submit({ raw: '7501', origin: 'LAB_SIMULATED', transport: 'LAB' })
  relB(); await e.submit({ raw: '7502', origin: 'LAB_SIMULATED', transport: 'LAB' })
  let mounted = true
  e.acquire(ctx('hub.test', async (ev) => { got.push(['C', ev.value]) }, { kind: 'TEST', alive: () => mounted }))
  mounted = false; await e.submit({ raw: '7504', origin: 'LAB_SIMULATED', transport: 'LAB' })
  assert.deepEqual(e.contexts(), ['pos.sale'], 'a context whose screen is gone is dropped, not left eating reads')
  relA() // stale release of the replaced registration is harmless
  assert.deepEqual(got, [['B', '7501'], ['A2', '7502'], ['A2', '7504']])
  e.setIdentity({ companyId: 'c2', userId: 'u1' })
  assert.deepEqual(e.contexts(), [])
  assert.equal((await e.submit({ raw: '7503', origin: 'MANUAL', transport: 'KEYBOARD' })).status, 'NO_CONTEXT')
})

test('the event carries what the source gave and nothing invented', async () => {
  const e = mk(); let ev
  e.acquire(ctx('pos.sale', async (x) => { ev = x }))
  await e.submit({ raw: '0012345', origin: 'KEYBOARD_INFERRED', transport: 'KEYBOARD_WEDGE' })
  assert.equal(ev.version, SCAN_EVENT_VERSION)
  assert.deepEqual([ev.raw, ev.value, ev.deviceId, ev.symbology, ev.terminalId, ev.context.kind], ['0012345', '0012345', null, null, 't1', 'ADD_PRODUCT'])
})

test('a blocked context rejects the read; a technical duplicate (same event id) is dropped; the same code twice is two events', async () => {
  let open = true; const seen = []
  const e = mk(); e.acquire(ctx('pos.sale', async (x) => { seen.push(x.value) }, { blocked: () => open }))
  assert.equal((await e.submit({ raw: '7501', origin: 'KEYBOARD_INFERRED', transport: 'KEYBOARD_WEDGE' })).status, 'BLOCKED')
  open = false
  await e.submit({ raw: '7501', origin: 'ANDROID_INTENT', transport: 'ANDROID_INTENT', eventId: 'intent-1' })
  assert.equal((await e.submit({ raw: '7501', origin: 'ANDROID_INTENT', transport: 'ANDROID_INTENT', eventId: 'intent-1' })).status, 'DUPLICATE_EVENT')
  await e.submit({ raw: '7501', origin: 'KEYBOARD_INFERRED', transport: 'KEYBOARD_WEDGE' })
  assert.deepEqual(seen, ['7501', '7501'], 'no global value+time dedup: the consumer decides (POS adds quantity)')
})

test('a burst is delivered in order, one at a time', async () => {
  const e = mk(); const order = []; let inflight = 0, max = 0
  e.acquire(ctx('pos.sale', async (x) => { inflight++; max = Math.max(max, inflight); await new Promise((r) => setTimeout(r, 2)); order.push(x.value); inflight-- }))
  await Promise.all(Array.from({ length: 30 }, (_, i) => e.submit({ raw: `C${i}`, origin: 'LAB_SIMULATED', transport: 'LAB' })))
  assert.equal(max, 1); assert.deepEqual(order, Array.from({ length: 30 }, (_, i) => `C${i}`))
})

// ---- keyboard assembler -----------------------------------------------------------------------------------------
function rig({ profile = DEFAULT_PROFILE, blocked = () => false } = {}) {
  let t = 0; const got = []
  const e = mk(); const input = { tagName: 'INPUT', value: '' }
  e.acquire(ctx('pos.sale', async (x) => { got.push([x.origin, x.raw]) }, { blocked, input }))
  const kb = attachKeyboard({ target: { addEventListener() {}, removeEventListener() {} }, engine: e, profile: () => profile, now: () => t })
  const key = (k, gap, target = input) => { t += gap; const ev = { key: k, target, prevented: false, preventDefault() { this.prevented = true } }; kb.handle(ev); if (k.length === 1 && !ev.prevented && target.value != null) target.value += k; return ev }
  const type = (s, gap, target) => [...s].map((c) => key(c, gap, target))
  return { e, got, input, key, type, settle: () => new Promise((r) => setTimeout(r, 5)) }
}

test('a fast burst ending in Enter is a scan: Enter swallowed, the field rolled back; slow typing + Enter is MANUAL', async () => {
  const r = rig()
  r.type('0075012345678', 8); const enter = r.key('Enter', 8)
  await r.settle()
  assert.ok(enter.prevented); assert.equal(r.input.value, '')
  assert.deepEqual(r.got, [['KEYBOARD_INFERRED', '0075012345678']], 'leading zeros kept')
  r.type('SKU-9', 150); r.key('Enter', 150)
  assert.equal(r.input.value, '', 'taken at once: the next keys start a new value')
  r.type('SKU-8', 150); r.key('Enter', 150); await r.settle()
  assert.deepEqual(r.got.slice(-2), [['MANUAL', 'SKU-9'], ['MANUAL', 'SKU-8']], 'two reads, never "SKU-9SKU-8"')
  let blocked = false
  const b = rig({ blocked: () => blocked }); blocked = true
  b.type('SKU-7', 150); const ent = b.key('Enter', 150)
  await b.settle()
  assert.ok(ent.prevented); assert.equal(b.input.value, 'SKU-7', 'blocked: the text is kept'); assert.equal(b.e.stats().blocked, 1, 'answered BLOCKED (the person is told)'); assert.deepEqual(b.got, [])
})

test('Tab suffix and a configured prefix (profile origin; the reader never types into the field)', async () => {
  const r = rig({ profile: { ...DEFAULT_PROFILE, profileId: 'p1', prefix: '~', suffix: 'TAB' } })
  const evs = r.type('~ABC123', 5); const tab = r.key('Tab', 5); await r.settle()
  assert.ok(tab.prevented && evs.slice(1).every((e) => e.prevented))
  assert.deepEqual(r.got, [['KEYBOARD_PROFILE', 'ABC123']])
})

test('sensitive action open (payment, PIN): a scan into its field never confirms it and the field keeps its value', async () => {
  let blocked = true
  const r = rig({ blocked: () => blocked })
  const cash = { tagName: 'INPUT', value: '500' }
  r.type('7501234567890', 6, cash); const enter = r.key('Enter', 6, cash); await r.settle()
  assert.ok(enter.prevented, 'the reader Enter does not reach the payment field'); assert.equal(cash.value, '500')
  assert.deepEqual(r.got, [], 'nothing reached the sale while blocked')
  const short = (r.type('123', 6, cash), r.key('Enter', 6, cash)); assert.ok(short.prevented, 'even a short fast tail is swallowed while blocked')
  const pin = { tagName: 'INPUT', value: '' }
  r.type('4829', 180, pin); const human = r.key('Enter', 180, pin)
  assert.equal(human.prevented, false, 'a person typing their PIN still confirms with Enter')
  blocked = false
})

test('focus loss resets a burst; modifier shortcuts never count; a long pause splits two reads', async () => {
  const r = rig(); const other = { tagName: 'INPUT', value: '' }
  r.type('75012', 5, other); r.key('ArrowLeft', 5, other); r.type('345', 5, other); const enter = r.key('Enter', 5, other); await r.settle()
  assert.equal(enter.prevented, false, 'an interrupted burst is typing, not a scan'); assert.deepEqual(r.got, [])
  r.type('7501', 5, other); r.key('Enter', 400, other); await r.settle()
  assert.deepEqual(r.got, [], 'a suffix long after the burst is not part of it')
})

test('the POS UI copy of the engine is generated from this source', async () => {
  const { readFileSync } = await import('node:fs')
  const { OUT, generated } = await import('../../scripts/sync-scan-engine.mjs')
  assert.equal(readFileSync(OUT, 'utf8'), generated(), 'run node packages/core/scripts/sync-scan-engine.mjs')
})

test('F04-D: one gap a little over maxGapMs never yields a truncated read; the person path gets the whole text', async () => {
  const e = createScanEngine({ uuid: () => 'u' })
  const got = []
  e.acquire({ id: 'inv', kind: 'INVENTORY_LOOKUP', onScan: (ev) => { got.push(ev.value) } })
  let t = 0
  const input = { tagName: 'INPUT', value: '' }
  const kb = attachKeyboard({ target: { addEventListener() {}, removeEventListener() {} }, engine: e, profile: () => DEFAULT_PROFILE, now: () => t })
  const key = (k, gap) => { t += gap; const ev = { key: k, target: input, prevented: false, preventDefault() { this.prevented = true } }; kb.handle(ev); if (k.length === 1 && !ev.prevented) input.value += k; return ev }
  void [...'SKU25X1'].forEach((c, i) => key(c, i === 1 ? 40 : 10))
  const enter = key('Enter', 10)
  await new Promise((r) => setTimeout(r, 5))
  assert.deepEqual(got, [], 'no read of "KU25X1"')
  assert.equal(enter.prevented, false, 'the Enter reaches the field')
  assert.equal(input.value, 'SKU25X1', 'the whole code stays for the field logic')
  // A clean fast burst after the person's Enter is still a read, and a pause far longer than 4x maxGapMs starts a clean burst.
  input.value = ''; [...'ABC12345'].forEach((c) => key(c, 5)); key('Enter', 5)
  input.value = ''; key('Z', 500); [...'99887766'].forEach((c) => key(c, 5)); key('Enter', 5)
  await new Promise((r) => setTimeout(r, 5))
  assert.deepEqual(got, ['ABC12345', 'Z99887766'])
})

test('idle() settles only after every read submitted so far was handled, queued ones included (a sale F8 waits on it)', async () => {
  const e = mk(); const got = []; let release
  const gate = new Promise((r) => { release = r })
  e.acquire(ctx('pos.sale', async (ev) => { if (ev.value === 'AAAA') await gate; got.push(ev.value) }))
  e.submit({ raw: 'AAAA', origin: 'MANUAL', transport: 'KEYBOARD' }); e.submit({ raw: 'BBBB', origin: 'MANUAL', transport: 'KEYBOARD' })
  let settled = false; const idle = e.idle().then(() => { settled = true })
  await new Promise((r) => setTimeout(r, 10)); assert.equal(settled, false, 'the first read is still in its consumer')
  release(); await idle
  assert.deepEqual(got, ['AAAA', 'BBBB'], 'both reads, in order, before idle() settled')
})

test('a suffix-less read waiting for its idle timer is finished by the next non-character key (F8), before that key reaches the app', () => {
  const e = mk(); const sent = []; let timer = null; let t = 0
  e.submit = (input) => { sent.push(input.raw); return Promise.resolve({ status: 'ADDED' }) }
  const target = new EventTarget()
  attachKeyboard({ target, engine: e, profile: () => ({ ...DEFAULT_PROFILE, suffix: 'NONE' }), now: () => t, setTimer: (f) => { timer = f; return 1 }, clearTimer: () => { timer = null } })
  const key = (k) => { const ev = new Event('keydown'); ev.key = k; target.dispatchEvent(ev) }
  for (const ch of '7501055302') { t += 5; key(ch) }
  assert.ok(timer, 'the read waits for its idle timer')
  key('F8')
  assert.deepEqual(sent, ['7501055302'], 'submitted before F8 went on')
  assert.equal(timer, null)
})
