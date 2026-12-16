import test from 'node:test'
import assert from 'node:assert/strict'
import { leasableWindow, reviveProfile } from '../edge-bundle-apply.js'

test('F03-C: the Edge leases only inside delegated folio ranges, never into a gap', () => {
  const r = (from, to) => ({ from: String(from), to: String(to) })
  assert.deepEqual(leasableWindow([r(1, 50)], 1n), { start: 1n, end: 50n })
  assert.deepEqual(leasableWindow([r(1, 50), r(51, 100)], 20n), { start: 20n, end: 100n }) // contiguous blocks merge
  assert.deepEqual(leasableWindow([r(1, 50), r(101, 150)], 20n), { start: 20n, end: 50n }) // 51-100 belongs to someone else
  assert.deepEqual(leasableWindow([r(1, 50), r(101, 150)], 51n), { start: 101n, end: 150n }) // first block used up: jump
  assert.equal(leasableWindow([r(1, 50)], 51n), null) // exhausted until the central delegates more
  assert.equal(leasableWindow([], 1n), null)
})

test('R04/R05: a bundle profile logo is revived to bytes from base64 or from a serialized Buffer, and a profile without logo is untouched', () => {
  const bytes = Buffer.from([1, 2, 3, 250])
  assert.deepEqual(reviveProfile({ id: 'p', logoPng: bytes.toString('base64') }).logoPng, bytes)
  assert.deepEqual(reviveProfile({ id: 'p', logoPng: JSON.parse(JSON.stringify(bytes)) }).logoPng, bytes)
  assert.equal(reviveProfile({ id: 'p', logoPng: null }).logoPng, null)
  assert.equal(reviveProfile(null), null)
})
