import test from 'node:test';
import assert from 'node:assert/strict';
import { createHomeQueryService } from '../index.js';
import { createFleetSources } from '../sources/fleet.js';
import { createWorkSources } from '../sources/work.js';
import { sourceCapabilities } from '../sources/index.js';
import { tableOf } from '../exports.js';

const CO = '01900000-0000-7000-8000-0000000000c0';
const VAN = '01900000-0000-7000-8000-0000000000a1';
const HIDDEN = '01900000-0000-7000-8000-0000000000a9';
const ctx = { companyId: CO, actorProfileId: 'me' };
const registry = (names) => ({
  getModule: async (_c, moduleKey) => ({ scope: { isAdmin: false, permissionSet: new Set() }, module: { moduleKey, tools: names.map((name) => ({ name })) } }),
  listModules: async () => ({ modules: [{ moduleKey: 'runly.fleet', tools: names.map((name) => ({ name })) }] }),
});

function fleetPrisma(log) {
  return {
    fleetVehicle: {
      count: async ({ where }) => { log.push(where); return 7; },
      groupBy: async () => [{ vehicleTypeId: VAN, _count: { _all: 5 } }, { vehicleTypeId: null, _count: { _all: 2 } }],
    },
    // Only VAN belongs to the company catalog the caller may see.
    fleetVehicleType: {
      findMany: async ({ where }) => [{ id: VAN, name: 'Camioneta' }].filter((r) => !where?.AND || where.AND.some((w) => w.id?.in?.includes(r.id))),
      findFirst: async ({ where }) => (where.AND.some((w) => w.id === VAN) ? { name: 'Camioneta' } : null),
    },
  };
}

test('generic source: closed filters, company base, catalog labels and drill-down', async () => {
  const log = [];
  const prisma = fleetPrisma(log);
  const svc = createHomeQueryService({ prisma, registry: registry(['home.runly.fleet.vehicle']), sources: createFleetSources({ prisma }) });
  const plan = { v: 1, module: 'runly.fleet', entity: 'vehicle' };
  const out = await svc.run({ ...plan, op: 'count', filters: { status: 'maintenance', vehicleTypeId: VAN } }, ctx);
  assert.equal(out.result.total, 7);
  assert.deepEqual(log[0].AND[0], { companyId: CO, enabled: true });
  assert.deepEqual(out.chips.map((c) => c.label), ['Estado: En mantenimiento', 'Tipo: Camioneta']);
  const grouped = await svc.run({ ...plan, op: 'group', groupBy: 'type' }, ctx);
  assert.deepEqual(grouped.result.groups.map((g) => [g.label, g.count, g.drill]), [['Camioneta', 5, { filters: { vehicleTypeId: VAN } }], ['Sin tipo', 2, null]]);
  assert.deepEqual(tableOf(grouped).headers, ['Tipo', 'Vehículos', '% del total']);
  // Unknown filter keys, invalid enum values and SQL-looking dimensions never run.
  for (const bad of [{ filters: { plate: 'x' } }, { filters: { status: 'available' } }, { op: 'group', groupBy: 'plate' }, { op: 'duplicates' }]) {
    await assert.rejects(svc.run({ ...plan, op: 'count', ...bad }, ctx), (e) => e.status === 400);
  }
});

test('generic source: a catalog id the caller cannot see reads exactly like a missing one; no tool means 403', async () => {
  const prisma = fleetPrisma([]);
  const svc = createHomeQueryService({ prisma, registry: registry(['home.runly.fleet.vehicle']), sources: createFleetSources({ prisma }) });
  const plan = { v: 1, module: 'runly.fleet', entity: 'vehicle', op: 'count' };
  const hidden = await svc.run({ ...plan, filters: { vehicleTypeId: HIDDEN } }, ctx).catch((e) => e);
  const missing = await svc.run({ ...plan, filters: { vehicleTypeId: '01900000-0000-7000-8000-0000000000ff' } }, ctx).catch((e) => e);
  assert.deepEqual([hidden.status, hidden.message], [missing.status, missing.message]);
  const denied = createHomeQueryService({ prisma, registry: registry([]), sources: createFleetSources({ prisma }) });
  await assert.rejects(denied.run(plan, ctx), (e) => e.status === 403);
  assert.deepEqual((await denied.available(ctx)).length, 0);
});

