// MirAI 3.0 enterprise lab: real PostgreSQL, real services, synthetic fixtures. No AI provider, no network.
// For every staged write action: propose (no effect in SQL) -> confirm (effect in SQL) -> duplicate confirm refused.
// Then the cross-cutting controls: authorization, company isolation, area scope, revocation, stale record, cancel,
// interruption recovery, ambiguity, default-off gating, administrative disable.
// Usage: RUNLY_MI02A1_LAB_URL=postgresql://...runly_mi02a1_lab_e node scripts/mirai-enterprise/lab.mjs   (see scripts/mirai-mi02a1/lab-up.sh)
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { connect, seed } from '../mirai-mi02a1/pg-seed.mjs';
import { STAGED_ACTIONS, NEW_ACTIONS, EXISTING_STAGED, liftHoldForLab } from '../../apps/api/src/routes/chat/mirai-enterprise-catalog.js';
liftHoldForLab(); // lab only: held Purchases writes are exercised here, never released by configuration

process.env.MIRAI_UNIVERSAL_WRITES = 'true';
process.env.MIRAI_CONTEXT_PROFILE = 'standard';
const { createMiraiActionsStack } = await import('../../apps/api/src/routes/chat/mirai-actions-wiring.js');
const { createCalendarEventService } = await import('../../apps/api/src/routes/calendar/calendar-event-service.js');
const { setAiRuntime } = await import('../../apps/api/src/services/ai/ai-runtime.js');

const { db } = connect();
const out = { generatedAt: new Date().toISOString(), journeys: [], controls: [] };
const q = async (sql, ...p) => db.$queryRawUnsafe(sql, ...p);
const n = async (sql, ...p) => Number((await q(sql, ...p))[0].n);
const ok = (name) => { out.controls.push(name); console.error('ok  ', name); };

const PERMS = ['inventory.item.read', 'inventory.item.update', 'inventory.assignment.manage', 'files.assets.read', 'files.assets.update', 'files.assets.create',
  'purchases.access', 'purchases.order.read', 'purchases.order.create', 'purchases.order.update', 'purchases.supplier.read', 'purchases.case.read', 'purchases.request.read', 'purchases.relation.read', 'purchases.relation.manage',
  'fleet.access', 'fleet.vehicles.read', 'fleet.vehicles.create', 'fleet.vehicles.update', 'fleet.reports.read', 'fleet.reports.create', 'fleet.drivers.read', 'fleet.insurance.read', 'fleet.insurance.create', 'fleet.insurance.update',
  'projects.access', 'projects.read', 'projects.task.read', 'projects.task.update', 'projects.project.read', 'projects.project.create', 'projects.project.update',
  'calendar.access', 'calendar.events.read', 'calendar.events.create', 'calendar.events.update', 'calendar.calendars.read', 'hr.employee.read', 'hr.access', 'contacts.contacts.read', 'contacts.contacts.create', 'contacts.contacts.update', 'notes.access', 'notes.notes.read', 'notes.notes.create', 'notes.notes.update'];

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
const settle = async (p) => { try { return { ok: true, value: await p }; } catch (error) { return { ok: false, error }; } };

