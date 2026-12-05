// F01-C: the offline write version prefers the database revision; old queued operations keep working.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decideUpdate, versionOf } from '../sync-conflict.js'

const at = '2026-12-04T10:00:00.000Z'
test('rowVersion is the version when present; same updatedAt with a different revision is a change', () => {
  assert.equal(versionOf({ rowVersion: 4, updatedAt: at }), 'r:4')
  const current = { rowVersion: 5, updatedAt: at, name: 'Server', email: 'x' }
  assert.equal(decideUpdate({ payload: { name: 'Mine' }, base: { name: 'Base' }, baseVersion: 'r:4', current }).reason, 'CHANGED')
  assert.equal(decideUpdate({ payload: { name: 'Mine' }, base: { name: 'Base' }, baseVersion: 'r:5', current }).action, 'apply')
})
test('a base queued before F01-C (updatedAt ISO) is compared with updatedAt', () => {
  const current = { rowVersion: 9, updatedAt: at, name: 'Base' }
  assert.equal(decideUpdate({ payload: { name: 'Mine' }, base: { name: 'Base' }, baseVersion: at, current }).action, 'apply')
})