test('memory source (calendar): bounded period, only loaded events, scheduled hours are a separate measure', async () => {
  const at = (h) => new Date(`2026-12-04T${String(h).padStart(2, '0')}:00:00Z`);
  const eventService = { listEvents: async ({ userId }) => (userId === 'me' ? [
    { id: 'e1', title: 'Junta', startAt: at(16), endAt: at(17), calendar: { name: 'Trabajo' }, attendees: [{}] },
    { id: 'e2_20261204', title: 'Serie', startAt: at(18), endAt: at(20), calendar: { name: 'Trabajo' }, attendees: [] },
    { id: 'e3', title: 'Feriado', startAt: at(6), allDay: true, calendar: { name: 'Personal' }, attendees: [] },
  ] : []) };
  const prisma = {};
  const sources = createWorkSources({ prisma, eventService });
  const svc = createHomeQueryService({ prisma, registry: registry(['home.runly.calendar.event']), sources });
  const plan = { v: 1, module: 'runly.calendar', entity: 'event' };
  const count = await svc.run({ ...plan, op: 'count', measure: 'hours', period: 'next7' }, ctx);
  assert.deepEqual([count.result.total, count.result.value], [3, 3]);
  const byCal = await svc.run({ ...plan, op: 'group', groupBy: 'calendar' }, ctx);
  assert.deepEqual(byCal.result.groups.map((g) => [g.label, g.count]), [['Trabajo', 2], ['Personal', 1]]);
  const guests = await svc.run({ ...plan, op: 'list', filters: { withGuests: true } }, ctx);
  assert.deepEqual(guests.result.rows.map((r) => r.id), ['e1']);
  await assert.rejects(svc.run({ ...plan, op: 'count', filters: { from: '2026-01-01', to: '2026-12-31' } }, ctx), /máximo/);
  assert.equal(sourceCapabilities(sources).find((c) => c.moduleKey === 'runly.files').tools[0].permission, 'files.assets.read');
});

import { validateHomeQueries } from '@runly/module-engine/browser';
import { builderSource } from '../sources/builder.js';
import { vocabularyOf } from '../index.js';

const TICKETS = { key: 'tickets', model: 'ticket', permission: 'mesa.ticket.read', label: 'Tickets', noun: ['ticket', 'tickets'], words: ['ticket', 'tickets'], filters: ['estado'], dimensions: ['estado', 'prioridad'], measures: ['horas'], columns: ['titulo', 'estado'] };
const MODEL = { name: 'mesa.ticket', tableName: 'mesa_ticket', companyScoped: true, fields: [
  { name: 'titulo', label: 'Título', type: 'text' },
  { name: 'estado', label: 'Estado', type: 'select', options: [{ value: 'open', label: 'Abierto' }, { value: 'closed', label: 'Cerrado' }] },
  { name: 'prioridad', label: 'Prioridad', type: 'select', options: ['ALTA', 'BAJA'] },
  { name: 'horas', label: 'Horas', type: 'decimal' },
] };
const COLS = new Set(['id', 'company_id', 'enabled', 'created_at', 'titulo', 'estado', 'prioridad', 'horas']);
const MOD = { key: 'custom.mesa', name: 'Mesa', manifest: { navigation: [{ path: '/app/m/custom.mesa/tickets' }] } };

