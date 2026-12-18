// AirFlow Delivery 2 customers: a sale may name its customer by id and the price group the register priced with;
// anything more (phone, credit, points) or a malformed customer is refused. Pure: no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { canonicalJson } from '@runly/local-identity';
import { checkIntegrity } from '../pos-commerce-import-service.js';
import { createTerminal } from '../__fixtures__/offline-terminal.js';

const sha = (s) => createHash('sha256').update(s).digest('hex');
const reseal = ({ integrity: _i, ...body }) => ({ ...body, integrity: { alg: 'sha256-canonical-json/v1', payloadHash: sha(canonicalJson(body)) } });
const t = createTerminal({ device: { id: randomUUID(), grantSerial: 1 }, privateKey: null, companyId: randomUUID(), outletId: randomUUID(), terminalId: randomUUID(), operatorId: randomUUID(),
  series: { seriesId: randomUUID(), code: 'T1' }, lease: { leaseId: randomUUID(), from: 1 } });
t.open();
const sale = t.sale([{ productId: randomUUID(), quantity: '1', unitPrice: '50.00', taxRate: '0', tracked: false }]);
const outcome = (customer) => { try { checkIntegrity('SALE', reseal({ ...sale.payload, customer }), sale.attachments); return 'OK'; } catch (e) { return e.code; } };

test('a sale names its customer by id and price group only', () => {
  const id = randomUUID();
  assert.equal(outcome(undefined), 'OK');
  assert.equal(outcome({ id, priceGroup: 'MAYOREO' }), 'OK');
  assert.equal(outcome({ id, priceGroup: null }), 'OK');
  assert.equal(outcome({ id: 'not-a-uuid' }), 'CUSTOMER_INVALID');
  assert.equal(outcome({ id, priceGroup: 'MAYOREO', phone: '5512345678' }), 'CUSTOMER_INVALID');
  assert.equal(outcome({ id, priceGroup: 'MAYOREO', credit: '100.00' }), 'CUSTOMER_INVALID');
  assert.equal(outcome({ id, priceGroup: '' }), 'CUSTOMER_INVALID');
  assert.equal(outcome('Juan'), 'CUSTOMER_INVALID');
});
