import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { realFixture } from './readiness-fixture.js';
import { makeIntelligenceCorpus } from './intelligence-corpus.js';
import { createPurchasesService, PURCHASE_PRESETS } from '../../services/purchases-service.js';
import { createPurchasesServices } from '../../routes/purchases/index.js';
import { createFleetService } from '../../routes/fleet/fleet-service.js';

const enabled = Boolean(process.env.RUNLY_M09_M10_LAB_STATE), measurements = [];
const permissions = ['core.access', 'contacts.access', 'contacts.contacts.read', 'inventory.item.create', 'purchases.access', 'purchases.case.read', 'purchases.order.read', 'purchases.invoice.read', 'purchases.invoice.create', 'purchases.invoice.update', 'purchases.relation.read', 'purchases.relation.manage', 'fleet.access', 'fleet.vehicles.read', 'fleet.reports.read', 'fleet.reports.create', 'fleet.reports.update', 'fleet.insurance.read'];
async function fixture(t, name) {
  const f = await realFixture(t, name, { phase: 'M09-M10', owner: 'codex-mcp2-m09-m10', statePath: process.env.RUNLY_M09_M10_LAB_STATE, extraPermissions: permissions, extraScopes: ['core:read', 'core:write', 'contacts:read', 'purchases:read', 'purchases:write', 'fleet:read', 'fleet:write'] });
  for (const domain of ['core', 'inventory', 'files', 'purchases', 'fleet']) await f.db.runlyModule.upsert({ where: { key: `runly.${domain}` }, update: { enabled: true, status: 'INSTALLED', manifest: { acl: { module: `${domain}.access` } } }, create: { key: `runly.${domain}`, name: domain, version: '1', manifest: { acl: { module: `${domain}.access` } } } });
  await f.storage.storage.createBucket('runly-files', { public: false });
  let calls = 0, bytes = 0, sql = 0; f.db.$on('query', () => sql++);
  const invoke = async (domain, mode, operation, input, { proposalId, error = false } = {}) => {
    let r; calls++; try { r = await f.client.callTool({ name: `runly_${domain}_${mode}`, arguments: { companyId: f.company.id, ...(mode === 'commit' ? { proposalId } : { request: { operation, input } }) } }); } catch (e) { if (!error) throw e; return { isError: true }; }
    bytes += Buffer.byteLength(JSON.stringify(r)); if (!error) assert.ok(!r.isError, JSON.stringify(r)); return error ? r : mode === 'prepare' ? r.structuredContent.data : r.structuredContent.data.result;
  };
  const upload = (name, bytes, type) => f.files.upload({ ...f.args, file: new File([bytes], name, { type }), fields: {} });
  const measure = () => ({ calls, bytes, sql, rss: process.memoryUsage().rss, ms: performance.now() });
  const record = (name, b) => { const a = measure(); measurements.push({ name, mcpCalls: a.calls - b.calls, responseBytes: a.bytes - b.bytes, sql: a.sql - b.sql, elapsedMs: Math.round(a.ms - b.ms), rssBefore: b.rss, rssAfter: a.rss }); };
  async function advance(planId) { return invoke('core', 'query', 'operation_plan_advance', { planId }); }
  async function runStep(planId, stepId) {
    const state = await invoke('core', 'query', 'operation_plan_read', { planId }), step = state.steps.find(s => s.id === stepId);
    await f.approve(step.proposalId);
    const p = await invoke('core', 'prepare', 'operation_plan_run', { planId, stepIds: [stepId] }); await f.approve(p.proposalId);
    const result = await invoke('core', 'commit', null, null, { proposalId: p.proposalId });
    return { proposal: p, result };
  }
  return { ...f, invoke, upload, advance, runStep, measure, record };
}

