// MirAI capability administration lab: real PostgreSQL, the real admin routers and the real AI runtime (no provider, no network).
// Proves that what the panel saves really changes what Home can discover, prepare and confirm, within the env ceiling.
// Usage: RUNLY_MI02A1_LAB_URL=postgresql://...runly_mi02a1_lab_e node scripts/mirai-enterprise/lab-admin.mjs
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { Hono } from 'hono';
import { connect, seed } from '../mirai-mi02a1/pg-seed.mjs';

process.env.MIRAI_UNIVERSAL_WRITES = 'true';
process.env.MIRAI_UNIVERSAL_READS = 'true';
process.env.MIRAI_CONTEXT_PROFILE = 'standard';
delete process.env.MIRAI_WRITE_ACTIONS; delete process.env.MIRAI_READ_MODULES;
const { createMiraiActionsStack } = await import('../../apps/api/src/routes/chat/mirai-actions-wiring.js');
const { createAiRuntime, setAiRuntime } = await import('../../apps/api/src/services/ai/ai-runtime.js');
const { createAiAdminRouter } = await import('../../apps/api/src/routes/ai-admin-routes.js');
const { createAiCompanyRouter } = await import('../../apps/api/src/routes/ai-company-routes.js');
const { homeActionAllowed } = await import('../../apps/api/src/routes/chat/mirai-write-policy.js');
const { allowedReadModules } = await import('../../apps/api/src/routes/chat/mirai-enterprise-catalog.js');

const { db } = connect();
const out = { generatedAt: new Date().toISOString(), checks: [] };
const ok = (name) => { out.checks.push(name); console.error('ok  ', name); };
const q = async (sql, ...p) => db.$queryRawUnsafe(sql, ...p);
const n = async (sql, ...p) => Number((await q(sql, ...p))[0].n);
const KEY = 'files.folder.create', READ = 'read:runly.notes', REFUSED = /habilitada|permiso|activo|deshabilit/i;

async function userContext(authUserId) {
  const profile = await db.userProfile.findUnique({ where: { authUserId } });
  const memberships = await db.membership.findMany({ where: { userId: profile.id, enabled: true }, include: { company: { select: { id: true, name: true, slug: true, enabled: true } }, role: true } });
  for (const m of memberships) {
    const rows = m.roleId ? await db.$queryRaw`SELECT p.key FROM role_permission rp JOIN permission p ON p.id=rp.permission_id WHERE rp.role_id=${m.roleId}::uuid AND p.active=true` : [];
    if (m.role) m.role.permissions = rows.map((r) => ({ permission: { key: r.key } }));
  }
  return { profile, memberships, grantsByCompany: new Map() };
}

