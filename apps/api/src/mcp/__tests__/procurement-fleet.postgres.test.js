import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import ExcelJS from 'exceljs';
import { realFixture } from './readiness-fixture.js';
import { makeIntelligenceCorpus } from './intelligence-corpus.js';
import { createPurchasesService, PURCHASE_PRESETS } from '../../services/purchases-service.js';
import { createMcpState, digest } from '../state.js';
import { createNativeDomainIntelligence } from '../../services/intelligence/native-domain.js';

const enabled = Boolean(process.env.RUNLY_M07_M08_LAB_STATE), measurements = [];
const permissions = ['contacts.access', 'contacts.contacts.create', 'contacts.contacts.read', 'purchases.access', 'purchases.supplier.read', 'purchases.supplier.manage', 'purchases.case.read', 'purchases.case.manage', 'purchases.request.read', 'purchases.request.create', 'purchases.request.update', 'purchases.quote.read', 'purchases.quote.manage', 'purchases.order.read', 'purchases.order.create', 'purchases.order.update', 'purchases.invoice.read', 'purchases.invoice.create', 'purchases.invoice.update', 'purchases.receipt.read', 'purchases.receipt.create', 'purchases.relation.read', 'purchases.relation.manage', 'purchases.approval.decide', 'fleet.access', ...['vehicles', 'drivers', 'reports', 'insurance'].flatMap(e => ['read', 'create', 'update'].map(a => `fleet.${e}.${a}`))];
async function fixture(t, name) {
  const f = await realFixture(t, name, { phase: 'M07-M08', owner: process.env.RUNLY_M07_M08_LAB_OWNER || 'codex-mcp2-m07-m08', statePath: process.env.RUNLY_M07_M08_LAB_STATE, extraPermissions: permissions, extraScopes: ['purchases:read', 'purchases:write', 'fleet:read', 'fleet:write', 'contacts:read', 'contacts:write'] });
  // Older migration tests deliberately disable global module records. Restore
  // only these synthetic lab module definitions before independent fixtures.
  for (const key of ['purchases', 'fleet', 'contacts', 'inventory', 'files']) await f.db.runlyModule.upsert({ where: { key: `runly.${key}` }, update: { enabled: true, status: 'INSTALLED', manifest: { acl: { module: `${key}.access` } } }, create: { key: `runly.${key}`, name: key, version: '1', manifest: { acl: { module: `${key}.access` } } } });
  const workflow = await createPurchasesService({ prisma: f.db }).ensureWorkflow(f.company.id, f.profile.id);
  await f.db.purchaseWorkflow.update({ where: { id: workflow.id }, data: { ...PURCHASE_PRESETS.COMPLETE, stages: PURCHASE_PRESETS.INVENTORY.stages, policies: [] } });
  const bucket = await f.storage.storage.createBucket('runly-files', { public: false }); assert.ok(!bucket.error || /exists/i.test(bucket.error.message));
  let sql = 0, calls = 0, bytes = 0; f.db.$on('query', () => sql++);
  const invoke = async (domain, mode, operation, input, { proposalId, error = false } = {}) => {
    calls++;
    let r; try { r = await f.client.callTool({ name: `runly_${domain}_${mode}`, arguments: { companyId: f.company.id, ...(mode === 'commit' ? { proposalId } : { request: { operation, input } }) } }); } catch (e) { if (!error) throw e; return { isError: true, status: e.code }; }
    bytes += Buffer.byteLength(JSON.stringify(r)); if (!error) assert.ok(!r.isError, JSON.stringify(r));
    return error ? r : mode === 'prepare' ? r.structuredContent.data : r.structuredContent.data.result;
  };
  const apply = async (domain, operation, input) => { const p = await invoke(domain, 'prepare', `${domain}.${operation}`, input); await f.approve(p.proposalId); const result = await invoke(domain, 'commit', null, null, { proposalId: p.proposalId }); return { ...result, proposalId: p.proposalId }; };
  const select = (domain, entity, ids) => invoke(domain, 'query', `${domain}_select`, { entity, ids });
  const receipt = (domain, p) => invoke(domain, 'query', `${domain}_receipt_read`, { operationId: p.proposalId });
  const create = async (domain, entity, rows, extra = {}) => { const p = await apply(domain, 'records.create', { entity, rows, ...extra }); return { p, rows: (await receipt(domain, p)).results }; };
  const upload = (name, bytes, mime) => f.files.upload({ ...f.args, file: new File([bytes], name, { type: mime }), fields: {} });
  const measure = () => ({ sql, calls, bytes, rss: process.memoryUsage().rss, time: performance.now() });
  const record = (name, before, extra = {}) => { const a = measure(); measurements.push({ name, sql: a.sql - before.sql, mcpCalls: a.calls - before.calls, responseBytes: a.bytes - before.bytes, elapsedMs: Math.round(a.time - before.time), rssBefore: before.rss, rssAfter: a.rss, ...extra }); };
  return { ...f, invoke, apply, select, receipt, create, upload, measure, record };
}

