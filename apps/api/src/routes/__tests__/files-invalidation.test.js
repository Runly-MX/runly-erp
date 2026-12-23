import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFilesRouter } from '../files.js';

test('thumbnail signing does not invalidate Files; successful writes still do', async () => {
  const events = [];
  const authMiddleware = async (c, next) => { c.set('companyId', 'company-a'); await next(); };
  const app = createFilesRouter({
    prisma: {},
    supabaseAdmin: { storage: { from: () => ({ createSignedUrls: async paths => ({ data: paths.map(path => ({ path, signedUrl: 'https://files.invalid/thumb' })) }) }) } },
    filesService: { getCompanyAssets: async () => [{ id: 'file-a', bucket: 'private', objectKey: 'a.txt', mimeType: 'text/plain' }] },
    authMiddleware,
    requirePermission: () => async (_c, next) => next(),
    broadcaster: { broadcastToCompany: async (...args) => events.push(args) },
  });
  app.post('/files/test-write', authMiddleware, c => c.json({ ok: true }));
  const response = await app.request('/files/batch-signed-urls', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileIds: ['file-a'] }) });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data['file-a'], 'https://files.invalid/thumb');
  assert.deepEqual(events, []);
  assert.equal((await app.request('/files/test-write', { method: 'POST' })).status, 200);
  assert.deepEqual(events, [['company-a', 'files.changed', {}]]);
});

test('HEIC stored as octet-stream signs its WebP display copy; without one it falls back to the original', async () => {
  const app = createFilesRouter({
    prisma: { $queryRaw: async () => [{ id: 'heic-a', bucket: 'private', storage_key: 'content-derivatives/c/heic-a/1/display.webp' }] },
    authMiddleware: async (_c, next) => next(),
    requirePermission: () => async (_c, next) => next(),
    filesService: { getCompanyAssets: async () => [
      { id: 'heic-a', bucket: 'private', objectKey: 'a.heic', originalName: 'IMG_1.heic', mimeType: 'application/octet-stream' },
      { id: 'heic-b', bucket: 'private', objectKey: 'b.heic', originalName: 'IMG_2.HEIC', mimeType: 'application/octet-stream' },
    ] },
    supabaseAdmin: { storage: { from: () => ({
      createSignedUrl: async key => ({ data: { signedUrl: `https://files.invalid/${key}` } }),
      createSignedUrls: async paths => ({ data: paths.map(path => ({ path, signedUrl: `https://files.invalid/${path}` })) }),
    }) } },
  });
  const { data } = await (await app.request('/files/batch-signed-urls', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileIds: ['heic-a', 'heic-b'], variant: 'card' }) })).json();
  assert.equal(data['heic-a'], 'https://files.invalid/content-derivatives/c/heic-a/1/display.webp');
  assert.equal(data['heic-b'], 'https://files.invalid/b.heic');
});

test('native thumbnails only resolve authorized images; full keeps the original URL', async t => {
  const previous = process.env.SUPABASE_IMAGE_TRANSFORMS;
  process.env.SUPABASE_IMAGE_TRANSFORMS = 'off';
  t.after(() => { if (previous === undefined) delete process.env.SUPABASE_IMAGE_TRANSFORMS; else process.env.SUPABASE_IMAGE_TRANSFORMS = previous; });
  const resolved = [];
  const app = createFilesRouter({
    prisma: {},
    authMiddleware: async (c, next) => { c.set('userId', 'owner'); await next(); },
    requirePermission: () => async (_c, next) => next(),
    filesService: {
      getCompanyAssets: async ({ fileIds }) => fileIds.includes('allowed') ? [{ id: 'allowed', bucket: 'private', objectKey: 'photo.jpg', mimeType: 'image/jpeg' }] : [],
      resolvePreview: async (asset, variant, identity) => { resolved.push([asset.id, variant, identity]); return 'data:image/webp;base64,example'; },
    },
    supabaseAdmin: { storage: { from: () => ({ createSignedUrls: async paths => ({ data: paths.map(path => ({ path, signedUrl: 'https://files.invalid/original' })) }) }) } },
  });
  const request = async (fileIds, variant) => (await app.request('/files/batch-signed-urls', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileIds, variant }) })).json();
  assert.deepEqual((await request(['denied'], 'tile')).data, {});
  assert.deepEqual(resolved, []);
  assert.equal((await request(['allowed'], 'tile')).data.allowed, 'data:image/webp;base64,example');
  assert.deepEqual(resolved, [['allowed', 'tile', 'owner']]);
  assert.equal((await request(['allowed'], 'full')).data.allowed, 'https://files.invalid/original');
  assert.equal(resolved.length, 1);
});
