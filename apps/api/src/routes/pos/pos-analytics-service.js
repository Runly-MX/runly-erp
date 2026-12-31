// F05-A Commerce Analytics (contract analytics-v1; spec docs/superpowers/specs/2026-12-15-f05a-commerce-analytics-design.md).
// Read-only. One movements CTE (SALE lines, RETURN lines, CANCEL lines) feeds every report so aggregates and
// details cannot drift. Money is PostgreSQL numeric -> text -> Decimal; never a binary float.
import { Prisma } from '@prisma/client';
import { decimal } from './pos-contracts.js';
import { createPosPeople, personNameSql } from '../../services/pos-people.js';
import { PosServiceError } from './service-helpers.js';

const { sql, join, raw, empty } = Prisma;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_TZ = 'America/Mexico_City';
export const CONTRACT = 'analytics-v1';
export const EXPORT_ROW_CAP = 50000;
const MAX_DAYS = 366;
const bad = (message) => new PosServiceError(message, 400);
const money = (value) => decimal(value ?? 0).toFixed(2);
// Pure calendar arithmetic on YYYY-MM-DD (UTC only as a day counter, never a clock).
const addDays = (day, n) => { const d = new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`; };
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000) + 1;

// group -> SQL key over the movements row (whitelisted; user input never reaches raw()).
const KEYS = {
  day: "to_char(local_at,'YYYY-MM-DD')",
  week: "to_char(date_trunc('week',local_at),'YYYY-MM-DD')",
  month: "to_char(local_at,'YYYY-MM')",
  hour: "to_char(local_at,'HH24')",
  product: "COALESCE(product_id::text, 'custom:' || product_name)",
  category: "COALESCE(category_id::text,'none')",
  brand: "COALESCE(brand,'none')",
  outlet: 'outlet_id::text',
  terminal: "COALESCE(terminal_id::text,'none')",
  operator: 'operator_id::text',
  channel: 'channel',
};

export function parseFilters(query = {}, { today = new Date().toLocaleDateString('sv-SE') } = {}) {
  const to = query.to ?? today;
  const from = query.from ?? addDays(to, -29);
  if (!DAY.test(from) || !DAY.test(to) || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) throw bad('Periodo invalido.');
  if (from > to) throw bad('La fecha inicial es posterior a la final.');
  if (daysBetween(from, to) > MAX_DAYS) throw bad(`El periodo maximo es de ${MAX_DAYS} dias.`);
  const id = (name) => {
    const v = query[name];
    if (v == null || v === '') return null;
    if (!UUID.test(v)) throw bad(`Filtro ${name} invalido.`);
    return v.toLowerCase();
  };
  const group = query.group ?? 'day';
  if (!KEYS[group] && group !== 'payment') throw bad('Agrupacion invalida.');
  const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
  const pageSize = Math.min(200, Math.max(1, Number.parseInt(query.pageSize ?? '50', 10) || 50));
  const search = typeof query.search === 'string' ? query.search.trim().slice(0, 80) : '';
  return {
    from, to, group, page, pageSize, search,
    outletId: id('outletId'), terminalId: id('terminalId'), operatorId: id('operatorId'),
    categoryId: id('categoryId'), productId: id('productId'), paymentMethodId: id('paymentMethodId'),
    brand: typeof query.brand === 'string' && query.brand.trim() ? query.brand.trim().slice(0, 80) : null,
    lowOnly: query.lowOnly === 'true', noSalesOnly: query.noSalesOnly === 'true', lowRotationOnly: query.lowRotationOnly === 'true',
    channel: typeof query.channel === 'string' && /^[A-Z_]+\/[A-Z]+$/.test(query.channel) ? query.channel : null,
  };
}

// scopeProvider: an Edge reports its own authority and pending upstream work instead of the central inbox.
export function createPosAnalyticsService({ prisma, scopeProvider = null }) {
  const people = createPosPeople({ prisma });
  // Visibility: without `all` the actor only sees their own operations (aggregates, lists, details, exports alike).
  const ownOnly = (scope) => (scope.all ? empty : sql` AND operator_id = ${scope.actorId}::uuid`);

  function movementsCte(companyId, f) {
    const lo = new Date(`${addDays(f.from, -1)}T00:00:00Z`);
    const hi = new Date(`${addDays(f.to, 2)}T00:00:00Z`);
    const tz = sql`COALESCE(NULLIF(ou.timezone,''), ${DEFAULT_TZ})`;
    const payFilter = f.paymentMethodId
      ? sql` AND EXISTS (SELECT 1 FROM pos_payment pp WHERE pp.order_id = o.id AND pp.status = 'CAPTURED' AND pp.payment_method_id = ${f.paymentMethodId}::uuid)`
      : empty;
    return sql`
      m AS (
        SELECT 'SALE'::text AS kind, o.id AS order_id, NULL::uuid AS refund_id, l.id AS line_id,
               (o.paid_at AT TIME ZONE 'UTC') AT TIME ZONE ${tz} AS local_at,
               o.outlet_id, o.terminal_id, o.created_by_id AS operator_id,
               (o.sales_channel::text || '/' || o.source) AS channel,
               l.product_id, l.product_name, p.category_id, p.brand, l.quantity_unit AS unit, l.quantity AS qty,
               (l.total_amount - l.tax_amount + l.discount_amount) AS gross, l.discount_amount AS discount,
               (l.total_amount - l.tax_amount) AS net_after, l.tax_amount AS tax, l.total_amount AS total,
               (l.unit_cost IS NOT NULL) AS cost_known, l.unit_cost * l.quantity AS cost_total
        FROM pos_order o
        JOIN pos_outlet ou ON ou.id = o.outlet_id
        JOIN pos_order_line l ON l.order_id = o.id AND NOT l.voided
        LEFT JOIN catalog_product p ON p.id = l.product_id
        WHERE o.company_id = ${companyId}::uuid AND o.status IN ('PAID','REFUNDED')
          AND o.paid_at >= ${lo} AND o.paid_at < ${hi}${payFilter}
        UNION ALL
        SELECT CASE WHEN c.id IS NULL THEN 'RETURN' ELSE 'CANCEL' END, o.id, r.id, l.id,
               (r.created_at AT TIME ZONE 'UTC') AT TIME ZONE ${tz},
               o.outlet_id, o.terminal_id, o.created_by_id, (o.sales_channel::text || '/' || o.source),
               l.product_id, l.product_name, p.category_id, p.brand, l.quantity_unit, rl.quantity,
               0, 0, rl.subtotal_amount, rl.tax_amount, rl.amount, (l.unit_cost IS NOT NULL), l.unit_cost * rl.quantity
        FROM pos_refund r
        JOIN pos_refund_line rl ON rl.refund_id = r.id
        JOIN pos_order_line l ON l.id = rl.order_line_id
        JOIN pos_order o ON o.id = r.order_id
        JOIN pos_outlet ou ON ou.id = o.outlet_id
        LEFT JOIN catalog_product p ON p.id = l.product_id
        LEFT JOIN pos_sale_cancellation c ON c.refund_id = r.id
        WHERE r.company_id = ${companyId}::uuid AND r.created_at >= ${lo} AND r.created_at < ${hi}${payFilter}
      )`;
  }

  // Filters applied on m (dates are local days in the outlet timezone).
  function where(f, scope) {
    const parts = [sql`local_at >= ${f.from}::date AND local_at < (${f.to}::date + 1)`];
    if (f.outletId) parts.push(sql`outlet_id = ${f.outletId}::uuid`);
    if (f.terminalId) parts.push(sql`terminal_id = ${f.terminalId}::uuid`);
    if (f.operatorId) parts.push(sql`operator_id = ${f.operatorId}::uuid`);
    if (f.categoryId) parts.push(sql`category_id = ${f.categoryId}::uuid`);
    if (f.productId) parts.push(sql`product_id = ${f.productId}::uuid`);
    if (f.brand) parts.push(sql`brand = ${f.brand}`);
    if (f.channel) parts.push(sql`channel = ${f.channel}`);
    return sql`WHERE ${join(parts, ' AND ')}${ownOnly(scope)}`;
  }

  const COST_METRICS = sql`,
    COALESCE(SUM(net_after) FILTER (WHERE kind='SALE' AND cost_known),0)::text AS r_sale,
    COALESCE(SUM(cost_total) FILTER (WHERE kind='SALE' AND cost_known),0)::text AS c_sale,
    COALESCE(SUM(net_after) FILTER (WHERE kind='RETURN' AND cost_known),0)::text AS r_ret,
    COALESCE(SUM(cost_total) FILTER (WHERE kind='RETURN' AND cost_known),0)::text AS c_ret,
    COALESCE(SUM(net_after) FILTER (WHERE kind='CANCEL' AND cost_known),0)::text AS r_can,
    COALESCE(SUM(cost_total) FILTER (WHERE kind='CANCEL' AND cost_known),0)::text AS c_can`;
  const BASE_METRICS = sql`
    COALESCE(SUM(gross) FILTER (WHERE kind='SALE'),0)::text AS gross,
    COALESCE(SUM(discount) FILTER (WHERE kind='SALE'),0)::text AS discount,
    COALESCE(SUM(net_after) FILTER (WHERE kind='SALE'),0)::text AS after,
    COALESCE(SUM(tax) FILTER (WHERE kind='SALE'),0)::text AS tax,
    COALESCE(SUM(total) FILTER (WHERE kind='SALE'),0)::text AS total,
    COALESCE(SUM(net_after) FILTER (WHERE kind='RETURN'),0)::text AS ret_excl,
    COALESCE(SUM(tax) FILTER (WHERE kind='RETURN'),0)::text AS ret_tax,
    COALESCE(SUM(total) FILTER (WHERE kind='RETURN'),0)::text AS ret_total,
    COALESCE(SUM(net_after) FILTER (WHERE kind='CANCEL'),0)::text AS can_excl,
    COALESCE(SUM(tax) FILTER (WHERE kind='CANCEL'),0)::text AS can_tax,
    COALESCE(SUM(total) FILTER (WHERE kind='CANCEL'),0)::text AS can_total,
    COUNT(DISTINCT order_id) FILTER (WHERE kind='SALE')::int AS transactions,
    COUNT(DISTINCT refund_id) FILTER (WHERE kind='RETURN')::int AS return_docs,
    COUNT(DISTINCT refund_id) FILTER (WHERE kind='CANCEL')::int AS cancel_docs,
    COALESCE(SUM(qty) FILTER (WHERE kind='SALE'),0)::text AS qty_sold,
    COALESCE(SUM(qty) FILTER (WHERE kind<>'SALE'),0)::text AS qty_ret,
    MAX(product_name) AS pname`;
  // Cost columns are only part of the statement for actors with pos.analytics.costs: the data never leaves the database otherwise.
  const metrics = (scope) => sql`${BASE_METRICS}${scope.costs ? COST_METRICS : empty}`;

  function shape(r) {
    const net = decimal(r.after).minus(r.ret_excl).minus(r.can_excl);
    const netTax = decimal(r.tax).minus(r.ret_tax).minus(r.can_tax);
    const netTotal = net.plus(netTax);
    const netTx = r.transactions - r.cancel_docs;
    return {
      grossSales: money(r.gross), discounts: money(r.discount), salesAfterDiscounts: money(r.after), tax: money(r.tax), salesTotal: money(r.total),
      returns: { documents: r.return_docs, subtotal: money(r.ret_excl), tax: money(r.ret_tax), total: money(r.ret_total) },
      cancellations: { documents: r.cancel_docs, subtotal: money(r.can_excl), tax: money(r.can_tax), total: money(r.can_total) },
      netSales: money(net), netTax: money(netTax), netTotal: money(netTotal),
      transactions: r.transactions, cancelledTransactions: r.cancel_docs,
      avgTicket: netTx > 0 ? money(netTotal.div(netTx)) : null,
      ...(r.r_sale === undefined ? {} : { cost: profitOf(r, net) }),
    };
  }
  // Profit only over lines whose historical cost is known; coverage says how much of the net revenue that is.
  // A line without a stamped cost is UNKNOWN, never zero: it is left out of cost and of the revenue it is compared with.
  function profitOf(r, net) {
    const covered = decimal(r.r_sale).minus(r.r_ret).minus(r.r_can);
    const cost = decimal(r.c_sale).minus(r.c_ret).minus(r.c_can);
    const anyKnown = decimal(r.r_sale).gt(0) || decimal(r.r_ret).gt(0) || decimal(r.r_can).gt(0);
    const coverage = net.gt(0) ? covered.div(net).times(100) : null;
    const profit = anyKnown ? covered.minus(cost) : null;
    return {
      status: !anyKnown ? 'UNAVAILABLE' : coverage != null && coverage.gte(99.995) ? 'COMPLETE' : 'PARTIAL',
      coverage: coverage == null ? null : coverage.toFixed(2), coveredRevenue: money(covered), cost: anyKnown ? money(cost) : null,
      grossProfit: profit == null ? null : money(profit), margin: profit != null && covered.gt(0) ? profit.div(covered).times(100).toFixed(2) : null,
    };
  }
  const EMPTY = { gross: 0, discount: 0, after: 0, tax: 0, total: 0, ret_excl: 0, ret_tax: 0, ret_total: 0, can_excl: 0, can_tax: 0, can_total: 0, transactions: 0, return_docs: 0, cancel_docs: 0 };

  async function names(companyId, rows, key, table, column) {
    const ids = [...new Set(rows.map((r) => r[key]).filter((v) => v && UUID.test(v)))];
    if (!ids.length) return new Map();
    const found = await prisma.$queryRaw(sql`SELECT id::text AS id, ${raw(column)} AS name FROM ${raw(table)} WHERE id IN (${join(ids.map((i) => sql`${i}::uuid`))}) AND company_id = ${companyId}::uuid`);
    return new Map(found.map((r) => [r.id, r.name]));
  }
  async function labelRows(companyId, group, rows) {
    const lookup = group === 'brand' ? null : { outlet: ['pos_outlet', 'name'], terminal: ['pos_terminal', 'name'], category: ['catalog_category', 'name'] }[group];
    if (group !== 'operator' && !lookup) return group === 'brand' ? rows.map((r) => ({ ...r, label: r.key === 'none' ? 'Sin marca' : r.key })) : rows;
    const map = group === 'operator' ? await people.personNames(companyId, rows.map((r) => r.key).filter((k) => UUID.test(k ?? '')))
      : await names(companyId, rows, 'key', lookup[0], lookup[1]);
    return rows.map((r) => ({ ...r, label: map.get(r.key) ?? (r.key === 'none' ? (group === 'brand' ? 'Sin marca' : 'Sin asignar') : r.key) }));
  }

  async function pending(companyId) {
    const [r] = await prisma.$queryRaw(sql`
      SELECT COUNT(*) FILTER (WHERE state NOT IN ('APPLIED','DUPLICATE','REJECTED_INTEGRITY'))::int AS pending,
             COUNT(*) FILTER (WHERE state = 'REJECTED_INTEGRITY')::int AS rejected,
             MAX(applied_at) AS last_sync
      FROM pos_commerce_inbox WHERE company_id = ${companyId}::uuid`);
    return { pendingSync: r.pending, rejectedSync: r.rejected, lastSyncAt: r.last_sync ? new Date(r.last_sync).toISOString() : null };
  }
  async function scopeInfo(companyId, scope, f) {
    const p = scopeProvider ? await scopeProvider() : { kind: 'CENTRAL', ...(await pending(companyId)) };
    return { generatedAt: new Date().toISOString(), rejectedSync: 0, ...p, partial: Boolean(p.partial) || p.pendingSync > 0 || !scope.all, restrictedToOwn: !scope.all, period: { from: f.from, to: f.to } };
  }

  async function totals(companyId, f, scope) {
    const [r] = await prisma.$queryRaw(sql`WITH ${movementsCte(companyId, f)} SELECT ${metrics(scope)} FROM m ${where(f, scope)}`);
    return shape(r ?? EMPTY);
  }

  async function overview(companyId, rawFilters, scope) {
    const f = parseFilters(rawFilters);
    const span = daysBetween(f.from, f.to);
    const prev = { ...f, from: addDays(f.from, -span), to: addDays(f.from, -1) };
    // One pass over m for every breakdown (materialized CTE + UNION ALL); totals are the sum of the per-day rows
    // (each sale / return / cancellation belongs to exactly one local day), so the ledger is scanned once.
    const dims = { ...KEYS, unit: 'unit' };
    const branches = ['day', 'product', 'category', 'outlet', 'terminal', 'unit'].map((g) =>
      sql`SELECT ${g}::text AS dim, ${raw(dims[g])} AS key, ${metrics(scope)} FROM f GROUP BY 2`);
    const [rows, previous, payments] = await Promise.all([
      prisma.$queryRaw(sql`WITH ${movementsCte(companyId, f)}, f AS MATERIALIZED (SELECT * FROM m ${where(f, scope)}) ${join(branches, ' UNION ALL ')}`),
      totals(companyId, prev, scope), paymentBreakdown(companyId, f, scope),
    ]);
    const by = (dim) => rows.filter((r) => r.dim === dim).map((r) => ({ key: r.key, ...shape(r) }));
    const sumDays = rows.filter((r) => r.dim === 'day').reduce((acc, r) => {
      for (const k of Object.keys(EMPTY)) acc[k] = decimal(acc[k]).plus(r[k]).toString();
      if (scope.costs) for (const k of ['r_sale', 'c_sale', 'r_ret', 'c_ret', 'r_can', 'c_can']) acc[k] = decimal(acc[k] ?? 0).plus(r[k]).toString();
      return acc;
    }, { ...EMPTY });
    for (const k of ['transactions', 'return_docs', 'cancel_docs']) sumDays[k] = Number(sumDays[k]);
    const current = shape(sumDays);
    const rank = (list) => [...list].sort((a, b) => decimal(b.netTotal).comparedTo(a.netTotal));
    const top = rank(by('product')).slice(0, 10);
    const pn = new Map(rows.filter((r) => r.dim === 'product').map((r) => [r.key, r.pname]));
    const units = rows.filter((r) => r.dim === 'unit');
    return {
      contract: CONTRACT, filters: f, scope: await scopeInfo(companyId, scope, f),
      current, previous, previousPeriod: { from: prev.from, to: prev.to },
      series: by('day').sort((a, b) => a.key.localeCompare(b.key)),
      topProducts: top.map((r) => ({ ...r, label: pn.get(r.key) ?? r.key })),
      categories: await labelRows(companyId, 'category', rank(by('category'))),
      outlets: await labelRows(companyId, 'outlet', rank(by('outlet'))),
      terminals: await labelRows(companyId, 'terminal', rank(by('terminal'))),
      payments, quantities: units.map((u) => ({ unit: u.key, sold: decimal(u.qty_sold).toFixed(3), returned: decimal(u.qty_ret).toFixed(3), net: decimal(u.qty_sold).minus(u.qty_ret).toFixed(3) })).sort((a, b) => a.unit.localeCompare(b.unit)),
      ...(scope.costs ? { cost: current.cost } : {}),
    };
  }

  // Collections by method (captured payments dated by paid_at) and money returned by method (dated by the refund).
  async function paymentBreakdown(companyId, f, scope) {
    const lo = new Date(`${addDays(f.from, -1)}T00:00:00Z`), hi = new Date(`${addDays(f.to, 2)}T00:00:00Z`);
    const own = scope.all ? empty : sql` AND o.created_by_id = ${scope.actorId}::uuid`;
    const loc = (col) => sql`((${raw(col)} AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(NULLIF(ou.timezone,''), ${DEFAULT_TZ}))`;
    const sel = (extra) => sql`${f.outletId ? sql` AND o.outlet_id = ${f.outletId}::uuid` : empty}${f.terminalId ? sql` AND o.terminal_id = ${f.terminalId}::uuid` : empty}${f.operatorId ? sql` AND o.created_by_id = ${f.operatorId}::uuid` : empty}${extra}`;
    const rows = await prisma.$queryRaw(sql`
      WITH c AS (
        SELECT pp.payment_method_id, pm.name, pm.kind, pp.amount AS collected, 0::numeric AS refunded
        FROM pos_payment pp JOIN pos_order o ON o.id = pp.order_id JOIN pos_outlet ou ON ou.id = o.outlet_id
        JOIN pos_payment_method pm ON pm.id = pp.payment_method_id
        WHERE pp.company_id = ${companyId}::uuid AND pp.status = 'CAPTURED' AND pp.paid_at >= ${lo} AND pp.paid_at < ${hi}
          AND ${loc('pp.paid_at')} >= ${f.from}::date AND ${loc('pp.paid_at')} < (${f.to}::date + 1)${own}${sel(f.paymentMethodId ? sql` AND pp.payment_method_id = ${f.paymentMethodId}::uuid` : empty)}
        UNION ALL
        SELECT pp.payment_method_id, pm.name, pm.kind, 0, rp.amount
        FROM pos_refund_payment rp JOIN pos_refund r ON r.id = rp.refund_id JOIN pos_payment pp ON pp.id = rp.payment_id
        JOIN pos_order o ON o.id = r.order_id JOIN pos_outlet ou ON ou.id = o.outlet_id JOIN pos_payment_method pm ON pm.id = pp.payment_method_id
        WHERE r.company_id = ${companyId}::uuid AND r.created_at >= ${lo} AND r.created_at < ${hi}
          AND ${loc('r.created_at')} >= ${f.from}::date AND ${loc('r.created_at')} < (${f.to}::date + 1)${own}${sel(f.paymentMethodId ? sql` AND pp.payment_method_id = ${f.paymentMethodId}::uuid` : empty)}
      )
      SELECT payment_method_id::text AS id, MAX(name) AS name, MAX(kind) AS kind,
             SUM(collected)::text AS collected, SUM(refunded)::text AS refunded, (SUM(collected) - SUM(refunded))::text AS net
      FROM c GROUP BY payment_method_id ORDER BY SUM(collected) - SUM(refunded) DESC`);
    return rows.map((r) => ({ id: r.id, name: r.name, kind: r.kind, collected: money(r.collected), refunded: money(r.refunded), net: money(r.net) }));
  }

  async function sales(companyId, rawFilters, scope, listOpts = {}) {
    const f = parseFilters(rawFilters);
    const limit = listOpts.limit ?? f.pageSize, offset = listOpts.limit ? 0 : (f.page - 1) * f.pageSize;
    if (f.group === 'payment') {
      const rows = await paymentBreakdown(companyId, f, scope);
      return { contract: CONTRACT, filters: f, scope: await scopeInfo(companyId, scope, f), group: 'payment', rows: rows.map((r) => ({ key: r.id, label: r.name, ...r })), total: rows.length };
    }
    const key = KEYS[f.group];
    const searchPart = f.search && ['product', 'category'].includes(f.group) ? sql` AND product_name ILIKE ${`%${f.search.replace(/[%_\\]/g, '\\$&')}%`}` : empty;
    const rows = await prisma.$queryRaw(sql`
      WITH ${movementsCte(companyId, f)}, f AS MATERIALIZED (SELECT * FROM m ${where(f, scope)}${searchPart}),
      a AS (SELECT ${raw(key)} AS key, ${metrics(scope)} FROM f GROUP BY 1),
      u AS (SELECT key, jsonb_object_agg(unit, q) AS quantities FROM (
              SELECT ${raw(key)} AS key, unit, (COALESCE(SUM(qty) FILTER (WHERE kind='SALE'),0) - COALESCE(SUM(qty) FILTER (WHERE kind<>'SALE'),0))::text AS q
              FROM f GROUP BY 1, 2) x GROUP BY key)
      SELECT a.*, u.quantities, COUNT(*) OVER()::int AS n FROM a LEFT JOIN u USING (key)
      ORDER BY ${['day', 'week', 'month', 'hour'].includes(f.group) ? sql`a.key` : sql`(a.after::numeric) DESC, a.key`}
      LIMIT ${limit} OFFSET ${offset}`);
    const labelled = await labelRows(companyId, f.group, rows.map((r) => ({ ...r, label: f.group === 'product' ? r.pname : r.key })));
    return {
      contract: CONTRACT, filters: f, scope: await scopeInfo(companyId, scope, f), group: f.group,
      rows: labelled.map((r) => ({ key: r.key, label: r.label, quantities: r.quantities ?? {}, ...shape(r) })),
      total: rows[0]?.n ?? 0, totals: await totals(companyId, f, scope),
    };
  }

  // ---- documents -----------------------------------------------------------------------------------------------
  const FOLIO = sql`(SELECT folio_text FROM pos_receipt rc WHERE rc.order_id = o.id AND rc.folio_text IS NOT NULL ORDER BY rc.created_at, rc.receipt_number LIMIT 1)`;
  function orderWhere(companyId, f, scope, dateCol) {
    const tz = sql`COALESCE(NULLIF(ou.timezone,''), ${DEFAULT_TZ})`;
    const parts = [sql`o.company_id = ${companyId}::uuid`,
      sql`((${raw(dateCol)} AT TIME ZONE 'UTC') AT TIME ZONE ${tz}) >= ${f.from}::date AND ((${raw(dateCol)} AT TIME ZONE 'UTC') AT TIME ZONE ${tz}) < (${f.to}::date + 1)`];
    if (f.outletId) parts.push(sql`o.outlet_id = ${f.outletId}::uuid`);
    if (f.terminalId) parts.push(sql`o.terminal_id = ${f.terminalId}::uuid`);
    if (f.operatorId) parts.push(sql`o.created_by_id = ${f.operatorId}::uuid`);
    if (f.channel) parts.push(sql`(o.sales_channel::text || '/' || o.source) = ${f.channel}`);
    if (f.paymentMethodId) parts.push(sql`EXISTS (SELECT 1 FROM pos_payment pp WHERE pp.order_id = o.id AND pp.status='CAPTURED' AND pp.payment_method_id = ${f.paymentMethodId}::uuid)`);
    if (f.productId) parts.push(sql`EXISTS (SELECT 1 FROM pos_order_line pl WHERE pl.order_id = o.id AND pl.product_id = ${f.productId}::uuid)`);
    if (!scope.all) parts.push(sql`o.created_by_id = ${scope.actorId}::uuid`);
    if (f.search) {
      const like = `%${f.search.replace(/[%_\\]/g, '\\$&')}%`;
      parts.push(sql`(o.order_number::text = ${f.search} OR ${FOLIO} ILIKE ${like} OR o.customer_name ILIKE ${like})`);
    }
    return join(parts, ' AND ');
  }
  const orderBy = (query, allowed, fallback) => {
    const col = allowed[query.sort] ?? fallback;
    return raw(`${col} ${query.dir === 'asc' ? 'ASC' : 'DESC'}`);
  };

  async function transactions(companyId, rawFilters, scope, listOpts = {}) {
    const f = parseFilters(rawFilters);
    const limit = listOpts.limit ?? f.pageSize, offset = listOpts.limit ? 0 : (f.page - 1) * f.pageSize;
    const rows = await prisma.$queryRaw(sql`
      SELECT o.id::text AS id, o.order_number, ${FOLIO} AS folio, o.paid_at, ou.name AS outlet, t.name AS terminal, ${personNameSql(sql`o.created_by_id`, companyId)} AS operator,
             o.sales_channel::text AS channel, o.source, o.status::text AS status, o.currency,
             o.total_amount::text AS total, o.tax_amount::text AS tax,
             COALESCE((SELECT SUM(discount_amount) FROM pos_order_line d WHERE d.order_id = o.id AND NOT d.voided),0)::text AS discount,
             COALESCE((SELECT SUM(rl.amount) FROM pos_refund r JOIN pos_refund_line rl ON rl.refund_id = r.id WHERE r.order_id = o.id
                       AND NOT EXISTS (SELECT 1 FROM pos_sale_cancellation c WHERE c.refund_id = r.id)),0)::text AS returned,
             (SELECT c.created_at FROM pos_sale_cancellation c WHERE c.order_id = o.id) AS cancelled_at,
             COUNT(*) OVER()::int AS n
      FROM pos_order o JOIN pos_outlet ou ON ou.id = o.outlet_id LEFT JOIN pos_terminal t ON t.id = o.terminal_id
      WHERE o.status IN ('PAID','REFUNDED') AND ${orderWhere(companyId, f, scope, 'o.paid_at')}
      ORDER BY ${orderBy(listOpts.query ?? {}, { paidAt: 'o.paid_at', total: 'o.total_amount', number: 'o.order_number' }, 'o.paid_at')}, o.id DESC
      LIMIT ${limit} OFFSET ${offset}`);
    return {
      contract: CONTRACT, filters: f, scope: await scopeInfo(companyId, scope, f), total: rows[0]?.n ?? 0,
      rows: rows.map((r) => ({ id: r.id, orderNumber: r.order_number, folio: r.folio, paidAt: r.paid_at, outlet: r.outlet, terminal: r.terminal, operator: r.operator,
        channel: r.channel, source: r.source, status: r.cancelled_at ? 'CANCELLED' : r.status, currency: r.currency, total: money(r.total), tax: money(r.tax),
        discount: money(r.discount), returned: money(r.returned), cancelledAt: r.cancelled_at })),
    };
  }

  async function transactionDetail(companyId, id, scope) {
    if (!UUID.test(id)) throw bad('Venta invalida.');
    const order = await prisma.posOrder.findFirst({ where: { id, companyId, ...(scope.all ? {} : { createdById: scope.actorId }), ...(scope.outletId ? { outletId: scope.outletId } : {}), status: { in: ['PAID', 'REFUNDED'] } },
      include: { lines: { where: { voided: false }, orderBy: { createdAt: 'asc' } }, payments: { include: { paymentMethod: true } }, refunds: { include: { lines: true, payments: true }, orderBy: { createdAt: 'asc' } } } });
    if (!order) throw new PosServiceError('Venta no encontrada.', 404);
    const cancellation = await prisma.posSaleCancellation.findFirst({ where: { orderId: id, companyId } });
    return {
      contract: CONTRACT,
      sale: { id: order.id, orderNumber: order.orderNumber, paidAt: order.paidAt, currency: order.currency, source: order.source, channel: order.salesChannel,
        total: money(order.totalAmount), tax: money(order.taxAmount), paid: money(order.paidAmount), refunded: money(order.refundedAmount) },
      lines: order.lines.map((l) => ({ id: l.id, name: l.productName, sku: l.sku, quantity: l.quantity.toString(), unit: l.quantityUnit, unitPrice: money(l.unitPrice),
        discount: money(l.discountAmount), tax: money(l.taxAmount), total: money(l.totalAmount), returnedQuantity: l.returnedQuantity.toString() })),
      payments: order.payments.filter((p) => p.status === 'CAPTURED').map((p) => ({ id: p.id, method: p.paymentMethod.name, kind: p.paymentMethod.kind, amount: money(p.amount), paidAt: p.paidAt })),
      refunds: order.refunds.map((r) => ({ id: r.id, kind: cancellation?.refundId === r.id ? 'CANCELLATION' : 'RETURN', amount: money(r.amount), reason: r.reason, createdAt: r.createdAt })),
      cancellation: cancellation ? { id: cancellation.id, reason: cancellation.reason, createdAt: cancellation.createdAt, folio: cancellation.folioText } : null,
    };
  }

  // kind: 'RETURN' | 'CANCEL'. A cancellation never shows up in the returns list and vice versa.
  async function refundDocuments(companyId, rawFilters, scope, kind, listOpts = {}) {
    const f = parseFilters(rawFilters);
    const limit = listOpts.limit ?? f.pageSize, offset = listOpts.limit ? 0 : (f.page - 1) * f.pageSize;
    const isCancel = kind === 'CANCEL';
    const rows = await prisma.$queryRaw(sql`
      SELECT r.id::text AS id, r.created_at, r.reason, r.reason_code, r.folio_text AS refund_folio, ${FOLIO} AS sale_folio, o.id::text AS order_id, o.order_number,
             o.paid_at AS sale_at, ou.name AS outlet, t.name AS terminal, ${personNameSql(sql`o.created_by_id`, companyId)} AS sale_operator, ${personNameSql(sql`r.created_by_id`, companyId)} AS document_operator,
             r.amount::text AS amount,
             COALESCE((SELECT SUM(rl.tax_amount) FROM pos_refund_line rl WHERE rl.refund_id = r.id),0)::text AS tax,
             (SELECT jsonb_object_agg(unit, q) FROM (SELECT l.quantity_unit AS unit, SUM(rl.quantity)::text AS q FROM pos_refund_line rl
                JOIN pos_order_line l ON l.id = rl.order_line_id WHERE rl.refund_id = r.id GROUP BY 1) x) AS quantities,
             NOT EXISTS (SELECT 1 FROM pos_order_line l WHERE l.order_id = o.id AND NOT l.voided
               AND l.quantity <> COALESCE((SELECT rl.quantity FROM pos_refund_line rl WHERE rl.refund_id = r.id AND rl.order_line_id = l.id),0)) AS is_total,
             COUNT(*) OVER()::int AS n
      FROM pos_refund r JOIN pos_order o ON o.id = r.order_id JOIN pos_outlet ou ON ou.id = o.outlet_id
      LEFT JOIN pos_terminal t ON t.id = o.terminal_id
      WHERE EXISTS (SELECT 1 FROM pos_refund_line x WHERE x.refund_id = r.id)
        AND ${isCancel ? sql`EXISTS` : sql`NOT EXISTS`} (SELECT 1 FROM pos_sale_cancellation c WHERE c.refund_id = r.id)
        AND ${orderWhere(companyId, f, scope, 'r.created_at')}
      ORDER BY ${orderBy(listOpts.query ?? {}, { createdAt: 'r.created_at', amount: 'r.amount' }, 'r.created_at')}, r.id DESC
      LIMIT ${limit} OFFSET ${offset}`);
    return {
      contract: CONTRACT, filters: f, scope: await scopeInfo(companyId, scope, f), kind, total: rows[0]?.n ?? 0,
      note: 'Fecha de la operacion; la venta original conserva su propia fecha.',
      rows: rows.map((r) => ({ id: r.id, createdAt: r.created_at, reason: r.reason, reasonCode: r.reason_code, folio: r.refund_folio, saleFolio: r.sale_folio, orderId: r.order_id,
        orderNumber: r.order_number, saleAt: r.sale_at, outlet: r.outlet, terminal: r.terminal, saleOperator: r.sale_operator, documentOperator: r.document_operator,
        amount: money(r.amount), tax: money(r.tax), quantities: r.quantities ?? {}, coverage: r.is_total ? 'TOTAL' : 'PARTIAL' })),
    };
  }

  // ---- cash ----------------------------------------------------------------------------------------------------
  async function cash(companyId, rawFilters, scope, listOpts = {}) {
    const f = parseFilters(rawFilters);
    const limit = listOpts.limit ?? f.pageSize, offset = listOpts.limit ? 0 : (f.page - 1) * f.pageSize;
    const tz = sql`COALESCE(NULLIF(ou.timezone,''), ${DEFAULT_TZ})`;
    const parts = [sql`s.company_id = ${companyId}::uuid`,
      sql`((s.opened_at AT TIME ZONE 'UTC') AT TIME ZONE ${tz}) >= ${f.from}::date AND ((s.opened_at AT TIME ZONE 'UTC') AT TIME ZONE ${tz}) < (${f.to}::date + 1)`];
    if (f.outletId) parts.push(sql`s.outlet_id = ${f.outletId}::uuid`);
    if (f.terminalId) parts.push(sql`s.terminal_id = ${f.terminalId}::uuid`);
    if (f.operatorId) parts.push(sql`s.opened_by_id = ${f.operatorId}::uuid`);
    if (!scope.all) parts.push(sql`s.opened_by_id = ${scope.actorId}::uuid`);
    const rows = await prisma.$queryRaw(sql`
      SELECT s.id::text AS id, s.status::text AS status, s.opened_at, s.closed_at, ou.name AS outlet, t.name AS terminal, ${personNameSql(sql`s.opened_by_id`, companyId)} AS opened_by, ${personNameSql(sql`s.closed_by_id`, companyId)} AS closed_by,
             s.opening_cash_amount::text AS opening, s.expected_cash_amount::text AS stored_expected, s.counted_cash_amount::text AS counted, s.difference_amount::text AS difference,
             COALESCE(p.cash,0)::text AS cash_sales, COALESCE(p.other,0)::text AS other_sales,
             COALESCE(m.cash_in,0)::text AS cash_in, COALESCE(m.cash_out,0)::text AS cash_out, COALESCE(m.deliveries,0)::text AS deliveries, COALESCE(m.refund_out,0)::text AS refund_out,
             (s.opening_cash_amount + COALESCE(p.cash,0) + COALESCE(m.cash_in,0) - COALESCE(m.cash_out,0) + COALESCE(m.deliveries,0) - COALESCE(m.refund_out,0))::text AS expected,
             COALESCE(rf.cancel_total,0)::text AS cancelled_total, COALESCE(rf.return_total,0)::text AS returned_total,
             COUNT(*) OVER()::int AS n
      FROM pos_session s JOIN pos_outlet ou ON ou.id = s.outlet_id JOIN pos_terminal t ON t.id = s.terminal_id
      LEFT JOIN LATERAL (SELECT SUM(pp.amount) FILTER (WHERE pm.kind = 'CASH') AS cash, SUM(pp.amount) FILTER (WHERE pm.kind <> 'CASH') AS other
                         FROM pos_payment pp JOIN pos_payment_method pm ON pm.id = pp.payment_method_id WHERE pp.session_id = s.id AND pp.status = 'CAPTURED') p ON true
      LEFT JOIN LATERAL (SELECT SUM(amount) FILTER (WHERE kind='IN') AS cash_in, SUM(amount) FILTER (WHERE kind='OUT') AS cash_out,
                                SUM(amount) FILTER (WHERE kind='WAITER_DELIVERY') AS deliveries, SUM(amount) FILTER (WHERE kind='REFUND_OUT') AS refund_out
                         FROM pos_cash_movement cm WHERE cm.session_id = s.id) m ON true
      LEFT JOIN LATERAL (SELECT SUM(r.amount) FILTER (WHERE c.id IS NOT NULL) AS cancel_total, SUM(r.amount) FILTER (WHERE c.id IS NULL) AS return_total
                         FROM pos_refund r LEFT JOIN pos_sale_cancellation c ON c.refund_id = r.id WHERE r.session_id = s.id) rf ON true
      WHERE ${join(parts, ' AND ')}
      ORDER BY s.opened_at DESC, s.id DESC LIMIT ${limit} OFFSET ${offset}`);
    return {
      contract: CONTRACT, filters: f, scope: await scopeInfo(companyId, scope, f), total: rows[0]?.n ?? 0,
      note: 'Efectivo esperado = apertura + cobros en efectivo + entradas - salidas + entregas de mesero - devoluciones en efectivo.',
      rows: rows.map((r) => ({
        id: r.id, status: r.status, openedAt: r.opened_at, closedAt: r.closed_at, outlet: r.outlet, terminal: r.terminal, openedBy: r.opened_by, closedBy: r.closed_by,
        opening: money(r.opening), cashSales: money(r.cash_sales), otherSales: money(r.other_sales), cashIn: money(r.cash_in), cashOut: money(r.cash_out),
        deliveries: money(r.deliveries), refundOut: money(r.refund_out), expected: money(r.status === 'OPEN' || r.stored_expected == null ? r.expected : r.stored_expected),
        counted: r.counted == null ? null : money(r.counted), difference: r.difference == null ? null : money(r.difference),
        returnedTotal: money(r.returned_total), cancelledTotal: money(r.cancelled_total),
        consistent: r.status === 'OPEN' || r.stored_expected == null || money(r.stored_expected) === money(r.expected),
      })),
    };
  }

  // ---- inventory -----------------------------------------------------------------------------------------------
  // Current figures (not historical). Delegation is carved out of the outlet balance: shown as a part of it, never added.
  // Value = balance x the cost effective NOW (current valuation, not a historical one); only for actors with pos.analytics.costs.
  async function inventory(companyId, rawFilters, scope, listOpts = {}) {
    const f = parseFilters(rawFilters);
    if (!scope.all) throw new PosServiceError('El inventario consolidado requiere acceso a todas las sucursales.', 403);
    const like = f.search ? `%${f.search.replace(/[%_\\]/g, '\\$&')}%` : null;
    const limit = listOpts.limit ?? f.pageSize, offset = listOpts.limit ? 0 : (f.page - 1) * f.pageSize;
    const costCols = scope.costs
      ? sql`, cst.unit_cost::text AS unit_cost, (COALESCE(b.stock, 0) * cst.unit_cost)::text AS value`
      : sql`, NULL::text AS unit_cost, NULL::text AS value`;
    const costJoin = scope.costs
      ? sql`LEFT JOIN LATERAL (SELECT c.unit_cost FROM catalog_product_cost c WHERE c.company_id = p.company_id AND c.product_id = p.id AND c.variant_id IS NULL
              AND (c.outlet_id IS NULL ${f.outletId ? sql`OR c.outlet_id = ${f.outletId}::uuid` : empty}) AND c.effective_from <= now()
              ORDER BY (c.outlet_id IS NOT NULL) DESC, c.effective_from DESC, c.created_at DESC LIMIT 1) cst ON true`
      : empty;
    const having = [];
    if (f.lowOnly) having.push(sql`x.min_stock IS NOT NULL AND x.stock <= x.min_stock`);
    if (f.noSalesOnly) having.push(sql`x.no_sales`);
    if (f.lowRotationOnly) having.push(sql`NOT x.no_sales AND x.stock > 0 AND x.sold * 10 <= x.stock`);
    const rows = await prisma.$queryRaw(sql`
      WITH ${movementsCte(companyId, f)},
      sold AS (SELECT product_id, unit, COALESCE(SUM(qty) FILTER (WHERE kind='SALE'),0) - COALESCE(SUM(qty) FILTER (WHERE kind<>'SALE'),0) AS net_qty
               FROM m ${where(f, scope)} AND product_id IS NOT NULL GROUP BY 1, 2),
      bal AS (SELECT product_id, SUM(quantity) AS stock FROM catalog_stock_balance WHERE company_id = ${companyId}::uuid AND scope = 'OUTLET'
              ${f.outletId ? sql`AND outlet_id = ${f.outletId}::uuid` : empty} GROUP BY 1),
      del AS (SELECT product_id, SUM(assigned - consumed) AS delegated FROM pos_terminal_stock_quota WHERE company_id = ${companyId}::uuid AND status = 'ACTIVE'
              ${f.outletId ? sql`AND outlet_id = ${f.outletId}::uuid` : empty} GROUP BY 1),
      x AS (
        SELECT p.id, p.name, p.sku, p.brand, p.quantity_unit AS unit, p.min_stock, c.name AS category,
               COALESCE(b.stock, 0) AS stock, COALESCE(d.delegated, 0) AS delegated, COALESCE(s.net_qty, 0) AS sold, (s.product_id IS NULL) AS no_sales
               ${costCols}
        FROM catalog_product p LEFT JOIN catalog_category c ON c.id = p.category_id LEFT JOIN bal b ON b.product_id = p.id LEFT JOIN del d ON d.product_id = p.id
        LEFT JOIN sold s ON s.product_id = p.id AND s.unit = p.quantity_unit ${costJoin}
        WHERE p.company_id = ${companyId}::uuid AND p.enabled AND p.pos_enabled AND p.track_stock
          ${f.categoryId ? sql`AND p.category_id = ${f.categoryId}::uuid` : empty}${f.productId ? sql`AND p.id = ${f.productId}::uuid` : empty}${f.brand ? sql`AND p.brand = ${f.brand}` : empty}
          ${like ? sql`AND (p.name ILIKE ${like} OR p.sku ILIKE ${like} OR p.brand ILIKE ${like})` : empty})
      SELECT x.*, (x.stock - x.delegated)::text AS available_central, COUNT(*) OVER()::int AS n,
             (SELECT COALESCE(SUM(value::numeric), 0)::text FROM x y WHERE y.value IS NOT NULL) AS total_value,
             (SELECT COUNT(*) FROM x y WHERE y.stock > 0 AND y.unit_cost IS NULL)::int AS uncosted
      FROM x ${having.length ? sql`WHERE ${join(having, ' AND ')}` : empty}
      ORDER BY x.no_sales DESC, x.name, x.id LIMIT ${limit} OFFSET ${offset}`);
    const first = rows[0];
    return {
      contract: CONTRACT, filters: f, scope: await scopeInfo(companyId, scope, f), total: first?.n ?? 0, asOf: new Date().toISOString(),
      note: 'Existencias, delegacion y valor son valores actuales, no historicos. La delegacion forma parte de la existencia de la sucursal; no se suma.',
      valuation: scope.costs ? { status: first ? (first.uncosted === 0 ? 'COMPLETE' : 'PARTIAL') : 'UNAVAILABLE', totalValue: money(first?.total_value ?? 0), productsWithoutCost: first?.uncosted ?? 0 } : undefined,
      rows: rows.map((r) => ({ id: r.id, name: r.name, sku: r.sku, brand: r.brand, unit: r.unit, category: r.category, stock: decimal(r.stock).toFixed(3), delegated: decimal(r.delegated).toFixed(3),
        availableCentral: decimal(r.available_central).toFixed(3), soldInPeriod: decimal(r.sold).toFixed(3), noSales: r.no_sales,
        minStock: r.min_stock == null ? null : decimal(r.min_stock).toFixed(3), low: r.min_stock != null && decimal(r.stock).lte(r.min_stock),
        lowRotation: !r.no_sales && decimal(r.stock).gt(0) && decimal(r.sold).times(10).lte(r.stock),
        ...(scope.costs ? { unitCost: r.unit_cost == null ? null : decimal(r.unit_cost).toFixed(4), value: r.value == null ? null : money(r.value) } : {}) })),
    };
  }

  async function profitability(companyId, rawFilters, scope, listOpts = {}) {
    if (!scope.costs) throw new PosServiceError('Sin permiso para ver costos.', 403);
    const f = parseFilters(rawFilters);
    const s = await sales(companyId, { ...rawFilters, group: ['product', 'category', 'brand', 'outlet'].includes(rawFilters.group) ? rawFilters.group : 'product' }, scope, listOpts);
    return { contract: CONTRACT, filters: f, scope: s.scope, group: s.group, total: s.total, totals: s.totals,
      note: 'Utilidad bruta = ingreso neto sin impuestos - costo historico de las lineas con costo conocido. Las lineas sin costo no se consideran cero: bajan la cobertura.',
      rows: s.rows.map((r) => ({ key: r.key, label: r.label, netSales: r.netSales, cost: r.cost })) };
  }

  // ---- waste (merma) -------------------------------------------------------------------------------------------
  // Outflows registered as `WASTE` stock movements (closed reason code). Value = quantity x the cost effective on the movement date, only for
  // actors with pos.analytics.costs; lines without a known cost are counted apart (never valued as zero).
  async function waste(companyId, rawFilters, scope, listOpts = {}) {
    const f = parseFilters(rawFilters);
    if (!scope.all) throw new PosServiceError('Las mermas requieren acceso a todas las sucursales.', 403);
    const limit = listOpts.limit ?? f.pageSize, offset = listOpts.limit ? 0 : (f.page - 1) * f.pageSize;
    const costJoin = scope.costs
      ? sql`LEFT JOIN LATERAL (SELECT c.unit_cost FROM catalog_product_cost c WHERE c.company_id = sm.company_id AND c.product_id = sm.product_id AND c.variant_id IS NULL
              AND (c.outlet_id IS NULL OR c.outlet_id = sm.outlet_id) AND c.effective_from <= sm.created_at ORDER BY (c.outlet_id IS NOT NULL) DESC, c.effective_from DESC, c.created_at DESC LIMIT 1) cst ON true`
      : empty;
    const base = sql`
      -- catalog_stock_movement.created_at is TIMESTAMPTZ (unlike the naive timestamps of pos_order): one conversion, not two.
      w AS (SELECT sm.id, sm.created_at, sm.created_at AT TIME ZONE COALESCE(NULLIF(ou.timezone,''), ${DEFAULT_TZ}) AS local_at, sm.outlet_id, ou.name AS outlet, sm.product_id, p.name AS product, p.sku, p.brand, p.category_id,
                   p.quantity_unit AS unit, (-sm.quantity_delta) AS qty, sm.reason AS code, sm.note, ${personNameSql(sql`sm.user_id`, companyId)} AS who
                   ${scope.costs ? sql`, cst.unit_cost AS unit_cost, (-sm.quantity_delta) * cst.unit_cost AS value` : sql`, NULL::numeric AS unit_cost, NULL::numeric AS value`}
            FROM catalog_stock_movement sm JOIN catalog_product p ON p.id = sm.product_id LEFT JOIN pos_outlet ou ON ou.id = sm.outlet_id ${costJoin}
            WHERE sm.company_id = ${companyId}::uuid AND sm.source_type = 'WASTE' AND sm.created_at >= ${new Date(`${addDays(f.from, -1)}T00:00:00Z`)} AND sm.created_at < ${new Date(`${addDays(f.to, 2)}T00:00:00Z`)})`;
    const cond = [sql`local_at >= ${f.from}::date AND local_at < (${f.to}::date + 1)`];
    if (f.outletId) cond.push(sql`outlet_id = ${f.outletId}::uuid`);
    if (f.productId) cond.push(sql`product_id = ${f.productId}::uuid`);
    if (f.categoryId) cond.push(sql`category_id = ${f.categoryId}::uuid`);
    if (f.brand) cond.push(sql`brand = ${f.brand}`);
    const rows = await prisma.$queryRaw(sql`WITH ${base} SELECT w.*, COUNT(*) OVER()::int AS n,
        COALESCE(SUM(value) OVER(), 0)::text AS total_value, (COUNT(*) FILTER (WHERE unit_cost IS NULL) OVER())::int AS uncosted
      FROM w WHERE ${join(cond, ' AND ')} ORDER BY created_at DESC, id LIMIT ${limit} OFFSET ${offset}`);
    const first = rows[0];
    return { contract: CONTRACT, filters: f, scope: await scopeInfo(companyId, scope, f), total: first?.n ?? 0,
      note: 'Mermas: salidas de existencia con motivo. El valor usa el costo vigente en la fecha de la merma; sin costo no se valora (no se cuenta como cero).',
      totals: scope.costs ? { value: money(first?.total_value ?? 0), movementsWithoutCost: first?.uncosted ?? 0 } : undefined,
      rows: rows.map((r) => ({ id: r.id, at: r.created_at, outlet: r.outlet, product: r.product, sku: r.sku, brand: r.brand, unit: r.unit, quantity: decimal(r.qty).toFixed(3), code: r.code, note: r.note, by: r.who,
        ...(scope.costs ? { unitCost: r.unit_cost == null ? null : decimal(r.unit_cost).toFixed(4), value: r.value == null ? null : money(r.value) } : {}) })) };
  }

  // ---- export --------------------------------------------------------------------------------------------------
  const TITLES = { sales: 'Ventas', transactions: 'Transacciones', returns: 'Devoluciones', cancellations: 'Cancelaciones', cash: 'Caja', inventory: 'Inventario', waste: 'Mermas', profitability: 'Rentabilidad', overview: 'Resumen' };
  // The figures on the Resumen tab as one table: totals, then each breakdown.
  function overviewRows(d) {
    const total = (concept, amount) => ({ section: 'Totales', concept, amount });
    const c = d.current;
    const part = (section, list, amount = 'netTotal') => list.map((r) => ({ section, concept: r.label ?? r.name ?? r.key, transactions: r.transactions ?? null, amount: r[amount] }));
    return [
      total('Ventas netas', c.netTotal), total('Ventas brutas', c.salesTotal), { ...total('Transacciones', null), transactions: c.transactions }, total('Ticket promedio', c.avgTicket),
      total('Descuentos', c.discounts), total('Devoluciones', c.returns.total), total('Cancelaciones', c.cancellations.total), total('Impuestos netos', c.netTax),
      ...(d.cost ? [total('Costo histórico', d.cost.cost), total('Utilidad bruta', d.cost.grossProfit)] : []),
      ...part('Por día', d.series), ...part('Formas de pago', d.payments, 'net'), ...part('Productos más vendidos', d.topProducts), ...part('Categorías', d.categories), ...part('Sucursales', d.outlets), ...part('Cajas', d.terminals),
    ].map((r) => ({ section: r.section, concept: r.concept, transactions: r.transactions ?? null, amount: r.amount }));
  }
  async function exportRows(companyId, report, rawFilters, scope) {
    if (!TITLES[report]) throw bad('Reporte invalido.');
    const f = parseFilters(rawFilters);
    const opts = { limit: EXPORT_ROW_CAP + 1, query: rawFilters };
    let data;
    if (report === 'sales') data = await sales(companyId, rawFilters, scope, opts);
    else if (report === 'profitability') data = await profitability(companyId, rawFilters, scope, opts);
    else if (report === 'overview') { const d = await overview(companyId, rawFilters, scope); data = { scope: d.scope, rows: overviewRows(d) }; }
    else if (report === 'transactions') data = await transactions(companyId, rawFilters, scope, opts);
    else if (report === 'returns') data = await refundDocuments(companyId, rawFilters, scope, 'RETURN', opts);
    else if (report === 'cancellations') data = await refundDocuments(companyId, rawFilters, scope, 'CANCEL', opts);
    else if (report === 'cash') data = await cash(companyId, rawFilters, scope, opts);
    else if (report === 'waste') data = await waste(companyId, rawFilters, scope, opts);
    else data = await inventory(companyId, rawFilters, scope, opts);
    if (data.rows.length > EXPORT_ROW_CAP) throw bad(`La exportacion excede ${EXPORT_ROW_CAP} filas; reduce el periodo o agrega filtros.`);
    const flat = data.rows.map((r) => Object.fromEntries(Object.entries(r).flatMap(([k, v]) => {
      if (v && typeof v === 'object' && !(v instanceof Date)) return k === 'quantities' ? [[k, Object.entries(v).map(([u, q]) => `${q} ${u}`).join('; ')]] : Object.entries(v).map(([k2, v2]) => [`${k}.${k2}`, v2]);
      return [[k, v instanceof Date ? v.toISOString() : v]];
    })));
    return { title: TITLES[report], filters: f, scope: data.scope, rows: flat, totals: data.totals ?? null };
  }

  return { overview, sales, transactions, transactionDetail, returns: (c, q, s) => refundDocuments(c, q, s, 'RETURN'), cancellations: (c, q, s) => refundDocuments(c, q, s, 'CANCEL'),
    cash, inventory, waste, profitability, exportRows, parseFilters };
}
