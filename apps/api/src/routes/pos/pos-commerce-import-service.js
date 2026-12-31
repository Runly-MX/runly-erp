// F02-E: consolidates what offline terminals did into Commerce. Every operation goes through the durable inbox
// (pos_commerce_inbox): its final state and its business effects (order, lines, payment, receipt with the folio the
// device printed, quota consumption + stock ledger, cash session/movements/close) commit in ONE transaction, so a lost
// reply, a retry months later or a recovery package can never apply anything twice. The instance never recomputes a
// sale from today's catalog: amounts, taxes and folio are the device's, verified (envelope hash, totals, receipt hash).
// Every answer is an ack signed by the instance key, bound to the operation id, entity id, content hash and state.
import { createHash } from 'node:crypto';
import { auditOperator } from '../../services/pos-people.js';
import { createEdgeCommercialEvents } from '../../edge/edge-commercial-events.js';
import { validateEnvelopeV2, canonicalJson } from '@runly/local-identity';
import { CommerceError, amount, decimal, sum } from './pos-contracts.js';
import { createPosCommandService } from './pos-command-service.js';
import { createCatalogPriceRules } from '../catalog/catalog-price-rules.js';
import { createPosFolioService } from './pos-folio-service.js';
import { createCatalogCommerceStock } from '../catalog/catalog-commerce-stock.js';
import { createCatalogSellablesService } from '../catalog/catalog-sellables-service.js';
import { checkRefundIntegrity, createRefundAppliers } from './pos-commerce-refund-import.js';
import { createPosCustomerService } from './pos-customer-service.js';
import { createPosPaymentReviewService } from './pos-payment-review-service.js';
import { createPosCardTerminalService } from './pos-card-terminal-service.js';

const sha = (s) => createHash('sha256').update(s).digest('hex');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONEY = /^\d{1,10}(\.\d{1,2})?$/;
const ONLINE_TENDERS = ['CREDIT', 'POINTS', 'TRANSFER'];
const CARD_CODE = /^[A-Z0-9]{4,12}$/;
const NIL = '00000000-0000-0000-0000-000000000000';
export const OP_TYPES = Object.freeze({ 'commerce.session.open': 'CASH_SESSION_OPEN', 'commerce.sale.commit': 'SALE', 'commerce.cash.movement': 'CASH_MOVEMENT', 'commerce.session.close': 'CASH_SESSION_CLOSE',
  'commerce.refund.commit': 'REFUND', 'commerce.refund.release': 'REFUND_RELEASE', 'commerce.print.exception': 'PRINT_EXCEPTION' });
export const FINAL_STATES = Object.freeze(['APPLIED', 'DUPLICATE', 'RECONCILE', 'RESOLVED', 'REJECTED_INTEGRITY', 'REJECTED_AUTH']);
/** Reasons a reviewer may accept after looking at the evidence. Integrity, identity and folio conflicts are never acceptable. */
export const REVIEWABLE = Object.freeze(['AFTER_REVOCATION', 'DEVICE_LOST', 'KEY_COMPROMISED', 'LEASE_REVOKED', 'QUOTA_EXPIRED', 'QUOTA_EXCEEDED', 'FUTURE_TIME',
  'DELEGATION_WINDOW', 'DELEGATION_REVOKED', 'GENERATION_FENCED', 'CUSTOMER_UNKNOWN', 'CUSTOMER_GROUP_CHANGED']); // AirFlow D2: a person may accept a sale whose customer changed since the register synced
export const ACK_VERSION = 'runly.commerce-ack/v1';
export const ackMessage = (a) => [ACK_VERSION, a.instanceId, a.deviceId, a.opId, a.entityId ?? '', a.payloadHash ?? '', a.state, a.centralRef ?? ''].join('|');
export const MAX_BATCH = 200;
const FUTURE_SKEW_MS = 10 * 60_000;

class Outcome extends Error {
  constructor(state, code, reason, severity = null) { super(reason); this.state = state; this.code = code; this.severity = severity; }
}
const reconcile = (code, reason, severity = 'REVIEW') => { throw new Outcome('RECONCILE', code, reason, severity); };
const waitFor = (code, reason) => { throw new Outcome('WAITING_DEPENDENCY', code, reason); };
const reject = (state, code, reason) => { throw new Outcome(state, code, reason, 'GRAVE'); };
/** Deterministic uuid-shaped key from a stable string (quota event request ids of a sale line). */
const uuidFrom = (s) => { const h = sha(s); return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
const asDate = (v) => (Number.isFinite(v) ? new Date(v) : null);
const sameList = (a, b) => Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]);
const without = (o, keys) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));

export function entityOf(type, p) {
  return { SALE: p?.saleId, CASH_SESSION_OPEN: p?.sessionId, CASH_MOVEMENT: p?.movementId, CASH_SESSION_CLOSE: p?.sessionId, REFUND: p?.refundId, REFUND_RELEASE: p?.releaseId, PRINT_EXCEPTION: p?.exceptionId }[type];
}
export const localAtOf = (type, p) => ({ SALE: p.localAt, CASH_SESSION_OPEN: p.openedAt, CASH_MOVEMENT: p.localAt, CASH_SESSION_CLOSE: p.closedAt, REFUND: p.localAt, REFUND_RELEASE: p.localAt, PRINT_EXCEPTION: p.localAt }[type]);

