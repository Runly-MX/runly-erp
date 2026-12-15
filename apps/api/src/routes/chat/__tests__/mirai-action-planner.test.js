import test from 'node:test';
import assert from 'node:assert/strict';
import { destinationQuestion, planAction } from '../mirai-action-planner.js';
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

test('a question that is a request reaches the planner; a plain information question does not', async () => {
  for (const t of ['¿Puedes ponerle T1 de sub ubicación al XMALS19212?', 'Me ayudas a cambiarle la sububicación a T1 al XMALS19212?', 'Ese equipo ya está en T1 sub ubicación (XMALS19212)']) {
    const { log, args } = base({ userText: t });
    assert.equal((await planAction(args)).proposalId, 'p1', t); assert.equal(log.model, 1);
  }
  for (const t of ['¿Qué ubicación tiene XMALS19212?', 'Cuantos hay en T1 como el XMALS19212', '¿Qué pasaría si le cambio la ubicación al XMALS19212?']) {
    const { log, args } = base({ userText: t });
    assert.equal(await planAction(args), null, t); assert.equal(log.model, 0);
  }
});
test('by name: one match proceeds, several ask which one, none says so; no model-free guessing', async () => {
  const person = (id, titulo) => ({ tipo: 'contact', id, titulo, detalle: '' });
  const run = (registros) => {
    const calls = [];
    const b = base({ userText: 'Actualiza el correo de María González', runTool: async () => ({ registros }),
      callModel: async (m) => { calls.push(m[0].content.slice(0, 7)); return { content: /buscar/.test(m[0].content) ? '{"buscar":"María González"}' : '{"accion":"proponer","entidad":0,"args":{"email":"m@x.mx"}}' }; } });
    return { ...b, calls };
  };
  const one = run([person('c1', 'María González')]);
  assert.equal((await planAction(one.args)).proposalId, 'p1'); assert.equal(one.calls.length, 2);
  assert.equal(one.log.proposed[0].actionKey, 'contacts.contact.update'); assert.equal(one.log.proposed[0].args.itemId, 'c1');
  const many = run([person('c1', 'María González'), person('c2', 'Maria Gonzalez Ruiz')]);
  const m = await planAction(many.args);
  assert.equal(m.error, 'clarify'); assert.match(m.text, /Ruiz/); assert.equal(many.log.proposed.length, 0);
  const none = await planAction(run([]).args);
  assert.equal(none.error, 'notfound');
  const greet = base({ userText: 'Gracias, era todo.' });
  assert.equal(await planAction(greet.args), null); assert.equal(greet.log.model, 0);
});

test('a short reply reaches the planner only when it answers a pending clarification, with the earlier messages as data', async () => {
  const withRuns = (error) => async (strings) => (strings.join('').includes('chat_mirai_run') ? (error ? [{ error }] : []) : strings.join('').includes('FROM chat_messages') && strings.join('').includes('sender_type, body')
    ? [{ sender_type: 'assistant', body: '¿Ubicación principal o Sub ubicación?' }, { sender_type: 'user', body: 'El XMALS19212 está en T4' }] : []);
  const seen = [];
  const mk = (error, userText) => base({ userText, callModel: async (m) => { seen.push(JSON.parse(m[1].content)); return { content: '{"accion":"proponer","entidad":0,"args":{"customField":{"field":"Sub ubicación","value":"T4"}}}' }; } });
  const a = mk('direct-clarify', 'Sub ubicación'); a.args.prisma.$queryRaw = withRuns('direct-clarify');
  assert.equal((await planAction(a.args)).proposalId, 'p1');
  assert.deepEqual(seen[0].previo.map((p) => p.de), ['persona', 'mirai']);
  const b = mk(null, 'Sub ubicación'); b.args.prisma.$queryRaw = withRuns(null);
  assert.equal(await planAction(b.args), null); assert.equal(b.log.model, 0);
  const c = mk(null, 'Gracias'); c.args.prisma.$queryRaw = withRuns(null);
  assert.equal(await planAction(c.args), null); assert.equal(c.log.model, 0);
});

