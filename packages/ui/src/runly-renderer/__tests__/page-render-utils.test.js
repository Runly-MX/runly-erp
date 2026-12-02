import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPagePath, deviceForWidth, isNodeVisible, matchPagePath, pickResponsive } from '../page-render-utils.js'

test('responsive values fall back to the next smaller breakpoint', () => {
  assert.equal(pickResponsive({ base: 12, md: 6 }, 'mobile'), 12)
  assert.equal(pickResponsive({ base: 12, md: 6 }, 'desktop'), 6)
  assert.equal(pickResponsive({ lg: 3 }, 'tablet', 9), 9)
  assert.equal(pickResponsive(4, 'mobile'), 4)
  assert.deepEqual(['mobile', 'tablet', 'desktop'], [390, 820, 1280].map(deviceForWidth))
})

test('page paths match with parameters and rebuild with encoding', () => {
  assert.deepEqual(matchPagePath('/app/m/custom.a/activo/:id', '/app/m/custom.a/activo/abc%20d'), { id: 'abc d' })
  assert.equal(matchPagePath('/app/m/custom.a/activo/:id', '/app/m/custom.a/otro/1'), null)
  assert.equal(buildPagePath('/app/m/custom.a/activo/:id', { id: 'a/b' }), '/app/m/custom.a/activo/a%2Fb')
})

test('visibility combines device and an expression over page params', () => {
  const node = { visible: { devices: ['desktop', 'tablet'], when: "params.estado == 'activo'" } }
  assert.equal(isNodeVisible(node, 'mobile', { estado: 'activo' }), false)
  assert.equal(isNodeVisible(node, 'desktop', { estado: 'activo' }), true)
  assert.equal(isNodeVisible(node, 'desktop', { estado: 'baja' }), false)
  assert.equal(isNodeVisible({}, 'mobile', {}), true)
})
