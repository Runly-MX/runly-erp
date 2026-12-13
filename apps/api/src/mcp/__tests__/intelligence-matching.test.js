import test from 'node:test';
import assert from 'node:assert/strict';
import { findEvidence } from '../../services/intelligence/matching.js';

test('exact identifiers have boundaries, punctuation and zeroes; OCR candidates stay approximate', () => {
  const p = [{ fileId: 'image', unit: 1, source: 'ocr', text: '00123-OO 00045-AB X00123-OOY' }];
  const r = findEvidence(['00123-OO', '123-OO', '00123-00'], p, { approximate: true });
  assert.equal(r.results[0].matches[0].matchType, 'exact');
  assert.equal(r.results[1].matches.length, 0);
  // Two confusable characters are never automatically repaired.
  assert.equal(r.results[2].matches.length, 0);
  const one = findEvidence(['00123-O0'], p, { approximate: true });
  assert.equal(one.results[0].matches[0].matchType, 'approximate');
  assert.equal(one.results[0].matches[0].rawValue, '00123-OO');
});
