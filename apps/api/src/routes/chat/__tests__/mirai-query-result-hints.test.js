import test from 'node:test';
import assert from 'node:assert/strict';
import { createShowQueryResultTool } from '../mirai-query-result.js';

const run = (service, args) => createShowQueryResultTool({ getService: async () => service }).run(args, { userText: 'x', conversationId: 'c' });

test('invalid filters tell the model that brand/category/text go in terms', async () => {
  const r = await run({ run: async () => { throw Object.assign(new Error('Filtros no válidos.'), { status: 400, validFilters: { open: 'Sin terminar (true)' } }); } }, { module: 'm', entity: 'e', op: 'list', filters: { brand: 'Dell' } });
  assert.equal(r.error, 'Filtros no válidos.'); assert.match(r.note, /terms/); assert.ok(r.filtros_validos.open);
});

test('unmatched words without ambiguity point serial/folio lookups to find_capabilities', async () => {
  const r = await run({ run: async () => ({ status: 'needs_input', ambiguities: [], unmatched: ['swx', '002'] }) }, { module: 'm', entity: 'e', op: 'list', terms: ['SWX-002'] });
  assert.equal(r.necesita_aclarar, true); assert.match(r.note, /find_capabilities/);
});

test('a qualified entity "runly.inventory/item" is split into module and entity', async () => {
  let plan; const svc = { run: async (p) => { plan = p; throw Object.assign(new Error('stop'), { status: 400 }); } };
  for (const e of ['runly.inventory/item', 'runly.inventory.item']) { plan = null; await run(svc, { entity: e, op: 'list' }); }
  assert.equal(plan?.module, 'runly.inventory'); assert.equal(plan?.entity, 'item');
});