test('a value that fits a native parameter and a similarly named custom field is asked about, never guessed; naming either settles it', () => {
  const fieldLabels = ['Sub ubicación', 'Zona'];
  const ask = (args, haystack) => destinationQuestion({ args, fieldLabels, haystack });
  const asProposed = { customField: { field: 'Sub ubicación', value: 'T4' } };
  assert.match(ask(asProposed, 'El XMALS19212 está en T4'), /ubicación principal o en el campo Sub ubicación/);
  assert.match(ask({ location: 'T4' }, 'El XMALS19212 está en T4'), /ubicación principal o en el campo Sub ubicación/);
  assert.equal(ask(asProposed, 'Ponle T4 en sububicaicon'), null, 'the field was named (typo included)');
  assert.equal(ask({ location: 'T4' }, 'ponle T4 a la ubicación principal'), null, 'the native one was named');
  assert.equal(ask(asProposed, 'Mejor T2 | Sub ubicación: T4 -> T1'), null, 'the earlier operation names it');
  assert.equal(ask({ customField: { field: 'Zona', value: 'A' } }, 'Ponle A'), null, 'no native parameter of that name competes');
  assert.equal(ask({ customField: { field: 'Edificio', value: 'B', create: true } }, 'agrega Edificio B'), null);
});

test('"que" opens a wish ("que la tarea quede en alta"), not a question, when an article follows', async () => {
  const { isQuestion } = await import('../mirai-action-planner.js');
  assert.equal(isQuestion('Que la tarea Revisar inventario quede con prioridad baja'), false);
  assert.equal(isQuestion('¿Qué ubicación tiene?'), true);
  assert.equal(isQuestion('que ubicacion tiene el xmals19212'), true);
});

// Replies as different models phrase them (simulated). Each row: what the model answers per call -> what the person gets.
const KEYS = ['name', 'status', 'location', 'serialNumber', 'assetTag', 'notes', 'model', 'purchaseDate', 'warrantyExpiry', 'customField'];
const withKeys = (over = {}) => base({ describeAction: async (_c, key) => ({ accion: key, idParam: 'itemId', paramKeys: ['itemId', ...KEYS] }), ...over });
const sequence = (log, ...replies) => async () => ({ content: replies[Math.min(log.model++, replies.length - 1)] });
const GOOD = '{"accion":"proponer","entidad":0,"args":{"customField":{"field":"Sub ubicación","value":"T1"}}}';

for (const [name, first] of [
  ['empty args (small reasoning model)', '{"accion":"proponer","entidad":0,"args":{}}'],
  ['only the record id', '{"accion":"proponer","entidad":0,"args":{"itemId":"i1"}}'],
  ['invented parameter names', '{"accion":"proponer","entidad":0,"args":{"campo_personalizado":"Sub ubicación","valor":"T1"}}'],
]) {
  test(`planner: ${name} -> one repair pass, then the normal proposal`, async () => {
    const t = withKeys(); t.args.callModel = sequence(t.log, first, GOOD);
    const out = await planAction(t.args);
    assert.equal(out.proposalId, 'p1'); assert.equal(t.log.model, 2);
    assert.deepEqual(t.log.proposed[0].args, { customField: { field: 'Sub ubicación', value: 'T1' }, itemId: 'i1' });
  });
}
test('planner: still no usable parameters after the repair -> asks what to change, never "no indicaste ningun cambio"', async () => {
  const t = withKeys(); t.args.callModel = sequence(t.log, '{"accion":"proponer","entidad":0,"args":{}}');
  const out = await planAction(t.args);
  assert.equal(out.error, 'clarify'); assert.match(out.text, /¿Qué quieres cambiar/); assert.equal(t.log.proposed.length, 0); assert.equal(t.log.model, 2);
});
test('planner: the repair may turn into a clarification question', async () => {
  const t = withKeys(); t.args.callModel = sequence(t.log, '{"accion":"proponer","entidad":0,"args":{}}', '{"accion":"aclarar","pregunta":"¿En que campo?"}');
  assert.equal((await planAction(t.args)).text, '¿En que campo?');
});
test('planner: fenced JSON and a complete plan cost exactly one call (other model styles)', async () => {
  const t = withKeys(); t.args.callModel = sequence(t.log, '```json\n' + GOOD + '\n```');
  assert.equal((await planAction(t.args)).proposalId, 'p1'); assert.equal(t.log.model, 1);
});
test('planner: parameters the action does not have are dropped before reaching the proposal service', async () => {
  const t = withKeys(); t.args.callModel = sequence(t.log, '{"accion":"proponer","entidad":0,"args":{"customField":{"field":"Sub ubicación","value":"T1"},"delete":true,"foo":1}}');
  await planAction(t.args);
  assert.deepEqual(Object.keys(t.log.proposed[0].args).sort(), ['customField', 'itemId']);
});
test('planner: "already so" from the action is said as such, not as a failure', async () => {
  const t = withKeys({ propose: async () => ({ error: 'Sin cambios: «Sub ubicación» ya es T1.' }) });
  const out = await planAction(t.args);
  assert.match(out.text, /^Sin cambios: «Sub ubicación» ya es T1\. No hay nada que modificar/); assert.doesNotMatch(out.text, /No pude preparar/);
});
