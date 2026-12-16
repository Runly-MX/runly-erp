// F02-B: central authority for stock assigned to a terminal. The quota is carved out of the OUTLET balance: the
// outlet can only commit (sell online, adjust, transfer) what is left after active quotas. Consumption known to the
// instance is recorded when the terminal's sales arrive (F02-E); until then the whole outstanding part stays
// committed, because a disconnected terminal may already have sold it. Releasing needs an explicit attestation.
import { fail } from './pos-contracts.js';
import { Prisma } from '@prisma/client';
import { createPosCommandService } from './pos-command-service.js';
import { parseQuantity } from '../../lib/commerce-quantity.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NIL = '00000000-0000-0000-0000-000000000000';

/**
 * Units (exact decimal) of an item (outlet) held by active terminal quotas and not yet consumed, plus units held by establishment Edges
 * (F03-C). An Edge delegation holds its units whatever its status: expiry or revocation is no evidence they were not
 * sold, so only an explicit release (or consumption known to the instance) frees them.
 */
// `exceptOrderId`: the order whose own layaway hold must not count against itself (its settlement sale).
export async function committedQuota(tx, companyId, outletId, productId, variantId, exceptOrderId = null) {
  const rows = await tx.$queryRaw`SELECT (
    (SELECT COALESCE(SUM(assigned - consumed), 0) FROM pos_terminal_stock_quota
      WHERE company_id = ${companyId}::uuid AND outlet_id = ${outletId}::uuid AND product_id = ${productId}::uuid
        AND COALESCE(variant_id, ${NIL}::uuid) = COALESCE(${variantId ?? null}::uuid, ${NIL}::uuid) AND status = 'ACTIVE')
    + (SELECT COALESCE(SUM(assigned - released - consumed + returned), 0) FROM edge_stock_delegation
      WHERE company_id = ${companyId}::uuid AND outlet_id = ${outletId}::uuid AND product_id = ${productId}::uuid
        AND COALESCE(variant_id, ${NIL}::uuid) = COALESCE(${variantId ?? null}::uuid, ${NIL}::uuid) AND status <> 'CLOSED')
    + (SELECT COALESCE(SUM(r.quantity), 0) FROM pos_layaway_reservation r JOIN pos_layaway l ON l.order_id = r.order_id AND l.status = 'ACTIVE' AND l.due_date > now()
      WHERE r.company_id = ${companyId}::uuid AND r.outlet_id = ${outletId}::uuid AND r.product_id = ${productId}::uuid
        AND COALESCE(r.variant_id, ${NIL}::uuid) = COALESCE(${variantId ?? null}::uuid, ${NIL}::uuid) AND (${exceptOrderId}::uuid IS NULL OR r.order_id <> ${exceptOrderId}::uuid)))::numeric AS n`;
  return new Prisma.Decimal(rows[0].n);
}

