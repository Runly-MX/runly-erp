import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

test('an immutable OCR release selects only the requested image and tag', () => {
  const result = spawnSync(process.execPath, ['infra/docker/build-push.mjs', '--content-worker', '--dry-run', '--tag=ocr-test-123'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const selected = result.stdout.split('\n').find(line => line.includes('[dry-run]'));
  assert.ok(selected.includes('content-worker-ocr-test-123'));
  assert.ok(!selected.includes('latest'));
  assert.ok(!selected.includes('api-'));
});

test('tag arguments reject shell metacharacters before invoking a release tool', () => {
  const result = spawnSync(process.execPath, ['infra/docker/build-push.mjs', '--dry-run', '--tag=bad;tag'], { encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Invalid image tag suffix/);
});