test('M10 actual PDF/identical certified photograph to Inventory + Purchases with separate approvals, bindings, receipts and no redispatch', { skip: !enabled, timeout: 180000 }, async t => {
  const f = await fixture(t, 'cross-procurement'), { db, company, invoke } = f;
  const workflow = await createPurchasesService({ prisma: db }).ensureWorkflow(company.id, f.profile.id);
  await db.purchaseWorkflow.update({ where: { id: workflow.id }, data: { ...PURCHASE_PRESETS.INVENTORY, policies: [] } });
  const purchases = createPurchasesServices({ prisma: db }), order = await purchases.documents.create('orders', company.id, f.profile.id, { number: 'CROSS-PO', lines: [{ description: 'Synthetic screen', quantity: 2, unitAmount: 100 }] });
  await purchases.documents.transition('orders', company.id, f.profile.id, order.id, 'issue', {});
  const existing = await db.invItem.create({ data: { companyId: company.id, name: 'Existing', serialNumber: '000001-DEMO', model: 'DEMO55' } });
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica), page = pdf.addPage();
  ['serial|model|description|quantity|amount', '000001-DEMO|DEMO55|Screen A|1|100', '000002-DEMO|DEMO55|Screen B|1|100'].forEach((s, i) => page.drawText(s, { x: 30, y: 750 - i * 20, size: 11, font }));
  const original = await f.upload('synthetic-invoice.pdf', await pdf.save(), 'application/pdf');
  const analyzed = await f.call('run', 'sources_analyze', { fileIds: [original.id] });
  const extracted = await f.call('run', 'source_extract', { sourceId: analyzed.sources[0].sourceId, mode: 'lines', delimiter: '|', skipLines: 1, fields: ['serial', 'model', 'description', 'quantity', 'amount'].map((field, column) => ({ field, column })), rules: { trim: true } });
  const corpus = await makeIntelligenceCorpus({ renderImages: true, multiLabel: true }), photo = corpus.photos[0];
  const archive = JSON.parse(await readFile('docs/integrations/RUNLY_MCP_M05C_RESULTS.json', 'utf8')), old = archive.rows.flatMap(r => r.evidence ?? []).find(e => e.name === photo.name && e.sha256 === createHash('sha256').update(photo.bytes).digest('hex')); assert.ok(old);
  const asset = await f.upload(photo.name, photo.bytes, 'image/png');
  const folder = await db.fileFolder.create({ data: { companyId: company.id, name: 'SYNTHETIC-SUPPLIER', scope: 'COMPANY', createdById: f.profile.id } });
  await db.fileAsset.update({ where: { id: asset.id }, data: { folderId: folder.id } });
  const location = await f.call('query', 'folder_resolve', { path: 'Carpetas empresariales/SYNTHETIC-SUPPLIER' }); assert.equal(location.folder.id, folder.id);
  await db.$executeRaw`INSERT INTO runly_content.job(company_id,file_id,revision,object_key,state,published_at,completed_units,total_units) VALUES (${company.id}::uuid,${asset.id}::uuid,${asset.contentRevision},${asset.objectKey},'done',now(),1,1)`;
  await db.$executeRaw`INSERT INTO runly_content.page(job_id,unit,source,reference,text,normalized,engine) SELECT id,1,'ocr','Imagen 1',${old.snippet},lower(${old.snippet}),'{"version":"M05C-identical-certified-replay"}'::jsonb FROM runly_content.job WHERE file_id=${asset.id}::uuid`;
  const evidence = await invoke('inventory', 'query', 'inventory_ocr_search', { terms: ['000001-DEMO', '000002-DEMO'], folderId: folder.id });
  const optical = await invoke('inventory', 'query', 'inventory_ocr_result_read', { resultId: evidence.resultId }); assert.ok(optical.items.every(r => r.status === 'found'));
  const selected = await invoke('inventory', 'query', 'inventory_select', { ids: [existing.id] }), source = await invoke('inventory', 'query', 'inventory_source', { selectionId: selected.selectionId });
  const compared = await invoke('inventory', 'query', 'inventory_reconcile', { expectedSourceId: extracted.sourceId, inventorySourceId: source.sourceId, keys: [{ expected: 'serial', observed: 'serialNumber' }], properties: [{ expected: 'model', observed: 'model' }] }); assert.equal(compared.summary.exact, 1); assert.equal(compared.summary.missing, 1);
  const missing = await invoke('inventory', 'query', 'inventory_result_source', { resultId: compared.resultId, statuses: ['missing'] });
  const before = f.measure();
  const plan = await invoke('core', 'query', 'operation_plan_create', { title: 'Reviewed invoice, Inventory and evidence', steps: [
    { id: 'create_missing', kind: 'write', domain: 'inventory', operation: 'inventory.bulk_create', input: { sourceId: missing.sourceId, mapping: { serialNumber: 'serial', model: 'model' }, defaults: { name: 'Synthetic screen' } } },
    { id: 'select_inventory', kind: 'query', domain: 'inventory', operation: 'inventory_select', input: { ids: [existing.id, null] }, dependsOn: ['create_missing'], bindings: { 'ids.1': { stepId: 'create_missing', path: 'results.0.id' } } },
    { id: 'link_photo', kind: 'write', domain: 'inventory', operation: 'inventory.attach', input: { selectionId: null, fileIds: [asset.id] }, dependsOn: ['select_inventory'], bindings: { selectionId: { stepId: 'select_inventory', path: 'selectionId' } } },
    { id: 'review_current', kind: 'query', domain: 'inventory', operation: 'inventory_select', input: { ids: [existing.id, null] }, dependsOn: ['create_missing', 'link_photo'], bindings: { 'ids.1': { stepId: 'create_missing', path: 'results.0.id' } } },
    { id: 'register_invoice', kind: 'write', domain: 'purchases', operation: 'purchases.records.create', input: { entity: 'invoices', rows: [{ number: 'CROSS-INVOICE', orderIds: [order.id], lines: [{ description: 'Screen A', quantity: 1, unitAmount: 100 }, { description: 'Screen B', quantity: 1, unitAmount: 100 }] }], inventorySelectionId: null, fileIds: [original.id] }, dependsOn: ['review_current'], bindings: { inventorySelectionId: { stepId: 'review_current', path: 'selectionId' } } },
  ] });
  let state = await f.advance(plan.planId); assert.equal(state.steps[0].state, 'approval_required');
  assert.ok((await invoke('core', 'prepare', 'operation_plan_run', { planId: plan.planId, stepIds: ['create_missing'] }, { error: true })).isError);
  await f.runStep(plan.planId, 'create_missing'); state = await f.advance(plan.planId); assert.equal(state.steps.find(s => s.id === 'link_photo').state, 'approval_required');
  await f.runStep(plan.planId, 'link_photo'); state = await f.advance(plan.planId); assert.equal(state.steps.find(s => s.id === 'register_invoice').state, 'approval_required');
  assert.ok((await invoke('core', 'prepare', 'operation_plan_run', { planId: plan.planId, stepIds: ['register_invoice'] }, { error: true })).isError, 'Inventory approvals cannot authorize a Purchases effect');
  const last = await f.runStep(plan.planId, 'register_invoice'); assert.ok(last.result.steps.every(s => s.state === 'confirmed'));
  assert.deepEqual(await invoke('core', 'commit', null, null, { proposalId: last.proposal.proposalId }), last.result, 'Lost response is recovered without another dispatch');
  assert.equal(await db.invItem.count({ where: { companyId: company.id } }), 2); assert.equal(await db.purchaseInvoice.count({ where: { companyId: company.id } }), 1); assert.equal(await db.invItemFile.count({ where: { itemId: { in: (await db.invItem.findMany({ where: { companyId: company.id }, select: { id: true } })).map(r => r.id) } } }), 2);
  const invoice = await db.purchaseInvoice.findFirst({ where: { companyId: company.id } });
  const graph = await invoke('core', 'query', 'cross_domain_relations', { root: { domain: 'inventory', entity: 'items', id: existing.id }, depth: 2 }); assert.ok(graph.nodes.some(n => n.id === invoice.id)); assert.ok(graph.nodes.some(n => n.id === asset.id)); assert.ok(graph.edges.every(e => e.kind === 'existing'));
  const permission = await db.permission.findUnique({ where: { key: 'purchases.invoice.read' } }); await db.rolePermission.delete({ where: { roleId_permissionId: { roleId: f.role.id, permissionId: permission.id } } });
  const revoked = await invoke('core', 'query', 'cross_domain_relations', { root: { domain: 'inventory', entity: 'items', id: existing.id }, depth: 2 }); assert.ok(!revoked.nodes.some(n => n.id === invoice.id));
  assert.ok((await invoke('core', 'query', 'operation_plan_read', { planId: plan.planId }, { error: true })).isError);
  f.record('M10-PDF-OCR-Inventory-Purchases-independent-approvals-and-recovery', before);
});

