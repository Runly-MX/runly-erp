import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classifyStudioCommandFailure, command, STUDIO_SERVICES } from './supabase-stack.mjs'

test('disposable bootstrap failure diagnostics identify causes without returning engine output or secrets', () => {
  for (const [message, expected] of [
    ['Error response from daemon: No such image: synthetic:1', 'IMAGE_MISSING'],
    ['Cannot connect to the Docker daemon', 'ENGINE_UNAVAILABLE'],
    ['no space left on device', 'DISK_FULL'],
    ['port is already allocated', 'PORT_CONFLICT'],
    ['container is unhealthy', 'UNHEALTHY_SERVICE'],
    ['no matching manifest for linux/arm64', 'IMAGE_PLATFORM'],
    ['an unexpected error', 'COMMAND_FAILED'],
  ]) {
    assert.equal(classifyStudioCommandFailure(`${message}\npostgresql://private:secret@example.test/private`), expected)
  }
  assert.equal(STUDIO_SERVICES.length, 6)
  assert.ok(!STUDIO_SERVICES.includes('runly-api'))
})

test('a failed command publishes a category without exposing its private output', async () => {
  await assert.rejects(command(process.execPath, ['-e', "console.error('No such image; PRIVATE_FIXTURE'); process.exit(1)"]), error => {
    assert.match(error.message, /cause=IMAGE_MISSING/)
    assert.ok(!error.message.includes('PRIVATE_FIXTURE'))
    return true
  })
})

test('an unresponsive command is terminated and reported as a timeout', async () => {
  await assert.rejects(command(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { timeoutMs: 100 }), /cause=COMMAND_TIMEOUT/)
})
