// Purchases capability administration lab: real PostgreSQL, the real admin routers and AI runtime (no provider, no network).
// Proves the new Purchases writes are OFF by default, follow instance/company policy and the environment ceiling, and that a disable
// blocks both prepare and confirm; and that the Purchases read module follows the effective policy.
// Usage: RUNLY_MI02A1_LAB_URL=postgresql://...runly_mi02a1_lab_e node scripts/mirai-purchases/lab-admin.mjs
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { Hono } from 'hono';
import { connect, seed } from '../mirai-mi02a1/pg-seed.mjs';

process.env.MIRAI_UNIVERSAL_WRITES = 'true'; process.env.MIRAI_UNIVERSAL_READS = 'true'; process.env.MIRAI_CONTEXT_PROFILE = 'standard';
delete process.env.MIRAI_WRITE_ACTIONS; delete process.env.MIRAI_READ_MODULES;
const { createMiraiActionsStack } = await import('../../apps/api/src/routes/chat/mirai-actions-wiring.js');
const { createAiRuntime, setAiRuntime } = await import('../../apps/api/src/services/ai/ai-runtime.js');
const { createAiAdminRouter } = await import('../../apps/api/src/routes/ai-admin-routes.js');
const { createAiCompanyRouter } = await import('../../apps/api/src/routes/ai-company-routes.js');
const { allowedReadModules, refreshPolicy } = await import('../../apps/api/src/routes/chat/mirai-enterprise-catalog.js');
const { createPurchasesService, PURCHASE_PRESETS } = await import('../../apps/api/src/services/purchases-service.js');

