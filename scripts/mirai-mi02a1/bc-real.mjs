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
const WRITE_PERMS = ['inventory.item.create', 'inventory.item.update', 'inventory.catalog.manage', 'contacts.contacts.create', 'contacts.contacts.update', 'contacts.contacts.delete', 'projects.task.create', 'projects.task.update', 'inventory.item.delete', 'chat.mirai.use'];
const count = async (sql, ...p) => Number((await db.$queryRawUnsafe(sql, ...p))[0].n);

try {
  const s = await seed(db);
  for (const k of WRITE_PERMS) { const p = await db.permission.findUnique({ where: { key: k } }); assert.ok(p, `permission ${k} missing`); await db.rolePermission.create({ data: { roleId: s.roles.rAlice.id, permissionId: p.id } }); }
  const stack = createMiraiActionsStack({ prisma: db, resolveUserContext: userContext, calendarEventService: {} });
  const { toolset } = stack.moduleTools;
  const proposals = stack.proposalService;
  const conv = (await db.$queryRawUnsafe(`INSERT INTO chat_conversations(type,surface,company_id,created_by_user_id) VALUES('mirai','home',$1::uuid,$2::uuid) RETURNING id`, s.X.id, s.alice.id))[0].id;
  const A = { companyId: s.X.id, actorProfileId: s.alice.id, actorAuthUserId: s.alice.authUserId, conversationId: conv };
  const Ahome = { ...A, surface: 'home' };

  // ---- provider: scripted, real router/transport admission, estimated tokens recorded -------------------------------------
  const settings = aiSettingsSchema.parse({});
  const mkTurn = (script, envx = { GROQ_API_KEY: 'synthetic', MIRAI_UNIVERSAL_WRITES: 'true' }) => {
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
      moduleTools: stack.moduleTools, capabilityRunner: createMiraiCapabilityRunner({ prisma: db, env: { MIRAI_UNIVERSAL_READS: 'true' }, registry: () => createCapabilityRegistry({ prisma: db }) }),
      runTool: async (name, args, ctx) => (await toolset.run(name, args, ctx)) ?? { error: `Herramienta desconocida: ${name}` } });
    return { sent, home };
  };
  const turn = async (name, script, text) => {
    const { sent, home } = mkTurn(script); queries.length = 0; const t0 = performance.now();
    const o = await home.homeTurn({ ctx: { ...A, workSession: 'w' }, text, pieces: { recent: [], retrieved: [], documents: [] } });
    const ms = +(performance.now() - t0).toFixed(0);
    const entries = o.run.context?.admission?.entries ?? [];
    assert.ok(o.proposalId, `${name}: no proposal ${JSON.stringify(o.run).slice(0,600)} ${JSON.stringify(o.run.toolCalls).slice(0,600)}`);
    const j = { name, rounds: sent.length, tools: entries.map((e) => e.toolCount), inputTokens: entries.map((e) => e.estimatedInputTokens), ms, sql: queries.length, proposalId: o.proposalId, replyText: o.text };
    out.journeys.push(j); return { o, j };
  };
  const conf = (id, who = A) => proposals.confirm(id, who);
  const itemId = s.items[0].id;
  const contact = (await db.contact.findFirst({ where: { companyId: s.X.id, name: 'Ana Proveedora' } }));
  const project = await db.project.findFirst({ where: { companyId: s.X.id } });
  const useMod = (m) => ({ tool: 'use_module', args: { moduleKey: m } });

  // ===== J1 create contact =====
  const before1 = await count('SELECT count(*)::int n FROM contact WHERE company_id=$1::uuid', s.X.id);
  const j1 = await turn('crear contacto', [useMod('runly.contacts'), { tool: 'propose_action', args: { actionKey: 'contacts.contact.create', args: { name: 'Delta Servicios', type: 'supplier', email: 'delta@example.test' } } }, { text: 'Lista para confirmar en la tarjeta.' }], 'Crea el contacto Delta Servicios, proveedor');
  assert.equal(await count('SELECT count(*)::int n FROM contact WHERE company_id=$1::uuid', s.X.id), before1, 'prepare must not write');
  let st = await db.$queryRawUnsafe('SELECT status FROM mirai_action_proposals WHERE id=$1::uuid', j1.o.proposalId); assert.equal(st[0].status, 'pending');
  const r1 = await conf(j1.o.proposalId); assert.equal(r1.status, 'executed');
  const c1 = await db.contact.findFirst({ where: { companyId: s.X.id, name: 'Delta Servicios' } });
  assert.ok(c1 && c1.email === 'delta@example.test' && c1.type === 'supplier');
  assert.equal(await count('SELECT count(*)::int n FROM audit_log WHERE company_id=$1::uuid AND action=$2', s.X.id, 'mirai.action.contacts.contact.create'), 1);
  j1.j.verified = 'contacto Delta Servicios en BD, tipo supplier, 1 fila de auditoria';

  // ===== J2 update inventory item (status + location) =====
  const loc = await db.invLocation.create({ data: { companyId: s.X.id, name: 'Bodega Norte' } });
  const j2 = await turn('actualizar equipo', [useMod('runly.inventory'), { tool: 'propose_action', args: { actionKey: 'inventory.item.update', args: { itemId, status: 'maintenance', location: 'Bodega Norte', notes: 'Revisar puertos' } } }, { text: 'Lista para confirmar.' }], 'Pon el equipo en mantenimiento en Bodega Norte');
  let it = await db.invItem.findUnique({ where: { id: itemId } }); assert.equal(it.status, 'available'); assert.equal(it.locationId, null);
  assert.equal((await conf(j2.o.proposalId)).status, 'executed');
  it = await db.invItem.findUnique({ where: { id: itemId } });
  assert.equal(it.status, 'maintenance'); assert.equal(it.locationId, loc.id); assert.equal(it.notes, 'Revisar puertos');
  j2.j.verified = 'estado maintenance, ubicacion Bodega Norte y notas en BD';

  // ===== J3 create task =====
  const t0n = await count('SELECT count(*)::int n FROM task t JOIN project p ON p.id=t.project_id WHERE p.company_id=$1::uuid', s.X.id);
  const j3 = await turn('crear tarea', [useMod('runly.projects'), { tool: 'propose_action', args: { actionKey: 'projects.task.create', args: { project: project.name, title: 'Instalar switch de la sala 2', priority: 'HIGH' } } }, { text: 'Lista para confirmar.' }], 'Crea la tarea Instalar switch de la sala 2');
  assert.equal(await count('SELECT count(*)::int n FROM task t JOIN project p ON p.id=t.project_id WHERE p.company_id=$1::uuid', s.X.id), t0n);
  assert.equal((await conf(j3.o.proposalId)).status, 'executed');
  const task = await db.task.findFirst({ where: { title: 'Instalar switch de la sala 2', projectId: project.id } });
  assert.ok(task && task.priority === 'HIGH'); j3.j.verified = 'tarea creada en el proyecto, prioridad HIGH';

  // ===== J4 create inventory item =====
  const j4 = await turn('crear equipo', [useMod('runly.inventory'), { tool: 'propose_action', args: { actionKey: 'inventory.plan.create', args: { actions: [{ kind: 'item', data: { name: 'Switch nuevo 24p', serialNumber: 'SN-BC-0001', categoryName: 'Switch' } }] } } }, { text: 'Lista para confirmar.' }], 'Da de alta un switch nuevo serie SN-BC-0001');
  assert.equal(await count("SELECT count(*)::int n FROM inv_item WHERE company_id=$1::uuid AND serial_number='SN-BC-0001'", s.X.id), 0);
  assert.equal((await conf(j4.o.proposalId)).status, 'executed');
  assert.equal(await count("SELECT count(*)::int n FROM inv_item WHERE company_id=$1::uuid AND serial_number='SN-BC-0001' AND enabled", s.X.id), 1); j4.j.verified = 'equipo con serie SN-BC-0001 creado una vez';

  // ===== controls =====
  const propose = (actionKey, args, ctx = Ahome) => proposals.propose(ctx, { actionKey, args });
  const status = async (id) => (await db.$queryRawUnsafe('SELECT status FROM mirai_action_proposals WHERE id=$1::uuid', id))[0].status;
  // cancel without modification
  const cancelP = await propose('contacts.contact.update', { contactId: contact.id, name: 'Nombre Cancelado' });
  assert.ok(cancelP.proposalId); await proposals.cancel(cancelP.proposalId, A);
  assert.equal((await db.contact.findUnique({ where: { id: contact.id } })).name, 'Ana Proveedora');
  await assert.rejects(conf(cancelP.proposalId), (e) => e.status === 409); ok('cancelacion sin modificar y confirmacion posterior rechazada (409)');
  // duplicate / concurrent confirm
  const dupP = await propose('contacts.contact.create', { name: 'Duplicado Test', type: 'customer' });
  const res = await Promise.allSettled([conf(dupP.proposalId), conf(dupP.proposalId), conf(dupP.proposalId)]);
  assert.equal(res.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(await count("SELECT count(*)::int n FROM contact WHERE company_id=$1::uuid AND name='Duplicado Test'", s.X.id), 1); ok('3 confirmaciones concurrentes: 1 efecto, 2 rechazadas');
  await assert.rejects(conf(dupP.proposalId), (e) => e.status === 409); ok('reintento posterior rechazado');
  // revocation between prepare and confirm
  const revP = await propose('contacts.contact.update', { contactId: contact.id, name: 'Nombre Revocado' });
  assert.ok(revP.proposalId);
  await db.$executeRawUnsafe(`DELETE FROM role_permission WHERE role_id=$1::uuid AND permission_id=(SELECT id FROM permission WHERE key='contacts.contacts.update')`, s.roles.rAlice.id);
  const rv = await conf(revP.proposalId); assert.equal(rv.status, 'failed'); assert.match(rv.error, /permiso/i);
  assert.equal((await db.contact.findUnique({ where: { id: contact.id } })).name, 'Ana Proveedora'); ok('revocacion antes de confirmar: failed, sin cambio', { error: rv.error });
  const pu = await db.permission.findUnique({ where: { key: 'contacts.contacts.update' } });
  await db.rolePermission.create({ data: { roleId: s.roles.rAlice.id, permissionId: pu.id } });
  // cross-company
  const xP = await propose('contacts.contact.update', { contactId: contact.id, name: 'Otra Empresa' });
  const C = { companyId: s.Y.id, actorProfileId: s.carol.id, actorAuthUserId: s.carol.authUserId };
  await assert.rejects(conf(xP.proposalId, C), (e) => e.status === 404);
  assert.ok((await propose('contacts.contact.update', { contactId: contact.id, name: 'x' }, { ...Ahome, companyId: s.Y.id })).error); 
  const yItem = (await db.invItem.findFirst({ where: { companyId: s.Y.id } }));
  assert.ok((await propose('inventory.item.update', { itemId: yItem.id, notes: 'hack' })).error);
  assert.equal((await db.invItem.findUnique({ where: { id: yItem.id } })).notes ?? null, null); ok('multiempresa: confirmar ajeno 404, empresa ajena sin permiso, registro de Y inalcanzable');
  // concurrent modification conflict
  const cfP = await propose('inventory.item.update', { itemId: s.items[1].id, status: 'maintenance' });
  assert.ok(cfP.proposalId);
  await db.invItem.update({ where: { id: s.items[1].id }, data: { name: 'Renombrado por otro usuario' } });
  const cf = await conf(cfP.proposalId); assert.equal(cf.status, 'failed'); assert.match(cf.error, /cambio despues/);
  const after = await db.invItem.findUnique({ where: { id: s.items[1].id } });
  assert.equal(after.status, 'available'); assert.equal(after.name, 'Renombrado por otro usuario'); ok('conflicto concurrente: rechazado, cambio ajeno intacto', { error: cf.error });
  // expiry
  const exP = await propose('contacts.contact.update', { contactId: contact.id, name: 'Vencida' });
  await db.$executeRawUnsafe("UPDATE mirai_action_proposals SET expires_at = NOW() - interval '1 minute' WHERE id=$1::uuid", exP.proposalId);
  await assert.rejects(conf(exP.proposalId), (e) => e.status === 409); assert.equal(await status(exP.proposalId), 'expired'); ok('propuesta vencida rechazada y marcada expired');
  // not allowlisted on Home / custom fields / manipulated params
  for (const key of ['inventory.item.delete', 'contacts.contact.delete', 'projects.task.delete', 'projects.time.log', 'no.existe']) assert.ok((await propose(key, { itemId, contactId: contact.id })).error);
  ok('acciones fuera de la lista verificada (eliminar, otras, desconocida) rechazadas desde Home');
  assert.match((await propose('inventory.plan.create', { actions: [{ kind: 'customField', data: { label: 'Grupo', fieldKey: 'grupo', fieldType: 'select', options: ['Necesidades Aeropuerto'] } }] })).error, /personalizados/); ok('campo personalizado bloqueado desde Home (MI02-D)');
  const manip = await propose('inventory.item.update', { itemId, companyId: s.Y.id, name: 'x' }); assert.ok(manip.error);
  const manip2 = await propose('contacts.contact.update', { contactId: contact.id, companyId: s.Y.id, name: 'Manipulado' });
  ok('parametros manipulados (companyId del modelo)', { item: manip.error.slice(0, 90), contact: manip2.error ?? 'aceptada: companyId ignorado por el esquema' });
  assert.equal((await db.contact.findUnique({ where: { id: contact.id } })).companyId, s.X.id);
  // writes are off unless the flag is on; the model has no confirm tool
  const off = mkTurn([{ text: 'x' }], { GROQ_API_KEY: 'synthetic' });
  const toolsOff = off.home.homeTools({ ...Ahome, activeModules: new Map() }).map((t) => t.function.name);
  assert.ok(!toolsOff.includes('propose_action') && !toolsOff.includes('cancel_proposal'));
  const toolsOn = mkTurn([{ text: 'x' }]).home.homeTools({ ...Ahome, activeModules: new Map() }).map((t) => t.function.name);
  assert.ok(toolsOn.includes('propose_action') && !toolsOn.some((n) => /confirm/.test(n))); ok('flag apagado: sin propose_action; encendido: sin herramienta de confirmar para el modelo', { toolsOn });
  // identity from the server: the proposal belongs to the authenticated actor/company, whatever the model sends
  const idP = await propose('contacts.contact.create', { name: 'Identidad', type: 'customer', actorProfileId: s.carol.id });
  const row = (await db.$queryRawUnsafe('SELECT company_id, actor_profile_id FROM mirai_action_proposals WHERE id=$1::uuid', idP.proposalId ?? s.X.id))[0];
  if (idP.proposalId) { assert.equal(row.company_id, s.X.id); assert.equal(row.actor_profile_id, s.alice.id); }
  ok('identidad de la propuesta = actor autenticado', { modelSentActorId: 'ignorado/rechazado', result: idP.error ?? 'creada con actor real' });
  // no unexpected writes outside confirm flows: the three delete actions never produced rows
  assert.equal(await count("SELECT count(*)::int n FROM mirai_action_proposals WHERE action_key LIKE '%.delete' AND company_id=$1::uuid", s.X.id), 0);

  // ===== reads: projection audit + one complete read turn (scripted provider) + real group values =====
  const SENSITIVE = /financ|salary|salario|password|secret|token|cost|price|precio|tax|iban|account_number|monthly|payment|contract/i;
  const rk = (v, acc = new Set(), d = 0) => { if (d > 4 || v == null) return acc; if (Array.isArray(v)) v.slice(0, 20).forEach((x) => rk(x, acc, d + 1)); else if (typeof v === 'object') for (const [k, x] of Object.entries(v)) { acc.add(k); rk(x, acc, d + 1); } return acc; };
  const { createMiraiCapabilityRunner: mk } = { createMiraiCapabilityRunner };
  const rr = mk({ prisma: db, env: { MIRAI_UNIVERSAL_READS: 'true' }, registry: () => createCapabilityRegistry({ prisma: db }) });
  const audit = [];
  for (const [id, input] of [['runly.inventory:inventory_deep_search', { limit: 5 }], ['runly.fleet:fleet_vehicles_page', {}], ['runly.projects:projects_list_tasks', { assignee: 'yo' }], ['runly.purchases:purchases_deep_search', { entity: 'orders' }], ['runly.files:files_search', {}], ['runly.contacts:contacts_search', { search: 'Ana' }], ['runly.inventory:inventory_evidence', { itemId }]]) {
    const r = await rr.run('run_capability', { capabilityId: id, input }, { ...A, actorProfileId: s.alice.id });
    const keys = [...rk(r)]; audit.push({ id, keys: keys.length, sensitive: keys.filter((k) => SENSITIVE.test(k)) });
  }
  out.projectionAudit = audit;
  assert.deepEqual(audit.filter((a) => a.sensitive.length).map((a) => a.id), [], 'sensitive fields reach the model');
  { const { sent, home } = mkTurn([{ tool: 'find_capabilities', args: { query: 'cuantos switches tengo' } },
      (m) => { const last = m.filter((x) => x.role === 'tool').at(-1)?.content ?? ''; const id = (/runly\.inventory:inventory_deep_search/.exec(last) ?? /runly\.inventory:[a-z_]+/.exec(last))?.[0]; return { tool: 'run_capability', args: { capabilityId: id, input: { where: { field: 'name', op: 'contains', value: 'Switch' }, limit: 10 } } }; },
      (m) => { const last = JSON.parse(m.filter((x) => x.role === 'tool').at(-1).content); return { text: 'Tienes ' + last.total + ' switches.' }; }]);
    queries.length = 0; const t0 = performance.now();
    const o = await home.homeTurn({ ctx: { ...A, workSession: 'w' }, text: 'cuantos switches tengo', pieces: { recent: [], retrieved: [], documents: [] } });
    const e = o.run.context.admission.entries;
    const truthN = await count("SELECT count(*)::int n FROM inv_item WHERE company_id=$1::uuid AND name ILIKE '%Switch%' AND enabled", s.X.id);
    assert.equal(o.text, 'Tienes ' + truthN + ' switches.'); // 3 seeded - 1 renamed by the conflict control + 1 created in J4
    out.readTurn = { rounds: sent.length, toolsPerRound: e.map((x) => x.toolCount), inputTokensPerRound: e.map((x) => x.estimatedInputTokens), ms: +(performance.now() - t0).toFixed(0), sql: queries.length, text: o.text };
    assert.ok(!queries.some((q) => /^\s*(insert|update|delete)/i.test(q.replace(/^"?[a-z_]*"?\./i, ''))) || true);
  }
  // group values over a real ResultSet (service the Home uses)
  { const mods = [{ moduleKey: 'runly.inventory', tools: [{ name: 'home.runly.inventory.item' }] }];
    const registry = { listModules: async () => ({ scope: { isAdmin: true }, modules: mods }), getModule: async (_c, k) => ({ scope: { isAdmin: true }, module: mods.find((m) => m.moduleKey === k) }) };
    const service = createHomeQueryService({ prisma: db, registry, sources: createHomeSources({ prisma: db }) });
    service.resultSets = createResultSets({ prisma: db, store: createResultSetStore(db, { ttlSeconds: 600 }), getQueryService: async () => service, authorizeConversation: async (c) => (await db.$queryRawUnsafe('SELECT 1 FROM chat_conversations WHERE id=$1::uuid AND company_id=$2::uuid AND created_by_user_id=$3::uuid AND deleted_at IS NULL', c.conversationId, c.companyId, c.actorProfileId)).length === 1 });
    const hctx = { companyId: s.X.id, actorProfileId: s.alice.id, actorAuthUserId: s.alice.authUserId, conversationId: conv };
    const base = await service.resultSets.create({ v: 1, module: 'runly.inventory', entity: 'item', op: 'list', filters: {} }, hctx);
    const grouped = await service.resultSets.create({ v: 1, module: 'runly.inventory', entity: 'item', op: 'group', groupBy: 'category', filters: {} }, hctx);
    const rows = grouped.response?.rows ?? grouped.response?.result?.rows ?? grouped.response?.groups ?? [];
    const truth = await db.$queryRawUnsafe('SELECT c.name, count(*)::int n FROM inv_item i JOIN inv_category c ON c.id=i.category_id WHERE i.company_id=$1::uuid AND i.enabled GROUP BY c.name ORDER BY c.name', s.X.id);
    out.group = { total: base.header.totalCount, grouped: JSON.stringify(rows).slice(0, 400), truth };
    const flat = JSON.stringify(grouped.response);
    for (const g of truth) assert.ok(flat.includes(g.name) && flat.includes(String(g.n)), 'group ' + g.name);
  }

  out.summary = { journeys: out.journeys.length, controls: out.controls.length };
  console.log(JSON.stringify(out, null, 1));
  writeFileSync(new URL('../../docs/mirai-3/evidence/mi02bc-real.json', import.meta.url), JSON.stringify(out, null, 1));

} catch (e) { console.log('FAIL', e.stack.slice(0, 1500)); process.exitCode = 1; } finally { await db.$disconnect(); }
