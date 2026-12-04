// Shared executor of declared Home query sources (Home 2.1 Q4). A source declares
// a Prisma model, the visibility `base(ctx)` its own module already applies, and
// closed filters / dimensions / list columns (see sources/README in
// docs/audits/RUNLY_HOME_21_RESULTS.md §Contrato). Every field and table name
// comes from that declaration, never from the request. Sources whose records
// come from a bounded loader (calendar instances) use the in-memory variant.
import { z } from 'zod';
import { zonedLocalToDate } from '@runly/core';
import { MAX_GROUPS, periodDays } from '../plan.js';

export const MAX_LIST = 50;
const GROUP_COUNT_CAP = 5000;
const MONTHS_MAX = 24;
const DAY_MS = 86_400_000;
const ISO_DAY = z.iso.date();

const nextDay = (day) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10); // eslint-disable-line no-restricted-syntax -- pure calendar arithmetic
};
// A local day range -> Prisma condition on the period field (@db.Date fields compare as UTC dates).
function rangeWhere(period, from, to) {
  const at = (day) => (period.date ? new Date(`${day}T00:00:00.000Z`) : zonedLocalToDate(day));
  const cond = {};
  if (from) cond.gte = at(from);
  if (to) cond.lt = at(nextDay(to));
  return { [period.field]: cond };
}

// Closed filter schema of one source: enum values, catalog ids, flags and the from/to range.
export function filterSchema(source) {
  const shape = {};
  for (const [key, f] of Object.entries(source.filters ?? {})) {
    if (f.values) shape[key] = z.enum(Object.keys(f.values)).optional();
    else if (f.catalog) shape[key] = z.uuid().optional();
    else if (f.flag) shape[key] = z.literal(true).optional();
  }
  if (source.period) Object.assign(shape, { from: ISO_DAY.optional(), to: ISO_DAY.optional() });
  return z.object(shape).strict();
}

// filters (validated) + period -> Prisma where (AND of base visibility and every condition).
export async function whereOf(source, ctx, filters, period) {
  const parts = [await source.base(ctx)];
  for (const [key, value] of Object.entries(filters)) {
    const f = source.filters?.[key];
    if (!f || value === undefined) continue;
    if (f.where) parts.push(await f.where(value, ctx));
    else parts.push({ [f.field]: value });
  }
  if (source.period) {
    const days = periodDays(period, undefined, undefined, source.period.future);
    const from = filters.from ?? days?.from;
    const to = filters.to ?? days?.to;
    if (from || to) parts.push(rangeWhere(source.period, from, to));
  }
  return { AND: parts };
}

async function catalogLabels(prisma, dim, ctx, keys) {
  if (dim.labels) return new Map(keys.map((k) => [k, dim.labels[k] ?? k]));
  if (!dim.catalog) return new Map(keys.map((k) => [k, k]));
  const ids = keys.filter(Boolean);
  if (!ids.length) return new Map();
  const { model, label = 'name', where } = dim.catalog;
  const rows = await prisma[model].findMany({ where: { AND: [await where(ctx), { id: { in: ids } }] }, select: { id: true, [label]: true } });
  return new Map(rows.map((r) => [r.id, r[label]]));
}

function monthsOf(from, to) {
  const out = [];
  let [y, m] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  while ((y < ty || (y === ty && m <= tm)) && out.length < MONTHS_MAX) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}
