import test from 'node:test'
import assert from 'node:assert/strict'
import { markFileUrl, fileRefOf } from '../usePrivateWebsiteAssets.js'

const id = '01a2954d-d49a-76e7-a099-4ed1c116cab7'

test('an editor media URL keeps its file id and is stored as file:<id>', () => {
  const shown = markFileUrl(id, 'https://files.example.test/a.png?token=x#old')
  assert.equal(shown, `https://files.example.test/a.png?token=x#runly-file=${id}`)
  assert.equal(fileRefOf(shown), `file:${id}`)
  assert.equal(fileRefOf('https://images.example.test/a.png'), null)
  assert.equal(fileRefOf(`https://x.test/a.png#runly-file=${id}-extra`), null)
  assert.equal(markFileUrl(id, ''), '')
})
