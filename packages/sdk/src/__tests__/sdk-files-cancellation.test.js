import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRunlyClient } from '../index.js';

test('Files and folders propagate cancellation while keeping existing calls compatible', async () => {
  const requests = [];
  const client = createRunlyClient({ baseUrl: 'https://api.example.test', fetch: async (url, options) => {
    requests.push({ url, options });
    return new Response(JSON.stringify({ data: [] }), { headers: { 'Content-Type': 'application/json' } });
  } });
  const { signal } = new AbortController();
  await client.files.list({ q: 'café' }, 'token', { signal });
  await client.files.folders.tree('token', signal);
  await client.files.list({}, 'token');
  assert.equal(requests[0].options.signal, signal);
  assert.equal(new URL(requests[0].url).searchParams.get('q'), 'café');
  assert.equal(requests[1].options.signal, signal);
  assert.equal(requests[2].options.signal, undefined);
  assert.ok(requests.every(request => request.options.headers.Authorization === 'Bearer token'));
});
