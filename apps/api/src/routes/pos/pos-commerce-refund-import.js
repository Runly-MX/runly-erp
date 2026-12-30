// F02-E2: imports cash refunds an offline terminal made of its own sales, and the journaled release of its exclusive
// refund authority. Runs inside the inbox transaction of pos-commerce-import-service.js (any Outcome rolls back every
// effect). Amounts are recomputed with the shared allocation (refundLineAmounts) and must match the device exactly;
// the instance never re-prices, renumbers or touches the original sale, its payment or its receipt.
import { createPosCardTerminalService } from './pos-card-terminal-service.js';
import { createHash } from 'node:crypto';
import { canonicalJson, refundLineAmounts } from '@runly/local-identity';
import { CommerceError, amount, decimal, sum } from './pos-contracts.js';
import { createPosReceiptDocuments } from './pos-receipt-documents.js';

const sha = (s) => createHash('sha256').update(s).digest('hex');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONEY = /^\d{1,10}(\.\d{1,2})?$/;
const UNITS = /^(0|[1-9]\d{0,6})$/;
// F05-C0 CP4: with the exact-v1 contract in the SIGNED envelope a refunded quantity may carry up to three decimals (measured lines); without it only whole pieces exist.
const EXACT_QTY = /^(0|[1-9]\d{0,6})(\.\d{1,3})?$/;
const QUANTITY_UNITS = Object.freeze(['PIECE', 'KG', 'L', 'M']);
export const DISPOSITIONS = Object.freeze(['RESALABLE', 'DAMAGED', 'DEFECTIVE', 'INSPECTION', 'NOT_RECEIVED', 'WRITE_OFF']);
export const REFUND_REASONS = Object.freeze(['WRONG_PRODUCT', 'DEFECT', 'DAMAGED', 'CAPTURE_ERROR', 'DUPLICATE_PURCHASE', 'DISSATISFIED', 'OTHER']);
const without = (o, keys) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
/** Deterministic uuid-shaped request id (same derivation as the sale importer's uuidFrom). */
const requestIdOf = (s) => { const h = sha(s); return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
const same = (a, b) => Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]);

