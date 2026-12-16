import { z } from 'zod';
export const id = z.string().uuid();
const reason = z.string().trim().min(1).max(500);
export const sellablesQuery = z.object({ outletId:id,categoryId:id.optional(),search:z.string().trim().max(200).optional(),
  page:z.coerce.number().int().positive().default(1),pageSize:z.coerce.number().int().min(1).max(100).default(50) }).strict();
export const outletQuery = z.object({outletId:id}).strict();
export const scanQuery = z.object({outletId:id,code:z.string().trim().min(1).max(200)}).strict();
// Exact quantities (F05-C0): a whole number or a decimal string with up to three decimals, carried as a string.
const exactQty=(signed)=>z.union([z.number().int().safe(),z.string().regex(signed?/^-?\d{1,9}(?:\.\d{1,3})?$/:/^\d{1,9}(?:\.\d{1,3})?$/)]).transform(String).refine((v)=>Number(v)!==0&&(signed||Number(v)>0),'Cantidad inválida.');
export const stockAdjustment = z.object({variantId:id.nullable().optional(),outletId:id.nullable(),quantityDelta:exactQty(true),reason,note:z.string().max(500).optional()}).strict();
export const stockAllocation = z.object({variantId:id.nullable().optional(),outletId:id,quantity:exactQty(false),reason}).strict();
// F05 Commerce Pro: waste (merma) is a stock exit with a closed reason code; it is never a negative "adjustment".
export const WASTE_CODES = ['EXPIRED', 'DAMAGED', 'THEFT', 'INTERNAL_USE', 'OTHER'];
export const stockWaste = z.object({variantId:id.nullable().optional(),outletId:id,quantity:exactQty(false),wasteCode:z.enum(WASTE_CODES),note:z.string().max(500).optional()}).strict();
export const availabilityBody = z.object({outletId:id.nullable().optional(),enabled:z.boolean().nullable()}).strict().refine((v)=>v.outletId || v.enabled!==null,'La configuración general requiere enabled.');
export const taxBody = z.object({rate:z.union([z.string().regex(/^\d{1,3}(?:\.\d{1,4})?$/),z.number().finite()]).nullable(),included:z.boolean().nullable()}).strict()
  .refine((v)=>(v.rate===null)===(v.included===null),'Restablece ambos campos para heredar.')
  .refine((v)=>v.rate===null || (Number(v.rate)>=0 && Number(v.rate)<=100),'Tasa fuera de rango.');
