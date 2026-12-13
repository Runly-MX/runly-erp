import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inspectMotionInventory } from './motion-inventory.mjs'

test('login may name a dynamic preload asset without statically containing its Motion modules', () => {
  const graph = { version: 1, chunks: [{ file: 'assets/AppEntry.js', modules: ['react/index.js'] }, { file: 'assets/AnimatePresence.js', modules: ['framer-motion/dist/es/components/AnimatePresence/index.mjs'] }] }
  assert.deepEqual(inspectMotionInventory(graph, new Set(['assets/AppEntry.js'])), { valid: true, exists: true, leaked: [] })
  assert.deepEqual(inspectMotionInventory(graph, new Set(['assets/AppEntry.js', 'assets/AnimatePresence.js'])).leaked, ['assets/AnimatePresence.js'])
})

test('minification and opaque chunk names cannot hide a static Motion import', () => {
  const graph = { version: 1, chunks: [{ file: 'assets/a.js', modules: ['motion/dist/es/react.mjs'] }] }
  assert.deepEqual(inspectMotionInventory(graph, new Set(['assets/a.js'])).leaked, ['assets/a.js'])
})

test('missing, incomplete or ambiguous inventories fail closed', () => {
  for (const graph of [null, {}, { version: 1, chunks: [] }, { version: 1, chunks: [{ file: 'a', modules: [] }, { file: 'a', modules: [] }] }]) {
    assert.equal(inspectMotionInventory(graph, new Set(['a'])).valid, false)
  }
})
