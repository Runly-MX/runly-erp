import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contentPageText } from '../content-text.js';

test('clipboard and index share the exact recognized text and separately labeled code values', () => {
  const page = { text: 'Serie O0-I1 B8\nN: 7', codes: [{ format: 'Data Matrix', value: 'O0-I1/B8' }] };
  assert.equal(contentPageText(page), 'Serie O0-I1 B8\nN: 7\nData Matrix: O0-I1/B8');
  assert.equal(contentPageText({ text: '', codes: [] }), '');
});
