import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QueryClient } from '@tanstack/react-query';
import { clearCompanyQueryCache } from '../../../company/companyQueryCache.js';
import { fileContentKey, fileContentRefetchInterval, fileContentRetry } from './fileContentQuery.js';

const file = { id: 'f1', contentRevision: 3 };

test('the key separates user, company, file, revision and page', () => {
  const base = fileContentKey('u1', 'a', file);
  for (const other of [fileContentKey('u2', 'a', file), fileContentKey('u1', 'b', file), fileContentKey('u1', 'a', { ...file, id: 'f2' }), fileContentKey('u1', 'a', { ...file, contentRevision: 4 }), fileContentKey('u1', 'a', file, 2)])
    assert.notDeepEqual(other, base);
});

test('a response that lands after a company switch never reaches the cache or the new key', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  let release; const gate = new Promise(r => { release = r; });
  const stale = client.fetchQuery({ queryKey: fileContentKey('u1', 'a', file), queryFn: async () => { await gate; return { data: { pages: [{ text: 'texto de la empresa A' }] } }; } }).catch(() => 'cancelled');
  clearCompanyQueryCache(client);
  release(); await stale;
  assert.equal(client.getQueryData(fileContentKey('u1', 'a', file)), undefined);
  assert.equal(client.getQueryData(fileContentKey('u1', 'b', file)), undefined);
  assert.equal(client.getQueryCache().getAll().length, 0);
});

test('logout clears and cancels in-flight content requests', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  let signalled = false;
  const pending = client.fetchQuery({ queryKey: fileContentKey('u1', 'a', file), queryFn: ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => { signalled = true; reject(new Error('aborted')); })) }).catch(() => 'cancelled');
  await client.cancelQueries(); client.clear();
  assert.equal(await pending, 'cancelled'); assert.ok(signalled); assert.equal(client.getQueryCache().getAll().length, 0);
});

test('polling and retry policy', () => {
  const q = data => ({ state: { data } });
  assert.equal(fileContentRefetchInterval(q({ data: { state: 'processing' } })), 4000);
  assert.equal(fileContentRefetchInterval(q({ data: { state: 'done', searchablePdf: { state: 'pending' } } })), 4000);
  assert.equal(fileContentRefetchInterval(q({ data: { state: 'done' } })), 30000);
  assert.equal(fileContentRefetchInterval(q(undefined)), false);
  assert.equal(fileContentRetry(0, { status: 403 }), false);
  assert.equal(fileContentRetry(0, { status: 500 }), true);
  assert.equal(fileContentRetry(2, { status: 500 }), false);
});
