import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fnv1a64, preflight, EXES } from './lab-preflight.mjs'

test('FNV-1a 64 matches the reference vectors', () => {
  assert.equal(fnv1a64([]), 'cbf29ce484222325')
  assert.equal(fnv1a64([Buffer.from('a')]), 'af63dc4c8601ec8c')
  assert.equal(fnv1a64([Buffer.from('foo'), Buffer.from('bar')]), '85944171f73967e8')
})

test('a binary without identity, missing or of another kind is refused with the rebuild command', () => {
  const fake = join(tmpdir(), `runly-preflight-test-${process.pid}.exe`)
  writeFileSync(fake, 'MZ no identity here')
  const r = preflight(fake, { kind: 'debug' })
  assert.equal(r.ok, false)
  assert.match(r.problems[0], /BINARY_WITHOUT_IDENTITY/)
  assert.match(r.rebuild, /cargo build/)
  writeFileSync(fake, 'MZ RUNLY-LR-BUILD{id=0;schema=1;app=runly.pos;kind=debug;files=1}')
  const old = preflight(fake, { kind: 'release-lab', needs: ['pos_print', 'shell_exec'] })
  assert.ok(old.problems.some((p) => p.startsWith('BUILD_KIND')))
  assert.ok(old.problems.some((p) => p.startsWith('SCHEMA')))
  assert.ok(old.problems.some((p) => p.startsWith('SOURCES_CHANGED')))
  assert.ok(old.problems.includes('COMMAND_NOT_ALLOWED: shell_exec'))
  assert.ok(!old.problems.includes('COMMAND_NOT_ALLOWED: pos_print'))
  assert.match(preflight(join(tmpdir(), 'nope.exe')).problems[0], /BINARY_MISSING/)
  rmSync(fake)
})

test('the debug binary built from this tree is accepted (when present)', { skip: !existsSync(EXES.debug) }, () => {
  const r = preflight(EXES.debug, { kind: 'debug' })
  assert.deepEqual(r.problems, [], 'rebuild the debug binary if this fails after a code change')
})