test('M07 actual PDF to supplier, lines, Inventory reconciliation, approved order, invoice, partial receipt and durable replay', { skip: !enabled, timeout: 240000 }, async t => {
  const f = await fixture(t, 'procurement'), { db, company, invoke } = f;
  const names = (await f.client.listTools()).tools.map(t => t.name); assert.ok(['purchases', 'fleet'].every(d => ['query', 'prepare', 'commit'].every(m => names.includes(`runly_${d}_${m}`)))); assert.equal(new Set(names).size, names.length);
  const supplier = (await f.create('purchases', 'suppliers', [{ type: 'company', name: 'Synthetic supplier', taxId: 'TEST010101AA1' }])).rows[0];
  const resolved = await invoke('purchases', 'query', 'purchases_deep_search', { entity: 'suppliers', where: { field: 'taxId', op: 'eq', value: 'TEST010101AA1' } }); assert.equal(resolved.total, 1); assert.equal(resolved.items[0].id, supplier.id);
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), page = doc.addPage();
  ['number|date|description|quantity|amount|serial|model', 'PO-PDF-001|2026-12-13|Screen A|4|100|DEMO-001|M55', 'PO-PDF-001|2026-12-13|Screen B|2|150|DEMO-002|M75', 'PO-PDF-001|2026-12-13|Screen C|1|200|DEMO-003|M55'].forEach((s, i) => page.drawText(s, { font, size: 10, x: 20, y: 750 - i * 20 }));
  const original = await f.upload('synthetic-purchase-order.pdf', await doc.save(), 'application/pdf');
  const analysis = await f.call('run', 'sources_analyze', { fileIds: [original.id] });
  const fields = ['number', 'date', 'description', 'quantity', 'amount', 'serial', 'model'];
  const extracted = await f.call('run', 'source_extract', { sourceId: analysis.sources[0].sourceId, mode: 'lines', delimiter: '|', skipLines: 1, fields: fields.map((field, column) => ({ field, column })), rules: { trim: true } }); assert.equal(extracted.totalRows, 3);
  await db.invItem.createMany({ data: [{ companyId: company.id, name: 'Exact', serialNumber: 'DEMO-001', model: 'M55' }, { companyId: company.id, name: 'Wrong model', serialNumber: 'DEMO-002', model: 'OTHER' }] });
  const inv = await invoke('inventory', 'query', 'inventory_select', { query: {} });
  const invSource = await invoke('inventory', 'query', 'inventory_source', { selectionId: inv.selectionId, fields: ['serialNumber', 'model'] });
  const match = await invoke('inventory', 'query', 'inventory_reconcile', { expectedSourceId: extracted.sourceId, inventorySourceId: invSource.sourceId, keys: [{ expected: 'serial', observed: 'serialNumber' }], properties: [{ expected: 'model', observed: 'model' }] });
  assert.equal(match.summary.exact, 1); assert.equal(match.summary.discrepancy, 1); assert.equal(match.summary.missing, 1);
  const exact = await invoke('inventory', 'query', 'inventory_select_result', { resultId: match.resultId, statuses: ['exact'] });
  const before = f.measure();
  const proposal = await invoke('purchases', 'prepare', 'purchases.documents.create_from_source', { entity: 'orders', sourceId: extracted.sourceId, headerMapping: { number: 'number', issueDate: 'date' }, lineMapping: { description: 'description', quantity: 'quantity', unitAmount: 'amount' }, defaults: { supplierId: supplier.id }, inventorySelectionId: exact.selectionId, fileIds: [original.id] });
  await f.approve(proposal.proposalId);
  const outcomes = await Promise.all(Array.from({ length: 3 }, () => invoke('purchases', 'commit', null, null, { proposalId: proposal.proposalId })));
  assert.ok(outcomes.every(r => r.applied === 1));
  assert.equal(await db.purchaseOrder.count({ where: { companyId: company.id } }), 1);
  const order = await db.purchaseOrder.findFirst({ where: { companyId: company.id } });
  const lines = await db.purchaseLine.findMany({ where: { companyId: company.id, ownerId: order.id }, orderBy: { sortOrder: 'asc' } }); assert.equal(lines.length, 3); assert.equal(Number(order.total), 900);
  assert.equal(await db.purchaseFile.count({ where: { companyId: company.id, ownerId: order.id } }), 1);
  assert.equal((await invoke('purchases', 'query', 'purchases_files', { entity: 'orders', id: order.id })).total, 1);
  const panel = await f.files.list({ ...f.args, query: { moduleKey: 'runly.purchases', entityType: 'purchase_order', sourceEntityId: order.id }, includeSignedUrls: false }); assert.equal(panel.pagination.total, 1); assert.equal(panel.data[0].id, original.id);
  assert.ok((await invoke('purchases', 'query', 'purchases_relations', { entity: 'orders', id: order.id })).total >= 1);
  f.record('M07-PDF-order-one-approved-effect-concurrent-recovery', before, { originalFormat: 'pdf', lines: 3, approvals: 1 });
  const issued = await f.apply('purchases', 'records.command', { entity: 'orders', selectionId: (await f.select('purchases', 'orders', [order.id])).selectionId, action: 'workflow', workflowAction: 'issue' }); assert.equal(issued.applied, 1);
  const received = await f.create('purchases', 'receipts', [{ orderId: order.id, receivedAt: '2026-12-13', lines: [{ orderLineId: lines[0].id, quantity: 2 }] }]); assert.equal(received.p.applied, 1);
  assert.equal((await db.purchaseOrder.findUnique({ where: { id: order.id } })).status, 'PARTIALLY_RECEIVED');
  const invoice = await f.create('purchases', 'invoices', [{ number: 'INV-001', supplierId: supplier.id, orderIds: [order.id], lines: [{ description: 'Screen A', quantity: 3, unitAmount: 100 }] }]); assert.equal(invoice.p.applied, 1);
  const lineSet = await f.select('purchases', 'orderLines', lines.map(r => r.id));
  const lineSource = await invoke('purchases', 'query', 'purchases_source', { entity: 'orderLines', selectionId: lineSet.selectionId, fields: ['description', 'quantity'] });
  const invoiceLine = await db.purchaseLine.findFirst({ where: { ownerId: invoice.rows[0].id } });
  const invoiceSet = await f.select('purchases', 'invoiceLines', [invoiceLine.id]);
  const invoiceSource = await invoke('purchases', 'query', 'purchases_source', { entity: 'invoiceLines', selectionId: invoiceSet.selectionId, fields: ['description', 'quantity'] });
  const difference = await invoke('purchases', 'query', 'purchases_reconcile', { expectedSourceId: lineSource.sourceId, observedSourceId: invoiceSource.sourceId, keys: [{ expected: 'description', observed: 'description' }], properties: [{ expected: 'quantity', observed: 'quantity' }] }); assert.equal(difference.summary.discrepancy, 1); assert.equal(difference.summary.missing, 2);
  const commented = await f.apply('purchases', 'records.command', { entity: 'orders', selectionId: (await f.select('purchases', 'orders', [order.id])).selectionId, action: 'comment', comment: 'Synthetic receipt reviewed; remaining quantity pending.' }); assert.equal(commented.applied, 1);
  assert.ok((await invoke('purchases', 'query', 'purchases_history', { entity: 'orders', id: order.id })).total > 0);
  assert.equal((await f.receipt('purchases', proposal)).results[0].id, order.id);
  assert.equal(await db.fileAsset.count({ where: { entityId: company.id } }), 1, 'Linking reuses the original bytes');
});

