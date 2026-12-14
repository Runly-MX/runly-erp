// Deterministic inventory analytics shared by the MirAI tool `inventory_group`
// and the Home query engine (docs/audits/RUNLY_HOME_21_Q0_AUDIT.md §5-6).
// Every query receives the caller's area scope; nothing here calls a model.
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { getConfiguredTimeZone } from '@runly/core';
import { AREA_NONE, buildInventoryWhere, inventoryDayStart } from '../inventory-query.js';
import { DEFAULT_LISTED_ADMIN_STATUSES } from '../inventory-admin-service.js';
import { bucketKeys } from '../inventory-dashboard-service.js';
import { scopeSql } from '../inventory-scope.js';

export const ADMIN_STATUSES = ['registration_pending', 'registered', 'deregistration_proposed', 'deregistered'];
export const STATUS_LABELS = { available: 'Disponible', assigned: 'Asignado', maintenance: 'En mantenimiento' };
// Same words as the Inventory admin status pill.
export const ADMIN_STATUS_LABELS = { registration_pending: 'Pendiente de alta', registered: 'Alta', deregistration_proposed: 'Propuesta de baja', deregistered: 'Baja' };
export const MAX_GROUPS = 50;
export const MAX_LIST = 50;
const MONTHS_DEFAULT = 12;
const MONTHS_MAX = 24;
const GROUP_COUNT_CAP = 5000;

// Only these filters exist for analytics: closed values, no free text.
export const analyticsFiltersSchema = z.object({
  categoryId: z.uuid().optional(),
  brandId: z.uuid().optional(),
  locationId: z.uuid().optional(),
  modelId: z.uuid().optional(),
  conditionId: z.uuid().optional(),
  areaId: z.union([z.uuid(), z.literal(AREA_NONE)]).optional(),
  status: z.enum(['available', 'assigned', 'maintenance']).optional(),
  // Default (absent): what the Inventory list shows (alta + propuesta de baja). 'all' includes bajas.
  adminStatus: z.enum([...ADMIN_STATUSES, 'all']).optional(),
  missingSerial: z.boolean().optional(),
  createdFrom: z.iso.date().optional(),
  createdTo: z.iso.date().optional(),
  // Exact identifier (case-insensitive), e.g. drilling into a repeated serial.
  serialNumber: z.string().trim().min(1).max(255).optional(),
  assetTag: z.string().trim().min(1).max(100).optional(),
  // fieldId::value of a custom field (CIA03).
  customField: z.string().trim().min(3).max(400).optional(),
}).strict();

// Grouping dimensions: a registered field each, never a column name from the caller.
export const GROUP_DIMENSIONS = {
  brand: { field: 'brandId', label: 'Marca', empty: 'Sin marca', table: 'invBrand' },
  category: { field: 'categoryId', label: 'Tipo', empty: 'Sin tipo', table: 'invCategory' },
  model: { field: 'model', label: 'Modelo', empty: 'Sin modelo' },
  location: { field: 'locationId', label: 'Ubicación', empty: 'Sin ubicación', table: 'invLocation' },
  area: { field: 'areaId', label: 'Área', empty: 'General', table: 'invArea' },
  status: { field: 'status', label: 'Estado', empty: 'Sin estado', labels: STATUS_LABELS },
  adminStatus: { field: 'adminStatus', label: 'Estado administrativo', empty: 'Sin estado', labels: ADMIN_STATUS_LABELS },
  createdMonth: { label: 'Mes de alta', series: true },
};
export const GROUP_KEYS = Object.keys(GROUP_DIMENSIONS);

export function analyticsWhere(companyId, filters = {}, scope = null) {
  const { adminStatus, ...rest } = filters;
  const admin = adminStatus === 'all' ? ADMIN_STATUSES : adminStatus ? [adminStatus] : DEFAULT_LISTED_ADMIN_STATUSES;
  return buildInventoryWhere(companyId, { ...rest, adminStatus: admin }, scope);
}

export async function countItems(prisma, where) {
  return prisma.invItem.count({ where });
}

async function labelsFor(prisma, companyId, dim, keys) {
  if (dim.labels) return new Map(keys.map((k) => [k, dim.labels[k] ?? k]));
  if (!dim.table) return new Map(keys.map((k) => [k, k]));
  const ids = keys.filter(Boolean);
  if (!ids.length) return new Map();
  const rows = await prisma[dim.table].findMany({ where: { companyId, id: { in: ids } }, select: { id: true, name: true } });
  return new Map(rows.map((r) => [r.id, r.name]));
}

// "YYYY-MM" months covered by the filters' creation range, or the last 12.
export function seriesMonths(filters = {}, now = new Date(), timeZone = getConfiguredTimeZone()) {
  if (!filters.createdFrom) return bucketKeys('month', MONTHS_DEFAULT, now, timeZone).map((k) => k.slice(0, 7));
  const [fy, fm] = filters.createdFrom.split('-').map(Number);
  const end = filters.createdTo ?? new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const [ty, tm] = end.split('-').map(Number);
  const out = [];
  for (let y = fy, m = fm; (y < ty || (y === ty && m <= tm)) && out.length < MONTHS_MAX; m += 1) {
    if (m > 12) { m = 1; y += 1; if (y > ty) break; }
    out.push(`${y}-${String(m).padStart(2, '0')}`);
  }
  return out;
}

async function monthSeries(prisma, { where, filters, timeZone }) {
  const months = seriesMonths(filters, new Date(), timeZone);
  const counts = await Promise.all(months.map((month) => {
    const [y, m] = month.split('-').map(Number);
    const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    return prisma.invItem.count({ where: { AND: [where, { createdAt: { gte: inventoryDayStart(`${month}-01`, 0, timeZone), lt: inventoryDayStart(next, 0, timeZone) } }] } });
  }));
  const total = await prisma.invItem.count({ where });
  return {
    kind: 'series', dimension: 'createdMonth', dimensionLabel: GROUP_DIMENSIONS.createdMonth.label, total,
    groups: months.map((month, i) => ({ key: month, label: month, count: counts[i] })),
    page: 1, limit: months.length, more: false, groupTotal: months.length,
  };
}