/** Pure content checks of a refund or a release (no database). `bad(code, reason)` throws REJECTED_INTEGRITY. */
export function checkRefundIntegrity(type, p, attachments, bad) {
  const QTY = type === 'REFUND' && p.quantityContract === 'exact-v1' ? EXACT_QTY : UNITS;
  if (type === 'REFUND_RELEASE') {
    const ids = p.refundIds;
    if (p.contract !== 'runly.refund-release/v1' || p.kind !== 'REFUND_RELEASE' || ![p.releaseId, p.saleId, p.operatorId, p.approvedBy].every((x) => UUID.test(x ?? ''))
      || !Array.isArray(ids) || ids.length > 1000 || !ids.every((x) => UUID.test(x)) || new Set(ids).size !== ids.length || !same(p.dependsOn, [p.saleId, ...ids]) || !Number.isFinite(p.localAt)) {
      bad('ENVELOPE_INVALID', 'Liberación de devoluciones inválida.');
    }
    return;
  }
  if (p.contract !== 'runly.refund/v1' || p.kind !== 'REFUND') bad('ENVELOPE_INVALID', 'Sobre de devolución inválido.');
  if (p.integrity?.payloadHash !== sha(canonicalJson(without(p, ['integrity'])))) bad('ENVELOPE_INVALID', 'La devolución no coincide con su sello.');
  if (![p.opId, p.refundId, p.saleId, p.sessionId, p.operatorId, p.approvedBy, p.seriesId].every((x) => UUID.test(x ?? '')) || !Number.isFinite(p.localAt)) bad('ENVELOPE_INVALID', 'Sobre de devolución incompleto.');
  if (p.approvedBy === p.operatorId) bad('ENVELOPE_INVALID', 'La devolución no tiene la autorización de un supervisor distinto.');
  if (!same(p.dependsOn, [p.sessionId, p.saleId])) bad('ENVELOPE_INVALID', 'La devolución no indica su caja y su venta.');
  if (typeof p.folio?.text !== 'string' || !p.folio.text || !Number.isSafeInteger(p.folio?.number) || p.folio.number < 1 || typeof p.folio.series !== 'string') bad('ENVELOPE_INVALID', 'Folio de devolución inválido.');
  if (!REFUND_REASONS.includes(p.reason?.code)) bad('ENVELOPE_INVALID', 'Motivo de devolución desconocido.');
  if (p.quotaEffect !== 'NONE') bad('ENVELOPE_INVALID', 'Efecto de cupo no admitido.');
  // R06: a cancellation is a signed full refund of one sale that keeps the sale's own folio on its document. Peers that predate it ignore the mark and apply a plain refund.
  if (p.cancellation !== undefined && (p.cancellation === null || typeof p.cancellation !== 'object' || typeof p.cancellation.saleFolio !== 'string' || p.cancellation.saleFolio !== p.saleFolio)) bad('ENVELOPE_INVALID', 'Cancelación inválida.');
  const lines = p.lines;
  if (!Array.isArray(lines) || !lines.length || lines.length > 200 || new Set(lines.map((l) => l.lineId)).size !== lines.length) bad('LINES_INVALID', 'Líneas de devolución inválidas.');
  for (const l of lines) {
    if (typeof l.lineId !== 'string' || !l.lineId || ![l.quantity, l.soldQuantity, l.returnedBefore].every((x) => QTY.test(x ?? '')) || decimal(l.quantity).lte(0)
      || decimal(l.returnedBefore).plus(l.quantity).gt(decimal(l.soldQuantity)) || (l.unit !== undefined && !QUANTITY_UNITS.includes(l.unit)) || (l.unit && l.unit !== 'PIECE' && p.quantityContract !== 'exact-v1') || ![l.amount, l.taxAmount, l.netBase].every((x) => MONEY.test(x ?? ''))
      || !decimal(l.amount).minus(l.taxAmount).eq(decimal(l.netBase)) || !DISPOSITIONS.includes(l.disposition)) bad('LINES_INVALID', 'Línea de devolución inválida.');
  }
  const t = p.totals ?? {};
  if (![t.totalAmount, t.taxAmount, t.netBase].every((x) => MONEY.test(x ?? '')) || decimal(t.totalAmount).lte(0) || !sum(lines, 'amount').eq(decimal(t.totalAmount))
    || !sum(lines, 'taxAmount').eq(decimal(t.taxAmount)) || !sum(lines, 'netBase').eq(decimal(t.netBase))) bad('TOTALS_INVALID', 'Los totales de la devolución no cuadran con sus líneas.');
  const pays = p.payments ?? [];
  // AirFlow D2: at most one cash part and one card reversal (registered on the bank terminal, never card data), adding up to the total.
  const methods = pays.map((x) => x.method);
  if (!pays.length || pays.length > 2 || new Set(methods).size !== methods.length || methods.some((m) => !['CASH', 'CARD'].includes(m)) || pays.some((x) => !MONEY.test(x.amount ?? '') || decimal(x.amount).lte(0))
    || !sum(pays, 'amount').eq(decimal(t.totalAmount))) bad('PAYMENT_INVALID', 'Formas de reembolso inválidas.');
  if (pays.some((x) => x.method === 'CARD' && (!/^[A-Z0-9]{4,12}$/.test(x.reference?.authCode ?? '') || !(x.reference?.last4 == null || /^\d{4}$/.test(x.reference.last4))))) bad('PAYMENT_INVALID', 'Reembolso a tarjeta inválido.');
  if (pays.some(({ processedBy: _by, ...x }) => /\d{12,}/.test(JSON.stringify(x).replace(/[\s-]/g, '')))) bad('CARD_DATA_FORBIDDEN', 'El reembolso contiene datos de tarjeta.');
  const r = attachments?.receipt;
  if (!r || typeof r !== 'object') bad('RECEIPT_MISSING', 'Falta el comprobante de devolución.');
  const { integrity, ...rbody } = r;
  if (sha(canonicalJson(rbody)) !== p.receiptHash || integrity?.payloadHash !== p.receiptHash || r.contract !== 'runly.refund-snapshot/v1' || r.refundId !== p.refundId || r.saleId !== p.saleId
    || r.folio?.text !== p.folio.text || r.totals?.totalAmount !== t.totalAmount || (r.cancellation === true) !== (p.cancellation !== undefined)) bad('RECEIPT_HASH', 'El comprobante no corresponde a la devolución.');
}

