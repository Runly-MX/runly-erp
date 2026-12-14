import test from 'node:test';
import assert from 'node:assert/strict';
import { planAction } from '../mirai-action-planner.js';
import { matchField } from '../../../services/capabilities/custom-field-match.js';

const env = { MIRAI_UNIVERSAL_WRITES: 'true' };
const ENTITY = { registros: [{ tipo: 'inventory_item', id: 'i1', titulo: 'Laptop', detalle: 'XMALS19212', coincidencia: 'exacta' }] };
const base = (over = {}) => {
  const log = { model: 0, proposed: [] };
  return { log, args: {
    prisma: { invCustomField: { findMany: async () => [{ label: 'Sub ubicación' }] }, $queryRaw: async () => [], invItem: { findFirst: async () => null } },
    env, ctx: { companyId: 'c', actorProfileId: 'u', conversationId: 'cv' },
    runTool: async () => ENTITY, describeAction: async (_c, key) => ({ accion: key, idParam: 'itemId', parametros: {} }),
    propose: async (a) => { log.proposed.push(a); return { proposalId: 'p1' }; },
    callModel: async () => { log.model += 1; return { content: '{"accion":"proponer","entidad":0,"args":{"customField":{"field":"Sub ubicación","value":"T1"}}}' }; },
    userText: 'Tengo este registro xmals19212, agrégale un campo personalizado de tipo sububicaicon y con el valor de T1', ...over,
  } };
};

test('module-less sentence: entity by search, one model call, proposal with the record id from the server', async () => {
  const { log, args } = base();
  const out = await planAction(args);
  assert.equal(out.proposalId, 'p1'); assert.equal(log.model, 1);
  assert.deepEqual(log.proposed[0], { actionKey: 'inventory.item.update', args: { customField: { field: 'Sub ubicación', value: 'T1' }, itemId: 'i1' } });
});
test('model id arguments cannot redirect the change: the resolved entity id always wins', async () => {
  const { log, args } = base({ callModel: async () => ({ content: '{"accion":"proponer","entidad":0,"args":{"itemId":"other","customField":{"field":"x","value":"y"}}}' }) });
  await planAction(args);
  assert.equal(log.proposed[0].args.itemId, 'i1');
});
test('reads and unrelated sentences never reach the model', async () => {
  const { log, args } = base({ userText: '¿donde esta xmals19212?' });
  assert.equal(await planAction(args), null); assert.equal(log.model, 0);
});
test('model says "ninguna" -> normal flow; "aclarar" -> the question, nothing proposed', async () => {
  const none = base({ callModel: async () => ({ content: '{"accion":"ninguna"}' }) });
  assert.equal(await planAction(none.args), null);
  const ask = base({ callModel: async () => ({ content: '{"accion":"aclarar","pregunta":"¿Cual de los dos?"}' }) });
  const out = await planAction(ask.args);
  assert.equal(out.text, '¿Cual de los dos?'); assert.equal(ask.log.proposed.length, 0);
});
test('provider down: unambiguous CIA01 shape still works, anything else reports a block and invents nothing', async () => {
  const down = async () => { throw Object.assign(new Error('x'), { stop: { stopReason: 'rate' } }); };
  const a = base({ callModel: down, userText: 'Actualiza XMALS19212 con un campo personalizado que sea sub ubicación con valor de T1' });
  assert.equal((await planAction(a.args)).proposalId, 'p1');
  const b = base({ callModel: down });
  const out = await planAction(b.args);
  assert.equal(out.error, 'blocked'); assert.match(out.text, /No se modifico nada/); assert.equal(b.log.proposed.length, 0);
});
test('no authorized entity -> nothing, no model call', async () => {
  const { log, args } = base({ runTool: async () => ({ registros: [] }) });
  assert.equal(await planAction(args), null); assert.equal(log.model, 0);
});
test('field matching: typos resolve only when unambiguous', () => {
  const f = [{ label: 'Sub ubicación', fieldKey: 'sub_ubicacion' }, { label: 'Zona', fieldKey: 'zona' }];
  assert.equal(matchField(f, 'sububicaicon').field.label, 'Sub ubicación');
  assert.ok(matchField(f, 'color').none);
  assert.ok(matchField([{ label: 'Zona A', fieldKey: 'zona_a' }, { label: 'Zona B', fieldKey: 'zona_b' }], 'zona').ambiguous);
});
