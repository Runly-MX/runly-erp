// F05-A cost management: the append-only catalog_product_cost history plus the analytics-only product fields
// (brand, minimum stock). Costs never travel to devices; line costs are stamped by DB triggers from this history.
import { Prisma } from '@prisma/client';
import { decimal } from './pos-contracts.js';
import { PosServiceError, writeAudit } from './service-helpers.js';

const { sql, empty } = Prisma;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (m, s = 400) => new PosServiceError(m, s);

export function createPosCostService({ prisma }) {
  async function list(companyId, q = {}) {
    const like = q.search ? `%${String(q.search).replace(/[%_\\]/g, '\\$&')}%` : null;
    const page = Math.max(1, Number.parseInt(q.page, 10) || 1), size = Math.min(100, Math.max(1, Number.parseInt(q.pageSize, 10) || 25));
    const rows = await prisma.$queryRaw(sql`
      SELECT p.id, p.name, p.sku, p.brand, p.quantity_unit AS unit, p.min_stock::text AS min_stock, c.unit_cost::text AS unit_cost, c.effective_from, c.currency,
             COUNT(*) OVER()::int AS n, COUNT(*) FILTER (WHERE c.unit_cost IS NULL) OVER()::int AS without_cost
      FROM catalog_product p
      LEFT JOIN LATERAL (SELECT unit_cost, effective_from, currency FROM catalog_product_cost k WHERE k.company_id = p.company_id AND k.product_id = p.id AND k.variant_id IS NULL AND k.outlet_id IS NULL
                         AND k.effective_from <= now() ORDER BY k.effective_from DESC, k.created_at DESC LIMIT 1) c ON true
      WHERE p.company_id = ${companyId}::uuid AND p.enabled ${like ? sql`AND (p.name ILIKE ${like} OR p.sku ILIKE ${like} OR p.brand ILIKE ${like})` : empty}
        ${q.missing === 'true' ? sql`AND c.unit_cost IS NULL` : empty}
      ORDER BY p.name, p.id LIMIT ${size} OFFSET ${(page - 1) * size}`);
    return { total: rows[0]?.n ?? 0, withoutCost: rows[0]?.without_cost ?? 0, rows: rows.map((r) => ({ id: r.id, name: r.name, sku: r.sku, brand: r.brand, unit: r.unit,
      minStock: r.min_stock == null ? null : decimal(r.min_stock).toFixed(3), unitCost: r.unit_cost == null ? null : decimal(r.unit_cost).toFixed(4), currency: r.currency ?? null, effectiveFrom: r.effective_from ?? null })) };
  }

  const product = async (companyId, id) => {
    if (!UUID.test(id ?? '')) throw bad('Producto invalido.');
    const p = await prisma.catalogProduct.findFirst({ where: { id, companyId }, select: { id: true, name: true, brand: true, minStock: true } });
    if (!p) throw bad('Producto no encontrado.', 404);
    return p;
  };

  // Appends a cost effective from `effectiveFrom` (default now). Existing stamped sale lines are never touched.
  async function setCost(companyId, actorId, productId, body = {}) {
    const p = await product(companyId, productId);
    let cost;
    try { cost = decimal(body.unitCost); } catch { throw bad('Costo invalido.'); }
    if (!cost.isFinite() || cost.lt(0) || cost.decimalPlaces() > 4 || cost.gte(1e10)) throw bad('El costo debe ser un numero no negativo con maximo 4 decimales.');
    const from = body.effectiveFrom ? new Date(body.effectiveFrom) : new Date();
    if (Number.isNaN(from.getTime())) throw bad('Fecha de vigencia invalida.');
    const [row] = await prisma.$queryRaw(sql`
      INSERT INTO catalog_product_cost (company_id, product_id, unit_cost, currency, effective_from, source, note, created_by_id)
      VALUES (${companyId}::uuid, ${p.id}::uuid, ${cost.toFixed(4)}::numeric, ${String(body.currency || 'MXN').slice(0, 3).toUpperCase()}, ${from}, 'MANUAL', ${body.note ? String(body.note).slice(0, 200) : null}, ${actorId}::uuid)
      RETURNING id, unit_cost::text AS unit_cost, effective_from`);
    await writeAudit(prisma, { actorId, entityType: 'catalog_product_cost', entityId: row.id, action: 'COST_SET', after: { productId: p.id, unitCost: cost.toFixed(4), effectiveFrom: from } });
    return { id: row.id, productId: p.id, unitCost: decimal(row.unit_cost).toFixed(4), effectiveFrom: row.effective_from };
  }

  async function setMeta(companyId, actorId, productId, body = {}) {
    const p = await product(companyId, productId);
    const data = {};
    if ('brand' in body) data.brand = body.brand ? String(body.brand).trim().slice(0, 80) || null : null;
    if ('minStock' in body) {
      if (body.minStock === null || body.minStock === '') data.minStock = null;
      else { const m = decimal(body.minStock); if (!m.isFinite() || m.lt(0) || m.decimalPlaces() > 3 || m.gte(1e10)) throw bad('El stock minimo debe ser un numero no negativo con maximo 3 decimales.'); data.minStock = m.toFixed(3); }
    }
    if (!Object.keys(data).length) throw bad('Nada que actualizar.');
    const after = await prisma.catalogProduct.update({ where: { id: p.id }, data, select: { id: true, brand: true, minStock: true } });
    await writeAudit(prisma, { actorId, entityType: 'catalog_product', entityId: p.id, action: 'ANALYTICS_META_SET', before: { brand: p.brand, minStock: p.minStock?.toString() ?? null }, after: { brand: after.brand, minStock: after.minStock?.toString() ?? null } });
    return { id: after.id, brand: after.brand, minStock: after.minStock == null ? null : decimal(after.minStock).toFixed(3) };
  }

  // Stamps the sale-date cost on lines that still have none (a cost dated before an old sale, recorded afterwards).
  // Idempotent and bounded; already-stamped lines are immutable, so this never rewrites history.
  async function backfill(companyId, actorId, body = {}) {
    const from = /^\d{4}-\d{2}-\d{2}$/.test(body.from ?? '') ? body.from : null, to = /^\d{4}-\d{2}-\d{2}$/.test(body.to ?? '') ? body.to : null;
    if (!from || !to) throw bad('Indica el periodo (from y to).');
    const orders = await prisma.$queryRaw(sql`
      SELECT DISTINCT o.id FROM pos_order o JOIN pos_order_line l ON l.order_id = o.id
      WHERE o.company_id = ${companyId}::uuid AND o.status IN ('PAID','REFUNDED') AND o.paid_at >= ${from}::date - 1 AND o.paid_at < ${to}::date + 2 AND l.unit_cost IS NULL AND l.product_id IS NOT NULL LIMIT 5000`);
    const ids = orders.map((o) => o.id);
    const unstamped = async () => Number((await prisma.$queryRaw(sql`SELECT COUNT(*)::int AS n FROM pos_order_line WHERE order_id = ANY(${ids}::uuid[]) AND unit_cost IS NULL AND product_id IS NOT NULL`))[0]?.n ?? 0);
    const before = await unstamped();
    for (const id of ids) await prisma.$queryRaw(sql`SELECT pos_stamp_line_cost(${id}::uuid)`);
    const stamped = before - await unstamped();
    await writeAudit(prisma, { actorId, entityType: 'pos_order_line', entityId: companyId, action: 'COST_BACKFILL', metadata: { from, to, orders: orders.length, stamped } });
    return { orders: orders.length, stamped };
  }

  return { list, setCost, setMeta, backfill };
}
