// AirFlow Delivery 2: the central import accepts an externally approved card (alone or with cash) and refuses anything
// that is not exactly what a genuine terminal builds (I1, I2, I5 of the Delivery 2 spec). Pure: no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { canonicalJson } from '@runly/local-identity';
import { checkIntegrity, cardReference, serverDocument } from '../pos-commerce-import-service.js';
import { createTerminal } from '../__fixtures__/offline-terminal.js';

const sha = (s) => createHash('sha256').update(s).digest('hex');
const reseal = ({ integrity: _i, ...body }) => ({ ...body, integrity: { alg: 'sha256-canonical-json/v1', payloadHash: sha(canonicalJson(body)) } });
function terminal() {
  const t = createTerminal({ device: { id: randomUUID(), grantSerial: 1 }, privateKey: null, companyId: randomUUID(), outletId: randomUUID(), terminalId: randomUUID(), operatorId: randomUUID(),
    series: { seriesId: randomUUID(), code: 'T1' }, lease: { leaseId: randomUUID(), from: 1 } });
  t.open();
  return t;
}
const line = [{ productId: randomUUID(), quantity: '1', unitPrice: '185.50', taxRate: '0', tracked: false }];
const outcome = (op) => { try { checkIntegrity('SALE', op.payload, op.attachments); return 'OK'; } catch (e) { return e.code; } };
/** Rewrites the payments of a built sale in both the envelope and its receipt, keeping both hashes genuine. */
function withPayments(op, payments) {
  const receipt = reseal({ ...op.attachments.receipt, payments });
  return { ...op, payload: reseal({ ...op.payload, payments, receiptHash: receipt.integrity.payloadHash }), attachments: { receipt } };
}

test('mixed card + cash and full card sales are genuine', () => {
  const t = terminal();
  const mixed = t.sale(line, { card: { amount: '100.00', authCode: 'A1B2C3', last4: '4242' }, tendered: '100.00' });
  assert.equal(outcome(mixed), 'OK');
  assert.deepEqual(mixed.payload.payments.map((p) => [p.method, p.applied]), [['CARD', '100.00'], ['CASH', '85.50']]);
  assert.equal(outcome(t.sale(line, { card: { amount: '185.50', authCode: 'ZX90' } })), 'OK');
  assert.equal(cardReference(mixed.payload.payments[0]), 'A1B2C3 ****4242');
  const doc = serverDocument(mixed.payload, mixed.attachments.receipt, { order: { id: 'o', orderNumber: 1 }, receiptNumber: 1, cashName: 'Efectivo', cardName: 'Tarjeta' });
  assert.deepEqual(doc.payments.map((p) => [p.kind, p.amount, p.reference]), [['CARD', '100.00', 'A1B2C3 ****4242'], ['CASH', '85.50', null]]);
  assert.equal(doc.totals.changeAmount, '14.50');
});

test('card payments that break the rules are refused', () => {
  const t = terminal();
  const base = t.sale(line, { card: { amount: '100.00', authCode: 'A1B2C3' }, tendered: '100.00' });
  const [card, cash] = base.payload.payments;
  const cases = {
    'card over the total': [{ ...card, applied: '186.00' }, cash],
    'two cash entries': [card, cash, { ...cash }],
    'card with change': [{ ...card, change: '1.00' }, cash],
    'lowercase or short code': [{ ...card, reference: { authCode: 'ab1' } }, cash],
    'five digits as last four': [{ ...card, reference: { authCode: 'A1B2C3', last4: '42424' } }, cash],
    'transfer': [{ ...card, method: 'TRANSFER' }, cash],
  };
  for (const [name, pays] of Object.entries(cases)) assert.equal(outcome(withPayments(base, pays)), 'PAYMENT_INVALID', name);
  assert.equal(outcome(withPayments(base, [{ ...card, reference: { authCode: 'A1B2C3', note: '4111 1111 1111 1111' } }, cash])), 'CARD_DATA_FORBIDDEN');
  assert.equal(outcome(withPayments(base, [{ ...card, reference: { authCode: '411111111111' } }, cash])), 'CARD_DATA_FORBIDDEN');
});

test('cash-only sales are unchanged', () => {
  assert.equal(outcome(terminal().sale(line, { tendered: '200.00' })), 'OK');
});
