// MI02-B/C real-PostgreSQL validation: Home turns (scripted provider, no credits) that PROPOSE verified actions, user confirmation,
// and the safety controls. Real Prisma, real services, real SQL checks. Lab-only (see pg-seed.mjs labUrl guard).
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { connect, seed } from './pg-seed.mjs';
process.env.MIRAI_UNIVERSAL_WRITES = 'true';
const { createMiraiActionsStack } = await import('../../apps/api/src/routes/chat/mirai-actions-wiring.js');
const { createMiraiHomeTurn } = await import('../../apps/api/src/routes/chat/mirai-home-turn.js');
const { createMiraiCapabilityRunner } = await import('../../apps/api/src/routes/chat/mirai-capability-runner.js');
const { createCapabilityRegistry } = await import('../../apps/api/src/mcp/registry.js');
const { createHomeQueryService } = await import('../../apps/api/src/services/home-query/index.js');
const { createHomeSources } = await import('../../apps/api/src/services/home-query/sources/index.js');
const { createResultSets } = await import('../../apps/api/src/services/result-sets/index.js');
const { createResultSetStore } = await import('../../apps/api/src/services/result-sets/store.js');
const { createShowQueryResultTool } = await import('../../apps/api/src/routes/chat/mirai-query-result.js');
const { createAiRouter } = await import('../../apps/api/src/services/ai/ai-router.js');
const { aiSettingsSchema } = await import('../../apps/api/src/services/ai/ai-settings.js');
const { planRoute } = await import('../../apps/api/src/services/ai/ai-route-plan.js');

const { db, queries } = connect();
const out = { generatedAt: new Date().toISOString(), journeys: [], controls: [] };
const ok = (name, detail = {}) => { out.controls.push({ name, ...detail }); console.error('ok', name); };

async function userContext(authUserId) {
  const profile = await db.userProfile.findUnique({ where: { authUserId } });
  if (!profile?.enabled) return null;
  const memberships = await db.membership.findMany({ where: { userId: profile.id, enabled: true }, include: { company: { select: { id: true, name: true, slug: true, enabled: true } }, role: true } });
  for (const m of memberships) {
    const rows = m.roleId ? await db.$queryRaw`SELECT p.key FROM role_permission rp JOIN permission p ON p.id=rp.permission_id WHERE rp.role_id=${m.roleId}::uuid AND p.active=true` : [];
    if (m.role) m.role.permissions = rows.map((r) => ({ permission: { key: r.key } }));
  }
  return { profile, memberships, grantsByCompany: new Map() };
}
const WRITE_PERMS = ['inventory.customfield.manage', 'inventory.item.create', 'inventory.item.update', 'inventory.catalog.manage', 'contacts.contacts.create', 'contacts.contacts.update', 'contacts.contacts.delete', 'projects.task.create', 'projects.task.update', 'inventory.item.delete', 'chat.mirai.use'];
const count = async (sql, ...p) => Number((await db.$queryRawUnsafe(sql, ...p))[0].n);

