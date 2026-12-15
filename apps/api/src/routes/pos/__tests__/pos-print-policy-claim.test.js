import test from 'node:test';
import assert from 'node:assert/strict';
import { printPolicyClaim } from '../pos-print-policy-service.js';

const row = (o) => ({ scope: 'COMPANY', outletId: null, terminalId: null, mandatorySale: false, mandatoryCancellation: false, mandatoryRefund: false, copies: 1, primaryPrinter: null, fallbackPrinter: null, updatedAt: new Date('2026-12-01T00:00:00Z'), ...o });

test('no policy rows means no claim (nothing is invented, nothing is removed)', () => {
  assert.equal(printPolicyClaim([], { outletId: 'o', terminalId: 't' }), null);
});

test('the terminal row wins, then the outlet, then the company; the version is the newest row', () => {
  const rows = [row({ mandatorySale: true, copies: 1 }), row({ scope: 'OUTLET', outletId: 'o', copies: 2, updatedAt: new Date('2026-12-02T00:00:00Z') }),
    row({ scope: 'TERMINAL', terminalId: 't', mandatoryRefund: true, copies: 3, primaryPrinter: 'P', fallbackPrinter: 'F', updatedAt: new Date('2026-12-03T00:00:00Z') })];
  const c = printPolicyClaim(rows, { outletId: 'o', terminalId: 't' });
  assert.deepEqual(c.mandatory, { SALE: false, CANCELLATION: false, REFUND: true });
  assert.equal(c.copies, 3); assert.equal(c.primaryPrinter, 'P'); assert.equal(c.fallbackPrinter, 'F');
  assert.equal(c.version, new Date('2026-12-03T00:00:00Z').getTime());
  assert.equal(printPolicyClaim(rows, { outletId: 'o', terminalId: 'other' }).copies, 2);
  assert.equal(printPolicyClaim(rows, { outletId: 'x', terminalId: 'other' }).mandatory.SALE, true);
});
