import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePlan, periodRange } from '../plan.js';
import { matchTerms } from '../inventory-terms.js';
import { createHomeQueryService, HomeQueryError } from '../index.js';
import { createInventorySource } from '../sources/inventory.js';
import { tableOf, tableToCsv } from '../exports.js';
import { seriesMonths } from '../../capabilities/inventory-analytics.js';

const CO = '01900000-0000-7000-8000-0000000000c0';
const CISCO = '01900000-0000-7000-8000-0000000000b1';
const SWITCH = '01900000-0000-7000-8000-0000000000a1';
const BODEGA_LOC = '01900000-0000-7000-8000-0000000000d1';
const BODEGA_AREA = '01900000-0000-7000-8000-0000000000e1';
const HIDDEN_AREA = '01900000-0000-7000-8000-0000000000e2';
const base = { v: 1, module: 'runly.inventory', entity: 'item' };

test('plan: closed contract rejects SQL, unknown fields, unknown dimensions and group without dimension', () => {
  assert.ok(parsePlan({ ...base, op: 'count' }).plan);
  assert.ok(parsePlan({ ...base, op: 'count', sql: 'select 1' }).error);
  assert.ok(parsePlan({ ...base, op: 'count', filters: { "brand_id'--": 'x' } }).error);
  assert.ok(parsePlan({ ...base, op: 'group', groupBy: 'serial number; drop' }).error);
  assert.ok(parsePlan({ ...base, op: 'group' }).error);
  assert.ok(parsePlan({ ...base, module: 'Runly HR;', op: 'count' }).error);
  assert.ok(parsePlan({ ...base, op: 'list', limit: 5000 }).error);
});

test('periodRange uses the instance day and Monday-based weeks', () => {
  const now = new Date('2026-12-03T18:00:00Z'); // Thursday
  assert.deepEqual(periodRange('month', now, 'America/Mexico_City'), { createdFrom: '2026-12-01', createdTo: '2026-12-03' });
  assert.deepEqual(periodRange('week', now, 'America/Mexico_City'), { createdFrom: '2026-11-30', createdTo: '2026-12-03' });
  assert.deepEqual(periodRange('year', now, 'America/Mexico_City'), { createdFrom: '2026-01-01', createdTo: '2026-12-03' });
  assert.deepEqual(periodRange('today', new Date('2026-12-04T03:00:00Z'), 'America/Mexico_City'), { createdFrom: '2026-12-03', createdTo: '2026-12-03' });
});

test('seriesMonths spans the creation range across years, capped', () => {
  assert.deepEqual(seriesMonths({ createdFrom: '2025-11-15', createdTo: '2026-02-01' }), ['2025-11', '2025-12', '2026-01', '2026-02']);
  assert.equal(seriesMonths({ createdFrom: '2020-01-01', createdTo: '2026-12-01' }).length, 24);
});

const ENTRIES = [
  { filterKey: 'brandId', id: CISCO, label: 'Cisco' },
  { filterKey: 'categoryId', id: SWITCH, label: 'Switch' },
  { filterKey: 'locationId', id: BODEGA_LOC, label: 'Bodega' },
  { filterKey: 'areaId', id: BODEGA_AREA, label: 'Bodega' },
  { filterKey: 'locationId', id: '01900000-0000-7000-8000-0000000000d2', label: 'Oficina Central' },
];

test('matchTerms: exact (accents, case, plural), multi-word, ambiguity and typos are never silent', () => {
  const a = matchTerms(['switches', 'CISCO'], ENTRIES);
  assert.deepEqual(a.filters, { categoryId: { id: SWITCH, label: 'Switch' }, brandId: { id: CISCO, label: 'Cisco' } });
  assert.equal(matchTerms(['oficina', 'central'], ENTRIES).filters.locationId.label, 'Oficina Central');
  const b = matchTerms(['bodega'], ENTRIES);
  assert.deepEqual(b.filters, {});
  assert.equal(b.ambiguities[0].reason, 'several');
  assert.deepEqual(b.ambiguities[0].options.map((o) => o.filterKey).sort(), ['areaId', 'locationId']);
  const c = matchTerms(['cisko'], ENTRIES);
  assert.deepEqual(c.filters, {});
  assert.equal(c.ambiguities[0].reason, 'similar');
  assert.deepEqual(matchTerms(['zzzz'], ENTRIES).unmatched, ['zzzz']);
});

