// runly.query/v1: the only shape the Home query endpoint executes. Closed
// enums and typed values; no SQL, code, URL or column name ever travels in it.
// The browser builds it, the server validates it again (the server decides).
import { z } from 'zod';
import { getConfiguredTimeZone } from '@runly/core';
import { DUPLICATE_FIELDS, GROUP_KEYS, MAX_GROUPS, analyticsFiltersSchema } from '../capabilities/inventory-analytics.js';

export const PRESENTATIONS = ['number', 'table', 'bar', 'pie', 'line'];
export const PERIODS = ['today', 'week', 'month', 'year'];

export const queryPlanSchema = z.object({
  v: z.literal(1),
  module: z.literal('runly.inventory'),
  entity: z.literal('item'),
  op: z.enum(['count', 'list', 'group', 'duplicates']),
  field: z.enum(Object.keys(DUPLICATE_FIELDS)).optional(),
  filters: analyticsFiltersSchema.default({}),
  period: z.enum(PERIODS).optional(),
  groupBy: z.enum(GROUP_KEYS).optional(),
  order: z.enum(['asc', 'desc']).optional(),
  page: z.number().int().min(1).max(1000).optional(),
  limit: z.number().int().min(1).max(MAX_GROUPS).optional(),
  present: z.enum(PRESENTATIONS).optional(),
  // Words the browser could not map to a closed filter ("cisco", "bodega"): resolved here against real catalogs.
  terms: z.array(z.string().trim().min(1).max(60)).max(6).optional(),
}).strict().refine((p) => p.op !== 'group' || p.groupBy, { message: 'Falta la dimensión de agrupación.', path: ['groupBy'] });

export function parsePlan(raw) {
  const parsed = queryPlanSchema.safeParse(raw);
  if (parsed.success) return { plan: parsed.data };
  return { error: parsed.error.issues[0]?.message ?? 'Consulta no válida.' };
}

const isoDay = (date, timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);

// period -> { createdFrom, createdTo } in the instance time zone (inclusive days).
export function periodRange(period, now = new Date(), timeZone = getConfiguredTimeZone()) {
  if (!period) return {};
  const today = isoDay(now, timeZone);
  const [y, m, d] = today.split('-').map(Number);
  if (period === 'today') return { createdFrom: today, createdTo: today };
  if (period === 'month') return { createdFrom: `${today.slice(0, 7)}-01`, createdTo: today };
  if (period === 'year') return { createdFrom: `${y}-01-01`, createdTo: today };
  const utc = new Date(Date.UTC(y, m - 1, d));
  const monday = new Date(utc.getTime() - ((utc.getUTCDay() + 6) % 7) * 86400000);
  return { createdFrom: isoDay(monday, 'UTC'), createdTo: today };
}