/** Pure content checks (no database). Throws REJECTED_INTEGRITY: the payload is not what a genuine terminal builds. */
export function checkIntegrity(type, p, attachments) {
  const bad = (code, reason) => reject('REJECTED_INTEGRITY', code, reason);
  if (type === 'SALE') {
    if (p.kind !== 'SALE') bad('ENVELOPE_INVALID', 'Solo se importan ventas.');
    const errors = validateEnvelopeV2(p, { sha256Hex: sha });
    if (errors.length) bad('ENVELOPE_INVALID', `Sobre de venta inválido: ${errors.slice(0, 4).join(', ')}`);
    if (!UUID.test(p.sessionId ?? '') || p.dependsOn?.[0] !== p.sessionId) bad('ENVELOPE_INVALID', 'La venta no indica su caja.');
    const pays = p.payments ?? [];
    const cashPays = pays.filter((x) => x.method === 'CASH'), cards = pays.filter((x) => x.method === 'CARD');
    // AirFlow closure: credit, points and transfers travel only with the id the central gave online (hold or confirmed request).
    const online = pays.filter((x) => ONLINE_TENDERS.includes(x.method));
    if (!pays.length || pays.length > 6 || cashPays.length + cards.length + online.length !== pays.length || cashPays.length > 1) bad('PAYMENT_INVALID', 'Formas de pago no admitidas.');
    if (online.some((x) => !MONEY.test(x.applied ?? '') || decimal(x.applied).lte(0) || !UUID.test(x.reference?.centralId ?? '') || Object.keys(x.reference ?? {}).length !== 1 || x.tendered != null || x.change != null)) bad('PAYMENT_INVALID', 'Pago autorizado en línea inválido.');
    if (online.some((x) => x.method !== 'TRANSFER') && !UUID.test(p.customer?.id ?? '')) bad('PAYMENT_INVALID', 'El crédito y los puntos necesitan al cliente de la venta.');
    if (cashPays.some((x) => !MONEY.test(x.applied ?? '') || !MONEY.test(x.tendered ?? '') || !MONEY.test(x.change ?? ''))) bad('PAYMENT_INVALID', 'Pago en efectivo con importes inválidos.');
    // A card here is an approval the bank's own terminal gave; only its code and last four digits may travel (never card data).
    if (cards.some((x) => !MONEY.test(x.applied ?? '') || decimal(x.applied).lte(0) || !CARD_CODE.test(x.reference?.authCode ?? '') || !(x.reference?.last4 == null || /^\d{4}$/.test(x.reference.last4)) || x.tendered != null || x.change != null)) bad('PAYMENT_INVALID', 'Pago con tarjeta inválido.');
    // The central id of an online tender is a UUID (its hex digits can form a long digit run): checked by shape above, not here.
    if (pays.some(({ processedBy: _by, ...x }) => /\d{12,}/.test(JSON.stringify(ONLINE_TENDERS.includes(x.method) ? { ...x, reference: null } : x).replace(/[\s-]/g, '')))) bad('CARD_DATA_FORBIDDEN', 'El pago contiene datos de tarjeta.');
    if (!sum(pays, 'applied').eq(decimal(p.totals.totalAmount))) bad('PAYMENT_INVALID', 'El pago aplicado no coincide con el total.');
    if (cashPays.some((x) => !decimal(x.tendered).minus(x.change).eq(decimal(x.applied)))) bad('PAYMENT_INVALID', 'Recibido menos cambio no coincide con lo aplicado.');
    // AirFlow D2: a sale may name its customer by id and the price group the register priced with; nothing else travels.
    if (p.customer != null && (typeof p.customer !== 'object' || !UUID.test(p.customer.id ?? '') || Object.keys(p.customer).some((k) => !['id', 'priceGroup'].includes(k))
      || !(p.customer.priceGroup == null || (typeof p.customer.priceGroup === 'string' && p.customer.priceGroup.length >= 1 && p.customer.priceGroup.length <= 60)))) bad('CUSTOMER_INVALID', 'Cliente de la venta inválido.');
    // AirFlow closure D: a sale charged from a central quote names it; its pinned lines carry the quoted price and say so.
    const pinned = p.lines.filter((l) => l.pricing?.pinned === 'quote');
    if (p.quote != null && (typeof p.quote !== 'object' || !UUID.test(p.quote.id ?? '') || Object.keys(p.quote).length !== 1 || !pinned.length)) bad('QUOTE_INVALID', 'Cotización de la venta inválida.');
    if (pinned.some((l) => p.quote?.id == null || l.pricing.quoteId !== p.quote.id)) bad('QUOTE_INVALID', 'Una partida fijada no corresponde a la cotización de la venta.');
    const perItem = new Map();
    for (const l of p.lines) perItem.set(l.snapshot.itemId, decimal(perItem.get(l.snapshot.itemId) ?? 0).plus(l.quantity));
    for (const c of p.consumption ?? []) {
      if (!/^\d{1,9}(\.\d{1,3})?$/.test(String(c.qty)) || decimal(c.qty).lte(0) || !perItem.get(c.itemId)?.eq(decimal(c.qty))) bad('CONSUMPTION_INVALID', 'El consumo de inventario no coincide con las líneas.');
    }
    const r = attachments?.receipt;
    if (!r || typeof r !== 'object') bad('RECEIPT_MISSING', 'Falta el comprobante emitido.');
    const { integrity, ...rbody } = r;
    if (sha(canonicalJson(rbody)) !== p.receiptHash || integrity?.payloadHash !== p.receiptHash) bad('RECEIPT_HASH', 'El comprobante no corresponde a la venta.');
    if (r.saleId !== p.saleId || r.folio?.text !== p.folio.text || r.totals?.totalAmount !== p.totals.totalAmount) bad('RECEIPT_HASH', 'El comprobante no corresponde a la venta.');
  } else if (type === 'CASH_SESSION_OPEN') {
    if (p.contract !== 'runly.cash-session/v1' || p.event !== 'OPEN' || !UUID.test(p.sessionId ?? '') || !UUID.test(p.openedBy ?? '') || !MONEY.test(p.openingAmount ?? '') || !Number.isFinite(p.openedAt)) bad('ENVELOPE_INVALID', 'Apertura de caja inválida.');
  } else if (type === 'CASH_MOVEMENT') {
    if (p.contract !== 'runly.cash-movement/v1' || !UUID.test(p.movementId ?? '') || !UUID.test(p.sessionId ?? '') || !['IN', 'OUT', 'CORRECTION_IN', 'CORRECTION_OUT'].includes(p.movementKind)
      || !MONEY.test(p.amount ?? '') || decimal(p.amount).lte(0) || typeof p.reason !== 'string' || !p.reason.trim() || !UUID.test(p.operatorId ?? '') || !Number.isFinite(p.localAt)) bad('ENVELOPE_INVALID', 'Movimiento de caja inválido.');
  } else if (type === 'CASH_SESSION_CLOSE') {
    const body = without(p, ['integrity', 'kind', 'event', 'dependsOn']);
    if (p.contract !== 'runly.cash-close/v2' || p.event !== 'CLOSE' || !UUID.test(p.sessionId ?? '') || !Number.isFinite(p.closedAt) || !UUID.test(p.closedBy ?? '')) bad('ENVELOPE_INVALID', 'Cierre de caja inválido.');
    if (p.integrity?.payloadHash !== sha(canonicalJson(body))) bad('ENVELOPE_INVALID', 'El cierre no coincide con su sello.');
    const s = p.summary ?? {};
    for (const k of ['opening', 'cashSales', 'cashIn', 'cashOut', 'correctionsIn', 'correctionsOut', 'expected']) if (!MONEY.test(s[k] ?? '')) bad('ENVELOPE_INVALID', `Resumen de cierre inválido (${k}).`);
    // F02-E2: refunds are their own line; closes of terminals without refunds (or older ones) carry none.
    if (s.refundsOut !== undefined && (!MONEY.test(s.refundsOut) || !Number.isInteger(s.refundsCount))) bad('ENVELOPE_INVALID', 'Resumen de cierre inválido (refundsOut).');
    if (!Number.isInteger(s.salesCount) || !MONEY.test(p.counted ?? '') || !/^-?\d{1,10}(\.\d{1,2})?$/.test(p.difference ?? '')) bad('ENVELOPE_INVALID', 'Cierre de caja inválido.');
    if (!decimal(p.counted).minus(s.expected).eq(decimal(p.difference))) bad('ENVELOPE_INVALID', 'La diferencia del cierre no cuadra.');
    if (!decimal(s.opening).plus(s.cashSales).plus(s.cashIn).minus(s.cashOut).plus(s.correctionsIn).minus(s.correctionsOut).minus(s.refundsOut ?? '0').eq(decimal(s.expected))) bad('ENVELOPE_INVALID', 'El esperado del cierre no cuadra.');
  } else if (type === 'REFUND' || type === 'REFUND_RELEASE') checkRefundIntegrity(type, p, attachments, bad);
  else if (type === 'PRINT_EXCEPTION') {
    // R08: an authorised excuse of a mandatory print, made offline. It keeps the obligation and only adds who excused it and why.
    const dep = p.docKind === 'REFUND' ? [p.saleId, p.docId] : [p.saleId];
    if (p.contract !== 'runly.print-exception/v1' || p.kind !== 'PRINT_EXCEPTION' || !['SALE', 'REFUND'].includes(p.docKind) || ![p.exceptionId, p.saleId, p.docId, p.operatorId, p.approvedBy].every((x) => UUID.test(x ?? ''))
      || typeof p.reason !== 'string' || p.reason.trim().length < 5 || p.reason.length > 500 || !Number.isFinite(p.localAt) || !sameList(p.dependsOn, dep)) bad('ENVELOPE_INVALID', 'Excepción de impresión inválida.');
  } else bad('UNKNOWN_TYPE', 'Tipo de operación desconocido.');
}

/** Scope: an operation may only touch the company, terminal and outlet the device was provisioned for. */
export function checkScope(device, type, p) {
  const no = (reason) => reject('REJECTED_AUTH', 'SCOPE', reason);
  if (p.companyId !== device.companyId) no('La operación es de otra empresa.');
  if (p.deviceId !== undefined && p.deviceId !== device.id) no('La operación es de otro dispositivo.');
  if (!device.terminalId || p.terminalId !== device.terminalId) no('La operación es de otra terminal.');
  if (p.outletId !== undefined && device.branchId && p.outletId !== device.branchId) no('La operación es de otra sucursal.');
  if (Number.isInteger(p.grantSerial) && p.grantSerial > device.grantSerial) no('La operación cita una autorización que la instancia no emitió.');
  if ((type === 'SALE' || type === 'REFUND' || type === 'REFUND_RELEASE' || type === 'PRINT_EXCEPTION') && !UUID.test(p.operatorId ?? '')) no('La operación no identifica a su operador.');
}

/** Revoked/expired authorization policy (spec section 5-6). `reviewed` = a person accepted it in the reconciliation center. */
export function checkPolicy(device, type, p, { channel, reviewed, nowMs }) {
  const at = localAtOf(type, p);
  if (!reviewed && at > nowMs + FUTURE_SKEW_MS) reconcile('FUTURE_TIME', 'La hora local de la operación está en el futuro.');
  if (device.status === 'ACTIVE' || reviewed) return;
  if (channel !== 'RECOVERY') reject('REJECTED_AUTH', 'DEVICE_REVOKED', 'El dispositivo fue revocado: solo se recupera con autorización.');
  const kind = device.revocationKind ?? 'ADMINISTRATIVE';
  if (kind === 'COMPROMISED') reconcile('KEY_COMPROMISED', 'La clave del dispositivo se declaró comprometida: requiere revisión reforzada.', 'GRAVE');
  if (kind === 'LOST') reconcile('DEVICE_LOST', 'El dispositivo se declaró perdido: requiere revisión reforzada.', 'GRAVE');
  if (!device.revokedAt || at > new Date(device.revokedAt).getTime()) reconcile('AFTER_REVOCATION', 'La operación es posterior a la revocación del dispositivo.');
}

