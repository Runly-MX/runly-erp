import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classify, sourcePatterns } from './lab-temp-audit.mjs'

const patterns = sourcePatterns(["const ROOT = join(tmpdir(), `runly-f04a-lab-${process.pid}`)", 'let d = std::env::temp_dir().join(format!("runly-store-{}-{}", name, pid));', "const R = join(tmpdir(), `runly-${RUN}`)"])
const ctx = { patterns, refs: new Set(['runly-f04a-shots-x']), pids: new Set([4242]), now: Date.UTC(2026, 11, 11) }
const old = ctx.now - 3 * 86400000

test('a bare runly-${X} literal does not claim every folder', () => {
  assert.equal(patterns.length, 2)
  assert.equal(classify({ name: 'runly-something-else', mtime: old }, ctx), 'UNKNOWN')
})
test('ownership needs a source pattern, age and a dead pid', () => {
  assert.equal(classify({ name: 'runly-f04a-lab-1234', mtime: old }, ctx), 'LEGACY')
  assert.equal(classify({ name: 'runly-store-mig-1234', mtime: ctx.now - 1000 }, ctx), 'RECENT')
  assert.equal(classify({ name: 'runly-f04a-lab-4242', mtime: ctx.now - 1000 }, ctx), 'ACTIVE')
})
test('evidence, links and markers', () => {
  assert.equal(classify({ name: 'runly-f04a-shots-x', mtime: old }, ctx), 'PROTECTED')
  assert.equal(classify({ name: 'runly-f04a-lab-1', mtime: old, link: true }, ctx), 'UNKNOWN')
  assert.equal(classify({ name: 'runly-x', mtime: old, marker: { pid: 4242, expires: '2020-01-01' } }, ctx), 'ACTIVE')
  assert.equal(classify({ name: 'runly-x', mtime: old, marker: { pid: 1, expires: '2020-01-01' } }, ctx), 'MARKED')
})
test('a folder with a link or junction inside is never deletable', () => {
  assert.equal(classify({ name: 'runly-f04a-lab-1234', mtime: old, innerLinks: 1 }, ctx), 'UNKNOWN')
  assert.equal(classify({ name: 'runly-x', mtime: old, innerLinks: 2, marker: { pid: 1, expires: '2020-01-01' } }, ctx), 'UNKNOWN')
})
