import test from 'node:test';
import assert from 'node:assert/strict';
import { makeIntelligenceCorpus } from './intelligence-corpus.js';
import { extractIsolated } from '../../services/intelligence/extraction.js';
import { extractRows } from '../../services/intelligence/structured.js';
import { reconcileRows } from '../../services/intelligence/reconcile.js';

test('real synthetic invoice and CSV: exactly 160 screens 55 and 5 screens 75, 165 original serials', async () => {
  const corpus = await makeIntelligenceCorpus();
  assert.equal(corpus.photos.length, 300);
  assert.equal(corpus.items.filter(r => r.inches === '55').length, 160);
  assert.equal(corpus.items.filter(r => r.inches === '75').length, 5);
  const pdf = await extractIsolated(corpus.pdf, { name: 'synthetic-invoice.pdf' });
  const csv = await extractIsolated(corpus.csv, { name: 'synthetic-physical.csv' });
  const fields = [{ field: 'serial', column: 0 }, { field: 'model', column: 1 }, { field: 'inches', column: 2 }];
  const expected = extractRows(pdf, { mode: 'lines', delimiter: '|', skipLines: 1, rules: { trim: true }, fields }, 'invoice');
  const observed = extractRows(csv, { fields, rules: { trim: true } }, 'physical');
  assert.equal(expected.rows.length, 165); assert.equal(observed.rows.length, 165);
  assert.equal(expected.rows[0].values.serial, '000001-DEMO');
  const report = reconcileRows(expected.rows, observed.rows, { keys: [{ expected: 'serial', observed: 'serial' }], properties: [{ expected: 'inches', observed: 'inches' }] });
  assert.equal(report.summary.exact + report.summary.normalized_exact, 165);
  assert.equal(report.summary.discrepancy, 0);
});
