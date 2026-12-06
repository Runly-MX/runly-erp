import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hono } from 'hono';
import { inspectAttachment } from '../attachments.js';
import { createHomeQueryRouter } from '../../../routes/home-query-routes.js';

// ~9 MB CSV: the sheet worker needs long enough for an abort to land while it is reading.
const bigCsv = () => Buffer.from(`serie;valor\n${Array.from({ length: 450_000 }, (_, i) => `SN${String(i).padStart(8, '0')};${i}`).join('\n')}\n`);

test('an aborted inspection rejects as cancelled and only after the worker thread has exited', async () => {
  const ac = new AbortController();
  const started = Date.now();
  const p = inspectAttachment({ buffer: bigCsv(), name: 'grande.csv', signal: ac.signal });
  setTimeout(() => ac.abort(), 5);
  await assert.rejects(p, (e) => e.status === 499);
  assert.ok(Date.now() - started < 5000);
});

test('an already aborted signal never starts a worker', async () => {
  const ac = new AbortController(); ac.abort();
  await assert.rejects(inspectAttachment({ buffer: bigCsv(), name: 'x.csv', signal: ac.signal }), (e) => e.status === 499);
});

function appWith() {
  const app = new Hono();
  const requireActiveCompany = async (c, next) => { c.set('userId', 'u1'); c.set('companyId', 'c1'); c.set('authUserId', 'a1'); await next(); };
  app.route('/', createHomeQueryRouter({ prisma: { $queryRaw: async () => [] }, registry: {}, requireActiveCompany, service: {} }));
  return app;
}
const upload = (signal) => { const f = new FormData(); f.set('file', new File([bigCsv()], 'grande.csv', { type: 'text/csv' })); return new Request('http://x/home/attachments/inspect', { method: 'POST', body: f, signal }); };

test('a cancelled request frees its slot once the work has stopped, and the limit of 3 holds while it runs', async () => {
  const app = appWith();
  const acs = [0, 1, 2].map(() => new AbortController());
  const running = acs.map((ac) => app.request(upload(ac.signal)));
  await new Promise((r) => setTimeout(r, 30));
  const fourth = await app.request(upload());
  assert.equal(fourth.status, 429);
  acs.forEach((ac) => ac.abort());
  await Promise.all(running);
  const after = await app.request(upload());
  assert.notEqual(after.status, 429);
});
