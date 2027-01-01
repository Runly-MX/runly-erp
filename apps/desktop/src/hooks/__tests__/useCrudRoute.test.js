import { test } from 'node:test'
import assert from 'node:assert/strict'
import { crudNavigation, crudPath } from '../useCrudRoute.js'

test('crudPath builds list, detail, create and edit paths', () => {
  assert.equal(crudPath('/b', 'list'), '/b')
  assert.equal(crudPath('/b', 'create'), '/b/new')
  assert.equal(crudPath('/b', 'detail', '7'), '/b/7')
  assert.equal(crudPath('/b', 'edit', '7'), '/b/7/edit')
  assert.equal(crudPath('/b', 'detail'), '/b')
})

test('crudNavigation pushes, replaces only when leaving a form, and skips no-ops', () => {
  assert.equal(crudNavigation('/b', '/b'), null)
  assert.equal(crudNavigation('/b', null), null)
  assert.deepEqual(crudNavigation('/b', '/b/7'), { replace: false })
  assert.deepEqual(crudNavigation('/b/7', '/b/7/edit'), { replace: false })
  assert.deepEqual(crudNavigation('/b/new', '/b/7'), { replace: true })
  assert.deepEqual(crudNavigation('/b/7/edit', '/b'), { replace: true })
})
