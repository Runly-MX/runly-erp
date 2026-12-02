import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLAN, validatePhotos, execute } from './vertical-closure.mjs';

const manifest = () => ({ photos: Array.from({ length: 5 }, (_, i) => ({ path: `photo-${i + 1}.jpg`, mimeType: 'image/jpeg', terms: [`SERIAL${i + 1}`] })) });

test('joint acceptance needs all five distinct originals and known terms', () => {
  assert.equal(PLAN.formats.length, 16);
  assert.equal(validatePhotos(manifest(), process.cwd()).length, 5);
  const missing = manifest(); missing.photos.pop();
  assert.throws(() => validatePhotos(missing, process.cwd()));
  const duplicate = manifest(); duplicate.photos[1].path = duplicate.photos[0].path;
  assert.throws(() => validatePhotos(duplicate, process.cwd()));
  const unknown = manifest(); unknown.photos[0].terms = [];
  assert.throws(() => validatePhotos(unknown, process.cwd()));
  const wrong = manifest(); wrong.photos[0].mimeType = 'application/octet-stream';
  assert.throws(() => validatePhotos(wrong, process.cwd()));
  const known = manifest(); known.photos[0].serial = 'SYNTHETIC 222';
  assert.equal(validatePhotos(known, process.cwd())[0].serial, 'SYNTHETIC 222');
  known.photos[0].serial = '';
  assert.throws(() => validatePhotos(known, process.cwd()));
});

test('integration fails before any I/O without the existing lab contract', async () => {
  await assert.rejects(execute({}), /missing env/);
});
