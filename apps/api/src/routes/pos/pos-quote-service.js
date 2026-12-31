// F05-C quotes and layaways. A quote is a priced snapshot with a validity; converting it builds a normal order (re-priced with
// today's rules, the difference is reported). A layaway is an ordinary open order with customer terms: its advances are ordinary
// payments (never new sales), it settles when the order is paid and cancelling it requires the advances to be refunded first.
import { Prisma } from '@prisma/client';
import { auditOperator } from '../../services/pos-people.js';
import { CommerceError, amount, decimal, lineTotals } from './pos-contracts.js';
import { createCatalogPriceRules } from '../catalog/catalog-price-rules.js';
import { createPosCommandService } from './pos-command-service.js';
import { createLayawayHold } from './pos-layaway-hold.js';

const { sql } = Prisma;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (code, message, status = 409) => new CommerceError(code, message, status);
const id = (v, m) => { if (!UUID.test(v ?? '')) throw bad('VALIDATION_ERROR', m, 400); return v; };

export function createPosQuoteService({ prisma, recovery }) {
  const rules = createCatalogPriceRules({ prisma });
  const commands = createPosCommandService({ prisma });
  const { hold } = createLayawayHold({ commands });
  const view = (q) => ({ ...q, totalAmount: decimal(q.totalAmount).toFixed(2), status: ['DRAFT', 'SENT'].includes(q.status) && q.validUntil.getTime() < Date.now() ? 'EXPIRED' : q.status });

  async function priceQuote(companyId, outletId, lines) {
    const settings = await prisma.posSettings.findUnique({ where: { companyId } });
    const pr = await rules.preview(companyId, { outletId, lines: lines.map((l) => ({ productId: id(l.productId, 'Producto inválido.'), quantity: l.quantity })) });
    const products = await prisma.catalogProduct.findMany({ where: { companyId, id: { in: lines.map((l) => l.productId) } }, select: { id: true, name: true, sku: true, currency: true } });
    const byId = new Map(products.map((p) => [p.id, p]));
    const priced = lines.map((l, i) => {
      const o = pr.lines[i];
      const t = lineTotals({ quantity: l.quantity, unitPrice: o.unitPrice, discountAmount: o.discountAmount, taxRate: settings?.defaultTaxRate ?? 0, taxIncluded: settings?.pricesIncludeTax ?? false });
      const p = byId.get(l.productId);
      return { productId: l.productId, name: p.name, sku: p.sku, quantity: decimal(l.quantity).toFixed(3), unitPrice: o.unitPrice, discountAmount: o.discountAmount, appliedRuleIds: o.appliedRuleIds, taxAmount: t.taxAmount, totalAmount: t.totalAmount };
    });
    const total = priced.reduce((s, l) => s.plus(l.totalAmount), decimal(0));
    return { lines: priced, total, settings, products };
  }

  async function create(companyId, actorId, body = {}) {
    const outletId = id(body.outletId, 'Sucursal inválida.');
    const lines = Array.isArray(body.lines) ? body.lines : [];
    if (lines.length < 1 || lines.length > 100) throw bad('VALIDATION_ERROR', 'La cotización necesita entre 1 y 100 partidas.', 400);
    const contactId = body.contactId ? id(body.contactId, 'Cliente inválido.') : null;
    if (contactId && !(await prisma.contact.findFirst({ where: { id: contactId, companyId, enabled: true }, select: { id: true } }))) throw bad('NOT_FOUND', 'Contacto no encontrado.', 404);
    if (!(await prisma.posOutlet.findFirst({ where: { id: outletId, companyId, enabled: true }, select: { id: true } }))) throw bad('NOT_FOUND', 'Sucursal no encontrada.', 404);
    const days = Math.min(90, Math.max(1, Number.parseInt(body.validDays, 10) || 15));
    const { lines: priced, total, settings, products } = await priceQuote(companyId, outletId, lines);
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-quote:${companyId}`}, 0))`);
      const last = await tx.posQuote.findFirst({ where: { companyId }, orderBy: { number: 'desc' }, select: { number: true } });
      const q = await tx.posQuote.create({ data: { companyId, outletId, contactId, number: (last?.number ?? 0) + 1, status: 'DRAFT', validUntil: new Date(Date.now() + days * 86_400_000), currency: settings?.currency ?? products[0]?.currency ?? 'MXN',
        lines: priced, totalAmount: amount(total), note: body.note ?? null, createdById: actorId ?? null } });
      await auditOperator(tx, { companyId, actorId: actorId ?? null, moduleKey: 'runly.pos', entityType: 'pos_quote', entityId: q.id, action: 'pos.quote.create', metadata: { number: q.number, total: amount(total) } });
      return view(q);
    });
  }
  const list = async (companyId, q = {}) => ({ rows: (await prisma.posQuote.findMany({ where: { companyId, ...(q.status && q.status !== 'EXPIRED' ? { status: q.status } : {}) }, orderBy: { number: 'desc' }, take: 100 })).map(view) });
  async function setStatus(companyId, actorId, quoteId, status) {
    const q = await prisma.posQuote.findFirst({ where: { id: id(quoteId, 'Cotización inválida.'), companyId } });
    if (!q) throw bad('NOT_FOUND', 'Cotización no encontrada.', 404);
    if (['CONVERTED', 'CANCELLED'].includes(q.status)) throw bad('INVALID_TRANSITION', 'La cotización ya no admite cambios.');
    const row = await prisma.posQuote.update({ where: { id: q.id }, data: { status } });
    await auditOperator(prisma, { companyId, actorId: actorId ?? null, moduleKey: 'runly.pos', entityType: 'pos_quote', entityId: q.id, action: `pos.quote.${status.toLowerCase()}` });
    return view(row);
  }
  // Idempotent: the same quote always maps to the same order (keys derive from the quote id).
  async function convert(ctx, quoteId, body = {}) {
    const q = await prisma.posQuote.findFirst({ where: { id: id(quoteId, 'Cotización inválida.'), companyId: ctx.companyId } });
    if (!q) throw bad('NOT_FOUND', 'Cotización no encontrada.', 404);
    if (q.status === 'CONVERTED') return { orderId: q.convertedOrderId, replay: true };
    if (q.status === 'CANCELLED') throw bad('INVALID_TRANSITION', 'La cotización está cancelada.');
    if (q.validUntil.getTime() < Date.now()) throw bad('QUOTE_EXPIRED', 'La cotización venció: actualízala para volver a cotizar con los precios de hoy.');
    // The cashier's own open session of the quote's outlet unless one is named.
    if (!body.sessionId) {
      const open = await prisma.posSession.findFirst({ where: { companyId: ctx.companyId, outletId: q.outletId, status: 'OPEN', openedById: ctx.actorId }, orderBy: { openedAt: 'desc' }, select: { id: true, terminalId: true } });
      if (!open) throw bad('SESSION_REQUIRED', 'Abre tu caja en esta sucursal para convertir la cotización en venta.');
      body = { ...body, sessionId: open.id, terminalId: open.terminalId };
    }
    const k = (s) => `quote-${q.id}-${s}`;
    let order = await recovery.execute('createOrder', ctx, { outletId: q.outletId, terminalId: id(body.terminalId, 'Terminal requerida.'), sessionId: id(body.sessionId, 'Caja requerida.'), experience: 'RETAIL', fulfillmentType: 'TAKEAWAY' }, {}, k('order'));
    if (q.contactId) order = await recovery.execute('orderCustomer', ctx, { expectedVersion: order.version, contactId: q.contactId }, { orderId: order.id }, k('customer'));
    for (const [i, l] of q.lines.entries()) order = await recovery.execute('addLine', ctx, { expectedVersion: order.version, productId: l.productId, quantity: l.quantity }, { orderId: order.id }, k(`line-${i}`));
    // The quoted prices hold during the validity: pin each line to its quoted price, discount and tax (never silently re-priced).
    const settings = await prisma.posSettings.findUnique({ where: { companyId: ctx.companyId } });
    const made = await prisma.posOrderLine.findMany({ where: { orderId: order.id, voided: false }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    for (const [i, l] of q.lines.entries()) {
      await prisma.posOrderLine.update({ where: { id: made[i].id }, data: { unitPrice: l.unitPrice, discountAmount: l.discountAmount, taxRate: settings?.defaultTaxRate ?? 0, taxIncluded: settings?.pricesIncludeTax ?? false,
        taxAmount: l.taxAmount, totalAmount: l.totalAmount, pricing: { pinned: 'quote', quoteId: q.id, number: q.number, appliedRuleIds: l.appliedRuleIds ?? [] } } });
    }
    order = await recovery.execute('updateLine', ctx, { expectedVersion: order.version, note: `Cotización ${q.number}` }, { orderId: order.id, lineId: made[0].id }, k('pin'));
    await prisma.posQuote.update({ where: { id: q.id }, data: { status: 'CONVERTED', convertedOrderId: order.id } });
    await prisma.auditLog.create({ data: { companyId: ctx.companyId, actorId: ctx.actorId ?? null, moduleKey: 'runly.pos', entityType: 'pos_quote', entityId: q.id, action: 'pos.quote.convert', metadata: { orderId: order.id } } });
    // Quote -> layaway in one step: the converted order becomes a layaway (stock held) when a due date is given.
    if (body.layawayDueDate) await createLayaway(ctx, { orderId: order.id, dueDate: body.layawayDueDate });
    return { orderId: order.id, quotedTotal: decimal(q.totalAmount).toFixed(2), orderTotal: order.totalAmount, priceChanged: !decimal(order.totalAmount).eq(q.totalAmount) };
  }

  // Explicit update of a quote that expired or whose prices changed: re-prices the same lines at today's rules, new validity, audited.
  async function refresh(companyId, actorId, quoteId, body = {}) {
    const q = await prisma.posQuote.findFirst({ where: { id: id(quoteId, 'Cotización inválida.'), companyId } });
    if (!q) throw bad('NOT_FOUND', 'Cotización no encontrada.', 404);
    if (['CONVERTED', 'CANCELLED'].includes(q.status)) throw bad('INVALID_TRANSITION', 'La cotización ya no admite cambios.');
    const fresh = await priceQuote(companyId, q.outletId, q.lines);
    const days = Math.min(90, Math.max(1, Number.parseInt(body.validDays, 10) || 15));
    const row = await prisma.posQuote.update({ where: { id: q.id }, data: { lines: fresh.lines, totalAmount: amount(fresh.total), validUntil: new Date(Date.now() + days * 86_400_000), status: 'DRAFT' } });
    await auditOperator(prisma, { companyId, actorId: actorId ?? null, moduleKey: 'runly.pos', entityType: 'pos_quote', entityId: q.id, action: 'pos.quote.refresh', before: { total: decimal(q.totalAmount).toFixed(2) }, after: { total: amount(fresh.total) } });
    return view(row);
  }

  // ---- layaways ----
  async function extendLayaway(ctx, orderId, dueDate) {
    const due = new Date(dueDate);
    if (Number.isNaN(due.getTime()) || due.getTime() < Date.now()) throw bad('VALIDATION_ERROR', 'La fecha límite debe ser futura.', 400);
    return prisma.$transaction(async (tx) => {
      const l = await tx.posLayaway.findFirst({ where: { orderId: id(orderId, 'Orden inválida.'), companyId: ctx.companyId } });
      if (!l || l.status !== 'ACTIVE') throw bad('INVALID_TRANSITION', 'Sólo un apartado activo puede extenderse.');
      const order = await tx.posOrder.findFirst({ where: { id: orderId, companyId: ctx.companyId } });
      // Expired holds were released by time, so the new check includes everyone else's holds but not this one.
      await hold(tx, order);
      const row = await tx.posLayaway.update({ where: { orderId }, data: { dueDate: due } });
      await tx.auditLog.create({ data: { companyId: ctx.companyId, actorId: ctx.actorId ?? null, moduleKey: 'runly.pos', entityType: 'pos_layaway', entityId: orderId, action: 'pos.layaway.extend' } });
      return row;
    });
  }
  async function createLayaway(ctx, body = {}) {
    const orderId = id(body.orderId, 'Orden inválida.');
    const order = await prisma.posOrder.findFirst({ where: { id: orderId, companyId: ctx.companyId } });
    if (!order) throw bad('NOT_FOUND', 'Orden no encontrada.', 404);
    if (!order.customerId) throw bad('CUSTOMER_REQUIRED', 'Un apartado necesita un cliente en la orden.');
    if (['PAID', 'CANCELLED', 'REFUNDED'].includes(order.status)) throw bad('INVALID_TRANSITION', 'La orden ya no admite apartado.');
    const due = new Date(body.dueDate);
    if (Number.isNaN(due.getTime()) || due.getTime() < Date.now()) throw bad('VALIDATION_ERROR', 'La fecha límite debe ser futura.', 400);
    const row = await prisma.$transaction(async (tx) => {
      const created = await tx.posLayaway.create({ data: { orderId, companyId: ctx.companyId, contactId: order.customerId, dueDate: due, note: body.note ?? null, createdById: ctx.actorId ?? null } });
      await hold(tx, order);
      return created;
    }).catch((e) => { if (e.code === 'P2002') throw bad('ALREADY_LAYAWAY', 'La orden ya es un apartado.'); throw e; });
    await prisma.auditLog.create({ data: { companyId: ctx.companyId, actorId: ctx.actorId ?? null, moduleKey: 'runly.pos', entityType: 'pos_layaway', entityId: orderId, action: 'pos.layaway.create' } });
    return row;
  }
  async function listLayaways(companyId, q = {}) {
    const rows = await prisma.posLayaway.findMany({ where: { companyId, ...(q.status ? { status: q.status } : {}) }, orderBy: { dueDate: 'asc' }, take: 200 });
    const orders = await prisma.posOrder.findMany({ where: { id: { in: rows.map((r) => r.orderId) } }, select: { id: true, orderNumber: true, totalAmount: true, paidAmount: true, refundedAmount: true, status: true } });
    const byId = new Map(orders.map((o) => [o.id, o]));
    return { rows: rows.map((r) => { const o = byId.get(r.orderId); return { ...r, orderNumber: o?.orderNumber, total: decimal(o?.totalAmount ?? 0).toFixed(2), advanced: decimal(o?.paidAmount ?? 0).minus(o?.refundedAmount ?? 0).toFixed(2),
      pending: decimal(o?.totalAmount ?? 0).minus(o?.paidAmount ?? 0).plus(o?.refundedAmount ?? 0).toFixed(2), overdue: r.status === 'ACTIVE' && r.dueDate.getTime() < Date.now() }; }) };
  }
  async function cancelLayaway(ctx, orderId) {
    const l = await prisma.posLayaway.findFirst({ where: { orderId: id(orderId, 'Orden inválida.'), companyId: ctx.companyId } });
    if (!l) throw bad('NOT_FOUND', 'Apartado no encontrado.', 404);
    if (l.status !== 'ACTIVE') throw bad('INVALID_TRANSITION', 'El apartado ya no está activo.');
    const o = await prisma.posOrder.findFirst({ where: { id: orderId } });
    if (decimal(o.paidAmount).minus(o.refundedAmount).gt(0)) throw bad('REFUND_ADVANCE_FIRST', 'Devuelve los anticipos antes de cancelar el apartado.');
    const row = await prisma.posLayaway.update({ where: { orderId }, data: { status: 'CANCELLED' } });
    await prisma.auditLog.create({ data: { companyId: ctx.companyId, actorId: ctx.actorId ?? null, moduleKey: 'runly.pos', entityType: 'pos_layaway', entityId: orderId, action: 'pos.layaway.cancel' } });
    return row;
  }
  // Called by the payment that closes the order.
  async function settleLayaway(tx, companyId, orderId) {
    await tx.posLayaway.updateMany({ where: { orderId, companyId, status: 'ACTIVE' }, data: { status: 'SETTLED' } });
  }
  return { view, create, list, setStatus, convert, refresh, createLayaway, listLayaways, cancelLayaway, settleLayaway, extendLayaway };
}
