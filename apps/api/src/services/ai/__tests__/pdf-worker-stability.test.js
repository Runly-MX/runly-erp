// Regression for the intermittent API exit 0xC0000005 (Windows access violation) on PDF reads: pdfjs-dist loaded the native
// @napi-rs/canvas addon inside every worker thread, and tearing the thread down crashed the whole process (within ~25 reads)
// while leaking ~16 MB per read. The reads run in a child process so a crash is a test failure, not a dead test runner.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const READS = 60;

test(`${READS} PDF reads neither crash the process nor leak native memory`, { timeout: 180000 }, () => {
  const out = spawnSync(process.execPath, [fileURLToPath(new URL('./pdf-read-loop.fixture.mjs', import.meta.url)), String(READS)], { encoding: 'utf8', timeout: 170000 });
  assert.equal(out.status, 0, `child exited with ${out.status} (${out.signal ?? 'no signal'}): ${String(out.stderr).slice(0, 300)} (a native crash shows as 3221225477 or a signal)`);
  const rss = Number(/RSS_MB=(\d+)/.exec(out.stdout)?.[1]);
  assert.ok(rss > 0 && rss < 400, `resident memory after ${READS} reads was ${rss} MB (expected well under 400; the leak made it exceed 1 GB)`);
  assert.doesNotMatch(out.stderr + out.stdout, /Cannot load "@napi-rs\/canvas"|Cannot access the `require`/, 'pdfjs warnings must not reach the console');
});
