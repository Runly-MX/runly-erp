import { createPurchasesServices } from '../../routes/purchases/index.js';
import { createContactsService } from '../contacts-service.js';
import { createFleetService } from '../../routes/fleet/fleet-service.js';
import { createDriverService } from '../../routes/fleet/driver-service.js';
import { createInsuranceService } from '../../routes/fleet/insurance-service.js';
import { createReportsService } from '../../routes/fleet/reports-service.js';
import { createPurchaseFilesService } from '../purchase-files-service.js';
import { createInventoryScope, canWriteArea, scopeWhere } from '../inventory-scope.js';
import { createPurchaseEconomicMode } from '../purchase-economic-mode.js';
import { parseNativeData } from './native-domain-contracts.js';
import { nativeSpec, ECONOMIC_FIELDS } from './native-domain-specs.js';
import { requireIntelligence as check } from './canonical.js';
import { resolveTransition } from '../purchase-policies.js';
import { createCommentsService } from '../comments-service.js';
import { hasCapability } from '../purchases-service.js';
import { planReceipt } from '../purchase-receipts-service.js';
import { contentFingerprint as hash } from './canonical.js';

export function createNativeDomainProvider({ prisma, domain }) {
  const purchases = domain === 'purchases' ? createPurchasesServices({ prisma }) : null;
  const bridge = { logAndPublish: async ({ auditEntry, companyId }) => prisma.auditLog.create({ data: { ...auditEntry, companyId } }) };
  const fleet = domain === 'fleet' ? { vehicles: createFleetService({ prisma, activityBridge: bridge }), drivers: createDriverService({ prisma, activityBridge: bridge }), policies: createInsuranceService({ prisma }), reports: createReportsService({ prisma }) } : null;
  const scopes = createInventoryScope({ prisma });
  const permissions = {
    purchases: { suppliers: ['purchases.supplier.manage', 'purchases.supplier.manage'], cases: ['purchases.case.manage', null], requests: ['purchases.request.create', 'purchases.request.update'], quotes: ['purchases.quote.manage', null], orders: ['purchases.order.create', 'purchases.order.update'], invoices: ['purchases.invoice.create', 'purchases.invoice.update'], receipts: ['purchases.receipt.create', null] },
    fleet: { vehicles: ['fleet.vehicles.create', 'fleet.vehicles.update'], drivers: ['fleet.drivers.create', 'fleet.drivers.update'], reports: ['fleet.reports.create', 'fleet.reports.update'], policies: ['fleet.insurance.create', 'fleet.insurance.update'] },
  };
  async function authorize(ctx, entity, action) {
    const spec = nativeSpec(domain, entity); const permission = permissions[domain][entity]?.[action === 'create' ? 0 : 1];
    check(permission && ctx.can(permission) && ctx.can(spec.permission) && ctx.writeScopes?.includes(`${domain}:write`), 'permission_denied', 'No puedes ejecutar esta operación en la entidad.', 403);
    await ctx.assertModule?.(`runly.${domain}`);
    if (domain === 'purchases' && entity !== 'suppliers') {
      const gate = { cases: ['requests', 'quotes', 'approvals'], requests: 'requests', quotes: 'quotes', orders: 'purchaseOrders', invoices: 'invoices', receipts: 'receipts' }[entity];
      const workflow = await prisma.purchaseWorkflow.findFirst({ where: { companyId: ctx.companyId, isDefault: true, enabled: true } });
      check(gate && workflow && hasCapability(workflow.capabilities, gate), 'capability_disabled', 'El flujo no habilita esta operación.', 409);
    }
    return { spec, permission };
  }
  async function inventoryAccess(ctx, ids, write = true, client = prisma) {
    check(ctx.can('inventory.item.read') && ctx.readScopes?.includes('inventory:read') && ctx.can(write ? 'purchases.relation.manage' : 'purchases.relation.read'), 'permission_denied', 'Se requiere lectura de Inventarios y permiso de relaciones.', 403);
    await ctx.assertModule?.('runly.inventory');
    const scope = await createInventoryScope({ prisma: client }).resolve({ companyId: ctx.companyId, userId: ctx.actorProfileId, userContext: ctx });
    const rows = await client.invItem.findMany({ where: { companyId: ctx.companyId, enabled: true, id: { in: ids }, ...(scopeWhere(scope) ? { AND: [scopeWhere(scope)] } : {}) }, select: { id: true, areaId: true } });
    check(rows.length === new Set(ids).size && (!write || rows.every(r => canWriteArea(scope, r.areaId))), 'not_found', 'Un inventario no está disponible para esta operación.', 404);
    return rows;
  }
  async function references(ctx, entity, data) {
    const snapshot = [];
    const specs = domain === 'purchases' ? { supplierId: ['Contact', 'purchases.supplier.read'], caseId: ['PurchaseCase', 'purchases.case.read'], requestId: ['PurchaseRequest', 'purchases.request.read'], orderId: ['PurchaseOrder', 'purchases.order.read'] } : { vehicle_id: ['FleetVehicle', 'fleet.vehicles.read'], driver_id: ['FleetDriver', 'fleet.drivers.read'], vehicle_type_id: ['FleetVehicleType', 'fleet.vehicles.read'], vehicle_brand_id: ['FleetVehicleBrand', 'fleet.vehicles.read'], vehicle_model_id: ['FleetVehicleModel', 'fleet.vehicles.read'] };
    for (const [key, [model, permission]] of Object.entries(specs)) if (data[key]) {
      check(ctx.can(permission), 'permission_denied', 'No tienes lectura de una referencia.', 403);
      const accessor = model[0].toLowerCase() + model.slice(1), row = await prisma[accessor].findFirst({ where: { companyId: ctx.companyId, id: data[key] } });
      check(row && row.enabled !== false, 'invalid_reference', 'Referencia no disponible.', 404);
      snapshot.push({ key, id: row.id, updatedAt: row.updatedAt, ...(row.status ? { status: row.status } : {}), ...(key === 'vehicle_id' ? { preservedVehicle: { plate: row.plate, driverId: row.driverId, notes: row.notes, economicGroupNumber: row.economicGroupNumber, economicIndividualNumber: row.economicIndividualNumber } } : {}) });
      if (key === 'orderId') snapshot[snapshot.length - 1].linesRevision = hash(await prisma.purchaseLine.findMany({ where: { companyId: ctx.companyId, ownerType: 'PURCHASE_ORDER', ownerId: row.id }, orderBy: { id: 'asc' } }));
    }
    if (data.orderIds?.length) { check(ctx.can('purchases.relation.manage'), 'permission_denied', 'Se requiere gestión de relaciones.', 403); for (const id of data.orderIds) snapshot.push(...await references(ctx, entity, { orderId: id })); }
    if (domain === 'fleet' && data.hr_employee_id) {
      check(ctx.can('hr.employee.read') && ctx.readScopes.includes('hr:read'), 'permission_denied', 'Vincular un colaborador requiere lectura autorizada de RH.', 403); await ctx.assertModule?.('runly.hr');
      const row = await prisma.hrEmployee.findFirst({ where: { companyId: ctx.companyId, id: data.hr_employee_id, enabled: true } }); check(row, 'invalid_reference', 'Colaborador no disponible.', 404);
      snapshot.push({ key: 'hr_employee_id', id: row.id, updatedAt: row.updatedAt });
    }
    return snapshot;
  }
  async function validate(ctx, entity, action, raw, current) {
    await authorize(ctx, entity, action);
    const data = parseNativeData(domain, entity, action, raw);
    if (domain === 'fleet' && entity === 'policies' && current) {
      data.currency ??= current.currency;
      // PostgreSQL DATE is a calendar date stored at UTC midnight, not a local timestamp.
      const calendar = date => date.toISOString().slice(0, 10); // eslint-disable-line no-restricted-syntax
      const start = data.start_date ?? calendar(current.startDate), end = data.expiry_date ?? calendar(current.expiryDate);
      check(end >= start, 'invalid_value', 'La vigencia final debe ser igual o posterior al inicio.');
    }
    if (domain === 'purchases' && await createPurchaseEconomicMode({ prisma }).companyMode(ctx.companyId) === 'DOCUMENTARY') {
      check(!Object.entries(data).some(([k, v]) => ECONOMIC_FIELDS.has(k) && v != null) && !(data.lines ?? []).some(l => Object.entries(l).some(([k, v]) => ECONOMIC_FIELDS.has(k) && v != null)), 'economic_mode', 'El modo documental no permite capturar importes.', 409);
    }
    if (domain === 'purchases' && entity === 'suppliers' && action === 'create') { check(ctx.can('contacts.contacts.create') && ctx.writeScopes.includes('contacts:write'), 'permission_denied', 'Crear la identidad del proveedor requiere consentimiento y alta de Contactos.', 403); await ctx.assertModule?.('runly.contacts'); }
    if (domain === 'fleet' && entity === 'reports') {
      check(!('status' in raw) || raw.status === 'draft', 'invalid_transition', 'Finalizar/reabrir requiere su acción de dominio.');
      if (current) check(current.status === 'draft', 'invalid_transition', 'Solo se editan reportes borrador.', 409);
      if (data.parts) check(data.parts.length <= 100, 'batch_budget', 'Hasta 100 refacciones por reporte.');
    }
    if (domain === 'purchases' && action === 'update' && ['orders', 'invoices', 'requests'].includes(entity)) check(current?.status === 'DRAFT', 'invalid_transition', 'Solo se editan borradores mediante esta acción; las revisiones documentales usan su contrato específico.', 409);
    const refs = await references(ctx, entity, data);
    if (domain === 'purchases' && entity === 'receipts') {
      const order = await prisma.purchaseOrder.findFirst({ where: { companyId: ctx.companyId, id: data.orderId } });
      check(['ISSUED', 'PARTIALLY_RECEIVED'].includes(order?.status), 'invalid_transition', 'Solo se reciben órdenes emitidas con cantidades pendientes.', 409);
      planReceipt(await prisma.purchaseLine.findMany({ where: { companyId: ctx.companyId, ownerType: 'PURCHASE_ORDER', ownerId: data.orderId } }), data.lines);
    }
    const identifier = domain === 'purchases' ? entity === 'suppliers' ? data.taxId : entity === 'quotes' ? null : data.number : entity === 'vehicles' ? data.plate : entity === 'policies' ? data.policy_number : null;
    if (action === 'create' && identifier) {
      const spec = nativeSpec(domain, entity), field = entity === 'suppliers' ? 'taxId' : domain === 'purchases' ? 'number' : entity === 'vehicles' ? 'plate' : 'policyNumber';
      const match = await prisma[spec.accessor].findFirst({ where: { companyId: ctx.companyId, [field]: { equals: identifier, mode: 'insensitive' } }, select: { id: true } });
      check(!match, 'duplicate_existing', 'El identificador ya existe. Consulta y utiliza ese registro.', 409);
    }
    return { data, references: refs };
  }
  async function execute(ctx, entity, action, data, id, inventoryIds = []) {
    await authorize(ctx, entity, action);
    if (domain === 'purchases') {
      if (entity === 'suppliers') {
        if (action === 'create') { const contact = await createContactsService({ prisma }).create({ authUserId: ctx.actorAuthUserId, companyId: ctx.companyId, payload: data }); await purchases.suppliers.updateProfile(ctx.companyId, ctx.actorProfileId, contact.id, {}); return contact; }
        const current = await prisma.purchaseSupplierProfile.findFirst({ where: { companyId: ctx.companyId, contactId: id } });
        return { ...await purchases.suppliers.updateProfile(ctx.companyId, ctx.actorProfileId, id, { supplierCode: current?.supplierCode, paymentTerms: current?.paymentTerms, notes: current?.notes, ...data }), id };
      }
      if (['orders', 'invoices'].includes(entity)) return action === 'create' ? purchases.documents.create(entity, ctx.companyId, ctx.actorProfileId, { ...data, inventoryIds }, { assertInventory: (ids, client) => inventoryAccess(ctx, ids, true, client) }) : purchases.documents.update(entity, ctx.companyId, ctx.actorProfileId, id, data);
      if (entity === 'receipts') return purchases.receipts.create(ctx.companyId, ctx.actorProfileId, data);
      const method = entity === 'cases' ? 'createCase' : entity === 'quotes' ? 'createQuote' : action === 'create' ? 'createRequest' : 'updateRequest';
      return purchases.procurement[method](ctx.companyId, ctx.actorProfileId, ...(action === 'update' ? [id, data] : [data]));
    }
    const service = fleet[entity], args = { companyId: ctx.companyId, actorId: ctx.actorProfileId, ...(id ? { id } : {}) };
    if (entity === 'reports') return service[action === 'create' ? 'createReport' : 'updateReport']({ ...args, payload: data, reportType: data.report_type ?? null });
    if (entity === 'drivers') return service[`${action}Driver`]({ ...args, payload: data });
    return service[`${action}${{ vehicles: 'Vehicle', drivers: 'Driver', policies: 'Policy' }[entity]}`]({ ...args, data });
  }
  async function attach(ctx, spec, recordId, file) {
    check(ctx.can('files.assets.create'), 'permission_denied', 'Se requiere permiso para adjuntar.', 403);
    if (domain === 'purchases') return createPurchaseFilesService({ prisma }).link({ companyId: ctx.companyId, entityType: spec.entityType, recordId, file, actorId: ctx.actorProfileId, can: ctx.can });
    check(['vehicles', 'drivers', 'reports'].includes(spec.entity), 'invalid_operation', 'La póliza enlaza su document_asset_id mediante su acción tipada.');
    return fleet[spec.entity][`add${{ vehicles: 'Vehicle', drivers: 'Driver', reports: 'Report' }[spec.entity]}Document`]({ companyId: ctx.companyId, actorId: ctx.actorProfileId, [`${{ vehicles: 'vehicle', drivers: 'driver', reports: 'report' }[spec.entity]}Id`]: recordId, payload: { file_asset_id: file.id, document_type: file.mimeType.startsWith('image/') ? 'photo' : 'document', label: file.originalName.slice(0, 200) } });
  }
  async function authorizeCommand(ctx, entity, action, workflowAction) {
    const spec = nativeSpec(domain, entity);
    check(ctx.can(spec.permission) && ctx.writeScopes.includes(`${domain}:write`), 'permission_denied', 'No tienes acceso al comando.', 403);
    const permission = action === 'relate' ? 'purchases.relation.manage' : domain === 'purchases' ? ({ cases: 'purchases.case.manage', quotes: 'purchases.quote.manage', receipts: 'purchases.receipt.create' }[entity] ?? permissions[domain][entity]?.[1]) : permissions[domain][entity]?.[1];
    check(permission && ctx.can(permission), 'permission_denied', 'No puedes modificar esta entidad.', 403);
    await ctx.assertModule?.(`runly.${domain}`);
    if (domain === 'purchases') {
      const workflow = await prisma.purchaseWorkflow.findFirst({ where: { companyId: ctx.companyId, isDefault: true, enabled: true } });
      const gate = action === 'relate' ? 'inventoryRelations' : { cases: ['requests', 'quotes', 'approvals'], requests: 'requests', quotes: 'quotes', orders: 'purchaseOrders', invoices: 'invoices', receipts: 'receipts' }[entity];
      check(workflow && gate && hasCapability(workflow.capabilities, gate), 'capability_disabled', 'El workflow no habilita esta operación.', 409);
    }
    if (action === 'workflow' && ['approve', 'reject'].includes(workflowAction)) check(ctx.can('purchases.approval.decide'), 'permission_denied', 'Se requiere decisión de aprobaciones.', 403);
  }
  async function validateCommand(ctx, entity, input, current) {
    await authorizeCommand(ctx, entity, input.action, input.workflowAction);
    if (input.fileIds?.length) check((domain === 'purchases' ? ['requests', 'quotes', 'orders', 'invoices', 'receipts'] : ['vehicles', 'drivers', 'reports']).includes(entity), 'invalid_attachment', 'Esta entidad no tiene asociaciones nativas de adjuntos.');
    if (input.action === 'workflow') {
      check(input.workflowAction !== 'pay', 'invalid_operation', 'Los pagos conservan su contrato financiero específico.');
      if (domain === 'fleet') check(entity === 'reports' && (input.workflowAction === 'finalize' ? current.status === 'draft' : input.workflowAction === 'reopen' && current.status === 'finalized'), 'invalid_transition', 'Acción no disponible en el estado actual.', 409);
      else if (entity !== 'cases') check(resolveTransition(entity, input.workflowAction, current.status), 'invalid_transition', 'Acción no disponible en el estado actual.', 409);
      else check(['close', 'cancel', 'reopen'].includes(input.workflowAction), 'invalid_transition', 'Acción de expediente no disponible.');
    }
    if (input.action === 'comment') check(['PurchaseRequest', 'PurchaseQuote', 'PurchaseOrder', 'PurchaseInvoice', 'PurchaseReceipt', 'FleetVehicle', 'FleetDriver', 'FleetReport'].includes(nativeSpec(domain, entity).model), 'invalid_operation', 'Entidad sin comentarios nativos.');
    if (input.action === 'relate') check(domain === 'purchases' && ['cases', 'requests', 'quotes', 'orders', 'invoices', 'receipts'].includes(entity), 'invalid_operation', 'Entidad sin relaciones de Compras.');
  }
  async function command(ctx, entity, input, id) {
    await authorizeCommand(ctx, entity, input.action, input.workflowAction);
    if (input.action === 'workflow') {
      if (domain === 'fleet') return fleet.reports[`${input.workflowAction}Report`]({ companyId: ctx.companyId, actorId: ctx.actorProfileId, id });
      if (['orders', 'invoices'].includes(entity)) return purchases.documents.transition(entity, ctx.companyId, ctx.actorProfileId, id, input.workflowAction, input.payload);
      const method = { cases: 'transitionCase', requests: 'transitionRequest', quotes: 'transitionQuote' }[entity];
      check(method, 'invalid_operation', 'Workflow no disponible.'); return purchases.procurement[method](ctx.companyId, ctx.actorProfileId, id, input.workflowAction, input.payload);
    }
    if (input.action === 'comment') { await createCommentsService({ prisma }).createComment(nativeSpec(domain, entity).model, id, ctx.actorAuthUserId, input.comment, ctx.companyId); return { id }; }
    if (input.action === 'relate') { await purchases.relations.createRelation(ctx.companyId, ctx.actorProfileId, { sourceType: nativeSpec(domain, entity).entityType, sourceId: id, targetType: input.target.type, targetId: input.target.id }); return { id }; }
    if (input.action === 'attach') return { id };
    check(false, 'invalid_operation', 'Comando no disponible.');
  }
  return { validate, execute, attach, authorize, authorizeCommand, validateCommand, command, references, inventoryAccess, purchases, fleet, scopes };
}
