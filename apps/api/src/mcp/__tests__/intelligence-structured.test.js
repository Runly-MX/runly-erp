import test from 'node:test';
import assert from 'node:assert/strict';
import { extractRows, normalizeValue } from '../../services/intelligence/structured.js';

test('structured mapping is general, explicit, preserves originals and source coordinates', () => {
  const d = { state: 'done', tables: [{ reference: 'Hoja A', headers: ['Serie', 'Importe', 'Placa'], rows: [{ row: 2, values: [' 00123-O ', '001.20', 'ABC-012'] }] }] };
  const result = extractRows(d, { fields: [{ field: 'serial', column: 'Serie' }, { field: 'amount', column: 'Importe' }, { field: 'plate', column: 'Placa' }], rules: { trim: true } }, 'source');
  assert.equal(result.rows[0].values.serial, '00123-O'); assert.equal(result.rows[0].rawValues.serial, ' 00123-O ');
  assert.equal(result.rows[0].values.amount, '001.20'); assert.equal(result.rows[0].provenance.row, 2);
  assert.equal(normalizeValue(' O01 '), ' O01 '); assert.equal(normalizeValue('O01'), 'O01');
  assert.throws(() => extractRows(d, { fields: [{ field: '__proto__', column: 0 }] }));
  assert.throws(() => extractRows(d, { fields: [{ field: 'serial', column: 'unknown' }] }));
});

test('deterministic PDF lists and JSON columns do not infer or repair values', () => {
  const result = extractRows({ state: 'partial', pages: [{ unit: 2, reference: 'Página 2', text: '00123-O|55\n00045-I|75' }] }, { mode: 'lines', delimiter: '|', fields: [{ field: 'serial', column: 0 }, { field: 'inches', column: 1 }] }, 'pdf');
  assert.equal(result.state, 'partial'); assert.equal(result.rows[1].values.serial, '00045-I'); assert.equal(result.rows[1].provenance.unit, 2);
  const json = extractRows({ state: 'done', tables: [{ reference: 'JSON', records: [{ vin: '001VIN' }] }] }, { fields: [{ field: 'vehicle', column: 'vin' }] }, 'json');
  assert.equal(json.rows[0].values.vehicle, '001VIN');
});