try {
  const s = await seed(db);
  const X = s.X.id, Y = s.Y.id, alice = s.alice;
  for (const k of ['files.assets.create', 'files.assets.read', 'files.assets.update']) { const p = await db.permission.findUnique({ where: { key: k } }); if (p) await db.rolePermission.upsert({ where: { roleId_permissionId: { roleId: s.roles.rAlice.id, permissionId: p.id } }, update: {}, create: { roleId: s.roles.rAlice.id, permissionId: p.id } }); }
  await q(`DELETE FROM instance_config WHERE key='ai.settings'`); await q(`DELETE FROM ai_company_config`);
  await q(`DELETE FROM file_folder WHERE name IN ('Antes','Carpeta panel','Empresa X off','Pendiente','Techo env','Lista legada','Maestro off','Tras reinicio')`);

  // Process A serves Home turns; process B is a second API process that receives the admin PUTs.
  const rtA = createAiRuntime({ prisma: db }), rtB = createAiRuntime({ prisma: db });
  await rtA.reload?.(); await rtB.reload?.();
  setAiRuntime(rtA);
  const stack = createMiraiActionsStack({ getResultSets: async () => null, prisma: db, resolveUserContext: userContext });
  const svc = stack.proposalService;
  const conv = (await q(`INSERT INTO chat_conversations(type,surface,company_id,created_by_user_id) VALUES('mirai','home',$1::uuid,$2::uuid) RETURNING id`, X, alice.id))[0].id;
  const A = { companyId: X, actorProfileId: alice.id, actorAuthUserId: alice.authUserId, conversationId: conv, surface: 'home' };

  const as = (companyId) => async (c, next) => { c.set('userId', alice.id); c.set('companyId', companyId); await next(); };
  const pass = () => async (_c, next) => next();
  const appFor = (rt, companyId) => { const app = new Hono(); const deps = { prisma: db, authMiddleware: as(companyId), requirePermission: pass, requireInstanceAdmin: pass(), runtime: rt };
    app.route('/', createAiAdminRouter(deps)); app.route('/', createAiCompanyRouter(deps)); return app; };
  const call = async (app, method, path, body) => { const r = await app.request(path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => ({})) }; };
  const instB = appFor(rtB, X), compX = appFor(rtB, X), compY = appFor(rtB, Y);
  const find = (view, id) => view.modules.flatMap((m) => m.items).find((i) => i.id === id);
  const folders = (name) => n(`SELECT count(*) n FROM file_folder WHERE name=$1`, name);

  // 1. default: nothing staged is available, the panel says why
  let v = (await call(instB, 'GET', '/ai/admin/capabilities')).json.data;
  assert.equal(find(v, KEY).state.available, false); assert.equal(find(v, KEY).state.blockedBy, 'not-enabled');
  assert.equal(find(v, 'inventory.items.bulk_update'), undefined); assert.equal(v.summary.availableWrites >= 6, true);
  assert.match((await svc.propose(A, { actionKey: KEY, args: { name: 'Antes' } })).error ?? '', REFUSED); ok('default: staged action unavailable in Home, reason "not-enabled" in the panel');
  assert.equal(homeActionAllowed(process.env, KEY, X), false); ok('discovery: use_module gate hides it');

  // 2. never contradict the server: unknown / restricted keys are refused by the API
  for (const bad of ['inventory.items.bulk_update', 'inventory.item.delete', 'nope.nope']) assert.equal((await call(instB, 'PUT', '/ai/admin/capabilities', { enabled: [bad], disabled: [], revision: v.revision })).status, 400);
  ok('restricted, deletion and unknown keys cannot be enabled (400)');

  // 3. instance enables -> a different process (A) can use it on its next turn, without restart
  let put = await call(instB, 'PUT', '/ai/admin/capabilities', { enabled: [KEY, READ], disabled: [], revision: v.revision, profile: 'custom' });
  assert.equal(put.status, 200); v = put.json.data;
  const p1 = await svc.propose(A, { actionKey: KEY, args: { name: 'Carpeta panel' } });
  assert.ok(p1.proposalId, p1.error); assert.equal(await folders('Carpeta panel'), 0); ok('instance enable: Home process prepares it on the next turn, no effect in SQL before confirmation');
  assert.equal((await svc.confirm(p1.proposalId, A)).status, 'executed'); assert.equal(await folders('Carpeta panel'), 1);
  await assert.rejects(() => svc.confirm(p1.proposalId, A), /ya no esta pendiente/); ok('confirm executes once; duplicate confirm refused');
  assert.ok(allowedReadModules(X, process.env).has('runly.notes')); ok('staged read module follows the panel (read:runly.notes)');

  // 4. stale revision is refused
  assert.equal((await call(instB, 'PUT', '/ai/admin/capabilities', { enabled: [KEY], disabled: [], revision: 'stale' })).status, 409); ok('optimistic concurrency: stale revision answers 409');

  // 5. company scope: inherit, own restriction, never grant
  const vy = (await call(compY, 'GET', '/ai/company/capabilities')).json.data;
  assert.equal(find(vy, KEY).state.available, true); ok('company Y inherits the instance policy');
  const vx0 = (await call(compX, 'GET', '/ai/company/capabilities')).json.data;
  const grant = await call(compX, 'PUT', '/ai/company/capabilities', { enabled: ['inventory.item.comment'], disabled: [KEY], revision: vx0.revision });
  assert.equal(grant.status, 200);
  assert.equal(find(grant.json.data, 'inventory.item.comment').state.available, false); ok('a company payload cannot grant what the instance did not enable');
  assert.match((await svc.propose(A, { actionKey: KEY, args: { name: 'Empresa X off' } })).error ?? '', REFUSED); ok('company X disables it: refused for X');
  assert.equal(find((await call(compY, 'GET', '/ai/company/capabilities')).json.data, KEY).state.available, true); ok('company Y still allowed (isolation)');
  assert.equal(find(grant.json.data, KEY).state.blockedBy, 'company-disabled');

  // 6. proposal prepared before the disable cannot be confirmed
  let vx = (await call(compX, 'GET', '/ai/company/capabilities')).json.data;
  await call(compX, 'PUT', '/ai/company/capabilities', { disabled: [], revision: vx.revision });
  const p2 = await svc.propose(A, { actionKey: KEY, args: { name: 'Pendiente' } }); assert.ok(p2.proposalId, p2.error);
  vx = (await call(compX, 'GET', '/ai/company/capabilities')).json.data;
  await call(compX, 'PUT', '/ai/company/capabilities', { disabled: [KEY], revision: vx.revision });
  const late = await svc.confirm(p2.proposalId, A); assert.equal(late.status, 'failed'); assert.match(late.error, /deshabilitada/); assert.equal(await folders('Pendiente'), 0); ok('disable after prepare: the pending proposal fails and writes nothing');
  vx = (await call(compX, 'GET', '/ai/company/capabilities')).json.data;
  await call(compX, 'PUT', '/ai/company/capabilities', { disabled: [], revision: vx.revision });

  // 7. instance disables certified + staged; certified actions are default-on
  v = (await call(instB, 'GET', '/ai/admin/capabilities')).json.data;
  assert.equal(find(v, 'contacts.contact.create').state.available, true);
  await call(instB, 'PUT', '/ai/admin/capabilities', { enabled: [KEY], disabled: ['contacts.contact.create'], revision: v.revision });
  assert.match((await svc.propose(A, { actionKey: 'contacts.contact.create', args: { name: 'Off' } })).error ?? '', REFUSED); ok('instance can switch a certified action off');
  v = (await call(instB, 'GET', '/ai/admin/capabilities')).json.data;
  await call(instB, 'PUT', '/ai/admin/capabilities', { enabled: [KEY], disabled: [], revision: v.revision });

  // 8. environment ceiling
  const env = process.env;
  env.MIRAI_WRITE_ACTIONS = 'contacts.contact.create';
  assert.match((await svc.propose(A, { actionKey: KEY, args: { name: 'Techo env' } })).error ?? '', REFUSED);
  v = (await call(instB, 'GET', '/ai/admin/capabilities')).json.data; assert.equal(find(v, KEY).state.blockedBy, 'infrastructure'); ok('MIRAI_WRITE_ACTIONS is a ceiling: panel enable cannot widen it, the panel shows "infrastructure"');
  env.MIRAI_WRITE_ACTIONS = KEY; // legacy install: explicit list keeps working with nothing enabled in the panel
  await q(`DELETE FROM instance_config WHERE key='ai.settings'`); await rtA.ensureFresh?.();
  const lp = await svc.propose(A, { actionKey: KEY, args: { name: 'Lista legada' } }); assert.ok(lp.proposalId, lp.error); ok('legacy MIRAI_WRITE_ACTIONS install keeps its behavior unchanged');
  assert.match((await svc.propose(A, { actionKey: 'files.file.rename', args: { fileId: '00000000-0000-0000-0000-000000000000', name: 'a.pdf' } })).error ?? '', REFUSED); ok('legacy list does not widen silently: other staged actions stay off');
  delete env.MIRAI_WRITE_ACTIONS;
  env.MIRAI_UNIVERSAL_WRITES = 'false';
  await call(instB, 'PUT', '/ai/admin/capabilities', { enabled: [KEY], disabled: [], revision: (await call(instB, 'GET', '/ai/admin/capabilities')).json.data.revision });
  assert.match((await svc.propose(A, { actionKey: KEY, args: { name: 'Maestro off' } })).error ?? '', REFUSED); ok('MIRAI_UNIVERSAL_WRITES=false blocks everything regardless of the panel');
  env.MIRAI_UNIVERSAL_WRITES = 'true';

  // 9. persistence across a service restart (fresh runtime from the same database)
  const rtC = createAiRuntime({ prisma: db }); await rtC.reload?.(); setAiRuntime(rtC);
  const p3 = await svc.propose(A, { actionKey: KEY, args: { name: 'Tras reinicio' } }); assert.ok(p3.proposalId, p3.error); ok('persistence: a fresh runtime reads the same policy after restart');

  // 10. audit: who, scope, keys only
  const aud = await q(`SELECT action, company_id, actor_id, metadata FROM audit_log WHERE action IN ('ai.capabilities.update','ai.company.capabilities.update') ORDER BY created_at`);
  assert.ok(aud.some((r) => r.action === 'ai.capabilities.update' && r.actor_id) && aud.some((r) => r.action === 'ai.company.capabilities.update' && String(r.company_id) === X)); 
  assert.ok(!JSON.stringify(aud).match(/sk-|password|token/i)); ok(`audit: ${aud.length} rows with actor, scope and key diffs only`);
  out.auditSample = aud.slice(0, 3).map((r) => ({ action: r.action, metadata: r.metadata }));
  writeFileSync('docs/mirai-enterprise/lab-admin-report.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ checks: out.checks.length }));
} finally { await db.$disconnect(); }
