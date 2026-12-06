import test from 'node:test'
import assert from 'node:assert/strict'
import { withTimeout, requestWithRetry, BootTimeoutError } from '../withTimeout.js'

const never = () => new Promise(() => {})

test('a request that never answers fails with BootTimeoutError', async () => {
  await assert.rejects(withTimeout(never(), 20, 'x'), BootTimeoutError)
})

test('a hung first attempt is retried and the second answer wins', async () => {
  let calls = 0
  const value = await requestWithRetry(() => (++calls === 1 ? never() : Promise.resolve('ok')), { ms: 20, attempts: 2 })
  assert.equal(value, 'ok')
  assert.equal(calls, 2)
})

test('HTTP errors are never retried', async () => {
  let calls = 0
  const failure = Object.assign(new Error('forbidden'), { status: 403 })
  await assert.rejects(requestWithRetry(() => { calls++; return Promise.reject(failure) }, { ms: 20, attempts: 3 }), /forbidden/)
  assert.equal(calls, 1)
})

test('gives up after the last timed-out attempt', async () => {
  await assert.rejects(requestWithRetry(never, { ms: 10, attempts: 2 }), BootTimeoutError)
})
