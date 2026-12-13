import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createFileKeyStore, dpapi } from '../edge-keystore.js'

test('file keys stay readable without invoking a Windows protection operation', t => {
  const directory = mkdtempSync(join(tmpdir(), 'runly-rc2-file-keystore-'))
  t.after(() => { assert.equal(dirname(directory), tmpdir()); rmSync(directory, { recursive: true }) })
  const store = createFileKeyStore(directory)
  store.write('secrets/signing.key', Buffer.from('synthetic-private-key'))
  assert.equal(store.read('secrets/signing.key').toString(), 'synthetic-private-key')
  assert.deepEqual(dpapi([]), [])
  if (process.platform !== 'win32') {
    assert.throws(() => dpapi([['U', 'secrets/signing.key', Buffer.from('invalid')]]), { code: 'KEYSTORE_UNAVAILABLE' })
  }
})
