import { Prisma } from '@prisma/client';
import { requireIntelligence as check } from './canonical.js';

const make = (model, permission, fields, extra = {}) => ({ model, permission, fields: ['id', 'createdAt', 'updatedAt', ...fields.split(' ')], ...extra });
const document = 'number status supplierId caseId issueDate currency subtotal tax total notes createdById';
export const NATIVE_DOMAINS = {
  purchases: {
    suppliers: make('Contact', 'purchases.supplier.read', 'name legalName taxId website', { entityType: 'Contact' }),
    cases: make('PurchaseCase', 'purchases.case.read', 'number title description status currency estimatedTotal supplierId requestId closedAt', { entityType: 'purchase_case' }),
    requests: make('PurchaseRequest', 'purchases.request.read', 'number title justification neededBy priority status estimatedTotal currency caseId requesterId createdById', { entityType: 'purchase_request' }),
    quotes: make('PurchaseQuote', 'purchases.quote.read', 'reference issueDate validUntil status currency subtotal tax total supplierId caseId requestId deliveryDays notes', { entityType: 'purchase_quote' }),
    orders: make('PurchaseOrder', 'purchases.order.read', `${document} expectedDate supplierReference paymentTerms`, { entityType: 'purchase_order' }),
    invoices: make('PurchaseInvoice', 'purchases.invoice.read', `${document} fiscalUuid dueDate paidAt paidAmount`, { entityType: 'purchase_invoice' }),
    receipts: make('PurchaseReceipt', 'purchases.receipt.read', 'number status caseId orderId receivedAt receivedById notes', { entityType: 'purchase_receipt' }),
    orderLines: make('PurchaseLine', 'purchases.order.read', 'ownerId description quantity unit unitAmount taxRate taxAmount total receivedQuantity inventoryCategoryId', { fixed: { ownerType: 'PURCHASE_ORDER' }, parent: 'orders', entityType: 'purchase_line' }),
    invoiceLines: make('PurchaseLine', 'purchases.invoice.read', 'ownerId description quantity unit unitAmount taxRate taxAmount total inventoryCategoryId', { fixed: { ownerType: 'PURCHASE_INVOICE' }, parent: 'invoices', entityType: 'purchase_line' }),
    requestLines: make('PurchaseLine', 'purchases.request.read', 'ownerId description quantity unit unitAmount taxRate taxAmount total', { fixed: { ownerType: 'PURCHASE_REQUEST' }, parent: 'requests', entityType: 'purchase_line' }),
    receiptLines: make('PurchaseReceiptLine', 'purchases.receipt.read', 'receiptId orderLineId quantity', { parent: 'receipts', entityType: 'purchase_receipt_line' }),
  },
  fleet: {
    vehicles: make('FleetVehicle', 'fleet.vehicles.read', 'plate brand modelName year vehicleTypeId vehicleBrandId vehicleModelId economicGroupNumber economicIndividualNumber color status driverId notes', { entityType: 'FleetVehicle' }),
    drivers: make('FleetDriver', 'fleet.drivers.read', 'firstName lastName employeeCode licenseNumber licenseExpiryDate status', { entityType: 'FleetDriver' }),
    reports: make('FleetReport', 'fleet.reports.read', 'vehicleId reportType folio status title reportDate odometerKm notes maintenanceSubtype nextServiceDate nextServiceOdometer serviceSubtype repairPriority repairDamageType repairStartDate repairCompletionDate repairEstimatedCost laborCost partsCost totalCost warrantyDays warrantyNotes otherCategoryLabel', { entityType: 'FleetReport' }),
    policies: make('FleetInsurancePolicy', 'fleet.insurance.read', 'vehicleId insurerName policyNumber coverageType startDate expiryDate premium currency notes documentAssetId', { entityType: 'FleetInsurancePolicy' }),
  },
};
export const ECONOMIC_FIELDS = new Set(['subtotal', 'tax', 'total', 'estimatedTotal', 'unitAmount', 'taxRate', 'taxAmount', 'paidAmount', 'paidAt']);
export function nativeSpec(domain, entity) {
  const spec = NATIVE_DOMAINS[domain]?.[entity]; check(spec, 'invalid_entity', 'Entidad no disponible.');
  const model = Prisma.dmmf.datamodel.models.find(m => m.name === spec.model);
  check(model, 'entity_unavailable', 'La entidad no está instalada.', 409);
  return { ...spec, entity, domain, modelInfo: model, table: model.dbName, accessor: model.name[0].toLowerCase() + model.name.slice(1), link: id => `/app/m/runly.${domain}/${entity}/${id}` };
}