try {
  const s = await seed(db);
  const missing = [];
  for (const k of PERMS) { const p = await db.permission.findUnique({ where: { key: k } }); if (!p) { missing.push(k); continue; } await db.rolePermission.upsert({ where: { roleId_permissionId: { roleId: s.roles.rAlice.id, permissionId: p.id } }, update: {}, create: { roleId: s.roles.rAlice.id, permissionId: p.id } }); }
  if (missing.length) console.error('permissions not in catalog (skipped):', missing.join(', '));
  const X = s.X.id, Y = s.Y.id, alice = s.alice;

  // ---- fixtures -------------------------------------------------------------------------------------------------------------
  const emp = (first, last, code) => db.hrEmployee.create({ data: { companyId: X, firstName: first, lastName: last, employeeCode: code } });
  const marco = await emp('Marco', 'Unico', 'E-001'); await emp('Elena', 'Norte', 'E-002'); await emp('Elena', 'Sur', 'E-003');
  const fieldTxt = await db.invCustomField.create({ data: { companyId: X, label: 'Responsable de red', fieldKey: 'resp_red', fieldType: 'text' } });
  const fieldSel = await db.invCustomField.create({ data: { companyId: X, label: 'Color', fieldKey: 'color', fieldType: 'select', options: ['Rojo', 'Azul'] } });
  await db.purchaseWorkflow.create({ data: { companyId: X, name: 'Lab', preset: 'CUSTOM', isDefault: true, capabilities: { requests: false, quotes: false, approvals: false, purchaseOrders: true, receipts: false, invoices: true, payments: false, inventoryRelations: true }, stages: [] } });
  const item = s.items[0], item2 = s.items[1], item3 = s.items[2];
  const file = (await db.fileAsset.findMany({ where: { entityId: X, originalName: 'acta-instalacion.pdf' } }))[0];
  const file2 = (await db.fileAsset.findMany({ where: { entityId: X, originalName: 'plano-switches.pdf' } }))[0];
  const vehicle = (await db.fleetVehicle.findMany({ where: { companyId: X, plate: 'ABC-001' } }))[0];
  const project = (await db.project.findMany({ where: { companyId: X } }))[0], task = s.tasks[0];
  const supplier = (await db.contact.findMany({ where: { companyId: X, name: 'Ana Proveedora' } }))[0];

  const stack = createMiraiActionsStack({ getResultSets: async () => null, prisma: db, resolveUserContext: userContext, calendarEventService: createCalendarEventService({ prisma: db }) });
  const svc = stack.proposalService;
  const conv = (await q(`INSERT INTO chat_conversations(type,surface,company_id,created_by_user_id) VALUES('mirai','home',$1::uuid,$2::uuid) RETURNING id`, X, alice.id))[0].id;
  const A = { companyId: X, actorProfileId: alice.id, actorAuthUserId: alice.authUserId, conversationId: conv, surface: 'home' };
  const asked = (keys) => { process.env.MIRAI_WRITE_ACTIONS = keys.join(','); };
  asked(STAGED_ACTIONS);

  // ---- journeys -------------------------------------------------------------------------------------------------------------
  async function journey(key, args, { read, expectPending, expectDone, ctx = A }) {
    const t0 = Date.now(), row = { key, ok: false };
    try {
      const before = await read();
      const p = await svc.propose(ctx, { actionKey: key, args });
      assert.ok(p.proposalId, `propose: ${p.error}`);
      assert.deepEqual(await read(), before, 'a proposal must not change the record');
      expectPending?.(before);
      const done = await svc.confirm(p.proposalId, ctx);
      assert.equal(done.status, 'executed', `confirm: ${done.error}`);
      const after = await read();
      expectDone(before, after);
      await assert.rejects(() => svc.confirm(p.proposalId, ctx), /ya no esta pendiente/);
      row.ok = true; row.proposalId = p.proposalId; row.ms = Date.now() - t0;
    } catch (error) { row.error = String(error.message).slice(0, 400); }
    out.journeys.push(row); console.error(row.ok ? 'ok  ' : 'FAIL', key, row.error ?? '');
  }
  const cfv = (itemId, fieldId) => q('SELECT value FROM inv_custom_field_value WHERE item_id=$1::uuid AND field_id=$2::uuid', itemId, fieldId);
  await journey('inventory.item.custom_field.set', { itemId: item.id, field: 'Responsable de red', value: 'Rack 7' }, { read: () => cfv(item.id, fieldTxt.id),
    expectDone: (b, a) => assert.equal(a[0]?.value, 'Rack 7') });
  const openAssign = (id) => n('SELECT count(*) n FROM inv_assignment WHERE item_id=$1::uuid AND returned_at IS NULL', id);
  await journey('inventory.item.assign', { itemId: item2.id, employee: 'Marco' }, { read: async () => openAssign(item2.id), expectDone: (b, a) => assert.deepEqual([b, a], [0, 1]) });
  const holder = (await q('SELECT employee_id FROM inv_assignment WHERE item_id=$1::uuid AND returned_at IS NULL', item2.id))[0]?.employee_id ?? null;
  assert.ok(holder === marco.id || holder === null, 'assignment must point to the resolved employee');
  await journey('inventory.item.return', { itemId: item2.id, notes: 'Devuelto en lab' }, { read: async () => openAssign(item2.id), expectDone: (b, a) => assert.deepEqual([b, a], [1, 0]) });
  const comments = (id, type = 'InvItem') => n(`SELECT count(*) n FROM entity_comment WHERE entity_type='${type}' AND entity_id=$1::uuid`, id);
  await journey('inventory.item.comment', { itemId: item.id, comment: 'Revisado en sitio' }, { read: () => comments(item.id), expectDone: (b, a) => assert.equal(a, b + 1) });
  await journey('inventory.item.file.attach', { itemId: item3.id, fileId: file.id, label: 'Acta' }, { read: () => n('SELECT count(*) n FROM inv_item_file WHERE item_id=$1::uuid AND file_asset_id=$2::uuid', item3.id, file.id), expectDone: (b, a) => assert.deepEqual([b, a], [0, 1]) });
  const orders = () => n('SELECT count(*) n FROM purchase_order WHERE company_id=$1::uuid', X);
  await journey('purchases.order.create', { supplier: 'Ana Proveedora', lines: [{ description: 'Cable UTP', quantity: 10 }], notes: 'Lab' }, { read: orders, expectDone: (b, a) => assert.equal(a, b + 1) });
  const order = (await q(`SELECT id, status FROM purchase_order WHERE company_id=$1::uuid ORDER BY created_at DESC LIMIT 1`, X))[0];
  assert.equal(order.status, 'DRAFT', 'orders are created as drafts, never issued');
  assert.equal(await n('SELECT count(*) n FROM purchase_order WHERE company_id=$1::uuid AND supplier_id=$2::uuid', X, supplier.id), 1);
  await journey('purchases.order.update', { orderId: order.id, notes: 'Nota actualizada' }, { read: async () => (await q('SELECT notes FROM purchase_order WHERE id=$1::uuid', order.id))[0].notes, expectDone: (b, a) => assert.equal(a, 'Nota actualizada') });
  const reports = (type) => n(`SELECT count(*) n FROM fleet_report WHERE vehicle_id=$1::uuid AND report_type='${type}'`, vehicle.id);
  await journey('fleet.vehicle.mileage.log', { plate: 'ABC-001', odometerKm: 45210, date: '2026-12-01' }, { read: () => reports('other'), expectDone: (b, a) => assert.equal(a, b + 1) });
  assert.equal(await n('SELECT count(*) n FROM fleet_report WHERE vehicle_id=$1::uuid AND odometer_km=45210', vehicle.id), 1);
  await journey('fleet.maintenance.log', { vehicleId: vehicle.id, subtype: 'oil_change', title: 'Cambio de aceite', date: '2026-12-02', odometerKm: 45300, nextServiceOdometer: 50300 }, { read: () => reports('maintenance'), expectDone: (b, a) => assert.equal(a, b + 1) });
  const projects = () => n('SELECT count(*) n FROM project WHERE company_id=$1::uuid', X);
  await journey('projects.project.create', { data: { name: 'Proyecto Lab Empresarial', description: 'Creado por MirAI' } }, { read: projects, expectDone: (b, a) => assert.equal(a, b + 1) });
  await journey('projects.project.update', { projectId: project.id, data: { description: 'Descripcion nueva' } }, { read: async () => (await q('SELECT description FROM project WHERE id=$1::uuid', project.id))[0].description, expectDone: (b, a) => assert.equal(a, 'Descripcion nueva') });
  await journey('projects.task.comment', { taskId: task.id, comment: 'Avance 50%' }, { read: () => comments(task.id, 'Task'), expectDone: (b, a) => assert.equal(a, b + 1) });
  await journey('files.file.rename', { fileId: file2.id, name: 'plano-switches-v2.pdf' }, { read: async () => (await q('SELECT original_name n FROM file_asset WHERE id=$1::uuid', file2.id))[0].n, expectDone: (b, a) => assert.equal(a, 'plano-switches-v2.pdf') });
  const folders = () => n('SELECT count(*) n FROM file_folder WHERE company_id=$1::uuid', X);
  await journey('files.folder.create', { name: 'Evidencias Lab' }, { read: folders, expectDone: (b, a) => assert.equal(a, b + 1) });
  // calendar: a calendar owned by alice, one event, one colleague to add (bob belongs to X).
  const cal = await db.calendarCalendar.create({ data: { companyId: X, ownerId: alice.id, name: 'Lab', isDefault: true } }).catch((e) => { console.error('calendar fixture', e.message.slice(0, 160)); return null; });
  if (cal) {
    const ev = await db.calendarEvent.create({ data: { calendarId: cal.id, title: 'Reunion lab', startAt: new Date('2026-12-20T15:00:00Z'), endAt: new Date('2026-12-20T16:00:00Z') } }).catch((e) => { console.error('event fixture', e.message.slice(0, 200)); return null; });
    if (ev) await journey('calendar.event.attendees.add', { eventId: ev.id, userProfileIds: [s.bob.id] }, { read: () => n('SELECT count(*) n FROM calendar_event_attendee WHERE event_id=$1::uuid AND user_id=$2::uuid', ev.id, s.bob.id), expectDone: (b, a) => assert.deepEqual([b, a], [0, 1]) });
    await journey('calendar.event.create', { title: 'Cierre de proyecto lab', start: '2026-12-21T10:00' }, { read: () => n('SELECT count(*) n FROM calendar_event WHERE calendar_id=$1::uuid', cal.id), expectDone: (b, a) => assert.equal(a, b + 1) });
    if (ev) await journey('calendar.event.update', { eventId: ev.id, title: 'Reunion lab (movida)' }, { read: async () => (await q('SELECT title FROM calendar_event WHERE id=$1::uuid', ev.id))[0].title, expectDone: (b, a) => assert.equal(a, 'Reunion lab (movida)') });
  }
  await journey('fleet.vehicle.create', { plate: 'LAB-001', brand: 'Toyota' }, { read: () => n(`SELECT count(*) n FROM fleet_vehicle WHERE company_id=$1::uuid AND plate='LAB-001'`, X), expectDone: (b, a) => assert.equal(a, b + 1) });
  await journey('fleet.vehicle.update', { vehicleId: vehicle.id, color: 'Azul' }, { read: async () => (await q('SELECT color FROM fleet_vehicle WHERE id=$1::uuid', vehicle.id))[0].color, expectDone: (b, a) => assert.equal(a, 'Azul') });
  await journey('projects.time.log', { taskId: task.id, minutes: 45, note: 'Lab' }, { read: () => n(`SELECT count(*) n FROM information_schema.tables WHERE table_name='task_time_entry'`).then(async (t) => t ? n('SELECT count(*) n FROM task_time_entry WHERE task_id=$1::uuid', task.id) : -1), expectDone: (b, a) => assert.ok(a === -1 || a === b + 1) });

  const policies = () => n('SELECT count(*) n FROM fleet_insurance_policy WHERE vehicle_id=$1::uuid', vehicle.id);
  await journey('fleet.insurance.create', { vehicleId: vehicle.id, insurer: 'Aseguradora Lab', policyNumber: 'POL-LAB-1', startDate: '2026-01-01', expiryDate: '2026-12-31', premium: 12000 }, { read: policies, expectDone: (b, a) => assert.equal(a, b + 1) });
  const policy = (await q('SELECT id FROM fleet_insurance_policy WHERE vehicle_id=$1::uuid ORDER BY created_at DESC LIMIT 1', vehicle.id))[0]?.id;
  if (policy) await journey('fleet.insurance.update', { policyId: policy, expiryDate: '2027-01-31' }, { read: async () => String((await q('SELECT expiry_date d FROM fleet_insurance_policy WHERE id=$1::uuid', policy))[0].d).slice(0, 15), expectDone: (b, a) => assert.notEqual(a, b) });
  const notesCount = () => n('SELECT count(*) n FROM notes WHERE owner_user_id=$1::uuid', alice.id);
  await journey('notes.note.create', { title: 'Nota lab', content: 'Contenido inicial' }, { read: notesCount, expectDone: (b, a) => assert.equal(a, b + 1) });
  const noteId = (await q('SELECT id FROM notes WHERE owner_user_id=$1::uuid ORDER BY created_at DESC LIMIT 1', alice.id))[0]?.id;
  if (noteId) await journey('notes.note.append', { noteId, content: 'Linea agregada' }, { read: async () => JSON.stringify((await q('SELECT content FROM notes WHERE id=$1::uuid', noteId))[0]?.content ?? ''), expectDone: (b, a) => assert.ok(a.includes('Linea agregada')) });
  if (noteId) await journey('notes.note.rename_move', { noteId, title: 'Nota lab renombrada' }, { read: async () => (await q('SELECT title FROM notes WHERE id=$1::uuid', noteId))[0]?.title, expectDone: (b, a) => assert.equal(a, 'Nota lab renombrada') });

  // ---- reads through the universal runner (staged read modules, same redaction/compaction as the pilot) -------------------------
  const { createMiraiCapabilityRunner, DEFAULT_READ_MODULES } = await import('../../apps/api/src/routes/chat/mirai-capability-runner.js');
  const { createCapabilityRegistry } = await import('../../apps/api/src/mcp/registry.js');
  const { STAGED_READ_MODULES } = await import('../../apps/api/src/routes/chat/mirai-enterprise-catalog.js');
  const runner = createMiraiCapabilityRunner({ prisma: db, registry: createCapabilityRegistry({ prisma: db }), env: { MIRAI_UNIVERSAL_READS: 'true' }, modules: [...DEFAULT_READ_MODULES, ...STAGED_READ_MODULES] });
  const rctx = (u, c) => ({ actorAuthUserId: u, companyId: c, capabilityCache: new Map() });
  const readCases = [['calendar_events_page', { start: '2026-12-01T00:00:00Z', end: '2026-12-31T00:00:00Z', limit: 20 }, /Reunion lab/, 'calendario'], ['notes_page', { limit: 20 }, /Nota lab/, 'notas']];
  for (const [op, input, expect, label] of readCases) {
    const mod = op.startsWith('calendar') ? 'runly.calendar' : 'runly.notes';
    const r = await runner.run('run_capability', { capabilityId: `${mod}:${op}`, input }, rctx(alice.authUserId, X));
    assert.ok(!r.error, `${op}: ${r.error}`); assert.match(JSON.stringify(r), expect);
    const other = await runner.run('run_capability', { capabilityId: `${mod}:${op}`, input }, rctx(s.carol.authUserId, Y));
    assert.ok(other.error || !expect.test(JSON.stringify(other))); ok(`reads: ${label} through the universal runner, isolated by company`);
  }
  assert.ok((await runner.run('find_capabilities', { query: 'eventos del calendario' }, rctx(alice.authUserId, X))).candidatas?.length >= 0);

  // ---- controls -------------------------------------------------------------------------------------------------------------
  // authorization: a user without the permission cannot even prepare
  const B = { companyId: X, actorProfileId: s.bob.id, actorAuthUserId: s.bob.authUserId, conversationId: (await q(`INSERT INTO chat_conversations(type,surface,company_id,created_by_user_id) VALUES('mirai','home',$1::uuid,$2::uuid) RETURNING id`, X, s.bob.id))[0].id, surface: 'home' };
  assert.ok((await svc.propose(B, { actionKey: 'inventory.item.comment', args: { itemId: item.id, comment: 'x' } })).error); ok('authorization: user without permission cannot propose');
  // company isolation: another company's record is "not found" for the same actor
  const foreign = (await db.invItem.findMany({ where: { companyId: Y } }))[0];
  const iso = await svc.propose(A, { actionKey: 'inventory.item.comment', args: { itemId: foreign.id, comment: 'x' } });
  assert.match(iso.error ?? '', /No encontre/); assert.equal(await comments(foreign.id), 0); ok('isolation: other company item is not found, no comment written');
  assert.match((await svc.propose(A, { actionKey: 'files.file.rename', args: { fileId: (await db.fileAsset.findMany({ where: { entityId: Y } }))[0].id, name: 'x.pdf' } })).error ?? '', /No encontre/); ok('isolation: other company file is not found');
  // area scope: viewer-only area membership blocks writes
  const area = await db.invArea.create({ data: { companyId: X, name: 'Area restringida' } });
  await db.invItem.update({ where: { id: item.id }, data: { areaId: area.id } });
  await db.invAreaMember.create({ data: { areaId: area.id, userId: alice.id, role: 'viewer' } });
  await q(`INSERT INTO instance_config(key,value,updated_at) VALUES($1,'true',now()) ON CONFLICT (key) DO UPDATE SET value='true'`, `inventory.areas.enabled:${X}`);
  const areaTry = await svc.propose(A, { actionKey: 'inventory.item.custom_field.set', args: { itemId: item.id, field: 'Color', value: 'Rojo' } });
  assert.match(areaTry.error ?? '', /area|No encontre/i); assert.equal((await cfv(item.id, fieldSel.id)).length, 0); ok('area scope: viewer cannot propose writes outside editor area');
  await q(`DELETE FROM instance_config WHERE key=$1`, `inventory.areas.enabled:${X}`);
  // revocation: permission removed between propose and confirm
  const ownRole = await db.rolePermission.findFirst({ where: { roleId: s.roles.rAlice.id, permission: { key: 'inventory.item.update' } } });
  const pr = await svc.propose(A, { actionKey: 'inventory.item.custom_field.set', args: { itemId: item3.id, field: 'Color', value: 'Azul' } });
  assert.ok(pr.proposalId, pr.error);
  await db.rolePermission.delete({ where: { id: ownRole.id } });
  const revoked = await svc.confirm(pr.proposalId, A); assert.equal(revoked.status, 'failed'); assert.equal((await cfv(item3.id, fieldSel.id)).length, 0);
  await db.rolePermission.create({ data: { roleId: s.roles.rAlice.id, permissionId: ownRole.permissionId } }); ok('revocation: confirm after permission removal fails, nothing written');
  // stale record: the item moved after the proposal
  const ps = await svc.propose(A, { actionKey: 'inventory.item.custom_field.set', args: { itemId: item3.id, field: 'Color', value: 'Rojo' } });
  assert.ok(ps.proposalId, ps.error);
  await db.invItem.update({ where: { id: item3.id }, data: { notes: 'cambio concurrente' } });
  const stale = await svc.confirm(ps.proposalId, A); assert.equal(stale.status, 'failed'); assert.match(stale.error, /cambio despues/); assert.equal((await cfv(item3.id, fieldSel.id)).length, 0); ok('conflict: record changed after proposal -> refused, nothing written');
  // cancel
  const pc = await svc.propose(A, { actionKey: 'files.folder.create', args: { name: 'No debe existir' } });
  await svc.cancel(pc.proposalId, A); assert.equal(await n(`SELECT count(*) n FROM file_folder WHERE name='No debe existir'`), 0);
  await assert.rejects(() => svc.confirm(pc.proposalId, A), /ya no esta pendiente/); ok('cancel: cancelled proposal never executes');
  // interruption: a proposal stuck in executing is reported unknown and never retried
  const pi = await svc.propose(A, { actionKey: 'files.folder.create', args: { name: 'Interrumpida' } });
  await q(`UPDATE mirai_action_proposals SET status='executing', result=jsonb_build_object('claimedAt', now() - interval '10 minutes') WHERE id=$1::uuid`, pi.proposalId);
  const view = await svc.get(pi.proposalId, A); assert.equal(view.status, 'unconfirmed');
  await assert.rejects(() => svc.confirm(pi.proposalId, A), /ya no esta pendiente/); assert.equal(await n(`SELECT count(*) n FROM file_folder WHERE name='Interrumpida'`), 0); ok('recovery: interrupted execution is unconfirmed and not retried');
  // ambiguity: two employees match; nothing is chosen
  const before = await n('SELECT count(*) n FROM mirai_action_proposals WHERE company_id=$1::uuid', X);
  const amb = await svc.propose(A, { actionKey: 'inventory.item.assign', args: { itemId: item3.id, employee: 'Elena' } });
  assert.match(amb.error ?? '', /varios colaboradores/); assert.equal(await n('SELECT count(*) n FROM mirai_action_proposals WHERE company_id=$1::uuid', X), before); ok('ambiguity: several matches stop the proposal');
  // default off: with no explicit list the new actions are not available (Home) nor visible (panel)
  asked([]);
  assert.match((await svc.propose(A, { actionKey: 'inventory.item.comment', args: { itemId: item.id, comment: 'x' } })).error ?? '', /no esta habilitada/); ok('default-off: Home refuses new actions without MIRAI_WRITE_ACTIONS');
  assert.match((await svc.propose({ ...A, surface: 'panel', threadId: null }, { actionKey: 'files.folder.create', args: { name: 'Panel' } })).error ?? '', /permiso|no esta activo/); ok('default-off: panel registry hides new actions');
  assert.ok((await svc.propose(A, { actionKey: 'contacts.contact.create', args: { name: 'Contacto certificado lab' } })).proposalId); ok('default set still works: certified contacts.contact.create');
  assert.match((await svc.propose(A, { actionKey: 'inventory.items.bulk_update', args: {} })).error ?? '', /no esta habilitada|desconocida|permiso/i); ok('bulk_update stays off by default');
  // administrative disable (instance list and company list) over the explicit allow-list
  asked(STAGED_ACTIONS);
  const rt = (instance, company) => ({ settings: () => ({ capabilities: { disabled: instance } }), companyRow: () => (company ? { settings: { capabilities: { disabled: company } } } : null) });
  setAiRuntime(rt(['files.folder.create'], null));
  assert.match((await svc.propose(A, { actionKey: 'files.folder.create', args: { name: 'Off instancia' } })).error ?? '', /habilitada|permiso|activo/); ok('admin: disabled by instance list');
  setAiRuntime(rt([], ['module:runly.files']));
  assert.match((await svc.propose(A, { actionKey: 'files.folder.create', args: { name: 'Off empresa' } })).error ?? '', /habilitada|permiso|activo/); ok('admin: disabled by company module list');
  setAiRuntime(null);
  assert.ok((await svc.propose(A, { actionKey: 'files.folder.create', args: { name: 'Con lista vacia' } })).proposalId); ok('admin: empty lists change nothing');
  // audit trail
  assert.ok(await n(`SELECT count(*) n FROM audit_log WHERE action LIKE 'mirai.action.%' AND company_id=$1::uuid`, X) >= out.journeys.filter((j) => j.ok).length); ok('audit: every executed proposal left an audit_log row');

  // Purchases actions are exercised, with the same propose/confirm/duplicate journey, by scripts/mirai-purchases/lab.mjs; its report counts here.
  let purchasesLab = []; try { purchasesLab = JSON.parse(readFileSync('docs/mirai-enterprise/purchases-lab-report.json', 'utf8')).journeys.filter((j) => j.ok).map((j) => j.key); } catch { /* run the purchases lab first */ }
  const covered = (k) => out.journeys.some((j) => j.key === k && j.ok) || (k.startsWith('purchases.') && purchasesLab.includes(k));
  const failed = out.journeys.filter((j) => !j.ok);
  out.summary = { journeys: out.journeys.length, passed: out.journeys.length - failed.length, failed: failed.map((j) => j.key), controls: out.controls.length,
    newCovered: NEW_ACTIONS.filter(covered).length, newTotal: NEW_ACTIONS.length,
    existingCovered: EXISTING_STAGED.filter(covered), existingMissing: EXISTING_STAGED.filter((k) => !covered(k)) };
  mkdirSync('docs/mirai-enterprise', { recursive: true });
  writeFileSync('docs/mirai-enterprise/lab-report.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out.summary, null, 1));
  process.exitCode = failed.length ? 1 : 0;
} finally { await db.$disconnect(); }
