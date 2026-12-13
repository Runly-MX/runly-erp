import { createInventorySchema } from './inventory-schema.js';
import { createInventoryQuery } from './inventory-query.js';
import { createInventorySelections } from './inventory-selections.js';
import { nativeEntityService } from './native-domain.js';
import { createRme3Intelligence } from './rme3.js';
import { createInventoryEvidence } from './inventory-evidence.js';
import { requireIntelligence as check } from './canonical.js';
import { createContactsService } from '../contacts-service.js';

const purchaseTypes = { purchase_order: 'orders', purchase_invoice: 'invoices', purchase_request: 'requests', purchase_quote: 'quotes', purchase_receipt: 'receipts', purchase_case: 'cases' };
const relationNode = (module, type, id) => module?.startsWith('custom.') ? { domain: 'rme3', moduleKey: module, entity: type.split('.').at(-1), id } : type === 'inventory_item' ? { domain: 'inventory', entity: 'items', id } : purchaseTypes[type] ? { domain: 'purchases', entity: purchaseTypes[type], id } : null;
const nodeKey = n => `${n.domain}:${n.moduleKey ?? ''}:${n.entity}:${n.id}`;

export function createCrossDomainIntelligence({ prisma, supabaseAdmin, invoke, sourceReader, readHr }) {
  const rme = createRme3Intelligence({ prisma, supabaseAdmin, invoke, sourceReader });
  const evidence = createInventoryEvidence({ prisma, supabaseAdmin, originModules: ['runly.inventory', 'atlas.inventory', 'runly.purchases', 'atlas.purchases', 'runly.fleet', 'atlas.fleet', 'runly.hr', 'atlas.hr'], allowCustomModules: true });
  const metadata = createInventorySchema({ prisma }), inventory = createInventoryQuery({ prisma, metadata });
  const selections = createInventorySelections({ prisma, metadata, query: inventory, sourceReader });
  async function read(ctx, n) {
    if (n.domain === 'inventory') { check(ctx.readScopes.includes('inventory:read'), 'permission_denied', 'Falta consentimiento de Inventarios.', 403); await ctx.assertModule('runly.inventory'); const row = (await selections.rows(ctx, [n.id]))[0]; check(row, 'not_found', 'Registro no disponible.', 404); return row; }
    if (['purchases', 'fleet'].includes(n.domain)) {
      const q = nativeEntityService({ prisma, domain: n.domain, entity: n.entity, sourceReader }).query, s = await q.schema(ctx);
      const fields = s.fields.filter(f => ['id', 'name', 'title', 'number', 'plate', 'policyNumber', 'vehicleId', 'driverId', 'supplierId', 'caseId', 'requestId', 'orderId', 'documentAssetId'].includes(f.key)).map(f => f.key);
      const result = await q.query(ctx, { ids: [n.id], fields }); check(result.total === 1, 'not_found', 'Registro no disponible.', 404); return result.items[0];
    }
    if (n.domain === 'rme3') { const result = await rme.entityService(rme.key(n.moduleKey, n.entity)).query.query(ctx, { ids: [n.id] }); check(result.total === 1, 'not_found', 'Registro no disponible.', 404); return result.items[0]; }
    if (n.domain === 'files') return evidence.file(ctx, n.id);
    if (n.domain === 'contacts') { check(ctx.readScopes.includes('contacts:read') && ctx.can('contacts.contacts.read'), 'permission_denied', 'Falta lectura de Contactos.', 403); await ctx.assertModule('runly.contacts'); return createContactsService({ prisma }).getById({ companyId: ctx.companyId, id: n.id }); }
    if (n.domain === 'hr') return readHr(ctx, n.id);
    check(false, 'unsupported_node', 'Ese extremo aún requiere su consulta especializada.');
  }
  async function neighbors(ctx, n, row) {
    const out = [], add = (to, source) => { if (to) out.push({ to, source, kind: 'existing' }); };
    const module = n.moduleKey ?? `runly.${n.domain}`, type = n.domain === 'inventory' ? 'inventory_item' : n.domain === 'purchases' ? Object.keys(purchaseTypes).find(k => purchaseTypes[k] === n.entity) : n.domain === 'rme3' ? `${n.moduleKey.slice(7)}.${n.entity}` : null;
    if (type) {
      const relations = await prisma.entityRelation.findMany({ where: { companyId: ctx.companyId, OR: [{ sourceModule: module, sourceType: type, sourceId: n.id }, { targetModule: module, targetType: type, targetId: n.id }] }, take: 101 }); check(relations.length <= 100, 'relation_budget', 'Acota las relaciones.');
      for (const r of relations) add(r.sourceId === n.id && r.sourceType === type ? relationNode(r.targetModule, r.targetType, r.targetId) : relationNode(r.sourceModule, r.sourceType, r.sourceId), { relationId: r.id, relationType: r.relationType });
    }
    if (n.domain === 'inventory') {
      const links = await prisma.invItemFile.findMany({ where: { itemId: n.id }, select: { fileAssetId: true }, take: 101 }); check(links.length <= 100, 'relation_budget', 'Acota los archivos.'); for (const l of links) add({ domain: 'files', entity: 'assets', id: l.fileAssetId }, { field: 'InvItemFile' });
      if (row.assignedToId) add({ domain: 'hr', entity: 'employees', id: row.assignedToId }, { field: 'assignedToId' });
    }
    if (n.domain === 'hr') {
      const rows = await prisma.invItem.findMany({ where: { companyId: ctx.companyId, assignedToId: n.id, enabled: true }, select: { id: true }, take: 101 }); check(rows.length <= 100, 'relation_budget', 'Acota los equipos asignados.'); for (const r of rows) add({ domain: 'inventory', entity: 'items', id: r.id }, { field: 'assignedToId' });
      if (ctx.readScopes.includes('files:read') && ctx.can('files.assets.read')) { const documents = await prisma.fileAsset.findMany({ where: { AND: [await evidence.where(ctx), { moduleKey: { in: ['runly.hr', 'atlas.hr'] }, entityType: 'HrEmployee', metadata: { path: ['sourceEntityId'], equals: n.id } }] }, select: { id: true }, take: 101 }); check(documents.length <= 100, 'relation_budget', 'Acota documentos.'); for (const r of documents) add({ domain: 'files', entity: 'assets', id: r.id }, { field: 'sourceEntityId' }); }
    }
    if (n.domain === 'fleet') {
      if (row.documentAssetId) add({ domain: 'files', entity: 'assets', id: row.documentAssetId }, { field: 'documentAssetId' });
      if (row.vehicleId) add({ domain: 'fleet', entity: 'vehicles', id: row.vehicleId }, { field: 'vehicleId' });
      if (row.driverId) add({ domain: 'fleet', entity: 'drivers', id: row.driverId }, { field: 'driverId' });
      if (n.entity === 'vehicles') for (const [accessor, entity] of [['fleetInsurancePolicy', 'policies'], ['fleetReport', 'reports']]) { const rows = await prisma[accessor].findMany({ where: { companyId: ctx.companyId, vehicleId: n.id, enabled: true }, select: { id: true }, take: 101 }); check(rows.length <= 100, 'relation_budget', 'Acota el historial del vehículo.'); for (const r of rows) add({ domain: 'fleet', entity, id: r.id }, { field: 'vehicleId' }); }
      const docs = { vehicles: ['fleetVehicleDocument', 'vehicleId'], drivers: ['fleetDriverDocument', 'driverId'], reports: ['fleetReportDocument', 'reportId'] }[n.entity];
      if (docs) { const rows = await prisma[docs[0]].findMany({ where: { companyId: ctx.companyId, [docs[1]]: n.id, enabled: true }, select: { fileAssetId: true }, take: 101 }); check(rows.length <= 100, 'relation_budget', 'Acota documentos.'); for (const r of rows) add({ domain: 'files', entity: 'assets', id: r.fileAssetId }, { field: docs[0] }); }
    }
    if (n.domain === 'purchases' || n.domain === 'contacts') {
      for (const [field, entity] of [['supplierId', 'suppliers'], ['caseId', 'cases'], ['requestId', 'requests'], ['orderId', 'orders']]) if (row[field]) add({ domain: 'purchases', entity, id: row[field] }, { field });
      if (n.entity === 'suppliers' || n.domain === 'contacts') for (const [accessor, entity] of [['purchaseOrder', 'orders'], ['purchaseInvoice', 'invoices'], ['purchaseQuote', 'quotes']]) { const rows = await prisma[accessor].findMany({ where: { companyId: ctx.companyId, supplierId: n.id }, select: { id: true }, take: 101 }); check(rows.length <= 100, 'relation_budget', 'Acota los documentos del proveedor.'); for (const r of rows) add({ domain: 'purchases', entity, id: r.id }, { field: 'supplierId' }); }
      if (type) { const files = await prisma.purchaseFile.findMany({ where: { companyId: ctx.companyId, ownerType: type, ownerId: n.id }, select: { fileAssetId: true }, take: 101 }); check(files.length <= 100, 'relation_budget', 'Acota archivos.'); for (const r of files) add({ domain: 'files', entity: 'assets', id: r.fileAssetId }, { field: 'PurchaseFile' }); }
    }
    if (n.domain === 'rme3') {
      const { d } = await rme.descriptor(ctx, n.moduleKey, n.entity);
      for (const f of d.fields.filter(f => f.type === 'relation' && f.targetEntity && row[f.name])) add({ domain: 'rme3', moduleKey: n.moduleKey, entity: f.targetEntity, id: row[f.name] }, { declaredField: f.name });
      const external = { 'inventory.item': ['inventory', 'items'], 'fleet.vehicle': ['fleet', 'vehicles'], 'hr.employee': ['hr', 'employees'], 'contacts.contact': ['contacts', 'contacts'] };
      for (const f of d.fields.filter(f => f.type === 'relation' && external[f.targetExternal] && row[f.name])) { const [domain, entity] = external[f.targetExternal]; add({ domain, entity, id: row[f.name] }, { declaredField: f.name, declaredTarget: f.targetExternal }); }
      if (d.attachments && ctx.readScopes.includes('files:read') && ctx.can('files.assets.read')) for (const f of (await rme.files(ctx, { ...n, offset: 0, limit: 50 })).items) add({ domain: 'files', entity: 'assets', id: f.id }, { field: 'module-files' });
    }
    return out;
  }
  async function graph(ctx, { root, depth = 1, limit = 50 }) {
    const initial = await read(ctx, root), nodes = new Map([[nodeKey(root), { ...root }]]), queue = [{ node: root, row: initial, level: 0 }], edges = [];
    let truncated = false;
    while (queue.length && nodes.size < limit) {
      const current = queue.shift(); if (current.level >= depth) continue;
      for (const edge of await neighbors(ctx, current.node, current.row)) {
        let row; try { row = await read(ctx, edge.to); } catch (error) { if ([403, 404].includes(error.status)) continue; throw error; }
        edges.push({ from: current.node, ...edge }); const id = nodeKey(edge.to);
        if (!nodes.has(id)) { nodes.set(id, edge.to); queue.push({ node: edge.to, row, level: current.level + 1 }); }
        if (nodes.size >= limit || edges.length >= 100) { truncated = true; break; }
      }
      if (edges.length >= 100) break;
    }
    return { nodes: [...nodes.values()], edges, coverage: { exhaustive: !truncated && queue.length === 0, depth, limit }, semantics: 'declared-or-persisted-relations-only', physicalVerification: false };
  }
  return { graph, read };
}
