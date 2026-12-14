// MirAI Purchases lab: real PostgreSQL, real services, synthetic data. No AI provider, no network.
// Reads through the universal runner (order detail, pending delivery, quantity issues, price history, spend per currency,
// approvals, document search), persistent selections bound to owner + company + conversation, and writes through the proposal
// flow (line add/update on drafts, partial and complete receipts) with: no effect before confirm, effect after, duplicate refused.
// Usage: RUNLY_MI02A1_LAB_URL=postgresql://...runly_mi02a1_lab_e node scripts/mirai-purchases/lab.mjs  (scripts/mirai-mi02a1/lab-up.sh)
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync } from 'node:fs';
import { connect, seed } from '../mirai-mi02a1/pg-seed.mjs';
import { STAGED_ACTIONS, liftHoldForLab } from '../../apps/api/src/routes/chat/mirai-enterprise-catalog.js';
liftHoldForLab(); // lab only: the writes are held in production until real-model certification

process.env.MIRAI_UNIVERSAL_WRITES = 'true';
process.env.MIRAI_CONTEXT_PROFILE = 'standard';
const { createMiraiActionsStack } = await import('../../apps/api/src/routes/chat/mirai-actions-wiring.js');
const { createMiraiCapabilityRunner, DEFAULT_READ_MODULES } = await import('../../apps/api/src/routes/chat/mirai-capability-runner.js');
const { createCapabilityRegistry } = await import('../../apps/api/src/mcp/registry.js');
const { createPurchasesService, PURCHASE_PRESETS } = await import('../../apps/api/src/services/purchases-service.js');

const { db } = connect();
const out = { generatedAt: new Date().toISOString(), journeys: [], controls: [] };
const q = (sql, ...p) => db.$queryRawUnsafe(sql, ...p);
const n = async (sql, ...p) => Number((await q(sql, ...p))[0].n);
const ok = (name) => { out.controls.push(name); console.error('ok  ', name); };
const PERMS = ['purchases.access', 'purchases.read', 'purchases.order.read', 'purchases.order.create', 'purchases.order.update', 'purchases.invoice.read', 'purchases.receipt.read', 'purchases.receipt.create',
  'purchases.approval.decide', 'purchases.supplier.read', 'purchases.case.read', 'purchases.relation.read', 'files.assets.read'];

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