export function createRefundAppliers({ commands, folios, stock, now, sessionOf, leaseOf, conflict, reconcile, waitFor, reject, sharedStock = false, exactShared = () => false }) {
  const documents = createPosReceiptDocuments();
  const authorityConflict = (reason) => reconcile('REFUND_AUTHORITY_CONFLICT', reason, 'GRAVE');

  /** The sale a refund or release refers to; waits while it has not been consolidated. */
  async function saleOf(tx, device, saleId) {
    const order = await tx.posOrder.findFirst({ where: { id: saleId, companyId: device.companyId }, include: { lines: true } });
    if (order) {
      // F03-C, central side: only the Edge that holds the sale's refund authority may consolidate a refund of it.
      if (device.edgeOrigin) {
        if (order.source !== 'OFFLINE_DEVICE' || order.outletId !== device.branchId || order.refundAuthority !== 'EDGE' || order.refundAuthorityRef !== `edge:${device.edgeOrigin.edgeId}`) authorityConflict('La venta no pertenece a la autoridad de este Edge.');
        return order;
      }
      // Under an Edge (shared stock) the sale belongs to the establishment: any terminal of its outlet may refund it.
      if (sharedStock) {
        if (order.source !== 'OFFLINE_DEVICE' || order.outletId !== device.branchId) authorityConflict('La venta no pertenece a la sucursal de este Edge.');
        return order;
      }
      if (order.source !== 'OFFLINE_DEVICE' || order.deviceId !== device.id) authorityConflict('La venta no pertenece a este dispositivo: solo la instancia puede devolverla.');
      return order;
    }
    const sale = await tx.posCommerceInbox.findFirst({ where: { companyId: device.companyId, opType: 'SALE', entityId: saleId }, orderBy: { receivedAt: 'desc' } });
    if (sale && ['REJECTED_INTEGRITY', 'REJECTED_AUTH', 'RESOLVED'].includes(sale.state)) reconcile('SALE_REJECTED', 'La venta original fue rechazada: la devolución no puede aplicarse.', 'GRAVE');
    if (sale?.state === 'RECONCILE') waitFor('SALE_IN_RECONCILIATION', 'La venta original está en conciliación; la devolución espera su resolución.');
    waitFor('SALE_PENDING', 'Espera la venta original de la que depende.');
  }

  async function applyRefund(tx, device, op, p, attachments, reviewed) {
    const companyId = device.companyId;
    if (p.opId !== op.opId) reject('REJECTED_INTEGRITY', 'ENVELOPE_INVALID', 'La devolución no corresponde a su operación.');
    if (sharedStock) {
      // Edge: the operator must be a granted user allowed to refund, and the supervisor another granted user (the grant carries each user's capabilities).
      const has = (uid, cap) => (device.users ?? []).find((u) => u.userId === uid)?.capabilities?.includes(cap) === true;
      if (!has(p.operatorId, 'pos.return.create')) reject('REJECTED_AUTH', 'OPERATOR_NOT_AUTHORIZED', 'El operador no puede devolver en este dispositivo.');
      if (!has(p.approvedBy, 'pos.return.create')) reject('REJECTED_AUTH', 'SUPERVISOR_NOT_AUTHORIZED', 'El supervisor no está autorizado para aprobar devoluciones.');
    }
    const order = await saleOf(tx, device, p.saleId);
    const session = await sessionOf(tx, device, p.sessionId);
    const { series, lease, n } = await leaseOf(tx, device, p);
    if (!reviewed && lease.status === 'REVOKED' && lease.revokedAt && p.localAt > lease.revokedAt.getTime()) reconcile('LEASE_REVOKED', 'El rango de folios estaba revocado al devolver.');
    const id = await folios.registerIdentity(tx, { companyId, kind: 'REFUND', id: p.refundId, opId: op.opId, deviceId: device.id, terminalId: device.terminalId, folioText: p.folio.text, payload: without(p, ['integrity']) });
    if (id.verdict === 'DUPLICATE') return { state: 'DUPLICATE', centralRef: `refund:${p.refundId}` };
    if (id.verdict !== 'NEW') conflict(id.verdict);
    // One order at a time: concurrent online and imported refunds of the same sale serialize here.
    await commands.lock(tx, `refund-order:${companyId}:${order.id}`);
    const fresh = await tx.posOrder.findUnique({ where: { id: order.id } });
    if (fresh.refundAuthority !== (sharedStock || device.edgeOrigin ? 'EDGE' : 'DEVICE')) authorityConflict(sharedStock ? 'La autoridad de devolución de la venta no es de este Edge.' : 'La autoridad de devolución de la venta ya no es del dispositivo.');
    if (await tx.posRefund.findFirst({ where: { orderId: order.id, source: 'ONLINE' }, select: { id: true } })) authorityConflict('La venta ya tiene devoluciones hechas en la instancia.');
    if (session.status !== 'OPEN') reconcile('SESSION_CLOSED', 'La devolución llegó después del cierre de su caja.', 'GRAVE');
    if (session.currency && order.currency && session.currency !== order.currency) reconcile('CURRENCY_MISMATCH', 'La caja de la devolución usa otra moneda.', 'GRAVE');
    if (await tx.posReceipt.findFirst({ where: { companyId, folioText: p.folio.text, kind: { not: 'REPRINT' } }, select: { id: true } })) conflict('FOLIO_CONFLICT');

    const rows = [];
    for (const l of p.lines) {
      const line = order.lines.find((x) => x.sourceLineId === l.lineId);
      if (!line) reconcile('REFUND_LINE_UNKNOWN', 'La devolución cita una línea que la venta no tiene.', 'GRAVE');
      if (!decimal(line.quantity).eq(decimal(l.soldQuantity))) reconcile('REFUND_MISMATCH', 'La cantidad vendida de la línea no coincide con la instancia.', 'GRAVE');
      // CP4: a measured line (kg, L, m) is refunded only under the signed exact-v1 contract, by an instance mode whose ledger speaks exact quantities; a stated unit must be the sale line's.
      if (line.quantityUnit !== 'PIECE') {
        if (p.quantityContract !== 'exact-v1') reconcile('UNIT_NOT_SUPPORTED_OFFLINE', `La devolución de ${line.sku ?? line.productName} (peso, volumen o longitud) no declara el contrato de cantidades exactas.`, 'GRAVE');
        if (sharedStock && !exactShared()) reconcile('UNIT_NOT_SUPPORTED_OFFLINE', `Este modo aún no admite devolver ${line.sku ?? line.productName} por peso, volumen o longitud.`, 'GRAVE');
      } else if (!/^\d+$/.test(l.quantity)) reconcile('REFUND_MISMATCH', 'Una línea por pieza no admite cantidades fraccionarias.', 'GRAVE');
      if (l.unit !== undefined && l.unit !== line.quantityUnit) reconcile('REFUND_MISMATCH', 'La unidad de la devolución no es la de la venta.', 'GRAVE');
      const back = decimal(line.returnedQuantity);
      if (sharedStock) {
        // Two registers may refund the same sale: the Edge's own count decides, the loser is told to look the sale up again.
        if (back.plus(l.quantity).gt(decimal(line.quantity))) reconcile('REFUND_EXCEEDS_QUANTITY', `La devolución de ${line.sku ?? line.productName} excede lo vendido: otra caja ya devolvió esas unidades.`, 'REVIEW');
        if (!back.eq(decimal(l.returnedBefore))) reconcile('REFUND_STALE', 'La venta cambió desde que se consultó (otra caja devolvió): consúltala de nuevo.', 'REVIEW');
      } else if (back.lt(decimal(l.returnedBefore))) waitFor('REFUND_PENDING', 'Espera devoluciones anteriores de la misma venta.');
      if (back.gt(decimal(l.returnedBefore)) || back.plus(l.quantity).gt(decimal(line.quantity))) reconcile('REFUND_EXCEEDS_QUANTITY', `La devolución de ${line.sku ?? line.productName} excede lo vendido.`, 'GRAVE');
      let calc;
      try {
        calc = refundLineAmounts({ quantity: line.quantity.toString(), totalAmount: line.totalAmount.toString(), taxAmount: line.taxAmount.toString(), returnedQty: l.returnedBefore, qty: l.quantity });
      } catch { reconcile('REFUND_AMOUNT_MISMATCH', 'El importe de la devolución no se puede reproducir.', 'GRAVE'); }
      if (calc.amount !== amount(l.amount) || calc.taxAmount !== amount(l.taxAmount)) reconcile('REFUND_AMOUNT_MISMATCH', `El importe devuelto de ${line.sku ?? line.productName} no coincide con la venta.`, 'GRAVE');
      rows.push({ line, l });
    }
    // R06: a cancellation covers every line of the sale in full, once, and only a sale without refunds can be cancelled.
    const cancelling = p.cancellation !== undefined;
    if (cancelling) {
      const live = order.lines.filter((x) => !x.voided);
      if (decimal(fresh.refundedAmount).gt(0) || rows.length !== live.length || rows.some(({ line, l }) => !decimal(l.quantity).eq(decimal(line.quantity)) || decimal(line.returnedQuantity).gt(0))) {
        reconcile('CANCELLATION_NOT_FULL', 'La cancelación no cubre la venta completa o la venta ya tenía devoluciones.', 'GRAVE');
      }
      if (await tx.posSaleCancellation.findUnique({ where: { orderId: order.id } })) reconcile('ALREADY_CANCELLED', 'La venta ya fue cancelada.', 'GRAVE');
    }
    const total = decimal(p.totals.totalAmount);
    if (decimal(fresh.refundedAmount).plus(total).gt(decimal(fresh.paidAmount))) reconcile('REFUND_EXCEEDS_AMOUNT', 'La devolución excede lo cobrado en la venta.', 'GRAVE');
    // Each method gives back only from what that method took (I7).
    const payments = [];
    for (const part of p.payments) {
      const captures = await tx.posPayment.findMany({ where: { companyId, orderId: order.id, status: 'CAPTURED', paymentMethod: { kind: part.method } }, include: { refundPayments: true }, orderBy: [{ paidAt: 'asc' }, { id: 'asc' }] });
      let left = decimal(part.amount);
      for (const c of captures) {
        const room = decimal(c.amount).minus(sum(c.refundPayments, 'amount')), take = room.lt(left) ? room : left;
        if (take.gt(0)) { payments.push({ paymentId: c.id, amount: amount(take) }); left = left.minus(take); }
      }
      if (left.gt(0)) reconcile('REFUND_EXCEEDS_AMOUNT', part.method === 'CARD' ? 'Los cobros con tarjeta de la venta no cubren el reembolso a tarjeta.' : 'Los cobros en efectivo de la venta no cubren la devolución.', 'GRAVE');
    }
    const cashOut = sum(p.payments.filter((x) => x.method === 'CASH'), 'amount');

    const currency = order.currency ?? session.currency;
    if (!currency) reconcile('CURRENCY_MISMATCH', 'La venta no tiene moneda registrada: requiere conciliación.');
    const at = new Date(p.localAt);
    const reason = [p.reason.label, p.reason.text].filter(Boolean).join(': ').slice(0, 500) || p.reason.code;
    await tx.posRefund.create({ data: { id: p.refundId, companyId, orderId: order.id, sessionId: session.id, amount: amount(total), currency, reason,
      createdById: p.operatorId, createdAt: at, source: 'OFFLINE_DEVICE', deviceId: device.id, opId: op.opId, importedAt: new Date(now()), folioText: p.folio.text, reasonCode: p.reason.code, authorizedById: p.approvedBy } });
    for (const { line, l } of rows) {
      // Resalable goods go back to the outlet's ledger (never to the device quota); the rest leave no stock movement.
      let stockRestored = false;
      if (l.disposition === 'RESALABLE' && line.productId) {
        try { stockRestored = await stock.reverse(tx, order, line, l.quantity, p.refundId, p.operatorId); } catch (err) {
          if (err instanceof CommerceError) reconcile('STOCK_LEDGER', `Inventario de ${line.sku ?? line.productName}: ${err.message}`);
          throw err;
        }
        // F03-C: the restocked unit is physically at the Edge (its ledger already took it back): it stays held by the Edge.
        if (stockRestored && device.edgeOrigin) {
          const [d] = await tx.$queryRaw`SELECT id::text AS id FROM edge_stock_delegation WHERE edge_id = ${device.edgeOrigin.edgeId}::uuid AND product_id = ${line.productId}::uuid
            AND COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE(${line.variantId ?? null}::uuid, '00000000-0000-0000-0000-000000000000'::uuid) FOR UPDATE`;
          if (!d) reconcile('QUOTA_MISSING', `El Edge no tiene delegación de ${line.sku ?? line.productName} para reincorporar la devolución.`);
          await tx.edgeStockDelegationEvent.create({ data: { companyId, delegationId: d.id, requestId: requestIdOf(`edge-refund:${p.refundId}:${line.id}`), kind: 'RETURNED', delta: l.quantity } });
          await tx.edgeStockDelegation.update({ where: { id: d.id }, data: { returned: { increment: l.quantity }, version: { increment: 1 }, updatedAt: new Date(now()) } });
        }
      }
      await tx.posRefundLine.create({ data: { refundId: p.refundId, orderLineId: line.id, quantity: l.quantity, amount: l.amount, taxAmount: l.taxAmount, subtotalAmount: l.netBase,
        restock: l.disposition === 'RESALABLE', disposition: l.disposition, stockRestored } });
      await tx.posOrderLine.update({ where: { id: line.id }, data: { returnedQuantity: { increment: l.quantity } } });
    }
    await tx.posRefundPayment.createMany({ data: payments.map((x) => ({ ...x, refundId: p.refundId })) });
    if (p.payments?.some((x) => x.method === 'CARD')) await createPosCardTerminalService({ prisma: tx }).refundRecorded(tx, { companyId, refundId: p.refundId, payments });
    // Cash leaves the drawer of the session where the refund was made (not the sale's); a card reversal never touches it.
    if (cashOut.gt(0)) await tx.posCashMovement.create({ data: { companyId, sessionId: session.id, kind: 'REFUND_OUT', amount: amount(cashOut), reason: `Devolución ${p.folio.text} de ${p.saleFolio ?? order.id}`.slice(0, 500),
      createdById: p.operatorId, createdAt: at, sourceOpId: op.opId } });
    const refunded = decimal(fresh.refundedAmount).plus(total);
    await tx.posOrder.update({ where: { id: order.id }, data: { refundedAmount: amount(refunded), version: { increment: 1 }, ...(refunded.eq(decimal(fresh.paidAmount)) ? { status: 'REFUNDED' } : {}) } });

    await commands.lock(tx, `receipt:${companyId}`);
    const last = await tx.posReceipt.findFirst({ where: { companyId }, orderBy: { receiptNumber: 'desc' }, select: { receiptNumber: true } });
    const receiptNumber = (last?.receiptNumber ?? 0) + 1;
    const value = await tx.posOrder.findUnique({ where: { id: order.id }, include: { lines: true, payments: true } });
    const refund = await tx.posRefund.findUnique({ where: { id: p.refundId }, include: { lines: true, payments: true } });
    // A cancellation document repeats the sale's folio (its own folio stays the internal identity and is not repeated on any receipt row).
    const original = cancelling ? await tx.posReceipt.findFirst({ where: { companyId, orderId: order.id, kind: 'SALE' }, orderBy: { receiptNumber: 'asc' } }) : null;
    if (cancelling && !original) reconcile('RECONCILIATION_REQUIRED', 'La venta no tiene comprobante original.', 'GRAVE');
    const kind = cancelling ? 'CANCELLATION' : 'REFUND';
    const snap = await documents.snapshot(tx, value, kind, receiptNumber, { refund, ...(cancelling ? { originalReceiptNumber: original.receiptNumber, reason: refund.reason } : {}) });
    snap.document.header = { ...snap.document.header, issuedAt: at.toISOString(), folioText: cancelling ? original.folioText ?? p.saleFolio : p.folio.text, folioNumber: cancelling ? String(original.folioNumber ?? '') : String(p.folio.number) };
    snap.document.source = 'OFFLINE_DEVICE';
    const created = await tx.posReceipt.create({ data: { companyId, orderId: order.id, receiptNumber, kind, printedCount: 0,
      ...(cancelling ? { seriesId: original.seriesId, folioNumber: original.folioNumber, folioText: original.folioText, sourceReceiptId: original.id } : { seriesId: series.id, folioNumber: n, folioText: p.folio.text }),
      payload: { ...snap, source: 'OFFLINE_DEVICE', deviceId: device.id, envelopeHash: p.integrity.payloadHash, deviceReceipt: attachments.receipt } } });
    if (cancelling) await tx.posSaleCancellation.create({ data: { companyId, orderId: order.id, refundId: p.refundId, receiptId: created.id, sessionId: session.id, folioText: original.folioText ?? p.saleFolio,
      reason, source: sharedStock || device.edgeOrigin ? 'EDGE' : 'DEVICE', createdById: p.operatorId, createdAt: at } });
    return { state: 'APPLIED', centralRef: `refund:${p.refundId}`, receiptId: created.id };
  }

  /** The device gives up its exclusive authority over a sale after every refund of it has been journaled. */
  async function applyRelease(tx, device, op, p) {
    const order = await saleOf(tx, device, p.saleId);
    await commands.lock(tx, `refund-order:${device.companyId}:${order.id}`);
    const fresh = await tx.posOrder.findUnique({ where: { id: order.id } });
    const ref = `release:${p.releaseId}`;
    if (fresh.refundAuthority === 'CENTRAL') {
      if (fresh.refundAuthorityRef === ref) return { state: 'DUPLICATE', centralRef: `order:${order.id}` };
      reconcile('REFUND_AUTHORITY_CONFLICT', 'La autoridad de devolución ya se había transferido a la instancia.');
    }
    if (fresh.refundAuthority !== 'DEVICE') authorityConflict('La venta no tenía autoridad de devolución del dispositivo.');
    const imported = (await tx.posRefund.findMany({ where: { orderId: order.id, source: 'OFFLINE_DEVICE' }, select: { id: true } })).map((r) => r.id);
    const missing = p.refundIds.filter((x) => !imported.includes(x));
    if (missing.length && await tx.posCommerceInbox.findFirst({ where: { companyId: device.companyId, opType: 'REFUND', entityId: { in: missing }, state: { in: ['RESOLVED', 'REJECTED_INTEGRITY', 'REJECTED_AUTH', 'RECONCILE'] } }, select: { id: true } })) {
      reconcile('REFUND_MISMATCH', 'Una devolución que la liberación declara está en conciliación o fue rechazada.', 'GRAVE');
    }
    if (missing.length) waitFor('REFUND_PENDING', 'Espera las devoluciones del dispositivo que la liberación declara.');
    if (imported.some((x) => !p.refundIds.includes(x))) authorityConflict('La instancia tiene devoluciones de la venta que la liberación no declara.');
    await tx.posOrder.update({ where: { id: order.id }, data: { refundAuthority: 'CENTRAL', refundAuthorityAt: new Date(now()), refundAuthorityRef: ref, version: { increment: 1 } } });
    return { state: 'APPLIED', centralRef: `order:${order.id}` };
  }

  return { applyRefund, applyRelease };
}
