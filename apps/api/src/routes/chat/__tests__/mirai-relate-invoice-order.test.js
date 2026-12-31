import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRelateInvoiceOrder, startsWithChange } from '../mirai-direct-actions.js';
import { planAction } from '../mirai-action-planner.js';
import { createPurchasesRelationMiraiActions } from '../../purchases/mirai-relation-actions.js';

const pair = { invoiceNumbers: ['48210'], orderNumber: 'ADP-OC-000123' };

test('both word orders parse; questions, negations and several documents do not', () => {
  for (const t of ['relacionar orden de compra ADP-OC-000123 con la factura 48210', 'relaciona la factura 48210 con la orden de compra ADP-OC-000123',
    'Relaciona la factura no. 48210 con la OC ADP-OC-000123.']) assert.deepEqual(parseRelateInvoiceOrder(t), pair, t);
  for (const t of ['¿la factura 48210 está relacionada con la orden ADP-OC-000123?', 'desvincula la factura 1 de la orden 2',
    'relaciona la factura 1 con las ordenes 2 y 3', 'relaciona la factura 1 con la orden 2 y 3', 'no relaciones ni vincula la factura 1 con la orden 2']) assert.equal(parseRelateInvoiceOrder(t), null, t);
  for (const t of ['relaciona las facturas F-1, F-2 y F-3 con la orden OC-9', 'relaciona la orden OC-9 con las facturas F-1, F-2, F-3 y F-1']) {
    assert.deepEqual(parseRelateInvoiceOrder(t), { invoiceNumbers: ['F-1', 'F-2', 'F-3'], orderNumber: 'OC-9' }, t);
  }
  assert.deepEqual(parseRelateInvoiceOrder('vincula la factura F-1 y F-2 con la OC OC-9').invoiceNumbers, ['F-1', 'F-2']);
  assert.ok(startsWithChange('relaciona la factura 1 con la orden 2'));
});

const plan = (env) => {
  const proposed = [];
  const forbidden = async () => { throw new Error('model or search used'); };
  return { proposed, args: {
    prisma: {}, env, ctx: { companyId: 'c', actorProfileId: 'u', conversationId: null }, userText: 'relaciona la factura 48210 con la orden de compra ADP-OC-000123',
    runTool: forbidden, callModel: forbidden, describeAction: forbidden, ensureConversation: async () => 'cv',
    propose: async (a) => { proposed.push(a); return { proposalId: 'p1' }; },
  } };
};

test('planAction proposes the relation without any model call', async () => {
  const t = plan({ MIRAI_UNIVERSAL_WRITES: 'true' });
  assert.equal((await planAction(t.args)).proposalId, 'p1');
  assert.deepEqual(t.proposed, [{ actionKey: 'purchases.invoice.relate_order', args: pair }]);
  assert.equal(t.args.ctx.conversationId, 'cv');
});

test('planAction says it is blocked when the action is not allowed', async () => {
  const t = plan({ MIRAI_UNIVERSAL_WRITES: 'true', MIRAI_WRITE_ACTIONS: 'contacts.contact.create' });
  assert.equal((await planAction(t.args)).error, 'blocked');
  assert.equal(t.proposed.length, 0);
});

const action = ({ invoices, orders, items = [], mine = [], others = [] }) => createPurchasesRelationMiraiActions({
  relations: { searchDocuments: async (_c, { type }) => ({ data: type === 'invoice' ? invoices : orders }) },
  prisma: {
    entityRelation: { findMany: async ({ where }) => {
      if (where.sourceType === 'purchase_invoice') return items.map((targetId) => ({ targetId }));
      if (where.sourceId === 'o1') return mine.map((targetId) => ({ targetId }));
      return others.map((targetId) => ({ targetId, sourceId: 'o2' }));
    } },
    purchaseOrder: { findMany: async () => [{ id: 'o2' }] },
  },
})[0];
const doc = (id, number, extra = {}) => ({ id, number, supplierName: 'Prov', order: null, ...extra });

test('prepare: exact folio wins, item counts in the preview', async () => {
  const out = await action({ invoices: [doc('i2', '148210'), doc('i1', '48210')], orders: [doc('o1', 'ADP-OC-000123')], items: ['a', 'b', 'c'], mine: ['b'], others: ['c'] })
    .prepare(pair, { companyId: 'c' });
  assert.deepEqual(out.input.invoices.map((i) => i.id), ['i1']);
  assert.deepEqual(out.preview.fields.map((f) => f.value), ['48210', 'ADP-OC-000123 · Prov', '1', '1']);
});

test('several invoices: one unknown folio proposes nothing, a partial run is reported as partial', async () => {
  const two = { invoiceNumbers: ['48210', 'F-2'], orderNumber: 'ADP-OC-000123' };
  const out = await action({ invoices: [doc('i1', '48210')], orders: [doc('o1', 'ADP-OC-000123')] }).prepare(two, { companyId: 'c' });
  assert.equal(out.error, 'No encontré la factura F-2.');
  const gaps = { relateInvoices: async () => ({ related: [{ id: 'i1' }], failed: [{ id: 'i2', message: 'Está cancelada.' }], linked: 1, skipped: 0 }) };
  const [relate] = createPurchasesRelationMiraiActions({ prisma: {}, relations: {}, gaps });
  await assert.rejects(relate.execute({ orderId: 'o1', orderNumber: 'OC-9', invoices: [{ id: 'i1', number: 'F-1' }, { id: 'i2', number: 'F-2' }] }, { companyId: 'c' }),
    (err) => err.partial?.outcome === 'partial' && /F-2: Está cancelada/.test(err.message));
});

test('prepare: ambiguous, not found and another order are refused', async () => {
  const orders = [doc('o1', 'ADP-OC-000123')];
  const run = (invoices) => action({ invoices, orders }).prepare(pair, { companyId: 'c' });
  assert.match((await run([doc('i1', '148210'), doc('i2', '248210')])).error, /varias coincidencias/);
  assert.equal((await run([doc('i1', '999')])).error, 'No encontré la factura 48210.');
  assert.match((await run([doc('i1', '48210', { order: { id: 'o9', number: 'OC-9' } })])).error, /ya está relacionada con la orden OC-9/);
});
