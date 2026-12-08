import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../appViewPrefsDefaults.js';

test('favoritesFirst defaults to true so favorites surface without a toggle', () => {
  assert.equal(DEFAULTS.favoritesFirst, true);
});

test('other view defaults are unchanged', () => {
  assert.equal(DEFAULTS.sortMode, 'az');
  assert.equal(DEFAULTS.viewMode, 'cards');
  assert.deepEqual(DEFAULTS.favorites, []);
});

import { normalizeAppViewPrefs } from '../appViewPrefsDefaults.js';

test('normalizeAppViewPrefs falls back to defaults for missing or invalid values', () => {
  for (const bad of [undefined, null, 'x', 5, [], { favorites: 'a', homeLayout: 'zzz', favoritesFirst: 'no' }]) {
    assert.deepEqual(normalizeAppViewPrefs(bad), DEFAULTS);
  }
  assert.deepEqual(normalizeAppViewPrefs({ homeLayout: 'classic', favorites: ['a', 3] }).favorites, ['a']);
  assert.equal(normalizeAppViewPrefs({ homeLayout: 'classic' }).homeLayout, 'classic');
});