const lastDay = (month) => {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

// Months of the filters' range, or the last 12 (or next 12 for future-facing sources).
function seriesRange(source, filters, period) {
  const days = periodDays(period, undefined, undefined, source.period.future);
  const from = filters.from ?? days?.from;
  const to = filters.to ?? days?.to;
  if (from && to) return monthsOf(from, to);
  const today = periodDays('today').from;
  const [y, m] = today.split('-').map(Number);
  const shiftMonth = (n) => { const d = new Date(Date.UTC(y, m - 1 + n, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
  return source.period.future ? monthsOf(from ?? shiftMonth(0), to ?? shiftMonth(11)) : monthsOf(from ?? shiftMonth(-11), to ?? shiftMonth(0));
}

// --- Prisma-backed sources ---------------------------------------------------

const sumOf = (row, field) => Number(row?._sum?.[field] ?? 0);

export async function countOf(prisma, source, where, measure) {
  const m = measure && source.measures?.[measure];
  if (!m) return { kind: 'number', total: await prisma[source.model].count({ where }) };
  const agg = await prisma[source.model].aggregate({ where, _count: { _all: true }, _sum: { [m.field]: true } });
  return { kind: 'number', total: agg._count._all, measure: { key: measure, label: m.label, value: sumOf(agg, m.field) } };
}

export async function groupOf(prisma, source, ctx, { where, groupBy, filters, period, measure, page = 1, limit = 20, order = 'desc' }) {
  const dim = source.dimensions[groupBy];
  const delegate = prisma[source.model];
  const m = measure && source.measures?.[measure];
  const measured = m ? { measure: { key: measure, label: m.label } } : {};
  if (dim.series) {
    const months = seriesRange(source, filters, period);
    const rows = await Promise.all(months.map((month) => {
      const w = { where: { AND: [where, rangeWhere(source.period, `${month}-01`, lastDay(month))] } };
      return m ? delegate.aggregate({ ...w, _count: { _all: true }, _sum: { [m.field]: true } }) : delegate.count(w).then((n) => ({ _count: { _all: n } }));
    }));
    return {
      kind: 'series', dimension: groupBy, dimensionLabel: dim.label, total: rows.reduce((s, r) => s + r._count._all, 0), ...measured,
      ...(m ? { value: rows.reduce((s, r) => s + sumOf(r, m.field), 0) } : {}),
      groups: months.map((month, i) => ({ key: month, label: month, count: rows[i]._count._all, ...(m ? { value: sumOf(rows[i], m.field) } : {}), drill: { filters: { from: `${month}-01`, to: lastDay(month) }, clearPeriod: true } })),
      page: 1, limit: months.length, more: false, groupTotal: months.length,
    };
  }
  const take = Math.min(Math.max(Number(limit) || 20, 1), MAX_GROUPS);
  const skip = (Math.max(Number(page) || 1, 1) - 1) * take;
  const dir = order === 'asc' ? 'asc' : 'desc';
  const totalsOf = () => (m ? delegate.aggregate({ where, _count: { _all: true }, _sum: { [m.field]: true } }) : delegate.count({ where }).then((n) => ({ _count: { _all: n } })));
  if (dim.merge) {
    const totals = await totalsOf();
    return mergedGroups(prisma, source, ctx, { dim, groupBy, where, total: totals._count._all, totals, m, measured });
  }
  const [totals, rows] = await Promise.all([
    totalsOf(),
    delegate.groupBy({
      by: [dim.field], where, _count: { _all: true }, ...(m ? { _sum: { [m.field]: true } } : {}),
      orderBy: [m ? { _sum: { [m.field]: dir } } : { _count: { id: dir } }, { [dim.field]: 'asc' }], skip, take: take + 1,
    }),
  ]);
  const total = totals._count._all;
  const more = rows.length > take;
  const shown = rows.slice(0, take);
  let groupTotal = skip + shown.length;
  if (more) groupTotal = (await delegate.groupBy({ by: [dim.field], where, orderBy: { [dim.field]: 'asc' }, take: GROUP_COUNT_CAP + 1 })).length;
  const names = await catalogLabels(prisma, dim, ctx, shown.map((r) => r[dim.field]));
  // Counting by a nullable field: rows without a value are their own group ("Sin tipo"), counted with _count._all.
  return {
    kind: 'groups', dimension: groupBy, dimensionLabel: dim.label, total, ...measured, ...(m ? { value: sumOf(totals, m.field) } : {}),
    groups: shown.map((r) => {
      const key = r[dim.field] ?? null;
      return {
        key, label: key === null || key === '' ? dim.empty : (names.get(key) ?? String(key)), count: r._count._all, ...(m ? { value: sumOf(r, m.field) } : {}),
        drill: dim.filter && key !== null && key !== '' ? { filters: { [dim.filter]: key } } : null,
      };
    }),
    page: Math.floor(skip / take) + 1, limit: take, more, groupTotal: Math.min(groupTotal, GROUP_COUNT_CAP), groupTotalCapped: groupTotal > GROUP_COUNT_CAP,
  };
}

// Dimensions whose raw values fold into fewer groups (task statuses named alike in
// several projects, MIME types into file kinds): every raw group is read and merged.
async function mergedGroups(prisma, source, ctx, { dim, groupBy, where, total, totals, m, measured }) {
  const raw = await prisma[source.model].groupBy({ by: [dim.field], where, _count: { _all: true }, ...(m ? { _sum: { [m.field]: true } } : {}), orderBy: { [dim.field]: 'asc' }, take: GROUP_COUNT_CAP });
  const names = dim.name ? null : await catalogLabels(prisma, dim, ctx, raw.map((r) => r[dim.field]));
  const map = new Map();
  for (const r of raw) {
    const key = r[dim.field] ?? null;
    const folded = dim.name ? dim.name(key) : (key === null ? null : (names.get(key) ?? String(key)));
    const label = folded === null ? dim.empty : (dim.labels?.[folded] ?? folded);
    const g = map.get(label) ?? { key: folded, label, count: 0, ...(m ? { value: 0 } : {}), drill: dim.drillKey?.(folded) ? { filters: dim.drillKey(folded) } : null };
    g.count += r._count._all;
    if (m) g.value += sumOf(r, m.field);
    map.set(label, g);
  }
  const groups = [...map.values()].sort((a, b) => (m ? b.value - a.value : b.count - a.count) || a.label.localeCompare(b.label)).slice(0, MAX_GROUPS);
  return { kind: 'groups', dimension: groupBy, dimensionLabel: dim.label, total, ...measured, ...(m ? { value: sumOf(totals, m.field) } : {}), groups, page: 1, limit: MAX_GROUPS, more: map.size > groups.length, groupTotal: map.size };
}

export async function listOf(prisma, source, ctx, { where, page = 1, limit = 20 }) {
  const take = Math.min(Math.max(Number(limit) || 20, 1), source.list.max ?? MAX_LIST);
  const skip = (Math.max(Number(page) || 1, 1) - 1) * take;
  const [total, rows] = await Promise.all([
    prisma[source.model].count({ where }),
    prisma[source.model].findMany({ where, orderBy: source.list.orderBy, skip, take, select: source.list.select }),
  ]);
  const shaped = source.list.prepare ? await source.list.prepare(rows, ctx) : rows;
  return {
    kind: 'list', total, page: Math.floor(skip / take) + 1, limit: take, more: skip + rows.length < total,
    rows: shaped.map((r) => ({ id: r.id, ...Object.fromEntries(source.list.columns.map((c) => [c.key, c.value(r) ?? null])) })),
  };
}

// --- In-memory sources (bounded loaders: at most `maxDays` of records) --------

export async function loadRows(source, ctx, filters, period) {
  const days = periodDays(period ?? source.period.default, undefined, undefined, true);
  const from = filters.from ?? days.from;
  const to = filters.to ?? days.to;
  const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS + 1;
  if (span < 1 || span > source.period.maxDays) return { error: `El periodo máximo para ${source.label} es de ${source.period.maxDays} días.` };
  const rows = await source.load(ctx, { from, to });
  return { rows: rows.filter((r) => Object.entries(filters).every(([k, v]) => !source.filters?.[k]?.match || source.filters[k].match(r, v, ctx))) };
}

const round2 = (n) => Math.round(n * 100) / 100;

export function memoryResult(source, rows, plan) {
  const m = plan.measure && source.measures?.[plan.measure];
  const sum = (list) => round2(list.reduce((s, r) => s + m.value(r), 0));
  const measured = m ? { measure: { key: plan.measure, label: m.label }, value: sum(rows) } : {};
  if (plan.op === 'count') return { kind: 'number', total: rows.length, ...measured };
  if (plan.op === 'list') {
    const take = Math.min(plan.limit ?? 20, MAX_LIST);
    const page = plan.page ?? 1;
    const shown = rows.slice((page - 1) * take, page * take);
    return {
      kind: 'list', total: rows.length, page, limit: take, more: page * take < rows.length,
      rows: shown.map((r) => ({ id: r.id, ...Object.fromEntries(source.list.columns.map((c) => [c.key, c.value(r) ?? null])) })),
    };
  }
  const dim = source.dimensions[plan.groupBy];
  const map = new Map();
  for (const r of rows) {
    const key = dim.key(r);
    const g = map.get(key) ?? { key, label: dim.name(key, r), count: 0, ...(m ? { value: 0 } : {}) };
    g.count += 1;
    if (m) g.value = round2(g.value + m.value(r));
    map.set(key, g);
  }
  const by = (g) => (m ? g.value : g.count);
  const groups = [...map.values()]
    .sort(dim.series ? (a, b) => String(a.key).localeCompare(String(b.key)) : (a, b) => (plan.order === 'asc' ? by(a) - by(b) : by(b) - by(a)) || String(a.label).localeCompare(String(b.label)))
    .map((g) => ({ ...g, drill: dim.drill?.(g.key) ?? null }));
  const shown = groups.slice(0, MAX_GROUPS);
  return {
    kind: dim.series ? 'series' : 'groups', dimension: plan.groupBy, dimensionLabel: dim.label, total: rows.length, ...measured,
    groups: shown, page: 1, limit: MAX_GROUPS, more: groups.length > shown.length, groupTotal: groups.length,
  };
}
