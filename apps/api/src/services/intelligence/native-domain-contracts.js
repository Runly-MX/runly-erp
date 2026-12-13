import { z } from 'zod';
import { createVehicleSchema, updateVehicleSchema, createReportSchema, updateReportSchema, createInsurancePolicySchema, updateInsurancePolicySchema, createDriverSchema, updateDriverSchema } from '../../routes/fleet/validators.js';
export const handle = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const scalar = z.union([z.string().max(5000), z.number().finite(), z.boolean(), z.null()]);
const text = z.string().max(2000), id = z.uuid(), date = z.iso.date(), money = z.number().finite().nonnegative();
export const purchaseLineInput = z.strictObject({ description: z.string().min(1).max(500), quantity: z.number().positive().nullable().optional(), unit: z.string().max(20).nullable().optional(), unitAmount: money.nullable().optional(), taxRate: money.nullable().optional(), taxAmount: money.nullable().optional(), itemKind: z.enum(['GOODS', 'SERVICE']).optional(), categoryId: id.nullable().optional() });
const header = { number: z.string().max(100).optional(), supplierId: id.nullable().optional(), caseId: id.optional(), requestId: id.optional(), issueDate: date.nullable().optional(), currency: z.string().length(3).optional(), notes: text.nullable().optional(), lines: z.array(purchaseLineInput).max(200).optional(), subtotal: money.nullable().optional(), tax: money.nullable().optional(), total: money.nullable().optional() };
export const purchaseSchemas = {
  cases: { create: z.strictObject({ title: text.min(1), description: text.optional(), supplierId: id.optional(), currency: z.string().length(3).optional(), estimatedTotal: money.optional() }) },
  requests: { create: z.strictObject({ number: header.number, caseId: id.optional(), title: text.min(1), justification: text.optional(), neededBy: date.optional(), priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).optional(), estimatedTotal: money.optional(), currency: header.currency, lines: header.lines }), update: z.strictObject({ number: header.number, title: text.optional(), justification: text.optional(), neededBy: date.optional(), priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).optional(), estimatedTotal: money.optional(), currency: header.currency, lines: header.lines }) },
  quotes: { create: z.strictObject({ supplierId: header.supplierId, caseId: id.optional(), requestId: id.optional(), reference: text.optional(), issueDate: date.optional(), validUntil: date.optional(), currency: header.currency, subtotal: header.subtotal, tax: header.tax, total: header.total, notes: header.notes, deliveryDays: z.number().int().nonnegative().optional() }) },
  orders: { create: z.strictObject({ ...header, expectedDate: date.optional(), supplierReference: text.optional(), paymentTerms: text.optional(), reference: text.optional(), description: text.optional() }), update: z.strictObject({ ...header, expectedDate: date.optional(), supplierReference: text.optional(), paymentTerms: text.optional() }) },
  invoices: { create: z.strictObject({ ...header, fiscalUuid: z.string().max(36).optional(), dueDate: date.optional(), orderIds: z.array(id).max(1).optional(), reference: text.optional(), description: text.optional() }), update: z.strictObject({ ...header, fiscalUuid: z.string().max(36).optional(), dueDate: date.optional(), orderIds: z.array(id).max(1).optional() }) },
  receipts: { create: z.strictObject({ orderId: id, number: text.optional(), receivedAt: date, notes: text.optional(), lines: z.array(z.strictObject({ orderLineId: id, quantity: z.number().positive() })).min(1).max(200) }) },
  suppliers: { create: z.strictObject({ type: z.enum(['person', 'company']).default('company'), name: z.string().min(1).max(255), legalName: text.optional(), taxId: z.string().max(32).optional(), email: z.email().optional(), phone: z.string().max(60).optional() }), update: z.strictObject({ supplierCode: text.optional(), paymentTerms: text.optional(), notes: text.optional() }) },
};
const strict = schema => z.strictObject(schema.shape);
export const fleetSchemas = {
  vehicles: { create: strict(createVehicleSchema), update: strict(updateVehicleSchema) },
  drivers: { create: strict(createDriverSchema), update: strict(updateDriverSchema) },
  reports: { create: createReportSchema, update: updateReportSchema },
  policies: { create: createInsurancePolicySchema, update: updateInsurancePolicySchema },
};
// Validate with the actual refined schema after rejecting unknown keys. A
// native refinement must never be discarded just to obtain JSON Schema.
export function nativeDataSchema(domain, entity, action) { return (domain === 'fleet' ? fleetSchemas : purchaseSchemas)[entity]?.[action]; }
export function parseNativeData(domain, entity, action, data) {
  const s = nativeDataSchema(domain, entity, action); if (!s) throw Object.assign(new Error('Operación no disponible para esta entidad.'), { code: 'invalid_operation', status: 422 });
  z.strictObject(s.shape).parse(data);
  if (domain === 'fleet') return ({ vehicles: { create: createVehicleSchema, update: updateVehicleSchema }, drivers: { create: createDriverSchema, update: updateDriverSchema }, reports: { create: createReportSchema, update: updateReportSchema }, policies: { create: createInsurancePolicySchema, update: updateInsurancePolicySchema } })[entity][action].parse(data);
  return s.parse(data);
}
export const nativeBatchInput = z.strictObject({ entity: z.string().max(40), selectionId: handle.optional(), rows: z.array(z.record(z.string().max(80), z.unknown())).min(1).max(200).optional(), sourceId: handle.optional(), mapping: z.record(z.string().max(80), z.string().max(60)).default({}), defaults: z.record(z.string().max(80), z.unknown()).default({}), changes: z.record(z.string().max(80), z.unknown()).optional(), offset: z.number().int().min(0).max(9999).default(0), limit: z.number().int().min(1).max(200).default(200), mode: z.enum(['atomic', 'partial']).default('atomic'), fileIds: z.array(id).max(20).default([]), inventorySelectionId: handle.optional() });
