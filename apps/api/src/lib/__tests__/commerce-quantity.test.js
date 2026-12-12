import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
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
    assert.throws(() => assertSaleQuantity({ quantityUnit: 'PIECE' }, '1.5', fail), { code: 'VALIDATION_ERROR' });
  });
});