// sharedStock (F03-B, Runly Edge): the Edge's ledger is the only stock authority for its outlet. Terminals hold no quota:
// every sale consumes the ledger inside its inbox transaction (the second sale of the last unit is refused with
// INSUFFICIENT_STOCK and applies nothing), and every sale carries refund authority 'EDGE', so any terminal of the same
// outlet may refund it once. Without it (central instance) behaviour is unchanged.
export function createPosCommerceImportService({ prisma, sign, instanceId, now = () => Date.now(), sharedStock = false, exactShared: exactSharedIn = false, commercialAuthority = null }) {
  const exactShared = () => (typeof exactSharedIn === 'function' ? exactSharedIn() : Boolean(exactSharedIn));
  const commands = createPosCommandService({ prisma });
  const folios = createPosFolioService({ prisma });
  const customers = createPosCustomerService({ prisma });
  const reviews = createPosPaymentReviewService({ prisma });
  const terminals = createPosCardTerminalService({ prisma });
  const stock = createCatalogCommerceStock({ prisma });
  const sellables = sharedStock ? createCatalogSellablesService({ prisma, supabaseAdmin: null }) : null;
  const may = (device, userId, capability) => (device.users ?? []).find((u) => u.userId === userId)?.capabilities?.includes(capability) === true;
  const events = commercialAuthority ? createEdgeCommercialEvents({ prisma, sign, authority: commercialAuthority }) : null;

  /**
   * Edge only (F03-B2 P0). A device signature proves WHO sent a sale and that it was not altered, not that the sale is
   * legitimate: under an Edge nobody confirmed it before, so the Edge itself checks what it can verify: the operator
   * is a granted user allowed to sell (and to discount), and every line is priced, taxed and available exactly as the
   * Edge's catalog says NOW. A stale price is refused (PRICE_CHANGED) so the register reviews the cart; the Edge never
   * re-prices silently and never accepts an invented price.
   */
  async function authorizeEdgeSale(device, p) {
    if (!may(device, p.operatorId, 'pos.sale.create')) reject('REJECTED_AUTH', 'OPERATOR_NOT_AUTHORIZED', 'El operador no tiene permiso de venta en este dispositivo.');
    if (p.lines.some((l) => decimal(l.discountAmount ?? '0').minus(l.ruleDiscount ?? '0').gt(0)) && !may(device, p.operatorId, 'pos.discount.apply')) reject('REJECTED_AUTH', 'DISCOUNT_NOT_AUTHORIZED', 'El operador no puede aplicar descuentos.');
    const ids = [...new Set(p.lines.map((l) => l.snapshot.productId))];
    const projected = await sellables.project(device.companyId, device.branchId, ids, { exact: p.quantityContract === 'exact-v1' });
    const rows = new Map(projected.products.flatMap((x) => x.rows).map((r) => [r.id, r]));
    for (const l of p.lines) {
      const s = l.snapshot, row = rows.get(s.itemId);
      if (row?.unavailableReason === 'UNIT_NOT_SUPPORTED_OFFLINE') reconcile('UNIT_NOT_SUPPORTED_OFFLINE', `El artículo ${s.sku ?? s.name} se vende por peso, volumen o longitud y esta caja aún no lo admite.`, 'GRAVE');
      if (!row || (!row.available && row.unavailableReason !== 'OUT_OF_STOCK_AT_OUTLET')) reconcile('ITEM_UNAVAILABLE', `El artículo ${s.sku ?? s.name} ya no está disponible en esta sucursal.`, 'REVIEW');
      if (!decimal(row.price).eq(decimal(s.unitPrice)) || row.currency !== s.currency) reconcile('PRICE_CHANGED', `El precio de ${s.sku ?? s.name} cambió en el Edge: revisa el carrito.`, 'REVIEW');
      if (!decimal(row.tax.rate).eq(decimal(s.tax.rate)) || Boolean(row.tax.included) !== Boolean(s.tax.included)) reconcile('TAX_CHANGED', `El impuesto de ${s.sku ?? s.name} cambió en el Edge: revisa el carrito.`, 'REVIEW');
    }
  }

  async function makeAck(device, row) {
    const a = { instanceId: await instanceId(), deviceId: device.id, opId: row.opId, entityId: row.entityId, payloadHash: row.payloadHash, state: row.state, centralRef: row.centralRef ?? null };
    const s = await sign(ackMessage(a));
    return { v: ACK_VERSION, opId: a.opId, entityId: a.entityId, payloadHash: a.payloadHash, state: a.state, centralRef: a.centralRef, reasonCode: row.reasonCode ?? null,
      reason: row.reason ?? null, severity: row.severity ?? null, kid: s.kid, sig: s.sig };
  }

  // ---------- appliers (inside the op transaction; any Outcome rolls every effect back) ----------
  async function sessionOf(tx, device, id) {
    const s = await tx.posSession.findFirst({ where: { id, companyId: device.companyId } });
    if (!s) waitFor('SESSION_PENDING', 'Espera la apertura de caja de la que depende.');
    if (s.source !== 'OFFLINE_DEVICE' || s.deviceId !== device.id) reconcile('SESSION_FOREIGN', 'La caja pertenece a otro origen.', 'GRAVE');
    return s;
  }
  const conflict = (verdict) => reconcile(verdict, verdict === 'FOLIO_CONFLICT' ? 'El folio ya pertenece a otro documento.' : 'La misma identidad llegó con otro contenido.', 'GRAVE');

  async function applyOpen(tx, device, op, p) {
    const terminal = await tx.posTerminal.findFirst({ where: { id: device.terminalId, companyId: device.companyId, outletId: p.outletId } });
    if (!terminal) reconcile('TERMINAL_UNKNOWN', 'La terminal o sucursal ya no existe.');
    await commands.lock(tx, `terminal:${device.companyId}:${device.terminalId}`);
    const id = await folios.registerIdentity(tx, { companyId: device.companyId, kind: 'CASH_SESSION', id: p.sessionId, opId: op.opId, deviceId: device.id, terminalId: device.terminalId, payload: p });
    if (id.verdict === 'DUPLICATE') return { state: 'DUPLICATE', centralRef: `session:${p.sessionId}` };
    if (id.verdict !== 'NEW') conflict(id.verdict);
    const other = await tx.posSession.findFirst({ where: { companyId: device.companyId, terminalId: device.terminalId, status: 'OPEN', id: { not: p.sessionId } } });
    if (other) reconcile('SESSION_OVERLAP', 'La terminal tiene otra caja abierta en la instancia.');
    await tx.posSession.create({ data: { id: p.sessionId, companyId: device.companyId, outletId: p.outletId, terminalId: device.terminalId, openedById: p.openedBy, status: 'OPEN',
      openingCashAmount: p.openingAmount, openedAt: asDate(p.openedAt), currency: p.currency ?? null, source: 'OFFLINE_DEVICE', deviceId: device.id, importedAt: new Date(now()) } });
    return { state: 'APPLIED', centralRef: `session:${p.sessionId}` };
  }

  // R08: the receipt stays PENDING-by-obligation in history; the exception row (unique per receipt) records who excused it and why. Idempotent.
  async function applyPrintException(tx, device, op, p) {
    if (!may(device, p.approvedBy, 'pos.print.exception')) reject('REJECTED_AUTH', 'NOT_AUTHORIZED', 'Quien autorizó la excepción no tenía ese permiso en la concesión.');
    const order = await tx.posOrder.findFirst({ where: { id: p.saleId, companyId: device.companyId }, select: { id: true } });
    if (!order) waitFor('SALE_PENDING', 'Espera la venta de la excepción de impresión.');
    const receipts = await tx.posReceipt.findMany({ where: { orderId: order.id, companyId: device.companyId, kind: p.docKind === 'SALE' ? 'SALE' : { in: ['REFUND', 'CANCELLATION'] } }, select: { id: true, payload: true } });
    const receipt = p.docKind === 'SALE' ? receipts[0] : receipts.find((r) => r.payload?.deviceReceipt?.refundId === p.docId);
    if (!receipt) waitFor('DOCUMENT_PENDING', 'Espera el comprobante de la excepción de impresión.');
    await tx.posPrintException.upsert({ where: { receiptId: receipt.id }, update: {}, create: { companyId: device.companyId, receiptId: receipt.id, reason: p.reason.trim(), createdById: p.approvedBy } });
    return { state: 'APPLIED', centralRef: `print-exception:${receipt.id}` };
  }

  async function applyMovement(tx, device, op, p) {
    const s = await sessionOf(tx, device, p.sessionId);
    const id = await folios.registerIdentity(tx, { companyId: device.companyId, kind: 'CASH_MOVEMENT', id: p.movementId, opId: op.opId, deviceId: device.id, terminalId: device.terminalId, payload: p });
    if (id.verdict === 'DUPLICATE') return { state: 'DUPLICATE', centralRef: `movement:${p.movementId}` };
    if (id.verdict !== 'NEW') conflict(id.verdict);
    if (s.status !== 'OPEN') reconcile('SESSION_CLOSED', 'El movimiento llegó después del cierre de su caja.', 'GRAVE');
    const out = p.movementKind === 'OUT' || p.movementKind === 'CORRECTION_OUT';
    const reason = `${p.movementKind.startsWith('CORRECTION') ? 'Corrección: ' : ''}${p.reason}`.slice(0, 500);
    await tx.posCashMovement.create({ data: { id: p.movementId, companyId: device.companyId, sessionId: s.id, kind: out ? 'OUT' : 'IN', amount: p.amount, reason,
      createdById: p.operatorId, createdAt: asDate(p.localAt), sourceOpId: op.opId } });
    return { state: 'APPLIED', centralRef: `movement:${p.movementId}` };
  }

  async function consumeStock(tx, device, p, order, lines, reviewed) {
    const companyId = device.companyId;
    const items = [...(p.consumption ?? [])].sort((a, b) => a.itemId.localeCompare(b.itemId));
    for (const c of items) {
      const snap = p.lines.find((l) => l.snapshot.itemId === c.itemId).snapshot;
      const product = await tx.catalogProduct.findFirst({ where: { id: snap.productId, companyId } });
      if (!product) reconcile('ITEM_UNKNOWN', `El artículo ${snap.sku ?? snap.name} ya no existe en el catálogo.`);
      if (!product.trackStock) continue;
      const variantId = snap.variantId ?? null, qty = decimal(c.qty);
      await commands.lock(tx, `catalog:item:${companyId}:${snap.productId}:${variantId ?? 'base'}`);
      if (device.edgeOrigin) {
        await consumeEdgeDelegation(tx, device, p, order, lines, snap, c, reviewed);
        continue;
      }
      // F03-D: a sale confirmed during a supervised contingency was sold against the quota the Edge reserved for it.
      if (sharedStock && !p.contingency) {
        for (const line of lines.filter((l) => l.productId === snap.productId && (l.variantId ?? null) === variantId)) {
          try {
            await stock.move(tx, { companyId, actorId: order.createdById, productId: snap.productId, variantId, outletId: order.outletId, delta: decimal(line.quantity).neg(),
              operationKey: `sale:${order.id}:${line.id}`, sourceType: 'POS_SALE', sourceId: order.id, sourceLineId: line.id, reason: `Venta en Edge ${p.folio.text}` });
          } catch (err) {
            if (err instanceof CommerceError) reconcile(err.code === 'INSUFFICIENT_STOCK' ? 'INSUFFICIENT_STOCK' : 'STOCK_LEDGER', `Inventario de ${snap.sku ?? snap.name}: ${err.message}`);
            throw err;
          }
        }
        continue;
      }
      const [quota] = await tx.$queryRaw`SELECT id::text AS id, assigned, consumed, expires_at FROM pos_terminal_stock_quota WHERE terminal_id = ${device.terminalId}::uuid
        AND product_id = ${snap.productId}::uuid AND COALESCE(variant_id, ${NIL}::uuid) = COALESCE(${variantId}::uuid, ${NIL}::uuid) AND status = 'ACTIVE' FOR UPDATE`;
      if (!quota) {
        const closed = await tx.posTerminalStockQuota.findFirst({ where: { companyId, terminalId: device.terminalId, productId: snap.productId, variantId, status: 'CLOSED' } });
        reconcile(closed ? 'QUOTA_CLOSED' : 'QUOTA_MISSING', closed ? `El cupo de ${snap.sku ?? snap.name} se cerró (baja): requiere ajuste de inventario.` : `La terminal no tenía cupo de ${snap.sku ?? snap.name}.`);
      }
      if (!reviewed && quota.expires_at && p.localAt > new Date(quota.expires_at).getTime()) reconcile('QUOTA_EXPIRED', `El cupo de ${snap.sku ?? snap.name} había vencido al vender.`);
      const left = decimal(quota.assigned).minus(decimal(quota.consumed));
      if (qty.gt(left) && !reviewed) reconcile('QUOTA_EXCEEDED', `La terminal vendió ${qty} de ${snap.sku ?? snap.name} con ${left} de cupo pendiente.`);
      const take = qty.lt(left) ? qty : left; // reviewed excess comes from the outlet's free stock (the ledger refuses if there is none)
      const requestId = uuidFrom(`offline-sale:${order.id}:${c.itemId}`);
      if (take.gt(0)) {
        await tx.posTerminalStockQuotaEvent.create({ data: { companyId, quotaId: quota.id, requestId, kind: 'CONSUMED', delta: take, actorId: null } });
        await tx.posTerminalStockQuota.update({ where: { id: quota.id }, data: { consumed: { increment: take }, version: { increment: 1 }, updatedAt: new Date(now()) } });
      }
      // Consumption first, then the ledger outflow: committed and balance drop together, free stock is unchanged.
      for (const line of lines.filter((l) => l.productId === snap.productId && (l.variantId ?? null) === variantId)) {
        try {
          await stock.move(tx, { companyId, actorId: order.createdById, productId: snap.productId, variantId, outletId: order.outletId, delta: decimal(line.quantity).neg(),
            operationKey: `sale:${order.id}:${line.id}`, sourceType: 'POS_SALE', sourceId: order.id, sourceLineId: line.id, reason: `Venta sin conexión ${p.folio.text}` });
        } catch (err) {
          // A reviewed excess draws on the outlet's FREE stock, which layaway holds, other quotas and Edge delegations legitimately own. Nothing
          // is forced and nothing is lost: the sale stays reviewable (QUOTA_EXCEEDED, not an unacceptable ledger reason) so the reviewer can
          // release stock and accept again, or reject it, with the cause spelled out.
          if (err instanceof CommerceError && reviewed && qty.gt(left) && err.code === 'INSUFFICIENT_STOCK') {
            reconcile('QUOTA_EXCEEDED', `La terminal vendió ${qty} de ${snap.sku ?? snap.name} con ${left} de cupo pendiente y las existencias libres de la sucursal no alcanzan para el excedente: están apartadas o asignadas a otra caja o Edge. Libera existencias (cancela o acorta el apartado, devuelve cupo o ajusta el inventario) y acepta de nuevo.`);
          }
          if (err instanceof CommerceError) reconcile('STOCK_LEDGER', `Inventario de ${snap.sku ?? snap.name}: ${err.message}`);
          throw err;
        }
      }
    }
  }

  /**
   * F03-C, central side: a sale an Edge consolidated consumes the stock delegated to that Edge (never the outlet's free
   * stock). Consumption first, then the ledger outflow, as with terminal quotas: the outlet's free stock is unchanged.
   */
  async function consumeEdgeDelegation(tx, device, p, order, lines, snap, c, reviewed) {
    const companyId = device.companyId, variantId = snap.variantId ?? null, qty = decimal(c.qty);
    const [d] = await tx.$queryRaw`SELECT id::text AS id, assigned, consumed, returned, released FROM edge_stock_delegation WHERE edge_id = ${device.edgeOrigin.edgeId}::uuid
      AND product_id = ${snap.productId}::uuid AND COALESCE(variant_id, ${NIL}::uuid) = COALESCE(${variantId}::uuid, ${NIL}::uuid) FOR UPDATE`;
    if (!d) reconcile('QUOTA_MISSING', `El Edge no tenía existencias delegadas de ${snap.sku ?? snap.name}.`);
    const held = decimal(d.assigned).minus(d.released).minus(d.consumed).plus(d.returned);
    if (qty.gt(held) && !reviewed) reconcile('QUOTA_EXCEEDED', `El Edge vendió ${qty} de ${snap.sku ?? snap.name} con ${held} delegadas pendientes.`);
    const take = qty.lt(held) ? qty : held;
    if (take.gt(0)) {
      await tx.edgeStockDelegationEvent.create({ data: { companyId, delegationId: d.id, requestId: uuidFrom(`edge-sale:${order.id}:${c.itemId}`), kind: 'CONSUMED', delta: take } });
      await tx.edgeStockDelegation.update({ where: { id: d.id }, data: { consumed: { increment: take }, version: { increment: 1 }, updatedAt: new Date(now()) } });
    }
    for (const line of lines.filter((l) => l.productId === snap.productId && (l.variantId ?? null) === variantId)) {
      try {
        await stock.move(tx, { companyId, actorId: order.createdById, productId: snap.productId, variantId, outletId: order.outletId, delta: decimal(line.quantity).neg(),
          operationKey: `sale:${order.id}:${line.id}`, sourceType: 'POS_SALE', sourceId: order.id, sourceLineId: line.id, reason: `Venta en Edge ${p.folio.text}` });
      } catch (err) {
        if (err instanceof CommerceError) reconcile('STOCK_LEDGER', `Inventario de ${snap.sku ?? snap.name}: ${err.message}`);
        throw err;
      }
    }
  }

  /** F03-C, central side: the folio must fall inside a range the central instance delegated to this Edge. */
  async function edgeLeaseOf(tx, device, p) {
    const companyId = device.companyId;
    const series = await tx.posReceiptSeries.findFirst({ where: { id: p.seriesId, companyId } });
    if (!series || series.terminalId !== device.terminalId || series.issuer !== 'DEVICE' || series.code !== p.folio.series) reconcile('LEASE_INVALID', 'La serie del folio no pertenece a esta terminal.', 'GRAVE');
    const n = BigInt(p.folio.number);
    const d = await tx.edgeFolioDelegation.findFirst({ where: { companyId, edgeId: device.edgeOrigin.edgeId, seriesId: series.id, rangeFrom: { lte: n }, rangeTo: { gte: n } } });
    if (!d) reconcile('LEASE_INVALID', 'El folio está fuera de los rangos delegados a este Edge.', 'GRAVE');
    const lease = await tx.posFolioLease.findUnique({ where: { id: d.leaseId } });
    return { series, lease: { status: d.status === 'REVOKED' ? 'REVOKED' : lease.status, revokedAt: lease.revokedAt ?? null }, n };
  }

  /** The device series and lease a folio was taken from (sales and refunds share the device's series). */
  async function leaseOf(tx, device, p) {
    if (device.edgeOrigin) return edgeLeaseOf(tx, device, p);
    const companyId = device.companyId;
    const series = await tx.posReceiptSeries.findFirst({ where: { id: p.seriesId, companyId } });
    if (!series || series.terminalId !== device.terminalId || series.issuer !== 'DEVICE' || series.code !== p.folio.series) reconcile('LEASE_INVALID', 'La serie del folio no pertenece a esta terminal.', 'GRAVE');
    const lease = await tx.posFolioLease.findFirst({ where: { id: p.leaseId, seriesId: series.id, companyId } });
    const n = BigInt(p.folio.number);
    if (!lease || lease.deviceId !== device.id || n < lease.rangeFrom || n > lease.rangeTo) reconcile('LEASE_INVALID', 'El folio está fuera de los rangos otorgados al dispositivo.', 'GRAVE');
    return { series, lease, n };
  }
  const refunds = createRefundAppliers({ commands, folios, stock, now, sessionOf, leaseOf, conflict, reconcile, waitFor, reject, sharedStock, exactShared });

  async function customerGroupOf(tx, companyId, customer, reviewed) {
    const profile = await tx.posCustomerProfile.findUnique({ where: { companyId_contactId: { companyId, contactId: customer.id } } });
    if (!reviewed && !profile?.enabled) reconcile('CUSTOMER_UNKNOWN', 'El cliente de la venta no está activo en la instancia.');
    if (!reviewed && (profile?.priceGroup ?? null) !== (customer.priceGroup ?? null)) reconcile('CUSTOMER_GROUP_CHANGED', 'El grupo de precios del cliente cambió desde la última sincronización de la caja.');
    return customer.priceGroup ?? undefined;
  }

  // The quote a register charged: of this company, valid when sold, used once, and every quoted line pinned exactly once
  // at its quoted price and discount (the rest of the sale is priced normally and verified by the rules above).
  async function quoteOf(tx, companyId, p, reviewed) {
    await commands.lock(tx, `pos-quote-use:${p.quote.id}`);
    const q = await tx.posQuote.findFirst({ where: { id: p.quote.id, companyId } });
    if (!q) reconcile('QUOTE_UNKNOWN', 'La cotización de la venta no existe en la empresa.', 'GRAVE');
    if (q.status === 'CANCELLED') reconcile('QUOTE_CANCELLED', 'La cotización se canceló antes de importar la venta.', 'GRAVE');
    if (q.status === 'CONVERTED' && q.convertedOrderId !== p.saleId) reconcile('QUOTE_ALREADY_USED', 'La cotización ya se cobró en otra venta.', 'GRAVE');
    if (!reviewed && q.validUntil.getTime() < p.localAt) reconcile('QUOTE_EXPIRED', 'La cotización estaba vencida al vender.', 'REVIEW');
    const key = (productId, quantity, unitPrice, discount) => `${productId}|${decimal(quantity).toFixed(3)}|${decimal(unitPrice).toFixed(2)}|${decimal(discount).toFixed(2)}`;
    const want = q.lines.map((l) => key(l.productId, l.quantity, l.unitPrice, l.discountAmount)).sort();
    const got = p.lines.filter((l) => l.pricing?.pinned === 'quote').map((l) => key(l.snapshot.productId, l.quantity, l.snapshot.unitPrice, l.ruleDiscount ?? '0')).sort();
    if (want.join() !== got.join() || p.lines.some((l) => l.pricing?.pinned === 'quote' && decimal(l.discountAmount ?? '0').gt(decimal(l.ruleDiscount ?? '0')))) reconcile('QUOTE_MISMATCH', 'Las partidas fijadas no coinciden con la cotización.', 'GRAVE');
    return q;
  }

  async function applySale(tx, device, op, p, attachments, reviewed) {
    const companyId = device.companyId;
    if (sharedStock) await authorizeEdgeSale(device, p);
    // F05-C: rule discounts are verified against the rule-set version the register held, never re-priced with today's rules.
    // AirFlow D2: the customer must be a known, enabled customer of the company whose price group is the one the register used.
    const group = p.customer ? await customerGroupOf(tx, companyId, p.customer, reviewed) : undefined;
    const ruleProblem = await createCatalogPriceRules({ prisma: tx }).verifySale(tx, companyId, p.outletId, p.lines.filter((l) => l.pricing?.pinned !== 'quote'), group);
    const quote = p.quote ? await quoteOf(tx, companyId, p, reviewed) : null;
    if (ruleProblem) reconcile('PRICE_RULE_MISMATCH', ruleProblem, 'REVIEW');
    // F05-C0: a sale of a measured item (kg, L, m) is applied only when the terminal declared the exact-quantity contract in the SIGNED
    // operation, the instance is not under a shared (Edge) ledger or contingency (CP3), and every quantity honors the product's rule.
    const units = new Map((await tx.catalogProduct.findMany({ where: { companyId, id: { in: [...new Set(p.lines.map((l) => l.snapshot.productId))] } }, select: { id: true, sku: true, name: true, quantityUnit: true, quantityMin: true, quantityStep: true } })).map((x) => [x.id, x]));
    const measured = [...units.values()].filter((x) => x.quantityUnit !== 'PIECE');
    if (measured.length) {
      const label = measured[0].sku ?? measured[0].name;
      if (p.quantityContract !== 'exact-v1') reconcile('UNIT_NOT_SUPPORTED_OFFLINE', `El artículo ${label} se vende por peso, volumen o longitud y esta caja aún no lo admite.`, 'GRAVE');
      // CP3-A: a permanent Edge (shared ledger, Decimal stock moves) sells measured items; CP3-C: a contingency sale of a measured item consumes the exact quota the Edge granted (grant gated by exactShared).
      if (sharedStock && !exactShared()) reconcile('UNIT_NOT_SUPPORTED_OFFLINE', `El artículo ${label} se vende por peso, volumen o longitud y este modo aún no lo admite.`, 'GRAVE');
      for (const l of p.lines) {
        const u = units.get(l.snapshot.productId);
        if (u.quantityUnit === 'PIECE') continue;
        const q = decimal(l.quantity);
        if (q.lt(u.quantityMin) || !q.mod(u.quantityStep).isZero()) reconcile('QUANTITY_RULE', `La cantidad de ${u.sku ?? u.name} no respeta su mínimo o incremento.`, 'GRAVE');
      }
    }
    // Central side of an Edge sale: the Edge checked its grant; the operator must still be a member of the company here.
    if (device.edgeOrigin && !await tx.membership.findFirst({ where: { companyId, userId: p.operatorId }, select: { id: true } })) reconcile('OPERATOR_UNKNOWN', 'El operador de la venta no pertenece a la empresa.', 'GRAVE');
    const session = await sessionOf(tx, device, p.sessionId);
    const { series, lease, n } = await leaseOf(tx, device, p);
    if (!reviewed && lease.status === 'REVOKED' && lease.revokedAt && p.localAt > lease.revokedAt.getTime()) reconcile('LEASE_REVOKED', 'El rango de folios estaba revocado al vender.');
    const body = without(p, ['integrity']);
    const id = await folios.registerIdentity(tx, { companyId, kind: 'SALE', id: p.saleId, opId: op.opId, deviceId: device.id, terminalId: device.terminalId, folioText: p.folio.text, payload: body });
    if (id.verdict === 'DUPLICATE') return { state: 'DUPLICATE', centralRef: `order:${p.saleId}` };
    if (id.verdict !== 'NEW') conflict(id.verdict);
    if (session.status !== 'OPEN') reconcile('SESSION_CLOSED', 'La venta llegó después del cierre de su caja.', 'GRAVE');
    const cash = await tx.posPaymentMethod.findFirst({ where: { companyId, kind: 'CASH', enabled: true }, orderBy: { createdAt: 'asc' } });
    if (!cash) reconcile('NO_CASH_METHOD', 'La empresa no tiene un método de pago en efectivo activo.');
    // A card sale is only possible under a grant that carried the card flag; if the method was disabled since, a person decides.
    const card = p.payments.some((x) => x.method === 'CARD') ? await tx.posPaymentMethod.findFirst({ where: { companyId, kind: 'CARD', enabled: true }, orderBy: { createdAt: 'asc' } }) : null;
    if (p.payments.some((x) => x.method === 'CARD') && !card) reconcile('NO_CARD_METHOD', 'La empresa no tiene un método de pago con tarjeta activo.');
    const receipt = attachments.receipt, at = asDate(p.localAt), currency = receipt.currency ?? p.lines[0].snapshot.currency;
    // Same lock key as online order creation (pos-recovery-orders.js): both take order numbers from one sequence.
    await commands.lock(tx, `order-number:${companyId}`);
    const last = await tx.posOrder.findFirst({ where: { companyId }, orderBy: { orderNumber: 'desc' }, select: { orderNumber: true } });
    const discount = p.lines.reduce((t, l) => t.plus(l.discountAmount ?? '0'), decimal(0));
    const order = await tx.posOrder.create({ data: { id: p.saleId, companyId, outletId: p.outletId, sessionId: session.id, terminalId: device.terminalId, orderNumber: (last?.orderNumber ?? 0) + 1,
      status: 'PAID', fulfillmentType: 'TAKEAWAY', salesChannel: 'IN_STORE', currency, ...(p.customer ? { customerId: p.customer.id } : {}), experience: 'RETAIL', subtotalAmount: p.totals.netBase, discountAmount: amount(discount),
      taxAmount: p.totals.taxAmount, totalAmount: p.totals.totalAmount, paidAmount: p.totals.totalAmount, openedAt: at, paidAt: at, createdById: p.operatorId, stockStatus: 'APPLIED',
      taxSnapshot: { source: 'OFFLINE_DEVICE', lines: p.lines.map((l) => ({ itemId: l.snapshot.itemId, rate: l.snapshot.tax.rate, included: l.snapshot.tax.included })) },
      source: 'OFFLINE_DEVICE', deviceId: device.id, importedAt: new Date(now()),
      // F02-E2: a terminal that may refund offline keeps exclusive refund authority over its sales until it releases them.
      ...(device.edgeOrigin ? { refundAuthority: 'EDGE', refundAuthorityAt: new Date(now()), refundAuthorityRef: `edge:${device.edgeOrigin.edgeId}` }
        : sharedStock ? { refundAuthority: 'EDGE', refundAuthorityAt: new Date(now()), refundAuthorityRef: `edge:${device.id}` }
        : device.capabilities?.includes('pos.return.create') ? { refundAuthority: 'DEVICE', refundAuthorityAt: new Date(now()), refundAuthorityRef: `device:${device.id}` } : {}) } });
    const lines = [];
    for (const l of p.lines) {
      const s = l.snapshot;
      lines.push(await tx.posOrderLine.create({ data: { orderId: order.id, productId: s.productId, variantId: s.variantId ?? null, productName: s.name, variantLabel: s.variantLabel ?? null, sku: s.sku,
        quantity: l.quantity, quantityUnit: units.get(s.productId)?.quantityUnit ?? 'PIECE', unitPrice: s.unitPrice, baseUnitPrice: s.unitPrice, discountAmount: l.discountAmount ?? '0', taxRate: s.tax.rate, taxIncluded: s.tax.included, priceVersion: s.priceVersion,
        taxAmount: l.taxAmount, totalAmount: l.totalAmount, kitchenStatus: 'DELIVERED', sourceLineId: typeof l.lineId === 'string' ? l.lineId : null,
        ...(l.pricing ? { pricing: { ...l.pricing, ruleDiscount: l.ruleDiscount ?? '0.00' } } : {}) } }));
    }
    if (quote) {
      await tx.posQuote.updateMany({ where: { id: quote.id, status: { in: ['DRAFT', 'SENT'] } }, data: { status: 'CONVERTED', convertedOrderId: order.id } });
      await auditOperator(tx, { companyId, actorId: p.operatorId, moduleKey: 'runly.pos', entityType: 'pos_quote', entityId: quote.id, action: 'pos.quote.convert', metadata: { orderId: order.id, deviceId: device.id } });
    }
    const methodOf = new Map([['CASH', cash], ['CARD', card]]);
    for (const kind of new Set(p.payments.map((x) => x.method).filter((m) => ONLINE_TENDERS.includes(m)))) {
      const m = await tx.posPaymentMethod.findFirst({ where: { companyId, kind, enabled: true }, orderBy: { createdAt: 'asc' } });
      if (!m) reconcile('METHOD_DISABLED', 'La empresa desactivó un método de pago de esta venta.');
      methodOf.set(kind, m);
    }
    const ctxOf = { companyId, actorId: p.operatorId };
    for (const pay of p.payments) {
      const row = await tx.posPayment.create({ data: { companyId, orderId: order.id, paymentMethodId: methodOf.get(pay.method).id, amount: pay.applied, tenderedAmount: pay.tendered ?? null, changeAmount: pay.change ?? null,
        reference: cardReference(pay) ?? pay.reference?.centralId ?? null, status: 'CAPTURED', paidAt: at, createdById: UUID.test(pay.processedBy ?? '') ? pay.processedBy : p.operatorId, sessionId: session.id } });
      if (pay.method === 'CARD') {
        // Charged on a connected terminal: the code matches the request this same device made. Any other card is reconciled by a person.
        const charge = await terminals.consume(tx, { companyId, deviceId: device.id, code: pay.reference.authCode, amount: pay.applied, paymentId: row.id });
        await reviews.cardCaptured(tx, { companyId, paymentId: row.id, amount: pay.applied, reference: cardReference(pay), deviceId: device.id, batch: charge?.batch });
      }
      else if (pay.method === 'TRANSFER') { if (!await reviews.consumeTransfer(tx, { companyId, deviceId: device.id, reviewId: pay.reference.centralId, amount: pay.applied, paymentId: row.id })) reconcile('TRANSFER_UNCONFIRMED', 'La transferencia no está confirmada por una persona o no corresponde a esta venta.', 'GRAVE'); }
      else if (ONLINE_TENDERS.includes(pay.method) && !await customers.consumeHold(tx, ctxOf, { deviceId: device.id, holdId: pay.reference.centralId, method: pay.method, contactId: p.customer.id, amount: pay.applied, orderId: order.id, paymentId: row.id })) reconcile('HOLD_INVALID', 'La autorización de crédito o puntos no corresponde a esta venta o ya se usó.', 'GRAVE');
    }
    await consumeStock(tx, device, p, order, lines, reviewed);
    // Same counter lock as online receipts; the folio is the one the device printed (never renumbered).
    await commands.lock(tx, `receipt:${companyId}`);
    const lastReceipt = await tx.posReceipt.findFirst({ where: { companyId }, orderBy: { receiptNumber: 'desc' }, select: { receiptNumber: true } });
    const receiptNumber = (lastReceipt?.receiptNumber ?? 0) + 1;
    const created = await tx.posReceipt.create({ data: { companyId, orderId: order.id, receiptNumber, kind: 'SALE', printedCount: 0, seriesId: series.id, folioNumber: n, folioText: p.folio.text,
      payload: { source: 'OFFLINE_DEVICE', deviceId: device.id, envelopeHash: p.integrity.payloadHash, deviceReceipt: receipt, document: serverDocument(p, receipt, { order, receiptNumber, cashName: cash.name, cardName: card?.name }) } } });
    return { state: 'APPLIED', centralRef: `order:${order.id}`, receiptId: created.id };
  }

  async function applyClose(tx, device, op, p) {
    const s = await sessionOf(tx, device, p.sessionId);
    if (s.status === 'CLOSED') {
      const same = s.closedAt?.getTime() === p.closedAt && decimal(s.countedCashAmount ?? -1).eq(decimal(p.counted));
      if (same) return { state: 'DUPLICATE', centralRef: `session:${s.id}` };
      reconcile('CLOSE_CONFLICT', 'La caja ya figura cerrada con otros datos.', 'GRAVE');
    }
    const sm = p.summary;
    const orders = await tx.posOrder.findMany({ where: { companyId: device.companyId, sessionId: s.id, source: 'OFFLINE_DEVICE', status: { in: ['PAID', 'REFUNDED'] } }, select: { id: true } });
    const payments = await tx.posPayment.findMany({ where: { companyId: device.companyId, sessionId: s.id, status: 'CAPTURED', paymentMethod: { kind: 'CASH' } }, select: { amount: true } });
    const moves = await tx.posCashMovement.findMany({ where: { companyId: device.companyId, sessionId: s.id }, select: { kind: true, amount: true } });
    const cashSales = sum(payments, 'amount'), cin = sum(moves.filter((m) => m.kind === 'IN'), 'amount'), cout = sum(moves.filter((m) => m.kind === 'OUT'), 'amount');
    const refundMoves = moves.filter((m) => m.kind === 'REFUND_OUT'), rout = sum(refundMoves, 'amount'), wantRefunds = decimal(sm.refundsOut ?? '0'), refundsCount = sm.refundsCount ?? 0;
    const wantIn = decimal(sm.cashIn).plus(sm.correctionsIn), wantOut = decimal(sm.cashOut).plus(sm.correctionsOut);
    if (orders.length < sm.salesCount || cashSales.lt(decimal(sm.cashSales)) || cin.lt(wantIn) || cout.lt(wantOut) || refundMoves.length < refundsCount || rout.lt(wantRefunds)) {
      waitFor('SALES_PENDING', `El cierre espera ${sm.salesCount - orders.length} venta(s) o movimientos aún no consolidados.`);
    }
    if (orders.length !== sm.salesCount || !cashSales.eq(decimal(sm.cashSales)) || !cin.eq(wantIn) || !cout.eq(wantOut) || refundMoves.length !== refundsCount || !rout.eq(wantRefunds) || !decimal(s.openingCashAmount).eq(decimal(sm.opening))) {
      reconcile('CLOSE_MISMATCH', 'El cierre del dispositivo no coincide con lo consolidado en la instancia.', 'GRAVE');
    }
    const done = await tx.posSession.updateMany({ where: { id: s.id, status: 'OPEN' }, data: { status: 'CLOSED', closedById: p.closedBy, closedAt: asDate(p.closedAt),
      expectedCashAmount: sm.expected, countedCashAmount: p.counted, differenceAmount: p.difference, notes: p.reason ? String(p.reason).slice(0, 500) : null } });
    if (done.count !== 1) reconcile('CLOSE_CONFLICT', 'La caja cambió durante el cierre.', 'GRAVE');
    return { state: 'APPLIED', centralRef: `session:${s.id}` };
  }

  // ---------- inbox ----------
  async function writeRow(tx, device, op, meta, result, extra) {
    const data = { state: result.state, reasonCode: result.code ?? null, reason: result.reason ?? null, severity: result.severity ?? null, centralRef: result.centralRef ?? null,
      updatedAt: new Date(now()), ...(result.state === 'APPLIED' || result.state === 'DUPLICATE' ? { appliedAt: new Date(now()) } : {}) };
    let row = await tx.posCommerceInbox.findUnique({ where: { companyId_opId_payloadHash: { companyId: device.companyId, opId: op.opId, payloadHash: meta.hash } } });
    row = row
      ? await tx.posCommerceInbox.update({ where: { id: row.id }, data: { ...data, attempts: { increment: 1 }, ...(extra.recoveryId ? { recoveryId: extra.recoveryId, channel: extra.channel } : {}) } })
      : await tx.posCommerceInbox.create({ data: { ...data, companyId: device.companyId, deviceId: device.id, terminalId: device.terminalId, opId: op.opId, opType: meta.type,
        entityId: meta.entityId, seq: op.seq, payloadHash: meta.hash, payload: op.payload, attachments: op.attachments ?? null, dependsOn: (op.payload.dependsOn ?? []).filter((d) => UUID.test(d)),
        channel: extra.channel, recoveryId: extra.recoveryId ?? null, localAt: asDate(localAtOf(meta.type, op.payload)) } });
    if (extra.resolution) {
      await tx.posCommerceResolution.create({ data: { companyId: device.companyId, inboxId: row.id, action: extra.resolution.action, fromState: extra.resolution.fromState, toState: row.state, note: extra.resolution.note, actorId: extra.resolution.actorId } });
    }
    const ack = await makeAck(device, row);
    row = await tx.posCommerceInbox.update({ where: { id: row.id }, data: { ack } });
    if (events) await events.record(tx, row, device);
    return row;
  }

  /** One operation, one transaction. Returns the inbox row (with its signed ack). */
  async function ingestOne(device, op, { channel = 'SYNC', recoveryId = null, reviewed = false, resolution = null } = {}) {
    const type = OP_TYPES[op?.opType];
    const malformed = !UUID.test(op?.opId ?? '') || !type || !op.payload || typeof op.payload !== 'object' || Array.isArray(op.payload) || !Number.isInteger(op.seq) || op.seq < 1;
    let hash = null;
    try { if (!malformed) hash = sha(canonicalJson(op.payload)); } catch { hash = null; }
    const entityId = type ? entityOf(type, op.payload) : null;
    if (malformed || !hash || !UUID.test(entityId ?? '')) {
      const a = { opId: String(op?.opId ?? ''), entityId: '', payloadHash: '', state: 'REJECTED_INTEGRITY', reasonCode: 'MALFORMED', reason: 'Operación mal formada.' };
      return { ...a, ack: await makeAck(device, a) };
    }
    const meta = { type, hash, entityId }, extra = { channel, recoveryId, resolution };
    for (let attempt = 1; ; attempt++) {
      try {
        return await prisma.$transaction(async (tx) => {
          await commands.lock(tx, `commerce-op:${device.companyId}:${op.opId}`);
          const rows = await tx.posCommerceInbox.findMany({ where: { companyId: device.companyId, opId: op.opId } });
          const same = rows.find((r) => r.payloadHash === hash);
          if (same && FINAL_STATES.includes(same.state) && !resolution) {
            return tx.posCommerceInbox.update({ where: { id: same.id }, data: { attempts: { increment: 1 }, updatedAt: new Date(now()) } });
          }
          if (!same && rows.length) reconcile('IDENTITY_CONFLICT', 'El identificador de operación ya llegó con otro contenido.', 'GRAVE');
          // Two different operations under one journal position of one device: a restored backup or a copied disk (clone).
          if (!same && await tx.posCommerceInbox.findFirst({ where: { companyId: device.companyId, deviceId: device.id, seq: op.seq, opId: { not: op.opId } }, select: { id: true } })) {
            reconcile('CLONE_SUSPECTED', 'Otra operación del mismo dispositivo ocupa esta posición del diario: posible copia o restauración.', 'GRAVE');
          }
          checkIntegrity(type, op.payload, op.attachments);
          checkScope(device, type, op.payload);
          if (events && ['origin','originEdgeId','authorityGeneration','delegationId','delegationRef','eventId'].some((k) => Object.hasOwn(op.payload, k) || Object.hasOwn(op, k))) {
            reject('REJECTED_AUTH', 'CLIENT_AUTHORITY_METADATA', 'El origen y la autoridad solo los determina el servidor.');
          }
          checkPolicy(device, type, op.payload, { channel, reviewed, nowMs: now() });
          // F03-C: authority defects of an Edge event found by the central receiver (window, revoked delegation, old generation).
          if (device.edgeOrigin?.violation && !reviewed) reconcile(device.edgeOrigin.violation.code, device.edgeOrigin.violation.reason);
          const apply = { SALE: () => applySale(tx, device, op, op.payload, op.attachments, reviewed), CASH_SESSION_OPEN: () => applyOpen(tx, device, op, op.payload),
            CASH_MOVEMENT: () => applyMovement(tx, device, op, op.payload), CASH_SESSION_CLOSE: () => applyClose(tx, device, op, op.payload),
            REFUND: () => refunds.applyRefund(tx, device, op, op.payload, op.attachments, reviewed), REFUND_RELEASE: () => refunds.applyRelease(tx, device, op, op.payload), PRINT_EXCEPTION: () => applyPrintException(tx, device, op, op.payload) }[type];
          return writeRow(tx, device, op, meta, await apply(), extra);
        }, { timeout: 30_000, maxWait: 15_000 });
      } catch (err) {
        if (err instanceof Outcome && err.code === 'DEVICE_REVOKED') {
          // Not persisted: a refusal of ordinary sync must never block the later recovery of the same operation.
          const a = { opId: op.opId, entityId, payloadHash: hash, state: err.state, reasonCode: err.code, reason: err.message, severity: err.severity };
          return { ...a, ack: await makeAck(device, a) };
        }
        if (err instanceof Outcome) {
          // Effects rolled back; the verdict and the evidence are kept (and acked) in their own transaction.
          return prisma.$transaction(async (tx) => {
            await commands.lock(tx, `commerce-op:${device.companyId}:${op.opId}`);
            return writeRow(tx, device, op, meta, { state: err.state, code: err.code, reason: err.message, severity: err.severity }, extra);
          });
        }
        // Concurrent online sale took the same order number, or a serialization retry: the whole op is retried.
        if (attempt < 3 && (err?.code === 'P2002' || err?.code === 'P2034')) continue;
        throw err;
      }
    }
  }

  /** Re-evaluates operations waiting for a dependency (out-of-order arrival) until nothing moves. */
  async function drain(device) {
    for (let round = 0; round < 50; round++) {
      const waiting = await prisma.posCommerceInbox.findMany({ where: { companyId: device.companyId, deviceId: device.id, state: 'WAITING_DEPENDENCY' }, orderBy: { seq: 'asc' }, take: 500 });
      let moved = false;
      for (const w of waiting) {
        const row = await ingestOne(device, { opId: w.opId, opType: Object.keys(OP_TYPES).find((k) => OP_TYPES[k] === w.opType), seq: w.seq, payload: w.payload, attachments: w.attachments }, { channel: w.channel, recoveryId: w.recoveryId });
        if (row.state !== 'WAITING_DEPENDENCY') moved = true;
      }
      if (!moved) return;
    }
  }

  /** A batch from one device (sync or recovery). Applied in device order (seq); answered with one signed ack per op. */
  async function ingest(device, ops, options = {}) {
    if (!Array.isArray(ops) || ops.length > MAX_BATCH) throw new CommerceError('VALIDATION_ERROR', `Lote inválido (máximo ${MAX_BATCH} operaciones).`, 400);
    const sorted = [...ops].sort((a, b) => (a?.seq ?? 0) - (b?.seq ?? 0));
    const out = new Map();
    for (const op of sorted) out.set(op?.opId, await ingestOne(device, op, options));
    if ([...out.values()].some((r) => r.state === 'APPLIED')) await drain(device);
    const acks = [];
    for (const op of ops) {
      const r = out.get(op?.opId);
      const fresh = r?.id ? await prisma.posCommerceInbox.findUnique({ where: { id: r.id } }) : r;
      acks.push(fresh.ack);
    }
    return acks;
  }

  return { ingest, ingestOne, drain, makeAck };
}

