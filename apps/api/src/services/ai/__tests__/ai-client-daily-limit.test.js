import test from 'node:test';
import assert from 'node:assert/strict';
import { chatComplete } from '../ai-client.js';

test('a daily quota 429 is reported as provider budget and not retried', async () => {
  let n = 0;
  const fetchImpl = async () => { n += 1; return new Response('{"error":{"message":"Rate limit reached ... on tokens per day (TPD): Limit 200000"}}', { status: 429 }); };
  await assert.rejects(chatComplete({ provider: 'groq', baseUrl: 'http://x', apiPath: '/y', model: 'm', messages: [], fetchImpl, retryDelayMs: 1 }),
    (e) => e.stop.stopReason === 'provider_budget' && e.attempts === 1);
  assert.equal(n, 1);
});
test('a per-minute 429 still retries and stays "rate"', async () => {
  let n = 0;
  const fetchImpl = async () => { n += 1; return new Response('{"error":{"message":"tokens per minute (TPM)"}}', { status: 429 }); };
  await assert.rejects(chatComplete({ provider: 'groq', baseUrl: 'http://x', apiPath: '/y', model: 'm', messages: [], fetchImpl, retryDelayMs: 1 }), (e) => e.stop.stopReason === 'rate');
  assert.equal(n, 2);
});

test('the provider\'s own reset figure is used when given and never assumed otherwise', async () => {
  const { resetFromDetail } = await import('../ai-client.js');
  const { stopText } = await import('../ai-stop.js');
  assert.equal(resetFromDetail('... (TPD): Limit 200000. Please try again in 13m22.5s.'), (13 * 60 + 22.5) * 1000);
  assert.equal(resetFromDetail('Please try again in 2h5m.'), 125 * 60 * 1000);
  assert.equal(resetFromDetail('Limit reached (TPD)'), null);
  assert.match(stopText({ stopReason: 'provider_budget', resetMs: 13 * 60 * 1000 }), /unas 13 min/);
  assert.doesNotMatch(stopText({ stopReason: 'provider_budget' }), /restablece en unas/);
});

test('the reset figure survives the router rebuilding the stop, and a quota block never says "in a moment"', async () => {
  const { stopDiagnostic, stopText } = await import('../ai-stop.js');
  const { writeBlockedText } = await import('../../../routes/chat/mirai-direct-actions.js');
  const stop = stopDiagnostic('provider_budget', { resetMs: 10_800_000 });
  assert.match(stopText(stop), /unas 3 h/);
  assert.doesNotMatch(writeBlockedText(stop), /en un momento/);
  assert.match(writeBlockedText({ stopReason: 'rate' }), /en un momento/);
});
