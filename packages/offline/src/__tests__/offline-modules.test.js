import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { OFFLINE_MODULES } from '../offline-modules.js'
import { OFFLINE_RESOURCES, matchWriteRoute } from '../offline-capabilities.js'

describe('OFFLINE_MODULES', () => {
  it('is a non-empty array', () => {
    assert.ok(Array.isArray(OFFLINE_MODULES))
    assert.ok(OFFLINE_MODULES.length > 0)
  })

  it('lists exactly the modules with an offline read capability (F01-B)', () => {
    assert.deepEqual([...OFFLINE_MODULES].sort(), ['runly.calendar', 'runly.contacts', 'runly.hr'])
    // Not downloaded: fleet has no consumer (F01-A, D4), catalog lists come from the Commerce contract,
    // ledger needs the local trusted runtime (ADR-04).
    for (const key of ['custom.fleet', 'runly.fleet', 'runly.catalog', 'runly.ledger']) assert.ok(!OFFLINE_MODULES.includes(key), key)
  })

  it('declares writes only for contacts, each with a version-checked conflict strategy', () => {
    const writable = OFFLINE_RESOURCES.filter((r) => r.write.length)
    assert.deepEqual(writable.map((r) => `${r.moduleKey}/${r.entityType}`), ['runly.contacts/contact'])
    assert.ok(OFFLINE_RESOURCES.every((r) => ['version', 'version-merge'].includes(r.conflict)), 'no last-write-wins')
    assert.deepEqual(matchWriteRoute('/contacts/abc', 'PUT')?.operation, 'UPDATE')
    assert.equal(matchWriteRoute('/contacts/abc/enabled', 'PATCH'), null, 'activation stays online-only')
    assert.equal(matchWriteRoute('/hr/employees/abc', 'PUT'), null, 'HR is read-only offline')
  })

  it('contains no duplicate keys', () => {
    assert.equal(OFFLINE_MODULES.length, new Set(OFFLINE_MODULES).size)
  })
})
