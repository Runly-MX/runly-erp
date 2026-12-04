// runly.query/v1: the only shape the Home query endpoint executes. Typed values
// and short keys; no SQL, code, URL or column name ever travels in it. The
// outer shape is checked here; module, entity, filters, dimension and operation
// are then checked against the declaration of the source they name (sources/),
// which is the closed list of what may be asked. The server decides.
import { z } from 'zod';
import { getConfiguredTimeZone } from '@runly/core';

export const PRESENTATIONS = ['number', 'table', 'bar', 'pie', 'line'];
export const PERIODS = ['today', 'tomorrow', 'week', 'next7', 'month', 'last30', 'year'];
export const OPS = ['count', 'list', 'group', 'duplicates'];
export const MAX_GROUPS = 50;

const KEY = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/);

export const queryPlanSchema = z.object({
  v: z.literal(1),
  module: z.string().regex(/^[a-z][a-z0-9_.-]{1,79}$/),
  entity: KEY,
  op: z.enum(OPS),
  field: KEY.optional(),
  filters: z.record(KEY, z.union([z.string().trim().min(1).max(255), z.boolean()])).default({}),
  period: z.enum(PERIODS).optional(),
  groupBy: KEY.optional(),
  // A declared sum of the source (e.g. recorded cost); counts are always returned.
  measure: KEY.optional(),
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
const shift = (day, days) => {
  const [y, m, d] = day.split('-').map(Number);
  return isoDay(new Date(Date.UTC(y, m - 1, d + days)), 'UTC');
};

// period -> { from, to } local days (inclusive) in the instance time zone. Future periods
// (tomorrow, next7) are for dates that lie ahead: due dates, events, services. `whole`
// (fields with future dates) takes the full week/month/year instead of stopping today.
export function periodDays(period, now = new Date(), timeZone = getConfiguredTimeZone(), whole = false) {
  if (!period) return null;
  const today = isoDay(now, timeZone);
  const [y, m, d] = today.split('-').map(Number);
  if (period === 'today') return { from: today, to: today };
  if (period === 'tomorrow') return { from: shift(today, 1), to: shift(today, 1) };
  if (period === 'next7') return { from: today, to: shift(today, 6) };
  if (period === 'last30') return { from: shift(today, -29), to: today };
  if (period === 'month') return { from: `${today.slice(0, 7)}-01`, to: whole ? isoDay(new Date(Date.UTC(y, m, 0)), 'UTC') : today };
  if (period === 'year') return { from: `${y}-01-01`, to: whole ? `${y}-12-31` : today };
  const monday = shift(today, -((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7));
  return { from: monday, to: whole ? shift(monday, 6) : today };
}

// Inventory naming of the same range (Home 2.1 Q1 contract).
export function periodRange(period, now, timeZone) {
  const days = periodDays(period, now, timeZone);
  return days ? { createdFrom: days.from, createdTo: days.to } : {};
}
