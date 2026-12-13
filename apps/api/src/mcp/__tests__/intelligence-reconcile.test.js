import test from 'node:test';
import assert from 'node:assert/strict';
import { findEvidence } from '../../services/intelligence/matching.js';
import { reconcileRows } from '../../services/intelligence/reconcile.js';

test('composite keys, duplicates, incomplete values and property differences are deterministic', () => {
  const row = values => ({ values });
  const r = reconcileRows([row({ serial: '001', model: 'A' }), row({ serial: '002' }), row({ serial: '' })],
    [row({ serial: '001', model: 'B' }), row({ serial: '001', model: 'A' }), row({ serial: '003' })],
    { keys: [{ expected: 'serial', observed: 'serial' }], properties: [{ expected: 'model', observed: 'model' }] });
  assert.deepEqual(r.summary, { expectedTotal: 3, observedTotal: 3, uniqueExpected: 2, exact: 0, normalized_exact: 0, discrepancy: 1, missing: 1, incomplete: 1, review_required: 0, unexpected: 1, duplicateExpectedKeys: 0, duplicateObservedKeys: 1, incompleteObserved: 0 });
  assert.equal(r.rows[0].duplicate, true);
});

test('normalization and explicit whole-value equivalences never become literal exact matches', () => {
  const r = reconcileRows([{ values: { serial: 'O0123' } }], [{ values: { serial: '00123' } }],
    { keys: [{ expected: 'serial', observed: 'serial' }], rules: { equivalences: [{ from: 'O0123', to: '00123' }] } });
  assert.equal(r.rows[0].status, 'normalized_exact'); assert.equal(r.rows[0].rawValues.serial, 'O0123');
});

test('165, 1000 and 10000 identifiers use deterministic server maps', t => {
  for (const count of [165, 1000, 10000]) {
    const rows = Array.from({ length: count }, (_, i) => ({ values: { serial: String(i).padStart(8, '0') } }));
    const start = performance.now(), cpu = process.cpuUsage(), rss = process.memoryUsage().rss;
    const result = reconcileRows(rows, rows, { keys: [{ expected: 'serial', observed: 'serial' }] });
    assert.equal(result.summary.exact, count);
    const search = findEvidence(rows.map(r => r.values.serial), [{ source: 'ocr', text: rows.map(r => r.values.serial).join(' ') }]);
    assert.equal(search.results.filter(r => r.matches[0]?.matchType === 'exact').length, count);
    t.diagnostic(JSON.stringify({ identifiers: count, elapsedMs: Math.round(performance.now() - start), cpu: process.cpuUsage(cpu), rssDelta: process.memoryUsage().rss - rss, resultBytes: Buffer.byteLength(JSON.stringify(result)) }));
  }
});

test('hostile duplicate cardinality is bounded instead of creating a quadratic report', () => {
  const rows = Array.from({ length: 10000 }, () => ({ values: { serial: 'DUPLICATE' } }));
  assert.throws(() => reconcileRows(rows, rows, { keys: [{ expected: 'serial', observed: 'serial' }] }), { code: 'result_limit' });
  const small = reconcileRows(rows.slice(0, 2), rows.slice(0, 2), { keys: [{ expected: 'serial', observed: 'serial' }] });
  assert.equal(small.summary.exact, 0); assert.equal(small.summary.review_required, 2);
});