const { db } = connect();
const out = { generatedAt: new Date().toISOString(), checks: [] };
const ok = (name) => { out.checks.push(name); console.error('ok  ', name); };
const q = (sql, ...p) => db.$queryRawUnsafe(sql, ...p);
const REFUSED = /habilitada|permiso|activo|deshabilit/i;
const ADD = 'purchases.order.line.add', UPD = 'purchases.order.line.update', REC = 'purchases.receipt.create';
{ // the three Purchases writes are held (restricted) until real-model certification: no env list can enable them
  const { decide, tierOf, liftHoldForLab } = await import('../../apps/api/src/routes/chat/mirai-enterprise-catalog.js');
  const env = { MIRAI_UNIVERSAL_WRITES: 'true', MIRAI_WRITE_ACTIONS: [ADD, UPD, REC].join(',') };
  for (const k of [ADD, UPD, REC]) assert.deepEqual([tierOf(k), decide(k, { env }).available, decide(k, { env }).blockedBy], ['restricted', false, 'restricted'], k);
  ok('held: restricted and unavailable even when the server environment names them');
  liftHoldForLab(); // lab only: exercises the pipeline that a future certification will release
}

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
  for (const k of ['purchases.access', 'purchases.read', 'purchases.order.read', 'purchases.order.update', 'purchases.receipt.create']) { const p = await db.permission.findUnique({ where: { key: k } }); if (p) await db.rolePermission.upsert({ where: { roleId_permissionId: { roleId: s.roles.rAlice.id, permissionId: p.id } }, update: {}, create: { roleId: s.roles.rAlice.id, permissionId: p.id } }); }
  await q(`DELETE FROM instance_config WHERE key='ai.settings'`); await q(`DELETE FROM ai_company_config`);
  const wf = await createPurchasesService({ prisma: db }).ensureWorkflow(X, alice.id);
  await db.purchaseWorkflow.update({ where: { id: wf.id }, data: { capabilities: { ...PURCHASE_PRESETS.COMPLETE.capabilities, receipts: true, purchaseOrders: true }, isDefault: true, enabled: true } });
  let seq = 0;
  const mkOrder = async (number, status) => {
    const c = await db.purchaseCase.create({ data: { companyId: X, title: 'Lab', number: `EXP-ADM-${++seq}`, sequence: 9500 + seq } });
    const o = await db.purchaseOrder.create({ data: { companyId: X, caseId: c.id, number, sequence: 8500 + seq, status, currency: 'MXN', issueDate: new Date('2026-11-10T00:00:00Z'), total: 100, subtotal: 100, tax: 0 } });
    await db.purchaseLine.create({ data: { companyId: X, ownerType: 'PURCHASE_ORDER', ownerId: o.id, description: 'Item', quantity: 10, unitAmount: 10, total: 100, unit: 'pza', sortOrder: 0 } });
    return o;
  };
  const draft = await mkOrder('OC-ADM-D', 'DRAFT'), issued = await mkOrder('OC-ADM-I', 'ISSUED');
  const count = async (sql, ...p) => Number((await q(sql, ...p))[0].n);
  const nLines = () => count('SELECT count(*) n FROM purchase_line WHERE owner_id=$1::uuid', draft.id);
  const nRecs = () => count('SELECT count(*) n FROM purchase_receipt WHERE order_id=$1::uuid', issued.id);

  const rtA = createAiRuntime({ prisma: db }), rtB = createAiRuntime({ prisma: db });
  await rtA.reload?.(); await rtB.reload?.(); setAiRuntime(rtA);
  const svc = createMiraiActionsStack({ getResultSets: async () => null, prisma: db, resolveUserContext: userContext }).proposalService;
  const conv = (await q(`INSERT INTO chat_conversations(type,surface,company_id,created_by_user_id) VALUES('mirai','home',$1::uuid,$2::uuid) RETURNING id`, X, alice.id))[0].id;
  const A = { companyId: X, actorProfileId: alice.id, actorAuthUserId: alice.authUserId, conversationId: conv, surface: 'home' };
  const as = (companyId) => async (c, next) => { c.set('userId', alice.id); c.set('companyId', companyId); await next(); };
  const pass = () => async (_c, next) => next();
  const appFor = (rt, companyId) => { const app = new Hono(); const deps = { prisma: db, authMiddleware: as(companyId), requirePermission: pass, requireInstanceAdmin: pass(), runtime: rt }; app.route('/', createAiAdminRouter(deps)); app.route('/', createAiCompanyRouter(deps)); return app; };
  const call = async (app, method, path, body) => { const r = await app.request(path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => ({})) }; };
  const inst = appFor(rtB, X), compX = appFor(rtB, X), compY = appFor(rtB, Y);
  const find = (view, id) => view.modules.flatMap((m) => m.items).find((i) => i.id === id);
  const addArgs = { orderId: draft.id, lines: [{ description: 'Nueva', quantity: 1, unitAmount: 5 }] };

  // 1. catalog + default off
  let v = (await call(inst, 'GET', '/ai/admin/capabilities')).json.data;
  for (const k of [ADD, UPD, REC]) { const it = find(v, k); assert.ok(it, `${k} is listed in the existing catalog`); assert.equal(it.state.available, false); assert.equal(it.state.blockedBy, 'not-enabled'); }
  assert.ok(find(v, 'read:runly.purchases'), 'the Purchases read module is administrable'); assert.equal(find(v, 'read:runly.purchases').state.available, true);
  assert.match((await svc.propose(A, { actionKey: ADD, args: addArgs })).error ?? '', REFUSED); assert.equal(await nLines(), 1);
  ok('default: the three new Purchases writes are listed, OFF, and cannot be prepared');
  // 2. instance enable -> prepare works, effect only on confirm
  v = (await call(inst, 'PUT', '/ai/admin/capabilities', { enabled: [ADD, REC], disabled: [], revision: v.revision, profile: 'custom' })).json.data;
  assert.equal(find(v, ADD).state.available, true); assert.equal(find(v, UPD).state.available, false);
  const p1 = await svc.propose(A, { actionKey: ADD, args: addArgs }); assert.ok(p1.proposalId, p1.error); assert.equal(await nLines(), 1);
  assert.equal((await svc.confirm(p1.proposalId, A)).status, 'executed'); assert.equal(await nLines(), 2);
  assert.match((await svc.propose(A, { actionKey: UPD, args: { orderId: draft.id, lineNumber: 1, quantity: 3 } })).error ?? '', REFUSED);
  ok('instance enable: only the enabled keys prepare; nothing changes before confirm; the others stay off');
  // 3. company cannot grant, can disable; instance policy is the ceiling
  const vx0 = (await call(compX, 'GET', '/ai/company/capabilities')).json.data;
  const grant = await call(compX, 'PUT', '/ai/company/capabilities', { enabled: [UPD], disabled: [], revision: vx0.revision });
  assert.equal(grant.status, 200); assert.equal(find(grant.json.data, UPD).state.available, false); ok('a company cannot enable what the instance did not');
  // 4. receipt: prepared, then company disables -> confirm fails, nothing written
  const rp = await svc.propose(A, { actionKey: REC, args: { orderId: issued.id, lines: [{ lineNumber: 1, quantity: 4 }] } }); assert.ok(rp.proposalId, rp.error);
  let vx = (await call(compX, 'GET', '/ai/company/capabilities')).json.data;
  await call(compX, 'PUT', '/ai/company/capabilities', { disabled: [REC], revision: vx.revision });
  assert.match((await svc.propose(A, { actionKey: REC, args: { orderId: issued.id, lines: [{ lineNumber: 1, quantity: 1 }] } })).error ?? '', REFUSED);
  const late = await svc.confirm(rp.proposalId, A); assert.equal(late.status, 'failed'); assert.match(late.error, /deshabilitada/); assert.equal(await nRecs(), 0);
  ok('company disable: prepare refused and the already-prepared receipt fails on confirm, no receipt written');
  assert.equal(find((await call(compY, 'GET', '/ai/company/capabilities')).json.data, REC).state.available, true); ok('company isolation: another company keeps the instance policy');
  vx = (await call(compX, 'GET', '/ai/company/capabilities')).json.data; await call(compX, 'PUT', '/ai/company/capabilities', { disabled: [], revision: vx.revision });
  // 5. environment ceiling
  process.env.MIRAI_WRITE_ACTIONS = ADD; v = (await call(inst, 'GET', '/ai/admin/capabilities')).json.data;
  assert.equal(find(v, REC).state.blockedBy, 'infrastructure'); assert.match((await svc.propose(A, { actionKey: REC, args: { orderId: issued.id } })).error ?? '', REFUSED);
  assert.ok((await svc.propose(A, { actionKey: ADD, args: addArgs })).proposalId); ok('MIRAI_WRITE_ACTIONS is a ceiling: keys outside it are blocked even if the instance enabled them');
  delete process.env.MIRAI_WRITE_ACTIONS;
  // 6. receipts: partial then confirmed once; duplicate and excess
  const r1 = await svc.propose(A, { actionKey: REC, args: { orderId: issued.id, lines: [{ lineNumber: 1, quantity: 4 }] } }); assert.ok(r1.proposalId, r1.error);
  assert.equal((await svc.confirm(r1.proposalId, A)).status, 'executed'); await assert.rejects(() => svc.confirm(r1.proposalId, A), /ya no esta pendiente/); assert.equal(await nRecs(), 1);
  assert.match((await svc.propose(A, { actionKey: REC, args: { orderId: issued.id, lines: [{ lineNumber: 1, quantity: 7 }] } })).error ?? '', /excede/); ok('receipt: confirmed once, duplicate refused, excess over the real pending quantity (6) refused');
  // 7. reads follow the effective policy
  assert.ok(allowedReadModules(X, process.env).has('runly.purchases'));
  v = (await call(inst, 'GET', '/ai/admin/capabilities')).json.data;
  await call(inst, 'PUT', '/ai/admin/capabilities', { enabled: [ADD, REC], disabled: ['read:runly.purchases'], revision: v.revision });
  await refreshPolicy(); assert.ok(!allowedReadModules(X, process.env).has('runly.purchases')); ok('instance disables the Purchases read module: the new reads leave the effective set');
  v = (await call(inst, 'GET', '/ai/admin/capabilities')).json.data; await call(inst, 'PUT', '/ai/admin/capabilities', { enabled: [ADD, REC], disabled: [], revision: v.revision });
  await refreshPolicy(); assert.ok(allowedReadModules(X, process.env).has('runly.purchases')); ok('and re-enabling brings them back');
} catch (error) { out.fatal = String(error?.stack ?? error).slice(0, 1200); console.error('FATAL', error); }
finally {
  writeFileSync('docs/mirai-enterprise/purchases-lab-admin-report.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ checks: out.checks.length, fatal: Boolean(out.fatal) })); await db.$disconnect(); process.exit(out.fatal ? 1 : 0);
}
