import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchQuery } from './search-query.js';
test('controlled identifier variants preserve original and bound false positives',()=>{
  const query=searchQuery('ABC120XYZ');
  assert.equal(query.normalized,'abc120xyz');
  assert.ok(query.expanded.includes('abc12oxyz'));
  assert.ok(!query.expanded.includes('a8ci2oxyz'));
  assert.equal(searchQuery('información').expanded,'informacion:*');
  assert.equal(searchQuery('ABC12').expanded,'abc12:*');
  assert.equal(searchQuery('"número de serie"').exact,'numero <-> de <-> serie');
});
test('codes with a digit also match inside a longer recognized word; prose does not',()=>{
  assert.equal(searchQuery('52NT').partial,'%52nt%');
  assert.equal(searchQuery('PF-3K52NT').partial,'%pf 3k52nt%');
  assert.equal(searchQuery('garantía').partial,null);
  assert.equal(searchQuery('12').partial,null);
});