// -> { kind: 'groups'|'series', total, groups: [{ key, label, count }], page, limit, more, groupTotal }
// `more` says other groups exist beyond this page; groupTotal is capped at 5000 ("5000+").
export async function groupItems(prisma, { companyId, where, groupBy, filters = {}, page = 1, limit = 20, order = 'desc', timeZone = getConfiguredTimeZone() }) {
  const dim = GROUP_DIMENSIONS[groupBy];
  if (!dim) throw new Error('Dimension no permitida.');
  if (dim.series) return monthSeries(prisma, { where, filters, timeZone });
  const take = Math.min(Math.max(Number(limit) || 20, 1), MAX_GROUPS);
  const skip = (Math.max(Number(page) || 1, 1) - 1) * take;
  const [total, rows] = await Promise.all([
    prisma.invItem.count({ where }),
    prisma.invItem.groupBy({
      by: [dim.field], where, _count: { _all: true },
      orderBy: [{ _count: { id: order === 'asc' ? 'asc' : 'desc' } }, { [dim.field]: 'asc' }],
      skip, take: take + 1,
    }),
  ]);
  const more = rows.length > take;
  const shown = rows.slice(0, take);
  let groupTotal = skip + shown.length;
  if (more) {
    const all = await prisma.invItem.groupBy({ by: [dim.field], where, orderBy: { [dim.field]: 'asc' }, take: GROUP_COUNT_CAP + 1 });
    groupTotal = all.length;
  }
  const names = await labelsFor(prisma, companyId, dim, shown.map((r) => r[dim.field]));
  return {
    kind: 'groups', dimension: groupBy, dimensionLabel: dim.label, total,
    groups: shown.map((r) => {
      const key = r[dim.field] ?? null;
      return { key, label: key === null || key === '' ? dim.empty : (names.get(key) ?? key), count: r._count._all };
    }),
    page: Math.floor(skip / take) + 1, limit: take, more, groupTotal: Math.min(groupTotal, GROUP_COUNT_CAP), groupTotalCapped: groupTotal > GROUP_COUNT_CAP,
  };
}

export const toListRow = (r) => ({
  id: r.id, name: r.name, assetTag: r.assetTag, serialNumber: r.serialNumber, model: r.model,
  status: STATUS_LABELS[r.status] ?? r.status, adminStatus: ADMIN_STATUS_LABELS[r.adminStatus] ?? r.adminStatus,
  brand: r.brand?.name ?? null, category: r.category?.name ?? null, location: r.location?.name ?? null, area: r.area?.name ?? null,
  createdAt: r.createdAt,
});

export const LIST_SELECT = {
  id: true, name: true, assetTag: true, serialNumber: true, model: true, status: true, adminStatus: true, createdAt: true,
  brand: { select: { name: true } }, category: { select: { name: true } }, location: { select: { name: true } }, area: { select: { name: true } },
};

export async function listItems(prisma, { where, page = 1, limit = 20 }) {
  const take = Math.min(Math.max(Number(limit) || 20, 1), MAX_LIST);
  const skip = (Math.max(Number(page) || 1, 1) - 1) * take;
  const [total, rows] = await Promise.all([
    prisma.invItem.count({ where }),
    prisma.invItem.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip, take, select: LIST_SELECT }),
  ]);
  return {
    kind: 'list', total, page: Math.floor(skip / take) + 1, limit: take, more: skip + rows.length < total,
    rows: rows.map(toListRow),
  };
}

export const DUPLICATE_FIELDS = { serialNumber: { column: 'serial_number', label: 'Número de serie' }, assetTag: { column: 'asset_tag', label: 'Número de activo' } };

// Identifiers used by more than one active item the caller can see (trimmed, case-insensitive,
// the Inventory uniqueness rule). Items outside the caller's areas are not counted at all.
export async function duplicateIdentifiers(prisma, { companyId, field = 'serialNumber', adminStatus, scope, limit = MAX_GROUPS }) {
  const def = DUPLICATE_FIELDS[field];
  if (!def) throw new Error('Campo no permitido.');
  const statuses = adminStatus === 'all' ? ADMIN_STATUSES : adminStatus ? [adminStatus] : DEFAULT_LISTED_ADMIN_STATUSES;
  const col = Prisma.raw(def.column);
  const take = Math.min(Math.max(Number(limit) || MAX_GROUPS, 1), MAX_GROUPS);
  const rows = await prisma.$queryRaw`
    SELECT lower(btrim(${col})) AS key, min(btrim(${col})) AS label, count(*)::int AS count
    FROM inv_item
    WHERE company_id = ${companyId}::uuid AND enabled = true AND ${col} IS NOT NULL AND btrim(${col}) <> ''
      AND admin_status = ANY(${statuses}::text[]) AND ${scopeSql(scope)}
    GROUP BY 1 HAVING count(*) > 1
    ORDER BY 3 DESC, 1 ASC
    LIMIT ${take + 1}`;
  const more = rows.length > take;
  const groups = rows.slice(0, take).map((r) => ({ key: r.label, label: r.label, count: Number(r.count) }));
  return {
    kind: 'groups', dimension: field, dimensionLabel: def.label, duplicates: true,
    total: groups.reduce((s, g) => s + g.count, 0), groups, page: 1, limit: take, more, groupTotal: groups.length + (more ? 1 : 0), groupTotalCapped: more,
  };
}
