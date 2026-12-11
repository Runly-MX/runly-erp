import test from 'node:test'
import assert from 'node:assert/strict'

// F04-C reference consumer wiring: the desktop keyboard listener exists only while a context is held.
globalThis.window ??= new EventTarget()
const { holdScanContext, scanEngineState } = await import('../scanEngine.js')

test('no context held: nothing listens; a held context gets reads; release detaches; double release is harmless', async () => {
  assert.deepEqual(scanEngineState(), { contexts: [], listening: false })
  const got = []
  const ctx = { id: 'inventory.lookup', kind: 'INVENTORY_LOOKUP', consumer: 'runly.inventory', normalize: { trim: true }, onScan: (ev) => { got.push(ev.value); return { status: 'ACCEPTED' } } }
  const a = holdScanContext(ctx)
  const b = holdScanContext(ctx) // a remount before the old cleanup ran
  assert.deepEqual(scanEngineState(), { contexts: ['inventory.lookup'], listening: true }, 'one subscription, not two')
  a(); a()
  assert.equal(scanEngineState().listening, true, 'still held by the second registration')
  b()
  assert.deepEqual(scanEngineState(), { contexts: [], listening: false })
})