test('M10 actual vehicle, evidence and draft report plan preserves registered data and relationship permissions', { skip: !enabled, timeout: 120000 }, async t => {
  const f = await fixture(t, 'cross-fleet'), { db, company, invoke } = f;
  const vehicle = await createFleetService({ prisma: db }).createVehicle({ companyId: company.id, actorId: f.profile.id, data: { plate: 'CROSS-FLEET', notes: 'Preserve original' } });
  const asset = await f.upload('user-observation.txt', Buffer.from('USER: inspect possible body damage. No mechanical diagnosis or physical verification.'), 'text/plain');
  const baseline = await db.fleetVehicle.findUnique({ where: { id: vehicle.id } }), before = f.measure();
  const plan = await invoke('core', 'query', 'operation_plan_create', { title: 'Vehicle evidence and draft', steps: [{ id: 'draft_report', kind: 'write', domain: 'fleet', operation: 'fleet.records.create', input: { entity: 'reports', rows: [{ vehicle_id: vehicle.id, report_type: 'repair', report_date: '2026-12-13', title: 'User requested inspection', repair_priority: 'normal', repair_damage_type: 'body', repair_start_date: '2026-12-13', notes: 'USER: possible body damage. OCR: none. VISUAL: unconfirmed. CONFIRMED: registered vehicle identity only.' }], fileIds: [asset.id] } }] });
  await f.advance(plan.planId); const done = await f.runStep(plan.planId, 'draft_report'); assert.equal(done.result.steps[0].state, 'confirmed');
  assert.deepEqual(await db.fleetVehicle.findUnique({ where: { id: vehicle.id } }), baseline); assert.equal(await db.fleetReport.count({ where: { companyId: company.id } }), 1);
  const graph = await invoke('core', 'query', 'cross_domain_relations', { root: { domain: 'fleet', entity: 'vehicles', id: vehicle.id }, depth: 2 }); assert.ok(graph.nodes.some(n => n.id === asset.id));
  const coverage = await invoke('core', 'query', 'native_coverage', {}); assert.equal(coverage.toolCount, 74); assert.equal(coverage.universalWrite, false);
  f.record('M10-Fleet-document-report-plan-and-unchanged-vehicle', before);
});

