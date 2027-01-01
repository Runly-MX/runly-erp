import test from 'node:test'
import assert from 'node:assert/strict'
import '../ui/scan-area.js'

const { crop, nearest, gate } = globalThis.runlyScanArea

test('the frame maps to video pixels with object-fit: cover, cut at the sides and above and below', () => {
  // 1080x1920 video in a 360x800 box: height decides (k = 800/1920), 45 px are cut on each side.
  assert.deepEqual(crop(1080, 1920, { left: 0, top: 0, width: 360, height: 800 }, { left: 30, top: 280, width: 300, height: 225 }), { x: 180, y: 672, w: 720, h: 540 })
  // 1920x1080 video in an 800x600 box at (10, 20): the centred frame stays centred.
  const r = crop(1920, 1080, { left: 10, top: 20, width: 800, height: 600 }, { left: 210, top: 170, width: 400, height: 300 })
  assert.equal(r.x + r.w / 2, 960); assert.equal(r.y + r.h / 2, 540)
})

test('with several codes in the frame the nearest to the centre wins', () => {
  const at = (rawValue, x, y) => ({ rawValue, boundingBox: { x, y, width: 20, height: 20 } })
  assert.equal(nearest([at('edge', 0, 0), at('centre', 95, 70), at('', 90, 65)], 200, 150).rawValue, 'centre')
  assert.equal(nearest([], 200, 150), null)
})

test('a code needs two equal reads, counts once while it stays, and again after leaving', () => {
  const g = gate(1000)
  assert.equal(g('A', 0), null); assert.equal(g('A', 120), 'A')
  for (let t = 240; t < 6000; t += 120) assert.equal(g(t % 480 ? 'A' : null, t), null)
  assert.equal(g(null, 7200), null); assert.equal(g('A', 7320), null); assert.equal(g('A', 7440), 'A')
  assert.equal(g('B', 7560), null); assert.equal(g('C', 7680), null); assert.equal(g('C', 7800), 'C') // one wrong read is never used
})