test('RME3 homeQueries: closed contract; stale or wrong-typed fields drop the query', () => {
  const errors = [];
  validateHomeQueries({ permissions: [{ key: 'mesa.ticket.read' }], homeQueries: [TICKETS, { ...TICKETS, key: 'x', sql: 'select 1', permission: 'otro.read', columns: ['a;drop'] }] }, errors);
  assert.ok(errors.some((e) => e.includes('sql is not supported')) && errors.some((e) => e.includes('not declared')) && errors.some((e) => e.includes('columns')));
  assert.equal(errors.filter((e) => e.startsWith('homeQueries[0]')).length, 0);
  assert.equal(builderSource(MOD, { ...TICKETS, filters: ['titulo'] }, MODEL, COLS, {}), null);
  assert.equal(builderSource(MOD, TICKETS, MODEL, new Set([...COLS].filter((c) => c !== 'horas')), {}), null);
  assert.equal(builderSource(MOD, TICKETS, { ...MODEL, companyScoped: false }, COLS, {}), null);
  const withToken = { ...MODEL, fields: [...MODEL.fields, { name: 'api_token', label: 'Token', type: 'text' }] };
  assert.equal(builderSource(MOD, { ...TICKETS, columns: ['titulo', 'api_token'] }, withToken, new Set([...COLS, 'api_token']), {}), null);
  const voc = vocabularyOf(builderSource(MOD, TICKETS, MODEL, COLS, {}));
  assert.deepEqual(voc.rules.slice(0, 2), [{ w: 'abierto', f: { estado: 'open' } }, { w: 'cerrado', f: { estado: 'closed' } }]);
  assert.equal(voc.path, '/app/m/custom.mesa/tickets');
});

test('RME3 homeQueries: company first, values bound, labels from options, drill only through declared filters', async () => {
  const calls = [];
  let live = true;
  const prisma = { $queryRaw: async () => (live ? [{ ok: 1 }] : []), $queryRawUnsafe: async (sql, ...params) => { calls.push({ sql, params }); return sql.includes('GROUP BY') ? [{ key: 'open', count: 3, value: 7.5 }, { key: null, count: 1, value: 0 }] : [{ total: 4, value: 7.5 }]; } };
  const source = builderSource(MOD, TICKETS, MODEL, COLS, prisma);
  const svc = createHomeQueryService({ prisma, registry: registry(['home.custom.mesa.tickets']), sources: [source] });
  const plan = { v: 1, module: 'custom.mesa', entity: 'tickets' };
  const out = await svc.run({ ...plan, op: 'group', groupBy: 'estado', measure: 'horas', filters: { estado: 'open' } }, ctx);
  assert.deepEqual(out.result.groups.map((g) => [g.label, g.count, g.value, g.drill]), [['Abierto', 3, 7.5, { filters: { estado: 'open' } }], ['Sin estado', 1, 0, null]]);
  assert.deepEqual(out.chips.map((c) => c.label), ['Estado: Abierto']);
  for (const { sql, params } of calls) {
    assert.match(sql, /WHERE "company_id" = \$1::uuid AND "enabled" = true AND "estado"::text = \$2/);
    assert.deepEqual(params, [CO, 'open']);
  }
  await assert.rejects(svc.run({ ...plan, op: 'count', filters: { estado: "x' OR 1=1" } }, ctx), (e) => e.status === 400);
  await assert.rejects(svc.run({ ...plan, op: 'group', groupBy: 'titulo' }, ctx), (e) => e.status === 400);
  await assert.rejects(createHomeQueryService({ prisma, registry: registry([]), sources: [source] }).run({ ...plan, op: 'count' }, ctx), (e) => e.status === 403);
  // a module uninstalled, disabled or switched off for the company answers nothing on the very next query
  live = false;
  await assert.rejects(svc.run({ ...plan, op: 'count' }, ctx), (e) => e.status === 404);
});

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

test('zero AI: nothing the Home query path imports can reach a model, MirAI turns or the internet', () => {
  const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  const files = [];
  const walk = (dir) => { for (const e of readdirSync(dir, { withFileTypes: true })) { if (e.name === '__tests__') continue; if (e.isDirectory()) walk(join(dir, e.name)); else if (e.name.endsWith('.js')) files.push(join(dir, e.name)); } };
  walk(root);
  files.push(join(root, '../../routes/home-query-routes.js'));
  const imports = files.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]));
  assert.ok(imports.length > 20);
  const banned = imports.filter((s) => /groq|ollama|tavily|openai|anthropic|llm|ai-provider|mirai-(turn|router|llm|web)|help-assistant|node-fetch|undici/i.test(s));
  assert.deepEqual(banned, []);
});