test('M09-F native Contacts service queries become immutable reconciliation sources with honest page coverage', { skip: !enabled, timeout: 120000 }, async t => {
  const f = await fixture(t, 'native-service-sources'), { db, company, invoke } = f;
  await db.runlyModule.upsert({ where: { key: 'runly.contacts' }, update: { enabled: true }, create: { key: 'runly.contacts', name: 'Contacts', version: '1', manifest: { acl: { module: 'contacts.access' } } } });
  const first = await db.contact.create({ data: { companyId: company.id, type: 'company', name: 'Alpha synthetic' } }); await db.contact.create({ data: { companyId: company.id, type: 'company', name: 'Beta synthetic' } });
  const snapshot = await invoke('core', 'query', 'native_source', { domain: 'contacts', operation: 'contacts_search', input: {}, recordsPath: 'contactos', fields: ['contactId', 'nombre'] }); assert.equal(snapshot.totalRows, 2); assert.equal(snapshot.coverage.exhaustive, true);
  const csv = await f.upload('contacts-check.csv', Buffer.from(`contactId,nombre\r\n${first.id},Alpha synthetic\r\n00000000-0000-4000-8000-000000000001,Missing synthetic`), 'text/csv');
  const a = await f.call('run', 'sources_analyze', { fileIds: [csv.id] }), extraction = await f.call('run', 'source_extract', { sourceId: a.sources[0].sourceId, fields: ['contactId', 'nombre'].map(field => ({ field, column: field })) });
  const compare = observedSourceId => invoke('core', 'query', 'module_reconcile', { expectedSourceId: extraction.sourceId, observedSourceId, keys: [{ expected: 'contactId', observed: 'contactId' }], properties: [{ expected: 'nombre', observed: 'nombre' }] });
  const reconciled = await compare(snapshot.sourceId); assert.equal(reconciled.summary.exact, 1); assert.equal(reconciled.summary.missing, 1);
  await db.contact.update({ where: { id: first.id }, data: { name: 'Changed after capture' } });
  assert.ok((await invoke('core', 'query', 'module_reconcile', { expectedSourceId: extraction.sourceId, observedSourceId: snapshot.sourceId, keys: [{ expected: 'contactId', observed: 'contactId' }] }, { error: true })).isError);
  await db.contact.createMany({ data: Array.from({ length: 29 }, (_, i) => ({ companyId: company.id, type: 'company', name: `Extra ${i}` })) });
  const partial = await invoke('core', 'query', 'native_source', { domain: 'contacts', operation: 'contacts_search', input: {}, recordsPath: 'contactos', fields: ['contactId', 'nombre'] }); assert.equal(partial.totalRows, 30); assert.equal(partial.domainTotal, 31); assert.equal(partial.coverage.exhaustive, false);
  const incomplete = await compare(partial.sourceId); assert.equal(incomplete.summary.missing, 0); assert.equal(incomplete.summary.unverifiable, 2);
  const permission = await db.permission.findUnique({ where: { key: 'contacts.contacts.read' } }); await db.rolePermission.delete({ where: { roleId_permissionId: { roleId: f.role.id, permissionId: permission.id } } });
  assert.ok((await invoke('core', 'query', 'module_result_read', { resultId: incomplete.resultId }, { error: true })).isError);
});

test.after(async () => { if (enabled) await writeFile('docs/integrations/RUNLY_MCP_M09_M10_RESULTS.json', JSON.stringify({ date: '2026-12-13', environment: 'owned PostgreSQL18, private Storage, actual services and MCP SDK HTTP', measurements, ocr: 'Only identical M05C-certified raster publication replay. No new OCR worker or accuracy certificate.', physicalVerification: false, deployed: false, commercialClientCertified: false }, null, 2) + '\n'); });
