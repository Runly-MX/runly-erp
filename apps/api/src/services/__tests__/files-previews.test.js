import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { createFilePreviews } from '../files/previews.js';

const asset = { id: 'file-a', entityId: 'company-a', bucket: 'private', objectKey: 'photo.jpg', mimeType: 'image/jpeg', contentRevision: 1, sizeBytes: 1000 };
function fixture(bytes) {
  let downloads = 0;
  const previews = createFilePreviews({ supabaseAdmin: { storage: { from: () => ({ download: async () => {
    downloads++;
    return { data: new Blob([bytes]) };
  } }) } } });
  return { ...previews, downloads: () => downloads };
}
const decode = url => Buffer.from(url.split(',')[1], 'base64');

test('Files and Catalog share one preview queue and memory budget per storage client', () => {
  const supabaseAdmin = {};
  assert.equal(createFilePreviews({ supabaseAdmin }), createFilePreviews({ supabaseAdmin }));
  assert.notEqual(createFilePreviews({ supabaseAdmin }), createFilePreviews({ supabaseAdmin: {} }));
});

test('encodes bounded raster previews, preserves EXIF orientation and coalesces authorized lookups', async () => {
  const bytes = await sharp({ create: { width: 1200, height: 600, channels: 3, background: '#467c98' } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const f = fixture(bytes);
  const urls = await Promise.all(Array.from({ length: 25 }, () => f.resolve(asset, 'tilefit', 'owner')));
  assert.ok(urls.every(url => url === urls[0] && url.startsWith('data:image/webp;base64,')));
  assert.equal(f.downloads(), 1);
  const metadata = await sharp(decode(urls[0])).metadata();
  assert.equal(metadata.width, 256);
  assert.equal(metadata.height, 512);
  assert.equal(metadata.exif, undefined);
  assert.equal((await sharp(decode(await f.resolve(asset, 'tile', 'owner'))).metadata()).height, 256);
});

test('preview caches separate identity, company, variant and file revision', async () => {
  const bytes = await sharp({ create: { width: 64, height: 32, channels: 3, background: '#467c98' } }).jpeg().toBuffer();
  const f = fixture(bytes);
  await f.resolve(asset, 'tile', 'owner');
  await f.resolve(asset, 'tile', 'peer');
  await f.resolve({ ...asset, entityId: 'company-b' }, 'tile', 'owner');
  await f.resolve({ ...asset, contentRevision: 2 }, 'tile', 'owner');
  await f.resolve(asset, 'card', 'owner');
  assert.equal(f.downloads(), 5);
  assert.equal(await f.resolve(asset, 'tile', null), null);
});

test('rejects mismatched formats, unsupported decoders, oversized files and oversized pixel dimensions', async () => {
  const svg = fixture(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'));
  assert.equal(await svg.resolve({ ...asset, mimeType: 'image/svg+xml' }, 'tile', 'owner'), null);
  assert.equal(svg.downloads(), 0);
  assert.equal(await svg.resolve(asset, 'tile', 'owner'), null);
  assert.equal(await svg.resolve({ ...asset, sizeBytes: 11 * 1024 * 1024 }, 'tile', 'owner'), null);
  const pixels = await sharp({ create: { width: 5000, height: 4000, channels: 3, background: 'white' } }).png().toBuffer();
  assert.equal(await fixture(pixels).resolve({ ...asset, mimeType: 'image/png' }, 'tile', 'owner'), null);
});

test('expires and bounds the preview cache rather than retaining every visited image', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const bytes = await sharp({ create: { width: 32, height: 32, channels: 3, background: 'white' } }).jpeg().toBuffer();
  const f = fixture(bytes);
  await f.resolve(asset, 'tile', 'owner');
  now += 51 * 60 * 1000;
  await f.resolve(asset, 'tile', 'owner');
  assert.equal(f.downloads(), 2);
  for (let i = 0; i < 512; i++) await f.resolve({ ...asset, objectKey: `photo-${i}.jpg` }, 'tile', 'owner');
  await f.resolve(asset, 'tile', 'owner');
  assert.equal(f.downloads(), 515);
});
