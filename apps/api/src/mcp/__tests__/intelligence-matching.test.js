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

test('match fanout stays bounded and truncation is explicit', () => {
  const pages = Array.from({ length: 300 }, (_, unit) => ({ fileId: `file-${unit}`, unit, source: 'ocr', text: '00123-DEMO X00123-DEMO' }));
  const result = findEvidence(['00123-DEMO'], pages, { match: 'contains' });
  assert.equal(result.limited, true);
  assert.equal(result.results[0].matches.length, 50);
  assert.ok(result.results[0].matches.every(m => m.matchType === 'exact'));
  assert.throws(() => findEvidence(['a', 'b'], [{ text: 'a'.repeat(17 * 1024 * 1024) }], { match: 'phrase' }), { code: 'comparison_budget' });
});

test('literal search indexes 165, 1000 and 10000 identifiers without per-identifier calls', t => {
  for (const count of [165, 1000, 10000]) {
    const terms = Array.from({ length: count }, (_, i) => `${String(i).padStart(8, '0')}-DEMO`);
    const pages = [];
    for (let offset = 0; offset < count; offset += 100) pages.push({ fileId: `synthetic-${offset}`, unit: 1, source: 'ocr', text: terms.slice(offset, offset + 100).join('\n') });
    const memory = process.memoryUsage().rss, cpu = process.cpuUsage(), start = performance.now();
    const result = findEvidence(terms, pages);
    assert.equal(result.limited, false);
    assert.equal(result.results.length, count);
    assert.ok(result.results.every(r => r.matches.length === 1 && r.matches[0].matchType === 'exact'));
    t.diagnostic(JSON.stringify({ engine: 'literal-index', identifiers: count, elapsedMs: Math.round(performance.now() - start), cpu: process.cpuUsage(cpu), rssDelta: process.memoryUsage().rss - memory, resultBytes: Buffer.byteLength(JSON.stringify(result)) }));
  }
});

test('common label words do not imply that a different requested identifier was truncated', () => {
  const pages = Array.from({ length: 300 }, (_, i) => ({ fileId: `photo-${i}`, unit: 1, source: 'ocr', text: `SERIAL ${String(i).padStart(6, '0')}-DEMO` }));
  const result = findEvidence(['000123-DEMO'], pages);
  assert.equal(result.limited, false);
  assert.equal(result.results[0].matches[0].validation, 'ocr-text-only');
  assert.equal(findEvidence(['SERIAL'], pages).limited, true);
});

test('phrase and fulltext preserve OCR-only evidence classification', () => {
  for (const match of ['phrase', 'fulltext']) {
    const found = findEvidence(['ABC 123'], [{ fileId: 'synthetic', unit: 1, source: 'ocr', text: 'ABC 123' }], { match });
    assert.equal(found.results[0].matches[0].validation, 'ocr-text-only');
  }
});
