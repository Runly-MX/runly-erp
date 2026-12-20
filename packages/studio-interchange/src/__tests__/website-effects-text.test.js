// The `text` spec type (binding fallback) as the 0.14.0 catalog declares it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { validateEffectProp } from '../website-effects.js'

const { universalProps } = createRequire(import.meta.url)('../../../../apps/api/src/routes/website/builder-candidates/0.14.0.json')

test('a binding fallback is plain text up to its limit', () => {
  assert.equal(universalProps._bind.keys.fallback.type, 'text')
  assert.deepEqual(validateEffectProp('_bind', { field: 'title', fallback: 'Sin título\nde momento' }, universalProps).errors, [])
  for (const fallback of ['x'.repeat(121), 'bad\u0007char', 42]) {
    assert.ok(validateEffectProp('_bind', { field: 'title', fallback }, universalProps).errors.length, JSON.stringify(fallback))
  }
})