export function createPosQuotaService({ prisma }) {
  const commands = createPosCommandService({ prisma });
  const need = (id, what) => { if (!UUID.test(id ?? '')) fail('VALIDATION_ERROR', `${what} inválido.`, 400); };

  async function applyEvent(tx, { companyId, quota, requestId, kind, delta, actorId, data }) {
    const prior = await tx.posTerminalStockQuotaEvent.findUnique({ where: { companyId_requestId: { companyId, requestId } } });
    if (prior) return { replayed: true, quota: await tx.posTerminalStockQuota.findUniqueOrThrow({ where: { id: prior.quotaId } }) };
    const next = await tx.posTerminalStockQuota.update({ where: { id: quota.id }, data: { ...data, version: { increment: 1 }, updatedAt: new Date() } });
    await tx.posTerminalStockQuotaEvent.create({ data: { companyId, quotaId: quota.id, requestId, kind, delta, actorId: actorId ?? null } });
    return { replayed: false, quota: next };
  }

  /** Assigns (or tops up) `quantity` units of one item to one terminal. Idempotent by requestId. */
  async function assign({ companyId, actorId, outletId, terminalId, productId, variantId = null, quantity, requestId, expiresAt = null }) {
    for (const [v, w] of [[outletId, 'Sucursal'], [terminalId, 'Terminal'], [productId, 'Producto'], [requestId, 'Solicitud']]) need(v, w);
    if (variantId) need(variantId, 'Variante');
    // Exact quantity: a canonical decimal string (or a whole number). A piece item's quota is whole units, a measured item's carries up to 3 decimals.
    const qty = parseQuantity(quantity);
    if (!qty || qty.gt(1_000_000)) fail('VALIDATION_ERROR', 'Cantidad positiva válida requerida (hasta tres decimales).', 400);
    const unitRow = await prisma.catalogProduct.findFirst({ where: { id: productId, companyId }, select: { quantityUnit: true } });
    if ((unitRow?.quantityUnit ?? 'PIECE') === 'PIECE' && !qty.isInteger()) fail('VALIDATION_ERROR', 'Este artículo se vende por pieza entera.', 400);
    return prisma.$transaction(async (tx) => {
      const terminal = await tx.posTerminal.findFirst({ where: { id: terminalId, companyId, outletId, enabled: true } });
      if (!terminal) fail('NOT_FOUND', 'Terminal no encontrada en la sucursal.', 404);
      const product = await tx.catalogProduct.findFirst({ where: { id: productId, companyId } });
      if (!product) fail('NOT_FOUND', 'Producto no encontrado.', 404);
      if (!product.trackStock) fail('VALIDATION_ERROR', 'El artículo no controla existencias: no requiere cupo.', 400);
      if (product.productType === 'VARIABLE' && !variantId) fail('VARIANT_REQUIRED', 'Selecciona una variante.');
      if (variantId && !await tx.catalogProductVariant.findFirst({ where: { id: variantId, productId, companyId } })) fail('NOT_FOUND', 'Variante no encontrada.', 404);
      // Same lock the stock ledger takes for this item: allocations, online sales and adjustments serialize here.
      await commands.lock(tx, `catalog:item:${companyId}:${productId}:${variantId ?? 'base'}`);
      const dup = await tx.posTerminalStockQuotaEvent.findUnique({ where: { companyId_requestId: { companyId, requestId } } });
      if (dup) return { replayed: true, quota: await tx.posTerminalStockQuota.findUniqueOrThrow({ where: { id: dup.quotaId } }) };
      const bal = await tx.catalogStockBalance.findFirst({ where: { companyId, productId, variantId, outletId } });
      const free = new Prisma.Decimal(bal?.quantity ?? 0).minus(await committedQuota(tx, companyId, outletId, productId, variantId));
      if (free.lt(qty)) fail('INSUFFICIENT_STOCK', 'La sucursal no tiene existencias libres suficientes para este cupo.');
      let quota = (await tx.$queryRaw`SELECT id::text AS id FROM pos_terminal_stock_quota WHERE terminal_id = ${terminalId}::uuid AND product_id = ${productId}::uuid
        AND COALESCE(variant_id, ${NIL}::uuid) = COALESCE(${variantId}::uuid, ${NIL}::uuid) AND status = 'ACTIVE' FOR UPDATE`)[0];
      if (!quota) quota = await tx.posTerminalStockQuota.create({ data: { companyId, outletId, terminalId, productId, variantId, assigned: 0, expiresAt } });
      else quota = await tx.posTerminalStockQuota.findUniqueOrThrow({ where: { id: quota.id } });
      return applyEvent(tx, { companyId, quota, requestId, kind: 'ASSIGN', delta: qty, actorId, data: { assigned: { increment: qty }, ...(expiresAt ? { expiresAt } : {}) } });
    });
  }

  /**
   * Returns unused units to the outlet. Never automatic: the caller attests the terminal reconciled (or the device
   * is recovered/written off by procedure). Cannot go below what the instance already knows was consumed.
   */
  async function giveBack({ companyId, actorId, quotaId, quantity, requestId, attestUnused }) {
    need(quotaId, 'Cupo'); need(requestId, 'Solicitud');
    if (attestUnused !== true) fail('ATTESTATION_REQUIRED', 'Confirma que la terminal conciliada no usó esas unidades.');
    const qty = parseQuantity(quantity);
    if (!qty) fail('VALIDATION_ERROR', 'Cantidad positiva válida requerida (hasta tres decimales).', 400);
    return prisma.$transaction(async (tx) => {
      const found = await tx.posTerminalStockQuota.findFirst({ where: { id: quotaId, companyId } });
      if (!found) fail('NOT_FOUND', 'Cupo no encontrado.', 404);
      await commands.lock(tx, `catalog:item:${companyId}:${found.productId}:${found.variantId ?? 'base'}`);
      const quota = await tx.posTerminalStockQuota.findUniqueOrThrow({ where: { id: quotaId } });
      if (quota.status !== 'ACTIVE') fail('QUOTA_CLOSED', 'El cupo ya está cerrado.');
      if (qty.gt(quota.assigned.minus(quota.consumed))) fail('VALIDATION_ERROR', 'No se puede devolver más de lo pendiente de consumo.', 400);
      return applyEvent(tx, { companyId, quota, requestId, kind: 'RETURN', delta: qty.neg(), actorId, data: { assigned: { decrement: qty } } });
    });
  }

  /** Procedure for a lost/stolen/damaged device: the outstanding part is written off as consumed (an inventory adjustment must follow). */
  async function closeWithWriteOff({ companyId, actorId, quotaId, requestId }) {
    need(quotaId, 'Cupo'); need(requestId, 'Solicitud');
    return prisma.$transaction(async (tx) => {
      const found = await tx.posTerminalStockQuota.findFirst({ where: { id: quotaId, companyId } });
      if (!found) fail('NOT_FOUND', 'Cupo no encontrado.', 404);
      await commands.lock(tx, `catalog:item:${companyId}:${found.productId}:${found.variantId ?? 'base'}`);
      const quota = await tx.posTerminalStockQuota.findUniqueOrThrow({ where: { id: quotaId } });
      if (quota.status !== 'ACTIVE') fail('QUOTA_CLOSED', 'El cupo ya está cerrado.');
      return applyEvent(tx, { companyId, quota, requestId, kind: 'CLOSE', delta: quota.consumed.minus(quota.assigned), actorId, data: { consumed: quota.assigned, status: 'CLOSED' } });
    });
  }

  /** Terminal sales reached the instance (F02-E calls this with the sale's own request id). */
  async function recordConsumption({ companyId, quotaId, quantity, requestId }) {
    return prisma.$transaction(async (tx) => {
      const found = await tx.posTerminalStockQuota.findFirst({ where: { id: quotaId, companyId } });
      if (!found) fail('NOT_FOUND', 'Cupo no encontrado.', 404);
      await commands.lock(tx, `catalog:item:${companyId}:${found.productId}:${found.variantId ?? 'base'}`);
      const quota = await tx.posTerminalStockQuota.findUniqueOrThrow({ where: { id: quotaId } });
      const qty = new Prisma.Decimal(quantity);
      if (quota.consumed.plus(qty).gt(quota.assigned)) fail('QUOTA_EXCEEDED', 'La terminal consumió más de lo asignado: requiere conciliación.');
      return applyEvent(tx, { companyId, quota, requestId, kind: 'CONSUMED', delta: qty, data: { consumed: { increment: qty } } });
    });
  }

  async function list({ companyId, outletId, terminalId }) {
    return prisma.posTerminalStockQuota.findMany({ where: { companyId, ...(outletId ? { outletId } : {}), ...(terminalId ? { terminalId } : {}) }, orderBy: [{ terminalId: 'asc' }, { productId: 'asc' }, { createdAt: 'asc' }] });
  }
  async function events({ companyId, quotaId }) {
    return prisma.posTerminalStockQuotaEvent.findMany({ where: { companyId, quotaId }, orderBy: { createdAt: 'asc' } });
  }
  /** What a device downloads: only ITS terminal's active quotas. */
  async function forDevice({ companyId, terminalId, exact = false }) {
    let rows = await prisma.posTerminalStockQuota.findMany({ where: { companyId, terminalId, status: 'ACTIVE' } });
    if (!exact && rows.length) {
      // A device that did not declare the exact-quantity contract only counts whole pieces: it never receives a measured item's quota.
      const measured = new Set((await prisma.catalogProduct.findMany({ where: { companyId, id: { in: rows.map((q) => q.productId) }, quantityUnit: { not: 'PIECE' } }, select: { id: true } })).map((x) => x.id));
      rows = rows.filter((q) => !measured.has(q.productId));
    }
    return rows.map((q) => ({ assignmentId: q.id, itemId: q.variantId ?? q.productId, productId: q.productId, variantId: q.variantId, terminalId: q.terminalId,
      assigned: q.assigned.toString(), consumedKnown: q.consumed.toString(), version: q.version, expiresAt: q.expiresAt ? q.expiresAt.getTime() : null }));
  }

  return { assign, giveBack, closeWithWriteOff, recordConsumption, list, events, forDevice };
}