try {
  await db.$executeRawUnsafe("DELETE FROM inv_item WHERE name LIKE 'Masivo%'"); // leftovers of earlier lab runs (names are matched globally below)
  const s = await seed(db);
  for (const k of WRITE_PERMS) { const p = await db.permission.findUnique({ where: { key: k } }); assert.ok(p, `permission ${k} missing`); await db.rolePermission.create({ data: { roleId: s.roles.rAlice.id, permissionId: p.id } }); }
  const mods = [{ moduleKey: 'runly.inventory', tools: [{ name: 'home.runly.inventory.item' }] }];
  const registry = { listModules: async () => ({ scope: { isAdmin: true }, modules: mods }), getModule: async (_c, k) => ({ scope: { isAdmin: true }, module: mods.find((m) => m.moduleKey === k) }) };
  const service = createHomeQueryService({ prisma: db, registry, sources: createHomeSources({ prisma: db }) });
  const authorizeConversation = async (c) => (await db.$queryRawUnsafe('SELECT 1 FROM chat_conversations WHERE id=$1::uuid AND company_id=$2::uuid AND created_by_user_id=$3::uuid AND deleted_at IS NULL', c.conversationId, c.companyId, c.actorProfileId)).length === 1;
  service.resultSets = createResultSets({ prisma: db, store: createResultSetStore(db, { ttlSeconds: 600 }), getQueryService: async () => service, authorizeConversation });
  const stack = createMiraiActionsStack({ getResultSets: async () => service.resultSets, prisma: db, resolveUserContext: userContext, calendarEventService: {} });
  const { toolset } = stack.moduleTools;
  const proposals = stack.proposalService; const _p = proposals.propose; proposals.propose = async (...a) => { const r = await _p(...a); if (r.error) console.error('PROPOSE_ERR', r.error.slice(0, 200)); return r; };
  const conv = (await db.$queryRawUnsafe(`INSERT INTO chat_conversations(type,surface,company_id,created_by_user_id) VALUES('mirai','home',$1::uuid,$2::uuid) RETURNING id`, s.X.id, s.alice.id))[0].id;
  const A = { companyId: s.X.id, actorProfileId: s.alice.id, actorAuthUserId: s.alice.authUserId, conversationId: conv };
  const Ahome = { ...A, surface: 'home' };

  // ---- provider: scripted, real router/transport admission, estimated tokens recorded -------------------------------------
  const settings = aiSettingsSchema.parse({});
  const mkTurn = (script, envx = { GROQ_API_KEY: 'synthetic', MIRAI_UNIVERSAL_WRITES: 'true', MIRAI_CONTEXT_PROFILE: 'standard' }) => {
    const sent = [];
    const runtime = { configFor: () => ({ settings, source: 'inherit' }), plan: (task, opts) => planRoute({ task, env: envx, settings, ...opts }), noteResult() {} };
    const router = createAiRouter({ env: envx, runtime, fetchImpl: async (_u, init) => {
      const body = JSON.parse(init.body); sent.push(body);
      const step = script[body.messages.filter((m) => m.role === 'assistant' && m.tool_calls).length];
      const s1 = typeof step === 'function' ? step(body.messages) : step;
      const message = s1.tool ? { tool_calls: [{ id: `c${sent.length}`, function: { name: s1.tool, arguments: JSON.stringify(s1.args ?? {}) } }] } : { content: s1.text };
      return new Response(JSON.stringify({ choices: [{ message }], usage: { prompt_tokens: 40, completion_tokens: 10 } }));
    } });
    const home = createMiraiHomeTurn({ prisma: db, env: envx, checkRate: () => true, checkLiveRate: () => true, webEnabled: false, webProvider: null, model: 'synthetic',
      coreDefs: [], webSearch: { enabled: false }, classifyTurn: async () => ({ route: 'chat', mode: 'rule:no-web' }),
      callGroqRaw: async (args) => { const o = await router.runTask({ ...args, operation: args.meter.operation }); args.meter.record({ task: args.task, usage: o.usage, estimatedInput: o.admission.estimatedInputTokens }); return o.message; },
      moduleTools: stack.moduleTools, showQueryResult: createShowQueryResultTool({ getService: async () => service }), capabilityRunner: createMiraiCapabilityRunner({ prisma: db, env: { MIRAI_UNIVERSAL_READS: 'true' }, registry: () => createCapabilityRegistry({ prisma: db }) }),
      runTool: async (name, args, ctx) => (await toolset.run(name, args, ctx)) ?? { error: `Herramienta desconocida: ${name}` } });
    return { sent, home };
  };
  const turn = async (name, script, text) => {
    const { sent, home } = mkTurn(script); queries.length = 0; const t0 = performance.now();
    const o = await home.homeTurn({ ctx: { ...A, workSession: 'w' }, text, pieces: { recent: [], retrieved: [], documents: [] } });
    const ms = +(performance.now() - t0).toFixed(0);
    const entries = o.run.context?.admission?.entries ?? [];
    assert.ok(o.proposalId, `${name}: no proposal ${o.text} ${JSON.stringify(o.run.toolCalls)} ${JSON.stringify(sent.map((b) => b.messages.filter((x) => x.role === "tool").map((x) => x.content.slice(0, 900))).at(-1))}`);
    const j = { name, rounds: sent.length, tools: entries.map((e) => e.toolCount), inputTokens: entries.map((e) => e.estimatedInputTokens), ms, sql: queries.length, proposalId: o.proposalId, replyText: o.text };
    out.journeys.push(j); return { o, j };
  };
  const conf = (id, who = A) => proposals.confirm(id, who);
  const itemId = s.items[0].id;
  const contact = (await db.contact.findFirst({ where: { companyId: s.X.id, name: 'Ana Proveedora' } }));
  const project = await db.project.findFirst({ where: { companyId: s.X.id } });
  const useMod = (m) => ({ tool: 'use_module', args: { moduleKey: m } });


  // ---------- fixtures: custom field "Grupo" (select), massive categories, failure trigger ----------
  const grupo = await db.invCustomField.create({ data: { companyId: s.X.id, label: 'Grupo', fieldKey: 'grupo', fieldType: 'select', options: ['Necesidades Aeropuerto', 'Operación'] } });
  const swCat = await db.invCategory.findFirst({ where: { companyId: s.X.id, name: 'Switch' } });
  const lapCat = await db.invCategory.findFirst({ where: { companyId: s.X.id, name: 'Laptop' } });
  const sw = await db.invItem.findMany({ where: { companyId: s.X.id, categoryId: swCat.id }, orderBy: { serialNumber: 'asc' } });
  await db.invCustomFieldValue.create({ data: { itemId: sw[0].id, fieldId: grupo.id, value: 'Operación' } });           // keeps (other value)
  await db.invCustomFieldValue.create({ data: { itemId: sw[1].id, fieldId: grupo.id, value: 'Necesidades Aeropuerto' } }); // already complies
  const mass = async (name, n) => { const cat = await db.invCategory.create({ data: { companyId: s.X.id, name } }); await db.invItem.createMany({ data: Array.from({ length: n }, (_, i) => ({ companyId: s.X.id, name: `${name} ${i}`, categoryId: cat.id, serialNumber: `${name}-${i}`, createdById: s.alice.id })) }); return cat; };
  await mass('Masivo50', 50); await mass('Masivo200', 200); await mass('Masivo201', 201);
  const val = async (id) => (await db.invCustomFieldValue.findFirst({ where: { itemId: id, fieldId: grupo.id } }))?.value ?? null;
  const bulk = (resultSetId, set, extra = {}) => ({ tool: 'propose_action', args: { actionKey: 'inventory.items.bulk_update', args: { resultSetId, set, ...extra } } });
  const rsIdFrom = (m) => /resultSetId[^A-Za-z0-9_-]+([A-Za-z0-9_-]{43})/.exec(m.filter((x) => x.role === 'tool').at(-1).content)?.[1];
  const bulkTurn = (name, term, set, extra, text) => turn(name, [useMod('runly.inventory'), { tool: 'show_query_result', args: { module: 'runly.inventory', entity: 'item', op: 'list', terms: [term] } },
    (m) => bulk(rsIdFrom(m), set, extra), { text: 'Lista para confirmar en la tarjeta.' }], text);
  const status = async (id) => (await db.$queryRawUnsafe('SELECT status FROM mirai_action_proposals WHERE id=$1::uuid', id))[0].status;
  const hctx = { companyId: s.X.id, actorProfileId: s.alice.id, actorAuthUserId: s.alice.authUserId, conversationId: conv };
  const direct = async (term, set, extra = {}, who = Ahome) => { const rs = await service.resultSets.create({ v: 1, module: 'runly.inventory', entity: 'item', op: 'list', filters: {}, terms: [term] }, hctx); const r = await proposals.propose(who, { actionKey: 'inventory.items.bulk_update', args: { resultSetId: rs.header.resultSetId, set, ...extra } }); return { rs, r }; };

  // ===== Necesidades Aeropuerto: 3 switches, one with another value, one already set =====
  const nb = await bulkTurn('Necesidades Aeropuerto (3 switches)', 'switches', { customField: { field: 'Grupo', value: 'Necesidades Aeropuerto' } }, {}, 'A todos estos inventarios asignales el grupo Necesidades Aeropuerto');
  const prev = (await proposals.get(nb.o.proposalId, A)).preview.fields; out.preview = prev;
  assert.equal(prev.find((f) => f.label === 'Se modificaran').value, '1'); assert.equal(prev.find((f) => f.label === 'Ya cumplen').value, '1'); assert.equal(prev.find((f) => f.label.startsWith('Con otro valor')).value, '1');
  assert.equal(await val(sw[2].id), null, 'prepare must not write');
  assert.equal((await conf(nb.o.proposalId)).status, 'executed');
  assert.equal(await val(sw[2].id), 'Necesidades Aeropuerto'); assert.equal(await val(sw[0].id), 'Operación'); assert.equal(await val(sw[1].id), 'Necesidades Aeropuerto');
  assert.equal(await count("SELECT count(*)::int n FROM audit_log WHERE company_id=$1::uuid AND action='inventory.item.updated'", s.X.id) >= 1, true);
  nb.j.verified = '1 valor asignado, 1 ya cumplia, 1 valor anterior (Operación) conservado';
  // replace explicit
  const rp = await direct('switches', { customField: { field: 'grupo', value: 'Necesidades Aeropuerto' } }, { onExisting: 'replace' });
  assert.equal(rp.r.preview.fields.find((f) => f.label === 'Se modificaran').value, '1'); assert.equal((await conf(rp.r.proposalId)).status, 'executed'); assert.equal(await val(sw[0].id), 'Necesidades Aeropuerto');
  ok('reemplazo solo con onExisting=replace explicito');
  // unknown field/option are not created
  const nf = await direct('switches', { customField: { field: 'Proyecto', value: 'X' } }); assert.match(nf.r.error, /No existe el campo/);
  const no = await direct('switches', { customField: { field: 'Grupo', value: 'Otra cosa' } }); assert.match(no.r.error, /no es una opcion/);
  assert.equal(await count('SELECT count(*)::int n FROM inv_custom_field WHERE company_id=$1::uuid', s.X.id), 1); ok('campo u opcion inexistente: se informa y no se crea', { campo: nf.r.error.slice(0, 70), opcion: no.r.error.slice(0, 70) });

  // ===== bulk status over laptops, with exclusion =====
  const laps = await db.invItem.findMany({ where: { companyId: s.X.id, categoryId: lapCat.id }, orderBy: { serialNumber: 'asc' } });
  const ex = await direct('laptops', { status: 'maintenance' }, { exclude: [laps[0].id] }); assert.ok(ex.r.proposalId, ex.r.error);
  assert.equal(ex.r.preview.fields.find((f) => f.label === 'Excluidos').value, '1');
  assert.equal((await conf(ex.r.proposalId)).status, 'executed');
  assert.equal((await db.invItem.findUnique({ where: { id: laps[0].id } })).status, 'available'); assert.equal((await db.invItem.findUnique({ where: { id: laps[1].id } })).status, 'maintenance'); ok('estado masivo con exclusion: el excluido no cambia');
  // location change turn
  const loc = await db.invLocation.create({ data: { companyId: s.X.id, name: 'Aeropuerto Terminal 2' } });
  const lt = await bulkTurn('ubicacion masiva (laptops)', 'laptops', { location: 'Aeropuerto Terminal 2' }, {}, 'Mueve estos equipos a Aeropuerto Terminal 2');
  assert.equal((await conf(lt.o.proposalId)).status, 'executed');
  assert.equal(await count('SELECT count(*)::int n FROM inv_item WHERE location_id=$1::uuid', loc.id), 2); lt.j.verified = '2 laptops en Aeropuerto Terminal 2';

  // ===== cancel / duplicate / revoke / cross-company / conflict / expiry / interruption / partial =====
  const c1 = await direct('Masivo50', { status: 'maintenance' }); await proposals.cancel(c1.r.proposalId, A);
  assert.equal(await count("SELECT count(*)::int n FROM inv_item WHERE name LIKE 'Masivo50 %' AND status='maintenance'"), 0); await assert.rejects(conf(c1.r.proposalId), (e) => e.status === 409); ok('cancelar masivo sin modificar');
  const d1 = await direct('Masivo50', { status: 'maintenance' });
  const rs3 = await Promise.allSettled([conf(d1.r.proposalId), conf(d1.r.proposalId), conf(d1.r.proposalId)]);
  assert.equal(rs3.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(await count("SELECT count(*)::int n FROM inv_item WHERE name LIKE 'Masivo50 %' AND status='maintenance'"), 50);
  assert.equal(await count("SELECT count(*)::int n FROM audit_log WHERE entity_type='InvItem' AND action='inventory.item.updated' AND entity_id IN (SELECT id FROM inv_item WHERE name LIKE 'Masivo50 %')"), 50); ok('confirmacion triple de 50 equipos: 50 cambios y 50 auditorias, sin duplicar');
  const r1 = await direct('Masivo200', { status: 'maintenance' });
  await db.$executeRawUnsafe(`DELETE FROM role_permission WHERE role_id=$1::uuid AND permission_id=(SELECT id FROM permission WHERE key='inventory.item.update')`, s.roles.rAlice.id);
  const rv = await conf(r1.r.proposalId); assert.equal(rv.status, 'failed');
  assert.equal(await count("SELECT count(*)::int n FROM inv_item WHERE name LIKE 'Masivo200 %' AND status='maintenance'"), 0); ok('revocacion antes de confirmar masivo: sin cambios', { error: rv.error });
  await db.rolePermission.create({ data: { roleId: s.roles.rAlice.id, permissionId: (await db.permission.findUnique({ where: { key: 'inventory.item.update' } })).id } });
  const x1 = await direct('Masivo200', { status: 'maintenance' });
  const C = { companyId: s.Y.id, actorProfileId: s.carol.id, actorAuthUserId: s.carol.authUserId };
  await assert.rejects(conf(x1.r.proposalId, C), (e) => e.status === 404);
  const xr = await proposals.propose({ ...C, conversationId: conv, surface: 'home' }, { actionKey: 'inventory.items.bulk_update', args: { resultSetId: x1.rs.header.resultSetId, set: { status: 'maintenance' } } }); assert.ok(xr.error);
  ok('multiempresa: confirmar ajeno 404 y resultado ajeno inutilizable', { error: xr.error.slice(0, 80) });
  // concurrent change on one record
  const cc = await db.invItem.findFirst({ where: { name: 'Masivo200 7' } }); await db.invItem.update({ where: { id: cc.id }, data: { notes: 'otro usuario' } });
  const cf = await conf(x1.r.proposalId); assert.equal(cf.status, 'failed');
  assert.equal(await count("SELECT count(*)::int n FROM inv_item WHERE name LIKE 'Masivo200 %' AND status='maintenance'"), 0); ok('conflicto concurrente: aborta antes de escribir (0 de 200 cambiados)', { error: cf.error });
  // expired result set
  let shift = 0; const shortSets = createResultSets({ prisma: db, store: createResultSetStore(db, { ttlSeconds: 600, now: () => new Date(Date.now() + shift) }), getQueryService: async () => service, authorizeConversation });
  const old = service.resultSets; service.resultSets = shortSets;
  const sh = await shortSets.create({ v: 1, module: 'runly.inventory', entity: 'item', op: 'list', filters: {}, terms: ['switches'] }, hctx);
  shift = 11 * 60 * 1000;
  const ep = await proposals.propose(Ahome, { actionKey: 'inventory.items.bulk_update', args: { resultSetId: sh.header.resultSetId, set: { status: 'maintenance' } } }); service.resultSets = old;
  assert.ok(ep.error); ok('resultado vencido rechazado', { error: ep.error.slice(0, 90) });
  // size limit
  const big = await direct('Masivo201', { status: 'maintenance' }); assert.match(big.r.error, /maximo/); ok('201 equipos: rechazado por el maximo (200)');
  // interruption
  const ip = await direct('Masivo200', { status: 'maintenance' }); assert.ok(ip.r.proposalId, JSON.stringify(ip.r)); 
  const ip2 = await direct('laptops', { status: 'available' }); assert.ok(ip2.r.proposalId, JSON.stringify(ip2.r));
  await db.$executeRawUnsafe(`UPDATE mirai_action_proposals SET status='executing', result=jsonb_build_object('claimedAt', NOW() - interval '10 minutes') WHERE id=$1::uuid`, ip2.r.proposalId);
  const ug = await proposals.get(ip2.r.proposalId, A); assert.equal(ug.status, 'unconfirmed'); await assert.rejects(conf(ip2.r.proposalId), (e) => e.status === 409);
  assert.equal(await count("SELECT count(*)::int n FROM inv_item WHERE id=$1::uuid AND status='available'", laps[1].id), 0); // not retried: still maintenance
  await db.$executeRawUnsafe(`UPDATE mirai_action_proposals SET status='executing', result=jsonb_build_object('claimedAt', NOW()) WHERE id=$1::uuid`, ip.r.proposalId);
  assert.equal((await proposals.get(ip.r.proposalId, A)).status, 'executing'); ok('interrupcion: executing viejo -> sin confirmar (no se reintenta); reciente sigue executing');
  // partial failure (lab trigger)
  await db.$executeRawUnsafe('DROP TRIGGER IF EXISTS lab_boom ON inv_item'); await db.$executeRawUnsafe('DROP FUNCTION IF EXISTS lab_boom()');
  await db.$executeRawUnsafe(`CREATE FUNCTION lab_boom() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.name='Masivo50 9' THEN RAISE EXCEPTION 'boom'; END IF; RETURN NEW; END $$`);
  await db.$executeRawUnsafe(`CREATE TRIGGER lab_boom BEFORE UPDATE ON inv_item FOR EACH ROW EXECUTE FUNCTION lab_boom()`);
  const pf = await direct('Masivo50', { status: 'available' }); assert.ok(pf.r.proposalId, pf.r.error);
  const pr = await conf(pf.r.proposalId); assert.equal(pr.status, 'partial'); assert.equal(pr.result.applied.length, 49); assert.equal(pr.result.failed.length, 1);
  assert.equal(await count("SELECT count(*)::int n FROM inv_item WHERE name LIKE 'Masivo50 %' AND status='available'"), 49); ok('fallo parcial: estado partial, 49 aplicados y 1 fallido informados con precision', { error: pr.error });
  await db.$executeRawUnsafe('DROP TRIGGER lab_boom ON inv_item');

  // ===== tokens by selection size (model never sees ids) =====
  // each conversation keeps a bounded number of ResultSets (existing quota), so token runs use a fresh conversation
  const conv2 = (await db.$queryRawUnsafe(`INSERT INTO chat_conversations(type,surface,company_id,created_by_user_id) VALUES('mirai','home',$1::uuid,$2::uuid) RETURNING id`, s.X.id, s.alice.id))[0].id;
  A.conversationId = Ahome.conversationId = hctx.conversationId = conv2;
  const tk = [];
  for (const [term, n] of [['switches', 3], ['Masivo50', 50], ['Masivo200', 200]]) {
    const t = await bulkTurn(`tokens ${n}`, term, { status: 'maintenance' }, {}, 'Pon estos equipos en mantenimiento');
    tk.push({ n, rounds: t.j.rounds, inputTokens: t.j.inputTokens, total: t.j.inputTokens.reduce((a, b) => a + b, 0), proposalBytes: JSON.stringify((await proposals.get(t.o.proposalId, A)).preview).length });
    await proposals.cancel(t.o.proposalId, A);
  }
  out.tokensBySelection = tk;
  // no unexpected deletes / no model confirm tool
  assert.equal(await count("SELECT count(*)::int n FROM mirai_action_proposals WHERE action_key LIKE '%delete'"), 0);
  assert.ok(!mkTurn([{ text: 'x' }]).home.homeTools({ ...Ahome, activeModules: new Map() }).some((t) => /confirm/.test(t.function.name)));
  out.summary = { journeys: out.journeys.length, controls: out.controls.length };
  console.log(JSON.stringify(out, null, 1));
  writeFileSync(new URL('../../docs/mirai-3/evidence/mi02d-real.json', import.meta.url), JSON.stringify(out, null, 1));
} catch (e) { console.log('FAIL', e.stack.slice(0, 1500)); process.exitCode = 1; } finally { await db.$disconnect(); }
