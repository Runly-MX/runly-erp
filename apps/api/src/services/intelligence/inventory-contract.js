import { z } from 'zod';

export const inventoryHandle = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const scalar = z.union([z.string().max(2000), z.number().finite(), z.boolean(), z.null()]);
const field = z.string().min(1).max(100);
const predicate = z.strictObject({ field, op: z.enum(['eq', 'ne', 'in', 'not_in', 'contains', 'exists', 'between', 'gt', 'gte', 'lt', 'lte']), value: z.union([scalar, z.array(scalar).max(1000)]).optional() });
export const inventoryExpression = z.lazy(() => z.union([predicate, z.strictObject({ and: z.array(inventoryExpression).min(1).max(20) }), z.strictObject({ or: z.array(inventoryExpression).min(1).max(20) })]));
export const inventoryQueryInput = z.strictObject({ where: inventoryExpression.optional(), fields: z.array(field).max(20).default(['name', 'serialNumber', 'model', 'status']),
  time: z.strictObject({ field: z.enum(['createdAt', 'updatedAt', 'purchaseDate', 'receivedAt', 'registeredAt']), relative: z.enum(['this_week', 'last_month', 'months']), months: z.array(z.number().int().min(1).max(12)).min(1).max(12).optional(), year: z.number().int().min(1900).max(2200).optional(), timeZone: z.string().max(100).optional() }).optional(),
  createdByMe: z.boolean().default(false), serialsSourceId: inventoryHandle.optional(), serialField: z.string().max(60).default('serial'),
  sort: z.strictObject({ field: z.string().max(60), direction: z.enum(['asc', 'desc']).default('asc') }).optional(),
  offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(50).default(25),
});
export const inventoryChanges = z.strictObject({ values: z.record(field, scalar).default({}), custom: z.array(z.strictObject({ fieldId: z.uuid(), value: scalar, mode: z.enum(['replace', 'add', 'remove']).default('replace') })).max(30).default([]),
  conditions: z.strictObject({ ids: z.array(z.uuid()).max(30), mode: z.enum(['replace', 'add', 'remove']) }).optional() });
export const inventoryBulkInput = z.strictObject({ selectionId: inventoryHandle, offset: z.number().int().min(0).max(9999).default(0), limit: z.number().int().min(1).max(200).default(200), changes: inventoryChanges, mode: z.enum(['atomic', 'partial']).default('atomic') });
export const inventoryCreateInput = z.strictObject({ rows: z.array(z.record(field, scalar)).min(1).max(200).optional(), sourceId: inventoryHandle.optional(), mapping: z.record(field, z.string().max(60)).default({}), defaults: z.record(field, scalar).default({}), offset: z.number().int().min(0).max(9999).default(0), limit: z.number().int().min(1).max(200).default(200), mode: z.enum(['atomic', 'partial']).default('atomic') }).refine(input => Boolean(input.rows) !== Boolean(input.sourceId), { message: 'Usa rows o una fuente autorizada.' });
