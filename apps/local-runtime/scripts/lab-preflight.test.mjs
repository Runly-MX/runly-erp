import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fnv1a64, preflight, EXES, releaseVersionProblems } from './lab-preflight.mjs'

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

test('a release-lab binary of another version (throwaway build) or without its build record is refused', () => {
  const dir = mkdtempSync(join(tmpdir(), 'runly-preflight-rec-')), exe = join(dir, 'runly_local_runtime.exe')
  const tree = JSON.parse(readFileSync(new URL('../src-tauri/tauri.pos.conf.json', import.meta.url), 'utf8')).version
  try {
    writeFileSync(exe, 'binary bytes'); const sha256 = createHash('sha256').update('binary bytes').digest('hex')
    assert.match(releaseVersionProblems(exe).join(), /BUILD_RECORD_MISSING/)
    writeFileSync(join(dir, 'runly-build.json'), JSON.stringify({ version: '0.11.1-updlab.2', variant: 'lab', sha256 }))
    assert.match(releaseVersionProblems(exe).join(), /BUILD_VERSION/)
    writeFileSync(join(dir, 'runly-build.json'), JSON.stringify({ version: tree, variant: 'lab', sha256: '0'.repeat(64) }))
    assert.match(releaseVersionProblems(exe).join(), /BUILD_RECORD_MISMATCH/)
    writeFileSync(join(dir, 'runly-build.json'), JSON.stringify({ version: tree, variant: 'lab', sha256 }))
    assert.deepEqual(releaseVersionProblems(exe), [])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
