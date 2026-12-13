import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tapDiagnostics } from './tap-diagnostics.mjs'

test('suite containers do not inflate the number of failed or skipped test cases', () => {
  const report = tapDiagnostics(`not ok 1 - guest writes
  ---
  type: 'suite'
  ...
    not ok 1 - create
      ---
      type: 'test'
      ...
ok 2 - PostgreSQL integration # SKIP configure an isolated database
  ---
  type: 'suite'
  ...
ok 3 - browser integration # SKIP install browser
  ---
  type: 'test'
  ...`)
  assert.equal(report.failures.length, 2)
  assert.equal(report.failures.filter(row => row.type === 'test').length, 1)
  assert.deepEqual(report.skipped, [{ name: 'browser integration', type: 'test', reason: 'install browser' }])
  assert.deepEqual(report.skippedSuiteContainers, [{ name: 'PostgreSQL integration', type: 'suite', reason: 'configure an isolated database' }])
})
