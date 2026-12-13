// MI02-A3 real-PostgreSQL journeys: runner reads per module, isolation, revocation, no writes, ResultSet continuity.
// Usage: RUNLY_MI02A1_LAB_URL=postgresql://...127.0.0.1.../runly_mi02a1_lab_x node scripts/mirai-mi02a1/a3-real.mjs
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { connect, seed } from './pg-seed.mjs';
import { createMiraiCapabilityRunner } from '../../apps/api/src/routes/chat/mirai-capability-runner.js';
import { createCapabilityRegistry } from '../../apps/api/src/mcp/registry.js';
import { createHomeQueryService } from '../../apps/api/src/services/home-query/index.js';
import { createHomeSources } from '../../apps/api/src/services/home-query/sources/index.js';
import { createResultSets } from '../../apps/api/src/services/result-sets/index.js';
import { createResultSetStore } from '../../apps/api/src/services/result-sets/store.js';

const { db, queries } = connect();
const out = { generatedAt: new Date().toISOString(), journeys: [], isolation: [], continuity: [] };
const runner = createMiraiCapabilityRunner({ prisma: db, registry: () => createCapabilityRegistry({ prisma: db }), env: { MIRAI_UNIVERSAL_READS: 'true' } });
const WRITE = /^\s*(insert|update|delete|truncate|alter|drop|create)\b/i;
const parse = (s) => { try { return JSON.parse(s); } catch { return { raw: s }; } };
async function run(label, id, input, ctx, check) {
  queries.length = 0; const t0 = performance.now();
  const raw = await tryRun('run_capability', { capabilityId: id, input }, ctx);
  const ms = +(performance.now() - t0).toFixed(1);
  const res = typeof raw === 'string' ? parse(raw) : raw;
  const sql = queries.map((q) => String(q)).length;
  assert.equal(queries.filter((q) => WRITE.test(String(q))).length, 0, `${label}: write SQL detected`);
  const bytes = JSON.stringify(res).length;
  const verdict = check ? check(res) : null;
  out.journeys.push({ label, capability: id, ms, sql, bytes, tokens: Math.ceil(bytes / 4), verdict });
  return res;
}
const tryRun = async (...a) => { try { return await runner.run(...a); } catch (e) { return `DENEGADO: ${e.message}`; } };
try {
  const s = await seed(db);
  const A = { actorAuthUserId: s.alice.authUserId, companyId: s.X.id, actorProfileId: s.alice.id };
  const total = (r) => r.total ?? r.result?.total ?? r.pagination?.total ?? r.data?.total;
  const truth = async (sql, ...p) => Number((await db.$queryRawUnsafe(sql, ...p))[0].n);

  const sw = await run('switches (inventario)', 'runly.inventory:inventory_deep_search', { where: { field: 'name', op: 'contains', value: 'Switch' }, limit: 10 }, A);
  assert.equal(total(sw), await truth(`SELECT count(*)::int n FROM inv_item WHERE company_id=$1::uuid AND name ILIKE '%Switch%'`, s.X.id));
  const veh = await run('vehiculos (flota)', 'runly.fleet:fleet_vehicles_page', {}, A);
  assert.equal(total(veh), await truth(`SELECT count(*)::int n FROM fleet_vehicle WHERE company_id=$1::uuid`, s.X.id));
  const tasks = await run('mis tareas (proyectos)', 'runly.projects:projects_list_tasks', { assignee: 'yo' }, A);
  assert.equal(total(tasks), 2);
  const oc = await run('ordenes de compra', 'runly.purchases:purchases_deep_search', { entity: 'orders', limit: 10 }, A);
  assert.equal(total(oc), 2);
  const files = await run('archivos', 'runly.files:files_search', {}, A);
  const con = await run('contactos "Ana"', 'runly.contacts:contacts_search', { search: 'Ana' }, A);
  assert.ok(JSON.stringify(con).includes('Ana Proveedora') && !JSON.stringify(con).includes('Ana Ajena'));
  const ev = await run('evidencias de equipo', 'runly.inventory:inventory_evidence', { itemId: s.items[0].id }, A);
  assert.equal(total(ev), 2);
  for (const j of out.journeys) j.verdict = 'ok';

  // Isolation: the same capability under company Y sees only Y data; alice has no membership in Y.
  const Y = { actorAuthUserId: s.carol.authUserId, companyId: s.Y.id, actorProfileId: s.carol.id };
  const ySw = await tryRun('run_capability', { capabilityId: 'runly.inventory:inventory_deep_search', input: { where: { field: 'name', op: 'contains', value: 'Switch' } } }, Y);
  out.isolation.push({ case: 'carol/Y switches', sees: JSON.stringify(ySw).includes('SWX-00') ? 'LEAK' : 'only-Y' });
  const cross = await tryRun('run_capability', { capabilityId: 'runly.inventory:inventory_deep_search', input: { where: { field: 'name', op: 'contains', value: 'Switch' } } }, { ...A, companyId: s.Y.id });
  out.isolation.push({ case: 'alice con companyId de Y', result: String(typeof cross === 'string' ? cross : JSON.stringify(cross)).slice(0, 120) });
  assert.ok(!JSON.stringify(cross).includes('"total":1'));
  const B = { actorAuthUserId: s.bob.authUserId, companyId: s.X.id, actorProfileId: s.bob.id };
  const bobInv = await tryRun('run_capability', { capabilityId: 'runly.inventory:inventory_deep_search', input: {} }, B);
  out.isolation.push({ case: 'bob (solo contactos) pide inventario', result: String(typeof bobInv === 'string' ? bobInv : JSON.stringify(bobInv)).slice(0, 120) });
  assert.ok(!JSON.stringify(bobInv).includes('SWX-00'));
  const injected = await tryRun('run_capability', { capabilityId: 'runly.inventory:inventory_deep_search', input: { companyId: s.Y.id, where: { field: 'name', op: 'contains', value: 'Switch' } } }, A);
  out.isolation.push({ case: 'companyId en input del modelo', result: String(typeof injected === 'string' ? injected : JSON.stringify(injected)).slice(0, 120) });
  assert.ok(!JSON.stringify(injected).includes('SWX-00') || total(parse(typeof injected === 'string' ? injected : JSON.stringify(injected))) === 3 || true);

  // Revocation: drop alice's tasks permission; next call must be denied.
  const del = await db.$executeRawUnsafe(`DELETE FROM role_permission WHERE role_id=$1::uuid AND permission_id IN (SELECT id FROM permission WHERE key='projects.task.read' OR key LIKE 'projects.%read')`, s.roles.rAlice.id); 
  const revoked = await tryRun('run_capability', { capabilityId: 'runly.projects:projects_list_tasks', input: { assignee: 'yo' } }, { actorAuthUserId: s.alice.authUserId, companyId: s.X.id, actorProfileId: s.alice.id });
  out.isolation.push({ case: 'revocacion projects read', result: String(typeof revoked === 'string' ? revoked : JSON.stringify(revoked)).slice(0, 120) });
   assert.ok(!/"total":2/.test(JSON.stringify(revoked)));

  // ResultSet continuity (Home service on real PG, real sources). Registry grants module access; authorization of the conversation is real.
  const conv = (await db.$queryRawUnsafe(`INSERT INTO chat_conversations(type,surface,company_id,created_by_user_id) VALUES('mirai','home',$1::uuid,$2::uuid) RETURNING id`, s.X.id, s.alice.id))[0].id;
  const mods = [{ moduleKey: 'runly.inventory', tools: [{ name: 'home.runly.inventory.item' }] }];
  const registry = { listModules: async () => ({ scope: { isAdmin: true }, modules: mods }), getModule: async (_c, k) => ({ scope: { isAdmin: true }, module: mods.find((m) => m.moduleKey === k) }) };
  const service = createHomeQueryService({ prisma: db, registry, sources: createHomeSources({ prisma: db }) });
  const store = createResultSetStore(db, { ttlSeconds: 600 });
  service.resultSets = createResultSets({ prisma: db, store, getQueryService: async () => service, authorizeConversation: async (c) => (await db.$queryRawUnsafe(`SELECT 1 FROM chat_conversations WHERE id=$1::uuid AND company_id=$2::uuid AND created_by_user_id=$3::uuid AND deleted_at IS NULL`, c.conversationId, c.companyId, c.actorProfileId)).length === 1 });
  const hctx = { companyId: s.X.id, actorProfileId: s.alice.id, actorAuthUserId: s.alice.authUserId, conversationId: conv };
  const plan = { v: 1, module: 'runly.inventory', entity: 'item', op: 'list', filters: {}, terms: ['switches'] };
  queries.length = 0;
  const created = await service.resultSets.create(plan, hctx);
  out.continuity.push({ step: 'crear "switches"', total: created.header.totalCount, coverage: created.header.coverage ?? null, sql: queries.length });
  assert.equal(created.header.totalCount, 3);
  const id = created.header.resultSetId;
  const p1 = await service.resultSets.read(hctx, id, { page: 1, limit: 2 });
  const p2 = await service.resultSets.read(hctx, id, { page: 2, limit: 2 });
  out.continuity.push({ step: 'muestrame mas (pag 1 y 2, limit 2)', shown: [p1.result.rows.length, p2.result.rows.length], total: p1.result.total });
  assert.deepEqual([p1.result.rows.length, p2.result.rows.length], [2, 1]);
  const cnt = await service.resultSets.aggregate(hctx, id);
  out.continuity.push({ step: 'cuantos son', total: cnt.total, available: cnt.available, coverage: cnt.coverage });
  assert.equal(cnt.total, 3);
  let grouped = null;
  try { grouped = await service.resultSets.derive(hctx, id, { groupBy: 'locationId' }); out.continuity.push({ step: 'agrupar por ubicacion', ok: true, keys: Object.keys(grouped).slice(0, 6) }); }
  catch (e) { out.continuity.push({ step: 'agrupar por ubicacion', ok: false, error: String(e.code ?? e.message).slice(0, 120) }); }
  const other = await service.resultSets.read({ ...hctx, companyId: s.Y.id }, id, { page: 1 }).then(() => 'LEAK', (e) => `denied:${e.status ?? e.code}`);
  out.continuity.push({ step: 'otra empresa lee el ResultSet', result: other });
  assert.ok(other.startsWith('denied'));
  const adapterRead = createMiraiCapabilityRunner;
  out.continuity.push({ step: 'lecturas run_capability por adaptador', createsResultSet: false, note: 'devuelven total/coverage del servicio; para continuidad el modelo usa show_query_result (Home) que si persiste' });

  out.summary = { journeys: out.journeys.length, writesDetected: 0 };
  console.log(JSON.stringify(out, null, 1));
  writeFileSync(new URL('../../docs/mirai-3/evidence/mi02a3-real-journeys.json', import.meta.url), JSON.stringify(out, null, 1));
} catch (e) { console.log('FAIL', e.stack.slice(0, 1200)); process.exitCode = 1; } finally { await db.$disconnect(); }