/** Server receipt document (schemaVersion 1) for an imported sale, so ERP views and reprints use the shared layout. */
/** What the ERP keeps of a card approval: its code and, when given, the last four digits. */
export const cardReference = (pay) => (pay.method === 'CARD' ? `${pay.reference.authCode}${pay.reference.last4 ? ` ****${pay.reference.last4}` : ''}` : null);

export function serverDocument(p, r, { order, receiptNumber, cashName, cardName }) {
  const h = r.header ?? {};
  return {
    schemaVersion: 1, kind: 'SALE', copy: false, source: 'OFFLINE_DEVICE',
    header: { companyId: p.companyId, companyName: h.businessName ?? null, outletId: p.outletId, outletName: h.outletName ?? null, terminalId: p.terminalId, terminalName: h.terminalName ?? null,
      receiptNumber, orderId: order.id, orderNumber: order.orderNumber, currency: r.currency ?? null, issuedAt: new Date(p.localAt).toISOString(), folioText: p.folio.text, folioNumber: String(p.folio.number) },
    lines: p.lines.map((l) => ({ orderLineId: null, productId: l.snapshot.productId, variantId: l.snapshot.variantId ?? null, name: l.snapshot.name, variantLabel: l.snapshot.variantLabel ?? null, sku: l.snapshot.sku,
      quantity: decimal(l.quantity).toFixed(3), unitPrice: amount(l.snapshot.unitPrice), discountAmount: amount(l.discountAmount ?? 0), subtotalAmount: amount(l.netBase), taxAmount: amount(l.taxAmount), totalAmount: amount(l.totalAmount) })),
    payments: p.payments.map((x) => (ONLINE_TENDERS.includes(x.method)
      ? { paymentId: null, paymentMethodId: null, name: { CREDIT: 'Crédito', POINTS: 'Puntos', TRANSFER: 'Transferencia' }[x.method], kind: x.method, amount: amount(x.applied), tenderedAmount: amount(x.applied), changeAmount: '0.00', reference: x.reference.centralId }
      : x.method === 'CARD'
      ? { paymentId: null, paymentMethodId: null, name: cardName ?? 'Tarjeta', kind: 'CARD', amount: amount(x.applied), tenderedAmount: amount(x.applied), changeAmount: '0.00', reference: cardReference(x) }
      : { paymentId: null, paymentMethodId: null, name: cashName ?? 'Efectivo', kind: 'CASH', amount: amount(x.applied), tenderedAmount: amount(x.tendered), changeAmount: amount(x.change), reference: null })),
    refundId: null,
    totals: { subtotalAmount: amount(p.totals.netBase), taxAmount: amount(p.totals.taxAmount), totalAmount: amount(p.totals.totalAmount), capturedAmount: amount(p.totals.totalAmount), refundedAmount: '0.00',
      netPaidAmount: amount(p.totals.totalAmount), tenderedAmount: amount(sum(p.payments.map((x) => ({ t: x.tendered ?? x.applied })), 't')), changeAmount: amount(sum(p.payments.map((x) => ({ c: x.change ?? '0' })), 'c')) },
    notice: r.notice ?? 'Comprobante comercial. No es un CFDI.', historicalCurrencyUnknown: !/^[A-Z]{3}$/.test(r.currency ?? ''),
    profile: { businessName: h.businessName ?? null, address: h.address ?? null, phone: h.phone ?? null, taxId: h.taxId ?? null, thanks: r.presentation?.thanks ?? null, promo: r.presentation?.promo ?? null,
      returnPolicy: r.presentation?.returnPolicy ?? null, showSku: Boolean(r.presentation?.showSku), paperWidth: 58 },
  };
}