function fakePrisma(log = []) {
  const named = (rows) => ({ findMany: async () => rows, findFirst: async ({ where }) => rows.find((r) => r.id === where.id) ?? null });
  return {
    invItem: {
      count: async ({ where }) => { log.push(where); return 42; },
      groupBy: async () => [{ categoryId: SWITCH, _count: { _all: 40 } }, { categoryId: null, _count: { _all: 2 } }],
      findMany: async () => [],
    },
    invBrand: named([{ id: CISCO, name: 'Cisco' }]),
    invCategory: named([{ id: SWITCH, name: 'Switch' }]),
    invLocation: named([{ id: BODEGA_LOC, name: 'Bodega' }]),
    invArea: named([{ id: BODEGA_AREA, name: 'Bodega' }, { id: HIDDEN_AREA, name: 'Dirección' }]),
    invModel: named([]),
    invCondition: named([]),
  };
}
const registry = (tools = [{ name: 'home.runly.inventory.item' }]) => ({ getModule: async () => ({ scope: { isAdmin: false, permissionSet: new Set() }, module: { tools } }) });
const service = (prisma, reg, acc) => createHomeQueryService({ prisma, registry: reg, sources: [createInventorySource({ prisma, access: acc })] });
const scoped = { all: false, roles: new Map([[BODEGA_AREA, 'reader']]), own: null };
const access = (scope = scoped) => ({ scopeFor: async () => scope });
const ctx = { companyId: CO, actorProfileId: 'me', actorAuthUserId: 'auth' };

test('service: count applies company, default admin statuses and the area scope before counting', async () => {
  const log = [];
  const svc = service(fakePrisma(log), registry(), access());
  const out = await svc.run({ ...base, op: 'count', terms: ['cisco'] }, ctx);
  assert.equal(out.status, 'ok');
  assert.equal(out.result.total, 42);
  assert.equal(out.plan.filters.brandId, CISCO);
  assert.equal(out.plan.terms, undefined);
  assert.deepEqual(out.chips.map((c) => c.label), ['Marca: Cisco']);
  const where = log[0];
  assert.equal(where.companyId, CO);
  assert.equal(where.brandId, CISCO);
  assert.deepEqual(where.adminStatus, { in: ['registered', 'deregistration_proposed'] });
  assert.deepEqual(where.AND.at(-1), { areaId: { in: [BODEGA_AREA] } });
});

test('service: an ambiguous word asks instead of running; hidden areas are not offered', async () => {
  const log = [];
  const svc = service(fakePrisma(log), registry(), access());
  const out = await svc.run({ ...base, op: 'count', terms: ['bodega'] }, ctx);
  assert.equal(out.status, 'needs_input');
  assert.equal(log.length, 0);
  assert.deepEqual(out.ambiguities[0].options.map((o) => o.dimension).sort(), ['Ubicación', 'Área']);
  const hidden = await svc.run({ ...base, op: 'count', terms: ['direccion'] }, ctx);
  assert.deepEqual(hidden.unmatched, ['direccion']);
});

test('service: an id filter outside the scope reads like a missing one; no module tool means 403', async () => {
  const svc = service(fakePrisma(), registry(), access());
  await assert.rejects(svc.run({ ...base, op: 'count', filters: { areaId: HIDDEN_AREA } }, ctx), (e) => e instanceof HomeQueryError && e.status === 400);
  await assert.rejects(svc.run({ ...base, op: 'count', filters: { areaId: '01900000-0000-7000-8000-0000000000ff' } }, ctx), (e) => e.status === 400 && /ya no está disponible/.test(e.message));
  await assert.rejects(svc.run({ ...base, op: 'group', groupBy: 'serialNumber' }, ctx), (e) => e.status === 400);
  // Filter keys and values are checked against the source declaration: unknown keys or malformed ids never run.
  await assert.rejects(svc.run({ ...base, op: 'count', filters: { search: "' or 1=1" } }, ctx), (e) => e.status === 400);
  await assert.rejects(svc.run({ ...base, op: 'count', filters: { brandId: "x' or 1=1" } }, ctx), (e) => e.status === 400);
  await assert.rejects(svc.run({ ...base, module: 'runly.hr', op: 'count' }, ctx), (e) => e.status === 400);
  const denied = service(fakePrisma(), { getModule: async () => ({ error: 'x' }) }, access());
  await assert.rejects(denied.run({ ...base, op: 'count' }, ctx), (e) => e.status === 403);
  const noTool = service(fakePrisma(), registry([{ name: 'inventory_public_model' }]), access());
  await assert.rejects(noTool.run({ ...base, op: 'count' }, ctx), (e) => e.status === 403);
});

test('service: group result labels empty keys and exports keep totals honest and formulas inert', async () => {
  const svc = service(fakePrisma(), registry(), access({ all: true }));
  const out = await svc.run({ ...base, op: 'group', groupBy: 'category' }, ctx);
  assert.deepEqual(out.result.groups, [{ key: SWITCH, label: 'Switch', count: 40, drill: { filters: { categoryId: SWITCH } } }, { key: null, label: 'Sin tipo', count: 2, drill: null }]);
  const table = tableOf({ source: out.source, result: { ...out.result, groups: [{ label: '=HYPERLINK("x")', count: 40 }], more: true, groupTotal: 2 } });
  assert.deepEqual(table.rows[1].slice(0, 2), ['Otros (1 grupos)', 2]);
  assert.match(tableToCsv(table), /'=HYPERLINK/);
});