try {
  const s = await seed(db);
  const X = s.X.id, Y = s.Y.id, alice = s.alice, carol = s.carol;
  for (const k of PERMS) { const p = await db.permission.findUnique({ where: { key: k } }); if (p) await db.rolePermission.upsert({ where: { roleId_permissionId: { roleId: s.roles.rAlice.id, permissionId: p.id } }, update: {}, create: { roleId: s.roles.rAlice.id, permissionId: p.id } }); else console.error('permission missing:', k); }
  // ---- fixtures: workflow with everything on, three suppliers, orders in several states, two currencies ----------------------
  const svcP = createPurchasesService({ prisma: db });
  const wf = await svcP.ensureWorkflow(X, alice.id);
  await db.purchaseWorkflow.update({ where: { id: wf.id }, data: { capabilities: { ...PURCHASE_PRESETS.COMPLETE.capabilities, receipts: true, invoices: true, approvals: true, purchaseOrders: true }, isDefault: true, enabled: true } });
  const sup = Object.fromEntries(await Promise.all(['Ana Proveedora', 'Carla Servicios'].map(async (name) => [name, (await db.contact.findMany({ where: { companyId: X, name } }))[0]])));
  let seq = 0;
  const mkCase = (company) => db.purchaseCase.create({ data: { companyId: company, title: 'Lab', number: `EXP-LAB-${++seq}`, sequence: 9000 + seq } });
  async function order(company, { number, status, supplier, currency = 'MXN', issue = '2026-11-10', lines }) {
    const c = await mkCase(company);
    const total = lines.reduce((t, l) => t + l.q * l.p, 0);
    const o = await db.purchaseOrder.create({ data: { companyId: company, caseId: c.id, supplierId: supplier?.id ?? null, number, sequence: 8000 + (++seq), status, currency, issueDate: new Date(`${issue}T00:00:00Z`), subtotal: total, tax: 0, total } });
    for (const [i, l] of lines.entries()) await db.purchaseLine.create({ data: { companyId: company, ownerType: 'PURCHASE_ORDER', ownerId: o.id, description: l.d, quantity: l.q, unitAmount: l.p, total: l.q * l.p, unit: 'u' in l ? l.u : 'pza', sortOrder: i, receivedQuantity: l.r ?? 0, itemKind: 'GOODS' } });
    return o;
  }
  const draft = await order(X, { number: 'OC-LAB-D', status: 'DRAFT', supplier: sup['Ana Proveedora'], lines: [{ d: 'Cable UTP cat6', q: 10, p: 25 }, { d: 'Conector RJ45', q: 100, p: 2 }] });
  const issued = await order(X, { number: 'OC-LAB-I', status: 'ISSUED', supplier: sup['Ana Proveedora'], lines: [{ d: 'Switch 24p', q: 4, p: 5000 }, { d: 'Rack 12U', q: 2, p: 3000 }, { d: 'Patch panel', q: 1, p: 900 }] });
  const partial = await order(X, { number: 'OC-LAB-P', status: 'PARTIALLY_RECEIVED', supplier: sup['Carla Servicios'], currency: 'USD', lines: [{ d: 'Switch 24p', q: 5, p: 280, r: 2 }, { d: 'Licencia', q: 3, p: 100, r: 3 }] });
  const received = await order(X, { number: 'OC-LAB-R', status: 'RECEIVED', supplier: sup['Ana Proveedora'], issue: '2026-10-05', lines: [{ d: 'Switch 24p', q: 2, p: 4800, r: 2 }] });
  const mixed = await order(X, { number: 'OC-LAB-U', status: 'ISSUED', supplier: sup['Ana Proveedora'], lines: [{ d: 'Cable bobina', q: 100, p: 10, u: 'm', r: 40 }, { d: 'Cajas', q: 10, p: 20, u: 'caja' }, { d: 'Etiquetas', q: 5, p: 1, u: null }, { d: 'Switch 24p', q: 3, p: 4900, u: 'PZA ', r: 1 }] });
  const foreign = await order(Y, { number: 'OC-LAB-Y', status: 'ISSUED', lines: [{ d: 'Switch 24p', q: 9, p: 1, }] });
  // received quantity that disagrees with receipts: planted inconsistency (line says 2 received, no receipt rows exist)
  const issuedLines = await db.purchaseLine.findMany({ where: { ownerId: issued.id }, orderBy: { sortOrder: 'asc' } });
  await db.purchaseLine.update({ where: { id: issuedLines[2].id }, data: { receivedQuantity: 2 } }); // over-received (1 ordered) AND without receipts
  for (const [num, cur, total, paid, st] of [['FAC-1', 'MXN', 1000, 400, 'PARTIALLY_PAID'], ['FAC-2', 'MXN', 500, 500, 'PAID'], ['FAC-3', 'USD', 200, 0, 'PENDING']]) {
    const c = await mkCase(X);
    await db.purchaseInvoice.create({ data: { companyId: X, caseId: c.id, supplierId: sup['Ana Proveedora'].id, number: num, sequence: 7000 + (++seq), status: st, currency: cur, subtotal: total, tax: 0, total, paidAmount: paid, issueDate: new Date('2026-11-15T00:00:00Z') } });
  }
  const inv1 = (await db.purchaseInvoice.findMany({ where: { companyId: X, number: 'FAC-1' } }))[0];
  await db.entityRelation.create({ data: { companyId: X, sourceModule: 'runly.purchases', sourceType: 'purchase_order', sourceId: received.id, targetModule: 'runly.purchases', targetType: 'purchase_invoice', targetId: inv1.id, relationType: 'BILLED_FROM', origin: 'MANUAL' } });

  const runner = createMiraiCapabilityRunner({ prisma: db, registry: createCapabilityRegistry({ prisma: db }), env: { MIRAI_UNIVERSAL_READS: 'true' }, modules: DEFAULT_READ_MODULES });
  const conv = async (company, user) => (await q(`INSERT INTO chat_conversations(type,surface,company_id,created_by_user_id) VALUES('mirai','home',$1::uuid,$2::uuid) RETURNING id`, company, user))[0].id;
  const conv1 = await conv(X, alice.id), conv2 = await conv(X, alice.id), convC = await conv(Y, carol.id);
  const rc = (user, company, conversationId) => ({ actorAuthUserId: user.authUserId, actorProfileId: user.id, companyId: company, conversationId, capabilityCache: new Map() });
  const R = rc(alice, X, conv1);
  const run = (capabilityId, input, ctx = R) => runner.run('run_capability', { capabilityId, input }, ctx);

  // ---- reads ------------------------------------------------------------------------------------------------------------------
  const detail = await run('runly.purchases:purchases_order_detail', { orderNumber: 'OC-LAB-P' });
  assert.ok(!detail.error, detail.error);
  assert.equal(detail.partidas.length, 2); assert.equal(detail.partidas[0].pendiente, '3'); assert.equal(detail.partidas[1].pendiente, '0'); assert.equal(detail.orden.moneda, 'USD');
  assert.equal(detail.resumenRecepcion.pendientes, 1); ok('read: order detail with ordered/received/pending per line');
  const withInvoice = await run('runly.purchases:purchases_order_detail', { orderId: received.id });
  assert.equal(withInvoice.facturas.length, 1); assert.equal(withInvoice.facturas[0].facturado, '1000.00'); assert.equal(withInvoice.facturas[0].pagado, '400.00'); ok('read: invoices related through an explicit relation, billed vs paid kept apart');
  assert.ok((await run('runly.purchases:purchases_order_detail', { orderId: foreign.id })).error); ok('isolation: another company order detail is not found');

  const pending = await run('runly.purchases:purchases_pending_delivery', {});
  assert.ok(!pending.error, pending.error); assert.equal(pending.total, 3);
  const byNumber = Object.fromEntries(pending.ordenes.map((o) => [o.numero, o]));
  assert.ok(!byNumber['OC-LAB-R'] && !byNumber['OC-LAB-D']);
  const unit = (o, u) => o.porUnidad.find((x) => x.unidad === u);
  assert.equal(unit(byNumber['OC-LAB-P'], 'pza').pendiente, '3'); assert.equal(byNumber['OC-LAB-P'].moneda, 'USD'); assert.equal(byNumber['OC-LAB-I'].partidasPendientes, 2);
  assert.deepEqual(byNumber['OC-LAB-U'].porUnidad.map((x) => [x.unidad, x.pendiente]).sort(), [['(sin unidad)', '5'], ['caja', '10'], ['m', '60'], ['pza', '2']], 'units are never added together and PZA/pza fold to one unit');
  const totals = Object.fromEntries(pending.totalesPorUnidad.map((t) => [t.unidad, t]));
  assert.deepEqual(['pza', 'm', 'caja', '(sin unidad)'].map((u) => [totals[u].pendiente, totals[u].partidasPendientes, totals[u].ordenes]), [['11', 4, 3], ['60', 1, 1], ['10', 1, 1], ['5', 1, 1]]);
  assert.equal(pending.totalesPorUnidad.length, 4); assert.equal(byNumber['OC-LAB-U'].partidas.length, 4); assert.equal(byNumber['OC-LAB-U'].partidas.find((l) => l.partida === 'Cable bobina').pendiente, '60');
  ok('read: pending delivery grouped by real unit (pza/m/caja/unknown), exact per-line detail, no invented conversions');
  const onlyCarla = await run('runly.purchases:purchases_pending_delivery', { supplierName: 'Carla' });
  assert.deepEqual(onlyCarla.ordenes.map((o) => o.numero), ['OC-LAB-P']); ok('read: pending delivery filtered by supplier');
  const page1 = await run('runly.purchases:purchases_pending_delivery', { limit: 1 });
  assert.equal(page1.ordenes.length, 1); assert.equal(page1.siguiente, 1); assert.equal(page1.totalesPorUnidad.length, 4, 'unit totals cover the whole filter, not the page'); ok('read: pagination reports the next offset');

  const issues = await run('runly.purchases:purchases_quantity_issues', {});
  assert.ok(!issues.error, issues.error);
  const kinds = new Set(issues.incidencias.map((i) => i.tipo));
  assert.ok(kinds.has('RECIBIDO_MAYOR_QUE_PEDIDO')); assert.ok(kinds.has('RECIBIDO_DISTINTO_DE_RECEPCIONES')); ok('read: quantity inconsistencies (over-received, received without receipts)');

  const price = await run('runly.purchases:purchases_price_history', { search: 'switch' });
  assert.ok(!price.error, price.error);
  const cur = Object.fromEntries(price.porMoneda.map((p) => [p.moneda, p]));
  assert.equal(cur.MXN.minimo, '4800.00'); assert.equal(cur.MXN.maximo, '5000.00'); assert.equal(cur.USD.ultimo, '280.00'); assert.equal(price.porMoneda.length, 2);
  assert.ok(!JSON.stringify(price).includes('OC-LAB-Y')); ok('read: price history per currency (never mixed), excludes drafts and other companies');

  const spend = await run('runly.purchases:purchases_spend_summary', { kind: 'invoices', from: '2026-11-01', to: '2026-11-30', groupBy: 'status' });
  assert.ok(!spend.error, spend.error);
  const tot = Object.fromEntries(spend.actual.totalesPorMoneda.map((t) => [t.moneda, t]));
  assert.equal(tot.MXN.total, '1500.00'); assert.equal(tot.MXN.pagado, '900.00'); assert.equal(tot.USD.total, '200.00'); assert.equal(spend.actual.totalesPorMoneda.length, 2); ok('read: spend summary keeps MXN and USD apart, invoiced vs paid');
  const spendOrders = await run('runly.purchases:purchases_spend_summary', { kind: 'orders', groupBy: 'supplier', from: '2026-11-01', to: '2026-11-30' });
  assert.ok(spendOrders.significado.includes('ORDENADO')); assert.ok(spendOrders.actual.grupos.every((g) => g.pagado === undefined)); ok('read: ordered amount is labelled as ordered, never as paid');
  const docs = await run('runly.purchases:purchases_search_documents', { kind: 'orders', search: 'OC-LAB' });
  assert.ok(!docs.error, docs.error); assert.equal(docs.total, 5); ok('read: document search (previously excluded) works without workflow setup');
  const apps = await run('runly.purchases:purchases_list_approvals', {});
  assert.ok(!apps.error, apps.error); assert.equal(apps.total, 0); ok('read: approvals inbox (previously excluded), read only');

  // transversal reads that became runnable with the shared scope: history, files (names only), schema
  const hist = await run('runly.purchases:purchases_history', { entity: 'orders', id: draft.id });
  assert.ok(!hist.error, JSON.stringify(hist).slice(0, 300)); ok('read: record history (order)');
  const filesOut = await run('runly.purchases:purchases_files', { entity: 'orders', id: draft.id });
  assert.ok(!filesOut.error, JSON.stringify(filesOut).slice(0, 300)); assert.ok(!/token=|signature=|https?:\/\//i.test(JSON.stringify(filesOut))); ok('read: attached files listed without signed URLs');
  const schemaOut = await run('runly.purchases:purchases_schema', {});
  assert.ok(!schemaOut.error, JSON.stringify(schemaOut).slice(0, 300)); ok('read: schema (discovery of entities and fields)');
  // context cost of one representative question: discovery + execution (the base prompt only ever carries the two fixed runner tools)
  const found = await runner.run('find_capabilities', { query: 'ordenes pendientes de recibir' }, R);
  assert.ok(found.candidatas.some((c) => c.id === 'runly.purchases:purchases_pending_delivery'), JSON.stringify(found.candidatas.map((c) => c.id)));
  out.measurements = { fixedToolDefinitionChars: JSON.stringify(runner.defs()).length, findResultChars: JSON.stringify(found).length, pendingResultChars: JSON.stringify(pending).length, detailResultChars: JSON.stringify(detail).length };
  ok('context: discovery finds the pending-delivery capability and the added context is measured');

  // ---- order card: summary + only the files really joined to the order and visible to the reader -------------------------------
  const { createChatExtraEntityTypes } = await import('../../apps/api/src/routes/chat/chat-entity-extra-types.js');
  const { createEntityAttachments } = await import('../../apps/api/src/routes/chat/entity-attachments.js');
  const card = await createChatExtraEntityTypes({ prisma: db }).resolve('purchase_order', X, partial.id, alice.id);
  const det = Object.fromEntries(card.details.map((d) => [d.label, d.value]));
  assert.equal(det['Proveedor'], 'Carla Servicios'); assert.equal(det['Moneda'], 'USD'); assert.equal(det['Partidas'], '2'); assert.match(det['Recepción'], /1 de 2/); assert.equal(det['Pendiente de recibir'], '3 pza');
  assert.match(card.url, /\/purchases\/orders\//); ok('card: order shows supplier, currency, lines and reception summary with a real link');
  const mkFile = (name, extra = {}) => db.fileAsset.create({ data: { bucket: 'lab', objectKey: `purchases-lab/${name}`, originalName: name, mimeType: 'application/pdf', sizeBytes: 10, moduleKey: 'runly.files', entityType: 'AtlasFile', entityId: X, uploadedById: alice.id, ...extra } }).catch((e) => { console.error('fileAsset fixture:', e.message.slice(0, 200)); return null; });
  const fOpen = await mkFile('oc-lab-p.pdf'), fMentions = await mkFile('inventario-sin-relacion.pdf');
  if (fOpen && fMentions) {
    await db.purchaseFile.create({ data: { companyId: X, ownerType: 'PURCHASE_ORDER', ownerId: partial.id, fileAssetId: fOpen.id, label: 'OC' } });
    const att = createEntityAttachments({ prisma: db });
    const files = await att.list({ companyId: X, profileId: alice.id, admin: true, permissions: new Set(), entityType: 'purchase_order', recordId: partial.id });
    assert.deepEqual(files.map((f) => f.originalName), ['oc-lab-p.pdf']); ok('card: files shown are the ones joined to the order (a file that only mentions it is not shown)');
    const none = await att.list({ companyId: Y, profileId: carol.id, admin: true, permissions: new Set(), entityType: 'purchase_order', recordId: partial.id });
    assert.equal(none.length, 0); ok('card: another company never sees the order files');
  } else out.controls.push('card: file fixture unavailable (skipped)');

  // ---- shared execution context: persistent selections -----------------------------------------------------------------------
  const sel = await run('runly.purchases:purchases_select', { entity: 'orders', query: { where: { field: 'status', op: 'eq', value: 'ISSUED' } } });
  assert.ok(!sel.error, JSON.stringify(sel)); const sid = sel.selectionId ?? sel.data?.selectionId; assert.ok(sid, JSON.stringify(sel));
  assert.equal(sel.capturedCount ?? sel.data?.capturedCount, 2); ok('selection: purchases_select works from MirAI without an MCP session');
  const read1 = await run('runly.purchases:purchases_selection_read', { entity: 'orders', selectionId: sid });
  assert.ok(!read1.error, JSON.stringify(read1)); assert.equal((read1.items ?? read1.data?.items).length, 2); ok('selection: read back in the same conversation');
  const sameUserOtherConv = await run('runly.purchases:purchases_selection_read', { entity: 'orders', selectionId: sid }, rc(alice, X, conv2));
  assert.ok(sameUserOtherConv.error); ok('selection: another conversation of the same user cannot reuse it');
  const otherUser = await run('runly.purchases:purchases_selection_read', { entity: 'orders', selectionId: sid }, rc(carol, Y, convC));
  assert.ok(otherUser.error); ok('selection: another user/company cannot reuse it');
  const noConv = await run('runly.purchases:purchases_select', { entity: 'orders', ids: [issued.id] }, { ...R, conversationId: null });
  assert.ok(noConv.error); ok('selection: no conversation, no selection (fails closed)');
  const derived = await run('runly.purchases:purchases_selection_derive', { entity: 'orders', selectionIds: [sid], excludeIds: [issued.id, mixed.id] });
  assert.ok(derived.error, 'an empty derived selection must be refused'); ok('selection: derive refuses an empty result');
  const foreignSel = await run('runly.purchases:purchases_select', { entity: 'orders', ids: [foreign.id] });
  assert.ok(foreignSel.error); ok('selection: ids from another company are not selectable');
  // revocation: dropping the permission invalidates selections already captured
  const readPerm = await db.permission.findUnique({ where: { key: 'purchases.order.read' } });
  await db.rolePermission.delete({ where: { roleId_permissionId: { roleId: s.roles.rAlice.id, permissionId: readPerm.id } } });
  const revoked = await run('runly.purchases:purchases_selection_read', { entity: 'orders', selectionId: sid }, rc(alice, X, conv1));
  assert.ok(revoked.error); ok('selection: revoked permission invalidates the persistent selection');
  await db.rolePermission.create({ data: { roleId: s.roles.rAlice.id, permissionId: readPerm.id } });
  const rel = await run('runly.purchases:purchases_selection_release', { entity: 'orders', selectionId: sid }, rc(alice, X, conv1));
  assert.ok(!rel.error, JSON.stringify(rel)); ok('selection: released explicitly');

  // ---- writes through the proposal flow --------------------------------------------------------------------------------------
  const stack = createMiraiActionsStack({ getResultSets: async () => null, prisma: db, resolveUserContext: userContext });
  const svc = stack.proposalService;
  process.env.MIRAI_WRITE_ACTIONS = [...STAGED_ACTIONS, 'purchases.receipt.create'].join(',');
  const A = { companyId: X, actorProfileId: alice.id, actorAuthUserId: alice.authUserId, conversationId: conv1, surface: 'home' };
  async function journey(key, args, { read, expectDone, expectPending }) {
    const t0 = Date.now(), row = { key, ok: false };
    try {
      const before = await read();
      const p = await svc.propose(A, { actionKey: key, args });
      assert.ok(p.proposalId, `propose: ${p.error}`);
      assert.deepEqual(await read(), before, 'a proposal must not change the record');
      expectPending?.(p);
      const done = await svc.confirm(p.proposalId, A);
      assert.equal(done.status, 'executed', `confirm: ${done.error}`);
      expectDone(before, await read());
      await assert.rejects(() => svc.confirm(p.proposalId, A), /ya no esta pendiente/);
      assert.deepEqual(await read(), await read()); row.ok = true; row.proposalId = p.proposalId; row.ms = Date.now() - t0;
    } catch (error) { row.error = String(error.message).slice(0, 400); }
    out.journeys.push(row); console.error(row.ok ? 'ok  ' : 'FAIL', key, row.error ?? '');
  }
  const lines = (id) => q(`SELECT description, quantity::float8 AS quantity, unit_amount::float8 AS unit_amount, received_quantity::float8 AS rec FROM purchase_line WHERE owner_id=$1::uuid ORDER BY sort_order`, id);
  await journey('purchases.order.line.add', { orderId: draft.id, lines: [{ description: 'Canaleta 2m', quantity: 6, unit: 'pza', unitAmount: 40 }] }, {
    read: () => lines(draft.id), expectDone: (b, a) => { assert.equal(a.length, b.length + 1); assert.equal(a.at(-1).description, 'Canaleta 2m'); assert.deepEqual(a.slice(0, b.length), b); } });
  assert.equal(Number((await q('SELECT total FROM purchase_order WHERE id=$1::uuid', draft.id))[0].total), 250 + 200 + 240); ok('write: line add keeps existing lines and recomputes the order total');
  await journey('purchases.order.line.update', { orderId: draft.id, lineNumber: 1, quantity: 12 }, {
    read: () => lines(draft.id), expectDone: (b, a) => { assert.equal(a[0].quantity, 12); assert.equal(a[1].quantity, b[1].quantity); assert.equal(a.length, b.length); } });
  const refusedIssued = await svc.propose(A, { actionKey: 'purchases.order.line.add', args: { orderId: issued.id, lines: [{ description: 'x', quantity: 1, unitAmount: 1 }] } });
  assert.match(refusedIssued.error ?? '', /borrador|emitida/i); ok('write: lines of an issued order cannot be changed');
  assert.match((await svc.propose(A, { actionKey: 'purchases.order.line.add', args: { orderId: foreign.id, lines: [{ description: 'x', quantity: 1, unitAmount: 1 }] } })).error ?? '', /No encontre/); ok('isolation: another company order is not found by the write');
  assert.match((await svc.propose(A, { actionKey: 'purchases.order.line.update', args: { orderId: draft.id, lineNumber: 99, quantity: 1 } })).error ?? '', /no existe/); ok('write: nonexistent line number is refused, never guessed');
  // stale: the order changes between propose and confirm
  const stale = await svc.propose(A, { actionKey: 'purchases.order.line.update', args: { orderId: draft.id, lineNumber: 2, quantity: 5 } });
  await db.purchaseOrder.update({ where: { id: draft.id }, data: { notes: 'cambio concurrente' } });
  const staleDone = await svc.confirm(stale.proposalId, A).catch((e) => ({ status: 'failed', error: e.message }));
  assert.notEqual(staleDone.status, 'executed'); assert.equal((await lines(draft.id))[1].quantity, 100); ok('write: concurrent change between propose and confirm is refused');

  // partial receipt
  const recs = () => n('SELECT count(*) n FROM purchase_receipt WHERE order_id=$1::uuid', issued.id);
  await journey('purchases.receipt.create', { orderId: issued.id, lines: [{ lineNumber: 1, quantity: 1 }] }, {
    read: async () => ({ r: await recs(), l: await lines(issued.id), s: (await q('SELECT status FROM purchase_order WHERE id=$1::uuid', issued.id))[0].status }),
    expectDone: (b, a) => { assert.equal(a.r, b.r + 1); assert.equal(a.l[0].rec, b.l[0].rec + 1); assert.equal(a.s, 'PARTIALLY_RECEIVED'); assert.equal(a.l[1].rec, b.l[1].rec); } });
  const over = await svc.propose(A, { actionKey: 'purchases.receipt.create', args: { orderId: issued.id, lines: [{ lineNumber: 1, quantity: 99 }] } });
  assert.match(over.error ?? '', /excede/); ok('write: receiving more than pending is refused at propose time');
  const dupProp = await svc.propose(A, { actionKey: 'purchases.receipt.create', args: { orderId: issued.id, lines: [{ lineNumber: 2, quantity: 2 }] } });
  const before = await recs();
  await svc.confirm(dupProp.proposalId, A); await svc.confirm(dupProp.proposalId, A).catch(() => null);
  assert.equal(await recs(), before + 1); ok('write: confirming the same receipt proposal twice records it once');
  const foreignReceipt = await svc.propose(A, { actionKey: 'purchases.receipt.create', args: { orderId: foreign.id } });
  assert.match(foreignReceipt.error ?? '', /No encontre/); ok('isolation: another company order cannot be received');
  const full = await svc.propose(A, { actionKey: 'purchases.receipt.create', args: { orderId: partial.id } });
  assert.ok(full.proposalId, `a full receipt of the remaining quantities must be proposable: ${full.error}`);
  assert.equal(await n('SELECT count(*) n FROM purchase_receipt WHERE order_id=$1::uuid', partial.id), 0); ok('write: full receipt proposal of the remaining quantities changes nothing until confirmed');
} catch (error) { out.fatal = String(error?.stack ?? error).slice(0, 1200); console.error('FATAL', error); }
finally {
  mkdirSync('docs/mirai-enterprise', { recursive: true });
  writeFileSync('docs/mirai-enterprise/purchases-lab-report.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ controls: out.controls.length, journeys: out.journeys.length, failed: out.journeys.filter((j) => !j.ok).length, fatal: Boolean(out.fatal) }));
  await db.$disconnect();
  process.exit(out.fatal || out.journeys.some((j) => !j.ok) ? 1 : 0);
}