test('M08 certified-photo evidence to registered vehicle and draft repair; XLSX policies and one-effect replay', { skip: !enabled, timeout: 240000 }, async t => {
  const f = await fixture(t, 'fleet'), { db, company, invoke } = f;
  const driver = (await f.create('fleet', 'drivers', [{ first_name: 'Synthetic', last_name: 'Driver', phone: '5550000000', license_number: 'SYNTHETIC-001', license_type: 'A', license_expiry_date: '2027-12-31' }])).rows[0];
  const vehicle = (await f.create('fleet', 'vehicles', [{ plate: '000001-DEMO', brand: 'Synthetic', model_name: 'M55', driver_id: driver.id, notes: 'Preserve original', economic_group_number: '0012' }])).rows[0];
  const originalVehicle = await db.fleetVehicle.findUnique({ where: { id: vehicle.id } });
  const corpus = await makeIntelligenceCorpus({ renderImages: true, multiLabel: true }), photo = corpus.photos[0];
  const archive = JSON.parse(await readFile('docs/integrations/RUNLY_MCP_M05C_RESULTS.json', 'utf8'));
  const old = archive.rows.flatMap(r => r.evidence ?? []).find(e => e.name === photo.name && e.sha256 === createHash('sha256').update(photo.bytes).digest('hex')); assert.ok(old);
  const asset = await f.upload(photo.name, photo.bytes, 'image/png');
  // Reuse a certified publication only for identical bytes. No OCR worker or
  // visual-damage classifier is invoked, and no mechanical finding is asserted.
  await db.$executeRaw`INSERT INTO runly_content.job(company_id,file_id,revision,object_key,state,published_at,completed_units,total_units) VALUES (${company.id}::uuid,${asset.id}::uuid,${asset.contentRevision},${asset.objectKey},'done',now(),1,1)`;
  await db.$executeRaw`INSERT INTO runly_content.page(job_id,unit,source,reference,text,normalized,engine) SELECT id,1,'ocr','Imagen 1',${old.snippet},lower(${old.snippet}),'{"version":"M05C-certified-replay-fixture"}'::jsonb FROM runly_content.job WHERE file_id=${asset.id}::uuid`;
  const evidence = await invoke('fleet', 'query', 'fleet_content_search', { terms: ['000001-DEMO'] });
  const read = await invoke('fleet', 'query', 'fleet_evidence_read', { resultId: evidence.resultId }); assert.equal(read.items[0].status, 'found');
  const found = await invoke('fleet', 'query', 'fleet_deep_search', { entity: 'vehicles', where: { field: 'plate', op: 'eq', value: '000001-DEMO' } }); assert.equal(found.total, 1);
  const before = f.measure();
  const p = await invoke('fleet', 'prepare', 'fleet.records.create', { entity: 'reports', rows: [{ vehicle_id: found.items[0].id, report_type: 'repair', title: 'User-reported body damage; inspection pending', report_date: '2026-12-13', repair_priority: 'normal', repair_damage_type: 'body', repair_start_date: '2026-12-13', notes: 'USER: body damage reported. OCR: literal 000001-DEMO. VISUAL: no mechanical diagnosis. CONFIRMED: registered vehicle identity only.' }], fileIds: [asset.id] });
  await f.approve(p.proposalId);
  await invoke('fleet', 'commit', null, null, { proposalId: p.proposalId }); // Discard the first response deliberately.
  const replay = await invoke('fleet', 'commit', null, null, { proposalId: p.proposalId }); assert.equal(replay.applied, 1);
  const report = (await f.receipt('fleet', p)).results[0]; assert.equal(await db.fleetReport.count({ where: { companyId: company.id } }), 1);
  assert.equal((await db.fleetReport.findUnique({ where: { id: report.id } })).status, 'draft');
  assert.deepEqual(await db.fleetVehicle.findUnique({ where: { id: vehicle.id } }), originalVehicle);
  assert.equal((await invoke('fleet', 'query', 'fleet_files', { entity: 'reports', id: report.id })).total, 1);
  assert.equal((await invoke('fleet', 'query', 'fleet_deep_search', { entity: 'reports', where: { field: 'ocr', op: 'eq', value: '000001-DEMO' } })).total, 1);
  f.record('M08-photo-draft-repair-preserved-vehicle-lost-response-recovery', before, { approvals: 1, newOcrWorkers: 0, physicalVerification: false });
  const policy = await f.create('fleet', 'policies', [{ vehicle_id: vehicle.id, insurer_name: 'Synthetic insurer', policy_number: 'POL-001', start_date: '2026-01-01', expiry_date: '2026-12-31' }]); assert.equal(policy.p.applied, 1);
  const workbook = new ExcelJS.Workbook(), sheet = workbook.addWorksheet('Vehicles'); sheet.addRow(['policy', 'expiry']); sheet.addRow(['POL-001', '2026-12-31T00:00:00.000Z']); sheet.addRow(['POL-MISSING', '2026-12-31T00:00:00.000Z']);
  const xlsx = await f.upload('synthetic-policies.xlsx', await workbook.xlsx.writeBuffer(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const a = await f.call('run', 'sources_analyze', { fileIds: [xlsx.id] });
  const extracted = await f.call('run', 'source_extract', { sourceId: a.sources[0].sourceId, fields: [{ field: 'policy', column: 'policy' }, { field: 'expiry', column: 'expiry' }] });
  const selected = await f.select('fleet', 'policies', [policy.rows[0].id]);
  const source = await invoke('fleet', 'query', 'fleet_source', { entity: 'policies', selectionId: selected.selectionId, fields: ['policyNumber', 'expiryDate'] });
  const reconciled = await invoke('fleet', 'query', 'fleet_reconcile', { expectedSourceId: extracted.sourceId, observedSourceId: source.sourceId, keys: [{ expected: 'policy', observed: 'policyNumber' }], properties: [{ expected: 'expiry', observed: 'expiryDate' }] }); assert.equal(reconciled.summary.exact, 1); assert.equal(reconciled.summary.missing, 1);
  const s = await invoke('fleet', 'query', 'fleet_schema', { entity: 'vehicles' }); assert.ok(s.entities[0].unavailable.includes('vin'));
  const dated = await invoke('fleet', 'query', 'fleet_deep_search', { entity: 'reports', where: { and: [{ field: 'vehiclePlate', op: 'eq', value: '000001-DEMO' }, { field: 'status', op: 'eq', value: 'draft' }] }, time: { field: 'reportDate', relative: 'months', months: [12], year: 2026, timeZone: 'America/Mexico_City' } }); assert.equal(dated.total, 1);
  const grouped = await invoke('fleet', 'query', 'fleet_aggregate', { entity: 'reports', query: {}, groupBy: ['reportType', 'status'] }); assert.equal(grouped.total, 1);
  const policyUpdate = await f.apply('fleet', 'records.update', { entity: 'policies', selectionId: (await f.select('fleet', 'policies', [policy.rows[0].id])).selectionId, changes: { notes: 'Review without modifying dates or currency' } }); assert.equal(policyUpdate.applied, 1);
  const invalidDate = await invoke('fleet', 'prepare', 'fleet.records.update', { entity: 'policies', selectionId: (await f.select('fleet', 'policies', [policy.rows[0].id])).selectionId, changes: { expiry_date: '2025-01-01' } }); await f.approve(invalidDate.proposalId); assert.ok((await invoke('fleet', 'commit', null, null, { proposalId: invalidDate.proposalId, error: true })).isError);
});

test('M07/M08 rollback/savepoints, duplicates, stale children/references, consent, approval and durable receipt authorization', { skip: !enabled, timeout: 240000 }, async t => {
  const f = await fixture(t, 'safety'), { db, company, invoke } = f;
  await db.$executeRawUnsafe("CREATE FUNCTION m07_m08_reject() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.plate='FAIL-DB' THEN RAISE EXCEPTION 'synthetic failure'; END IF; RETURN NEW; END $$");
  await db.$executeRawUnsafe('CREATE TRIGGER m07_m08_reject BEFORE INSERT ON fleet_vehicle FOR EACH ROW EXECUTE FUNCTION m07_m08_reject()');
  try {
    const atomic = await invoke('fleet', 'prepare', 'fleet.records.create', { entity: 'vehicles', rows: [{ plate: 'ROLLBACK' }, { plate: 'FAIL-DB' }] }); await f.approve(atomic.proposalId);
    assert.ok((await invoke('fleet', 'commit', null, null, { proposalId: atomic.proposalId, error: true })).isError); assert.equal(await db.fleetVehicle.count({ where: { companyId: company.id } }), 0);
    const partial = await f.create('fleet', 'vehicles', [{ plate: 'FIRST' }, { plate: 'FAIL-DB' }, { plate: 'THIRD' }], { mode: 'partial' }); assert.equal(partial.p.applied, 2); assert.equal(partial.p.rejected, 1);
  } finally { await db.$executeRawUnsafe('DROP TRIGGER m07_m08_reject ON fleet_vehicle'); await db.$executeRawUnsafe('DROP FUNCTION m07_m08_reject()'); }
  const duplicate = await invoke('fleet', 'prepare', 'fleet.records.create', { entity: 'vehicles', rows: [{ plate: 'FIRST' }] }); await f.approve(duplicate.proposalId); assert.ok((await invoke('fleet', 'commit', null, null, { proposalId: duplicate.proposalId, error: true })).isError);
  const order = (await f.create('purchases', 'orders', [{ number: 'STALE', lines: [{ description: 'Old', quantity: 1, unitAmount: 1 }] }])).rows[0];
  const selected = await f.select('purchases', 'orders', [order.id]);
  const stale = await invoke('purchases', 'prepare', 'purchases.records.update', { entity: 'orders', selectionId: selected.selectionId, changes: { notes: 'Reviewed' } }); await f.approve(stale.proposalId);
  await db.purchaseLine.updateMany({ where: { ownerId: order.id }, data: { description: 'Changed child without parent timestamp' } });
  assert.ok((await invoke('purchases', 'commit', null, null, { proposalId: stale.proposalId, error: true })).isError);
  assert.equal((await db.purchaseOrder.findUnique({ where: { id: order.id } })).notes, null);
  const vehicle = await db.fleetVehicle.findFirst({ where: { companyId: company.id } });
  const ref = await invoke('fleet', 'prepare', 'fleet.records.create', { entity: 'reports', rows: [{ report_type: 'other', other_category_label: 'Review', vehicle_id: vehicle.id, title: 'Reference guard', report_date: '2026-12-13' }] }); await f.approve(ref.proposalId);
  await db.fleetVehicle.update({ where: { id: vehicle.id }, data: { notes: 'Changed after review' } }); assert.ok((await invoke('fleet', 'commit', null, null, { proposalId: ref.proposalId, error: true })).isError);
  const unapproved = await invoke('fleet', 'prepare', 'fleet.records.create', { entity: 'vehicles', rows: [{ plate: 'NEEDS-APPROVAL' }] }); assert.ok((await invoke('fleet', 'commit', null, null, { proposalId: unapproved.proposalId, error: true })).isError);
  const created = await f.create('fleet', 'vehicles', [{ plate: 'REVOKED' }]);
  const permission = await db.permission.findUnique({ where: { key: 'fleet.vehicles.create' } }); await db.rolePermission.delete({ where: { roleId_permissionId: { roleId: f.role.id, permissionId: permission.id } } });
  assert.ok((await invoke('fleet', 'commit', null, null, { proposalId: created.p.proposalId, error: true })).isError); assert.ok((await invoke('fleet', 'query', 'fleet_receipt_read', { operationId: created.p.proposalId }, { error: true })).isError);
  await db.rolePermission.create({ data: { roleId: f.role.id, permissionId: permission.id } });
  const state = createMcpState(db), grant = await state.get('grant', f.auth.grantId); await state.save(grant, { ...grant.payload, scopes: grant.payload.scopes.filter(s => s !== 'fleet:write') });
  assert.ok((await invoke('fleet', 'prepare', 'fleet.records.create', { entity: 'vehicles', rows: [{ plate: 'NO-CONSENT' }] }, { error: true })).isError);
  await state.save(grant, grant.payload);
  const expiring = await f.select('fleet', 'vehicles', [vehicle.id]); await db.mcpState.update({ where: { key: digest(expiring.selectionId) }, data: { expiresAt: new Date(0) } });
  assert.ok((await invoke('fleet', 'query', 'fleet_selection_read', { entity: 'vehicles', selectionId: expiring.selectionId }, { error: true })).isError);
  await db.instanceConfig.upsert({ where: { key: `purchases.economicMode.${company.id}` }, create: { key: `purchases.economicMode.${company.id}`, value: 'DOCUMENTARY' }, update: { value: 'DOCUMENTARY' } });
  assert.ok((await invoke('purchases', 'query', 'purchases_deep_search', { entity: 'orders', fields: ['total'] }, { error: true })).isError);
  assert.ok((await invoke('purchases', 'query', 'purchases_aggregate', { entity: 'orders', query: {}, groupBy: ['total'] }, { error: true })).isError);
});

test('M07/M08 bounded snapshots, 50/200 row approvals, SQL/bytes/RSS and membership revocation', { skip: !enabled, timeout: 300000 }, async t => {
  const f = await fixture(t, 'bounded'), { db, company, invoke } = f;
  for (const [domain, entity, rows, changes] of [['fleet', 'vehicles', Array.from({ length: 200 }, (_, i) => ({ plate: `BATCH-${i}` })), { notes: 'Batch review' }], ['purchases', 'orders', Array.from({ length: 50 }, (_, i) => ({ number: `BATCH-PO-${i}`, notes: 'Original' })), { notes: 'Batch review' }]]) {
    const before = f.measure(), created = await f.create(domain, entity, rows); assert.equal(created.p.applied, rows.length);
    f.record(`${domain}-${rows.length}-native-create`, before, { approvals: 1, rows: rows.length });
    const selected = await invoke(domain, 'query', `${domain}_select`, { entity, query: {} }); assert.equal(selected.capturedCount, rows.length);
    await f.create(domain, entity, [domain === 'fleet' ? { plate: 'INSERTED-LATER' } : { number: 'INSERTED-LATER' }]);
    const start = f.measure(); const updated = await f.apply(domain, 'records.update', { entity, selectionId: selected.selectionId, changes }); assert.equal(updated.applied, rows.length);
    f.record(`${domain}-${rows.length}-snapshot-update`, start, { approvals: 1, rows: rows.length, excludedLateInsertion: true });
    const later = await db[domain === 'fleet' ? 'fleetVehicle' : 'purchaseOrder'].findFirst({ where: { companyId: company.id, [domain === 'fleet' ? 'plate' : 'number']: 'INSERTED-LATER' } }); assert.notEqual(later.notes, changes.notes);
    const receipt = await invoke(domain, 'query', `${domain}_receipt_read`, { operationId: updated.proposalId, limit: 50 }); assert.equal(receipt.results.length, Math.min(rows.length, 50));
    assert.ok(Buffer.byteLength(JSON.stringify(updated)) < 1500, 'Commit returns a compact paged receipt reference');
  }
  await db.membership.update({ where: { id: f.member.id }, data: { enabled: false } });
  assert.ok((await invoke('fleet', 'query', 'fleet_deep_search', { entity: 'vehicles' }, { error: true })).isError);
});

test('M07/M08 explicit append, attached identifiers, expired approval, private/cross-company references and neutral caller', { skip: !enabled, timeout: 180000 }, async t => {
  const f = await fixture(t, 'boundaries'), { db, company, invoke } = f;
  const order = (await f.create('purchases', 'orders', [{ number: 'APPEND', lines: [{ description: 'Preserve', quantity: 2, unitAmount: 10 }] }])).rows[0];
  const appended = await f.apply('purchases', 'records.append_lines', { entity: 'orders', selectionId: (await f.select('purchases', 'orders', [order.id])).selectionId, lines: [{ description: 'Additional', quantity: 1, unitAmount: 5 }] }); assert.equal(appended.applied, 1);
  const parts = await db.purchaseLine.findMany({ where: { ownerId: order.id } }); assert.equal(parts.length, 2); assert.equal(parts.find(l => l.description === 'Preserve').quantity.toString(), '2');
  const csv = await f.upload('ids.csv', Buffer.from(`id\r\n${order.id}`), 'text/csv'), a = await f.call('run', 'sources_analyze', { fileIds: [csv.id] });
  const extracted = await f.call('run', 'source_extract', { sourceId: a.sources[0].sourceId, fields: [{ field: 'id', column: 'id' }] });
  const captured = await invoke('purchases', 'query', 'purchases_selection_from_source', { entity: 'orders', sourceId: extracted.sourceId }); assert.equal(captured.capturedCount, 1);
  const expiring = await invoke('purchases', 'prepare', 'purchases.records.update', { entity: 'orders', selectionId: captured.selectionId, changes: { notes: 'Expired' } }); await f.approve(expiring.proposalId);
  await db.mcpState.update({ where: { key: digest(expiring.proposalId) }, data: { expiresAt: new Date(0) } }); assert.ok((await invoke('purchases', 'commit', null, null, { proposalId: expiring.proposalId, error: true })).isError);
  const privateOwner = await db.userProfile.create({ data: { authUserId: (await db.$queryRaw`SELECT uuidv7()::text AS id`)[0].id, email: 'native-private@example.test', displayName: 'Private owner' } });
  await db.fileAsset.update({ where: { id: csv.id }, data: { accessScope: 'RESTRICTED', uploadedById: privateOwner.id } });
  assert.ok((await invoke('purchases', 'query', 'purchases_selection_read', { entity: 'orders', selectionId: captured.selectionId }, { error: true })).isError);
  const vehicle = (await f.create('fleet', 'vehicles', [{ plate: 'BOUNDARY' }])).rows[0];
  const forbiddenPolicy = await invoke('fleet', 'prepare', 'fleet.records.create', { entity: 'policies', rows: [{ vehicle_id: vehicle.id, insurer_name: 'Private file', policy_number: 'PRIVATE', start_date: '2026-01-01', expiry_date: '2026-12-31', document_asset_id: csv.id }] }); await f.approve(forbiddenPolicy.proposalId);
  assert.ok((await invoke('fleet', 'commit', null, null, { proposalId: forbiddenPolicy.proposalId, error: true })).isError); assert.equal(await db.fleetInsurancePolicy.count({ where: { companyId: company.id } }), 0);
  const other = await db.company.create({ data: { name: 'Other synthetic', slug: `other-${company.id}` } }); const foreign = await db.fleetVehicle.create({ data: { companyId: other.id, plate: 'FOREIGN' } });
  const invalid = await invoke('fleet', 'prepare', 'fleet.records.create', { entity: 'reports', rows: [{ vehicle_id: foreign.id, report_type: 'other', other_category_label: 'Review', title: 'Forbidden', report_date: '2026-12-13' }] }); await f.approve(invalid.proposalId); assert.ok((await invoke('fleet', 'commit', null, null, { proposalId: invalid.proposalId, error: true })).isError);
  const ctx = { companyId: company.id, actorAuthUserId: f.profile.authUserId, actorProfileId: f.profile.id, permissionSet: f.args.activeContext.permissionSet, can: key => f.args.activeContext.permissionSet.has(key), readScopes: ['fleet:read'], writeScopes: [], selectionBinding: { ownerId: 'own-neutral-session', grantId: 'neutral-consent', companyId: company.id }, assertModule: async key => { assert.equal(key, 'runly.fleet'); } };
  const engine = createNativeDomainIntelligence({ prisma: db, domain: 'fleet', supabaseAdmin: f.storage });
  assert.equal((await engine.entityService('vehicles').query.query(ctx, {})).total, 1);
  await assert.rejects(engine.prepare(ctx, { entity: 'vehicles', rows: [{ plate: 'NO-NEUTRAL-WRITE' }] }, 'create'), e => e.status === 403);
});

test('M07 native case, request and quote actions keep workflow and relations authoritative', { skip: !enabled, timeout: 120000 }, async t => {
  const f = await fixture(t, 'procurement-stages'), { db, invoke } = f;
  const supplier = (await f.create('purchases', 'suppliers', [{ name: 'Stage supplier', taxId: 'TEST020202BB2' }])).rows[0];
  const bundle = (await f.create('purchases', 'cases', [{ title: 'Synthetic procurement' }])).rows[0];
  const request = (await f.create('purchases', 'requests', [{ caseId: bundle.id, title: 'Required goods', lines: [{ description: 'Goods', quantity: 2, unitAmount: 10 }] }])).rows[0];
  const edited = await f.apply('purchases', 'records.update', { entity: 'requests', selectionId: (await f.select('purchases', 'requests', [request.id])).selectionId, changes: { justification: 'Approved synthetic requirement' } }); assert.equal(edited.applied, 1);
  const submitted = await f.apply('purchases', 'records.command', { entity: 'requests', selectionId: (await f.select('purchases', 'requests', [request.id])).selectionId, action: 'workflow', workflowAction: 'submit' }); assert.equal(submitted.applied, 1);
  const quote = (await f.create('purchases', 'quotes', [{ caseId: bundle.id, requestId: request.id, supplierId: supplier.id, reference: 'QUOTE-SYNTHETIC', total: 20 }])).rows[0];
  assert.equal((await f.apply('purchases', 'records.command', { entity: 'quotes', selectionId: (await f.select('purchases', 'quotes', [quote.id])).selectionId, action: 'workflow', workflowAction: 'select' })).applied, 1);
  assert.equal((await db.purchaseQuote.findUnique({ where: { id: quote.id } })).status, 'SELECTED');
  assert.equal((await invoke('purchases', 'query', 'purchases_deep_search', { entity: 'quotes', where: { field: 'supplierName', op: 'contains', value: 'Stage supplier' } })).total, 1);
  // Required stages remain authoritative: a command cannot issue an order in
  // a separate case that lacks the now-required request stage.
  const unrelated = (await f.create('purchases', 'orders', [{ number: 'REQUIRED-STAGE' }])).rows[0];
  await db.purchaseWorkflow.updateMany({ where: { companyId: f.company.id }, data: { stages: PURCHASE_PRESETS.COMPLETE.stages } });
  const blocked = await invoke('purchases', 'prepare', 'purchases.records.command', { entity: 'orders', selectionId: (await f.select('purchases', 'orders', [unrelated.id])).selectionId, action: 'workflow', workflowAction: 'issue' }); await f.approve(blocked.proposalId);
  assert.ok((await invoke('purchases', 'commit', null, null, { proposalId: blocked.proposalId, error: true })).isError); assert.equal((await db.purchaseOrder.findUnique({ where: { id: unrelated.id } })).status, 'DRAFT');
});

test.after(async () => {
  if (enabled) await writeFile(process.env.RUNLY_M07_M08_RESULTS_PATH || 'docs/integrations/RUNLY_MCP_M07_M08_RESULTS.json', JSON.stringify({ date: '2026-12-13', environment: 'isolated PostgreSQL18, private Storage, native services, MCP SDK over HTTP', measurements, ocr: 'Identical M05C-certified raster publication replay; no new OCR run or accuracy certification.', physicalVerification: false, deployed: false, commercialClientCertified: false }, null, 2) + '\n');
});
