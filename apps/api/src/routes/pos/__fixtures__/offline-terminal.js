// F02-E test double of a Windows offline terminal: builds the SAME envelopes the Rust runtime journals (sale v2 with
// its sealed receipt snapshot, cash-session v1, cash-movement v1, cash-close v2) and the encrypted, signed recovery
// package. Used by the PostgreSQL suite and the volume bench; the native lab exercises the real binary.
import { Prisma } from '@prisma/client';
import { createHash, createCipheriv, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, randomUUID, sign as edSign } from 'node:crypto';
import { canonicalJson, computeTotals, refundLineAmounts } from '@runly/local-identity';
import { packageMessage, RECOVERY_PACKAGE_VERSION, RECOVERY_TOKEN_VERSION } from '../pos-commerce-recovery-service.js';

const Decimal = Prisma.Decimal;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const seal = (body) => ({ ...body, integrity: { alg: 'sha256-canonical-json/v1', payloadHash: sha(canonicalJson(body)) } });
const X25519_SPKI = Buffer.from('302a300506032b656e032100', 'hex');
const minor = (s) => Math.round(Number(s) * 100);
const fmt = (n) => (n / 100).toFixed(2);

export function createTerminal({ device, privateKey, companyId, outletId, terminalId, operatorId, series, lease, currency = 'MXN' }) {
  let seq = 0, folio = Number(lease.from) - 1, session = null;
  const returned = new Map(), refundsOf = new Map();
  const ops = [];
  const push = (opType, payload, attachments, opId = randomUUID()) => { const op = { opId, opType, seq: ++seq, payload, ...(attachments ? { attachments } : {}) }; ops.push(op); return op; };
  const t = {
    ops, get seq() { return seq; }, get session() { return session; },
    /** Switch to a newly granted lease (later sales take folios from it). */
    useLease(l) { lease = l; folio = Number(l.from) - 1; },
    open(opening = '500.00', at = Date.now()) {
      session = { id: randomUUID(), opening: minor(opening), sales: 0, count: 0, cin: 0, cout: 0, corrIn: 0, corrOut: 0, refunds: 0, refundsCount: 0, openedAt: at };
      return push('commerce.session.open', { contract: 'runly.cash-session/v1', sessionId: session.id, companyId, outletId, terminalId, deviceId: device.id, openedBy: operatorId, openingAmount: opening,
        currency, denominations: [], openedAt: at, clockHighWater: at, grantSerial: device.grantSerial, kind: 'CASH_SESSION', event: 'OPEN', dependsOn: [] });
    },
    /** lines: [{ product, variantId?, quantity:'1', unitPrice:'100.00', taxRate:'16', included:false, tracked:true }] */
    /** card: { amount, authCode, last4? } registers an externally approved card for part or all of the total (AirFlow D2). */
    sale(lines, { at = Date.now(), tendered = null, folioNumber = null, exact = false, card = null, quote = null } = {}) {
      const saleId = randomUUID(), opId = randomUUID(), number = folioNumber ?? ++folio;
      const text = `${series.code}-${String(number).padStart(8, '0')}`;
      // AirFlow closure D: a line pinned by a quote carries { pricing: { pinned: 'quote', quoteId }, ruleDiscount }.
      const built = computeTotals(lines.map((l) => ({ lineId: randomUUID(), quantity: l.quantity, discountAmount: l.discount ?? '0.00', ...(l.pricing ? { pricing: l.pricing, ruleDiscount: l.ruleDiscount ?? '0.00' } : {}),
        snapshot: { itemId: l.variantId ?? l.productId, productId: l.productId, variantId: l.variantId ?? null, sku: l.sku ?? 'SKU-1', name: l.name ?? 'Artículo', variantLabel: null, currency, unitPrice: l.unitPrice, priceVersion: 1, tax: { rate: l.taxRate ?? '16', included: Boolean(l.included) } } })));
      const outLines = built.lines.map(({ lineId, quantity, discountAmount, snapshot, netBase, taxAmount, totalAmount, pricing, ruleDiscount }) => ({ lineId, quantity, discountAmount, snapshot, netBase, taxAmount, totalAmount, ...(pricing ? { pricing, ruleDiscount } : {}) }));
      const totals = { netBase: built.netBase, taxAmount: built.taxAmount, totalAmount: built.totalAmount };
      const cashDue = minor(totals.totalAmount) - (card ? minor(card.amount) : 0);
      const give = tendered ?? fmt(cashDue);
      const cardPay = card ? [{ method: 'CARD', applied: card.amount, reference: { authCode: card.authCode, last4: card.last4 ?? null }, processedBy: 'EXTERNAL_TERMINAL' }] : [];
      const payments = [...cardPay, ...(cashDue > 0 ? [{ method: 'CASH', applied: fmt(cashDue), tendered: give, change: fmt(minor(give) - cashDue), processedBy: operatorId }] : [])];
      const consumption = [];
      for (const l of lines.filter((x) => x.tracked !== false)) {
        const itemId = l.variantId ?? l.productId, c = consumption.find((x) => x.itemId === itemId);
        if (c) c.qty = new Decimal(c.qty).plus(l.quantity).toString(); else consumption.push({ itemId, qty: new Decimal(l.quantity).toString() });
      }
      const receipt = seal({ contract: 'runly.receipt-snapshot/v2', schemaVersion: 2, saleId, folio: { series: series.code, number, text }, companyId, outletId, terminalId, cashier: { id: operatorId, name: 'Cajera' },
        issuedAt: at, localTime: '2026-12-06 10:00', currency, header: { businessName: 'Tienda Sintética', outletName: 'Centro', terminalName: 'Caja 1' }, presentation: { thanks: 'Gracias' }, profileVersion: 1,
        lines: outLines, totals, payments, authorizations: [], notice: 'Comprobante de venta. No es un CFDI.' });
      const env = seal({ contractVersion: 2, kind: 'SALE', opId, saleId, deviceId: device.id, companyId, outletId, terminalId, operatorId, seriesId: series.seriesId, leaseId: lease.leaseId, seq: seq + 1,
        grantSerial: device.grantSerial, policyVersion: 1, restoreEpoch: 0, ...(exact ? { quantityContract: 'exact-v1' } : {}), folio: { series: series.code, number, text }, seriesGeneration: 1, localAt: at, clockHighWater: at, dependsOn: [session.id], sessionId: session.id,
        cartId: randomUUID(), attemptId: randomUUID(), snapshotRef: { projectionVersion: 1, outletId, manifestDigest: 'a'.repeat(64), completedAt: at }, lines: outLines, totals, payments, consumption,
        receiptHash: receipt.integrity.payloadHash, ...(quote ? { quote: { id: quote } } : {}) });
      session.sales += Math.max(cashDue, 0); session.count += 1;
      const op = push('commerce.sale.commit', env, { receipt }, opId);
      return op;
    },
    movement(kind, value, reason = 'Movimiento', at = Date.now()) {
      const m = minor(value);
      if (kind === 'IN') session.cin += m; else if (kind === 'OUT') session.cout += m; else if (kind === 'CORRECTION_IN') session.corrIn += m; else session.corrOut += m;
      return push('commerce.cash.movement', { contract: 'runly.cash-movement/v1', kind: 'CASH_MOVEMENT', movementId: randomUUID(), movementKind: kind, sessionId: session.id, dependsOn: [session.id], companyId, terminalId,
        amount: value, currency, operatorId, approvedBy: null, reason, refMovementId: null, localAt: at });
    },
    /** F02-E2 cash refund of an earlier sale op (same shapes as apps/local-runtime refund.rs). picks: [{ line: index, qty, disposition }] */
    refund(saleOp, picks, { approver, at = Date.now(), reason = { code: 'DEFECT', label: 'Producto defectuoso', text: null }, folioNumber = null, returnedBefore = null, exact = false, cancellation = false } = {}) {
      const sale = saleOp.payload, refundId = randomUUID(), opId = randomUUID(), number = folioNumber ?? ++folio;
      const text = `${series.code}-${String(number).padStart(8, '0')}`, back = returnedBefore ? { ...returnedBefore } : (returned.get(sale.saleId) ?? {}); // returnedBefore (F03-B): the Edge's live count, for sales another register made
      const lines = picks.map(({ line, qty, disposition = 'RESALABLE', unit = null }) => {
        const l = sale.lines[line], before = new Decimal(back[l.lineId] ?? 0); // measured lines (pick.unit) carry exact decimal strings and their unit
        const a = refundLineAmounts({ quantity: l.quantity, totalAmount: l.totalAmount, taxAmount: l.taxAmount, returnedQty: before.toString(), qty: String(qty) });
        back[l.lineId] = before.plus(qty).toString();
        return { lineId: l.lineId, itemId: l.snapshot.itemId, productId: l.snapshot.productId, variantId: l.snapshot.variantId, quantity: String(qty), soldQuantity: new Decimal(l.quantity).toString(),
          returnedBefore: before.toString(), ...(unit ? { unit } : {}), ...a, disposition, snapshot: l.snapshot };
      });
      returned.set(sale.saleId, back);
      const tot = (k) => fmt(lines.reduce((s, l) => s + minor(l[k]), 0));
      const totals = { netBase: tot('netBase'), taxAmount: tot('taxAmount'), totalAmount: tot('amount') };
      const payments = [{ method: 'CASH', amount: totals.totalAmount, processedBy: 'RUNLY_LOCAL_CASH' }];
      const folioOut = { series: series.code, number, text };
      const receipt = seal({ contract: 'runly.refund-snapshot/v1', schemaVersion: 1, refundId, saleId: sale.saleId, saleFolio: sale.folio.text, folio: folioOut, companyId, outletId, terminalId,
        cashier: { id: operatorId, name: 'Cajera' }, approver: { id: approver, name: 'Supervisora' }, issuedAt: at, localTime: '2026-12-06 11:00', currency, header: { businessName: 'Tienda Sintética' }, presentation: {},
        profileVersion: 1, reason, lines, totals, payments, ...(cancellation ? { cancellation: true } : {}), notice: 'Comprobante de devolución. No es un CFDI.' });
      const env = seal({ contract: 'runly.refund/v1', kind: 'REFUND', opId, refundId, saleId: sale.saleId, saleOpId: saleOp.opId, saleFolio: sale.folio.text, deviceId: device.id, companyId, outletId, terminalId,
        operatorId, approvedBy: approver, sessionId: session.id, seriesId: series.seriesId, leaseId: lease.leaseId, seq: seq + 1, grantSerial: device.grantSerial, refundPolicyVersion: 1, restoreEpoch: 0, ...(exact ? { quantityContract: 'exact-v1' } : {}),
        folio: folioOut, seriesGeneration: 1, localAt: at, clockHighWater: at, dependsOn: [session.id, sale.saleId], attemptId: randomUUID(), reason,
        lines: lines.map(({ snapshot, ...l }) => l), totals, payments, receiptHash: receipt.integrity.payloadHash, quotaEffect: 'NONE', ...(cancellation ? { cancellation: { saleFolio: sale.folio.text } } : {}) });
      session.refunds += minor(totals.totalAmount); session.refundsCount += 1;
      refundsOf.set(sale.saleId, [...(refundsOf.get(sale.saleId) ?? []), refundId]);
      return push('commerce.refund.commit', env, { receipt }, opId);
    },
    /** F02-E2 journaled release of the device's exclusive refund authority over a sale. */
    release(saleOp, { approver, at = Date.now() } = {}) {
      const sale = saleOp.payload, refundIds = refundsOf.get(sale.saleId) ?? [];
      return push('commerce.refund.release', { contract: 'runly.refund-release/v1', kind: 'REFUND_RELEASE', releaseId: randomUUID(), saleId: sale.saleId, saleFolio: sale.folio.text, refundIds,
        dependsOn: [sale.saleId, ...refundIds], deviceId: device.id, companyId, outletId, terminalId, operatorId, approvedBy: approver, localAt: at });
    },
    /** F05-C0 R08 journaled local print exception (the operator authorised not printing a mandatory document). */
    printException(saleOp, { approver, reason = 'Impresora sin papel', docOp = null, at = Date.now() } = {}) {
      const sale = saleOp.payload, doc = docOp?.payload;
      return push('commerce.print.exception', { contract: 'runly.print-exception/v1', kind: 'PRINT_EXCEPTION', exceptionId: randomUUID(), saleId: sale.saleId, docKind: doc ? 'REFUND' : 'SALE', docId: doc ? doc.refundId : sale.saleId,
        dependsOn: doc ? [sale.saleId, doc.refundId] : [sale.saleId], deviceId: device.id, companyId, terminalId, operatorId, approvedBy: approver, reason, localAt: at });
    },
    expected() { return session.opening + session.sales + session.cin - session.cout + session.corrIn - session.corrOut - session.refunds; },
    close(counted = null, at = Date.now()) {
      const s = session, exp = t.expected(), c = counted == null ? exp : minor(counted);
      const close = seal({ contract: 'runly.cash-close/v2', sessionId: s.id, companyId, outletId, terminalId, currency,
        summary: { opening: fmt(s.opening), cashSales: fmt(s.sales), salesCount: s.count, cashIn: fmt(s.cin), cashOut: fmt(s.cout), correctionsIn: fmt(s.corrIn), correctionsOut: fmt(s.corrOut), refundsOut: fmt(s.refunds), refundsCount: s.refundsCount, expected: fmt(exp), movements: 0, byMethod: { CASH: fmt(s.sales) } },
        counted: fmt(c), difference: fmt(c - exp), denominations: [], countedBy: operatorId, closedBy: operatorId, approvedBy: null, reason: c === exp ? null : 'Diferencia contada', openedAt: s.openedAt, closedAt: at,
        openedBy: operatorId, openedLocal: 'x', closedLocal: 'y', names: {}, header: {}, profileVersion: 1 });
      return push('commerce.session.close', { ...close, kind: 'CASH_SESSION', event: 'CLOSE', dependsOn: [s.id] });
    },
    /** Encrypted + signed recovery package (what the Rust runtime builds from the token). */
    recoveryPackage(token, ops = t.ops, createdAt = Date.now()) {
      const claims = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString());
      if (claims.v !== RECOVERY_TOKEN_VERSION) throw new Error('token');
      const eph = generateKeyPairSync('x25519');
      const peer = createPublicKey({ key: Buffer.concat([X25519_SPKI, Buffer.from(claims.recoveryKey, 'base64url')]), format: 'der', type: 'spki' });
      const key = Buffer.from(hkdfSync('sha256', diffieHellman({ privateKey: eph.privateKey, publicKey: peer }), Buffer.from(claims.recoveryId), Buffer.from(RECOVERY_TOKEN_VERSION), 32));
      const nonce = randomBytes(12), c = createCipheriv('aes-256-gcm', key, nonce);
      c.setAAD(Buffer.from(`${claims.recoveryId}|${device.id}`));
      const plain = Buffer.from(JSON.stringify({ recoveryId: claims.recoveryId, deviceId: device.id, ops, pendingCount: ops.length, lastSeq: seq }));
      const ct = Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
      const pkg = { v: RECOVERY_PACKAGE_VERSION, recoveryId: claims.recoveryId, deviceId: device.id, companyId, createdAt, epk: eph.publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64url'),
        nonce: nonce.toString('base64url'), ciphertext: ct.toString('base64url') };
      return { ...pkg, sig: edSign(null, Buffer.from(packageMessage(pkg)), privateKey).toString('base64url') };
    },
  };
  return t;
}
