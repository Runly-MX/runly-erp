import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filesInArea } from './files-window.js';
import { virtualWindow as filesWindow } from '../../../../../../packages/ui/src/lib/virtual-window.js';

test('grid window stays bounded at ten thousand items, aligned to complete rows', () => {
  const range = filesWindow(10000, 6, 102, 60000, 60900);
  assert.equal(range.start % 6, 0);
  assert.ok(range.end - range.start <= 132);
  assert.equal(range.height, Math.ceil(10000 / 6) * 102);
  assert.ok(range.offset <= 60000);
  assert.equal(filesWindow(2, 6, 100, 0, 900).end, 2);
  assert.deepEqual(filesWindow(0, 6, 100, 0, 900), { start: 0, end: 0, offset: 0, height: 0 });
});

test('marquee includes items crossed while scrolling, including unmounted rows', () => {
  const items = Array.from({ length: 1000 }, (_, id) => ({ id }));
  const hits = filesInArea(items, 4, 100, 400, { left: 4, top: 4, width: 95, height: 2000 });
  assert.equal(hits.length, 20);
  assert.equal(hits[0], 0);
  assert.equal(hits.at(-1), 76);
  assert.deepEqual(filesInArea(items, 4, 100, 400, { left: 900, top: 0, width: 100, height: 100 }), []);
  assert.deepEqual(filesInArea(items, 4, 102, 406, { left: 104, top: 4, width: 2, height: 100 }, 4, 2), []);
});
