import test from 'node:test'
import assert from 'node:assert/strict'
import { isPathAllowedByNavigation } from '../module-screen-resolver.js'

const module = { key: 'custom.am', navigation: [{ path: '/app/m/custom.am/resumen' }], authorizedRoutes: ['/activo/:activoId', '/nuevo'] }

test('composed pages with parameters are reachable only when the API authorized the route', () => {
  assert.equal(isPathAllowedByNavigation(module, '/activo/0190aa'), true)
  assert.equal(isPathAllowedByNavigation(module, '/activo/0190aa/extra'), false)
  assert.equal(isPathAllowedByNavigation({ ...module, authorizedRoutes: [] }, '/activo/0190aa'), false)
  assert.equal(isPathAllowedByNavigation(module, '/nuevo'), true)
  assert.equal(isPathAllowedByNavigation(module, '/otra'), false)
})
