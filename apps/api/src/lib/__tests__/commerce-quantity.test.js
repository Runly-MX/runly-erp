import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertSaleQuantity, parseQuantity } from '../commerce-quantity.js';

const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const kg = { quantityUnit: 'KG', quantityMin: '0.050', quantityStep: '0.010' };

describe('commerce quantity contract (F05-C0 ADR-01)', () => {
  it('parses only exact positive decimals with up to three places', () => {
    assert.equal(parseQuantity('0.850').toFixed(3), '0.850');
    for (const bad of ['0', '-1', '1.2345', '1e3', '', ' ', 'abc', '1000000000', null, undefined, 0.1 + 0.2]) assert.equal(parseQuantity(bad), null, String(bad));
  });
  it('enforces minimum, step and piece-only whole units', () => {
    assert.equal(assertSaleQuantity(kg, '0.850', fail).toFixed(3), '0.850');
    assert.throws(() => assertSaleQuantity(kg, '0.040', fail), { code: 'VALIDATION_ERROR' });
    assert.throws(() => assertSaleQuantity(kg, '0.855', fail), { code: 'VALIDATION_ERROR' });
    assert.equal(assertSaleQuantity({}, '3', fail).toFixed(3), '3.000');
    assert.throws(() => assertSaleQuantity({ quantityUnit: 'PIECE', trackStock: true }, '1.5', fail), { code: 'VALIDATION_ERROR' });
  });
  it('accepts any legal decimal that meets the configured step, and keeps legacy uncontrolled pieces open', () => {
    assert.equal(assertSaleQuantity({ quantityUnit: 'L', quantityMin: '0.005', quantityStep: '0.005' }, '0.855', fail).toFixed(3), '0.855');
    assert.throws(() => assertSaleQuantity({ quantityUnit: 'L', quantityMin: '0.005', quantityStep: '0.005' }, '0.857', fail), { code: 'VALIDATION_ERROR' });
    assert.equal(assertSaleQuantity({ quantityUnit: 'PIECE', trackStock: false, quantityMin: '1', quantityStep: '1' }, '0.5', fail).toFixed(3), '0.500');
    assert.throws(() => assertSaleQuantity({ quantityUnit: 'PIECE', trackStock: false }, '0.5555', fail), { code: 'VALIDATION_ERROR' });
  });
  it('central decisions equal the vectors shared with the JS runtime and Rust', () => {
    const { cases } = JSON.parse(readFileSync(new URL('../../../../../packages/local-identity/src/vectors/quantity-vectors.json', import.meta.url), 'utf8'));
    for (const c of cases) {
      const product = { quantityUnit: c.unit, quantityMin: c.min, quantityStep: c.step, trackStock: c.trackStock };
      if (c.expect.ok) assert.equal(assertSaleQuantity(product, c.qty, fail).mul(1000).toFixed(0), String(c.expect.milli), JSON.stringify(c));
      else assert.throws(() => assertSaleQuantity(product, c.qty, fail), { code: 'VALIDATION_ERROR' }, JSON.stringify(c));
    }
  });
});
