import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDirectRead, directPurchaseRead } from '../mirai-direct-reads.js';

test('the three questions parse; anything else goes on to the model', () => {
  assert.deepEqual(parseDirectRead('¿Qué falta por recibir de la orden OC-9?'), { what: 'pending', kind: 'order', folio: 'OC-9' });
  assert.deepEqual(parseDirectRead('qué falta de la orden de compra OC-9.'), { what: 'pending', kind: 'order', folio: 'OC-9' });
  assert.deepEqual(parseDirectRead('¿De qué orden es la factura F-1?'), { what: 'order', kind: 'invoice', folio: 'F-1' });
  assert.deepEqual(parseDirectRead('qué orden tiene la factura F-1'), { what: 'order', kind: 'invoice', folio: 'F-1' });
  assert.deepEqual(parseDirectRead('qué inventarios tiene la factura F-1'), { what: 'items', kind: 'invoice', folio: 'F-1' });
  assert.deepEqual(parseDirectRead('qué inventarios tiene la orden OC-9'), { what: 'items', kind: 'order', folio: 'OC-9' });
  for (const t of ['qué falta por recibir', 'qué inventarios tiene la factura F-1 y cuánto costaron', 'relaciona la factura F-1 con la orden OC-9']) assert.equal(parseDirectRead(t), null, t);
});

const toolset = (answers) => ({ run: async (name) => (name === 'use_module' ? { modulo: 'Compras' } : answers[name]) });
const read = (answers, text) => directPurchaseRead({ toolset: toolset(answers), tctx: {} }, text);

test('answers are built from the tool result, with chips and caps', async () => {
  const partidas = Array.from({ length: 25 }, (_, i) => ({ descripcion: `P${i}`, tipo: 'GOODS', pedida: '2', recibida: '0', pendiente: '2', unidad: 'pza' }));
  const pending = await read({ purchases_order_detail: { orden: { orderId: 'o1', numero: 'OC-9', total: '1.00', estado: 'ISSUED' }, partidas, resumenRecepcion: { partidasDeBienes: 25, pendientes: 25 } } }, 'qué falta de la orden OC-9');
  assert.match(pending.text, /#\[purchase_order:o1:OC-9\]/);
  assert.match(pending.text, /Se muestran 20 de 25/);
  const order = await read({ purchases_document_links: { documento: { id: 'i1', numero: 'F-1' }, orden: null } }, 'de qué orden es la factura F-1');
  assert.match(order.text, /no está relacionada/);
  assert.equal((await read({ purchases_document_links: { error: 'No encontré la factura F-1.' } }, 'de qué orden es la factura F-1')).text, 'No encontré la factura F-1.');
});

test('a module or tool the person cannot use says so', async () => {
  const blocked = await directPurchaseRead({ toolset: { run: async () => ({ error: 'no' }) }, tctx: {} }, 'de qué orden es la factura F-1');
  assert.match(blocked.text, /No tienes acceso/);
  assert.match((await read({}, 'de qué orden es la factura F-1')).text, /No tienes permiso/);
});

test('module tools can check the caller permissions', async () => {
  const { buildActionContext } = await import('../mirai-proposal-service.js');
  const member = buildActionContext({}, { companyId: 'c', userId: 'u', isAdmin: false, permissionSet: new Set(['purchases.order.read']) }, {});
  assert.equal(member.can('purchases.order.read'), true);
  assert.equal(member.can('purchases.invoice.read'), false);
  assert.equal(buildActionContext({}, { isAdmin: true }, {}).can('purchases.invoice.read'), true);
});
