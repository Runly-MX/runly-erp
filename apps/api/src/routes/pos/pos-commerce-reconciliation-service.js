// F02-E reconciliation center (ERP side). Lists what offline terminals delivered and what needs a person. There is no
// "force import" and no amount editing: a reviewer can RETRY (after fixing configuration, e.g. assigning a quota or a
// cash method), ACCEPT_REVIEWED (only for policy reasons such as "after revocation" or "quota exceeded"; integrity,
// identity and folio conflicts can never be accepted), REJECT (the operation produces no effect, kept as evidence) or
// add a NOTE. Every decision is a pos_commerce_resolution row (who, when, why, from/to state).
import { CommerceError } from './pos-contracts.js';
import { OP_TYPES, REVIEWABLE } from './pos-commerce-import-service.js';
import { createPosCommandService } from './pos-command-service.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATES = ['RECEIVED', 'WAITING_DEPENDENCY', 'APPLIED', 'DUPLICATE', 'RECONCILE', 'RESOLVED', 'REJECTED_INTEGRITY', 'REJECTED_AUTH'];
const fail = (code, message, status = 409) => { throw new CommerceError(code, message, status); };
const TYPE_OF = Object.fromEntries(Object.entries(OP_TYPES).map(([k, v]) => [v, k]));

function summaryOf(r) {
  const p = r.payload ?? {};
  return { id: r.id, opId: r.opId, opType: r.opType, entityId: r.entityId, deviceId: r.deviceId, terminalId: r.terminalId, seq: r.seq, state: r.state, reasonCode: r.reasonCode, reason: r.reason,
    severity: r.severity, channel: r.channel, recoveryId: r.recoveryId, centralRef: r.centralRef, localAt: r.localAt, receivedAt: r.receivedAt, appliedAt: r.appliedAt, updatedAt: r.updatedAt, attempts: r.attempts,
    folio: p.folio?.text ?? null, total: p.totals?.totalAmount ?? p.amount ?? p.openingAmount ?? p.counted ?? null, operatorId: p.operatorId ?? p.openedBy ?? p.closedBy ?? null,
    reviewable: r.state === 'RECONCILE' && REVIEWABLE.includes(r.reasonCode) };
}

export function createPosCommerceReconciliationService({ prisma, importer }) {
  async function list({ companyId, state, deviceId, opType, cursor, limit, terminalIds = null }) {
    if (state && !STATES.includes(state) && state !== 'ATTENTION') fail('VALIDATION_ERROR', 'Estado inválido.', 400);
    if (deviceId && !UUID.test(deviceId)) fail('VALIDATION_ERROR', 'Dispositivo inválido.', 400);
    const take = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const where = { companyId, ...(terminalIds ? { terminalId: { in: terminalIds } } : {}), ...(state === 'ATTENTION' ? { state: { in: ['RECONCILE', 'WAITING_DEPENDENCY', 'REJECTED_INTEGRITY', 'REJECTED_AUTH'] } } : state ? { state } : {}),
      ...(deviceId ? { deviceId } : {}), ...(opType && TYPE_OF[opType] ? { opType } : {}) };
    const rows = await prisma.posCommerceInbox.findMany({ where, orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }], take: take + 1, ...(cursor && UUID.test(cursor) ? { cursor: { id: cursor }, skip: 1 } : {}) });
    return { items: rows.slice(0, take).map(summaryOf), nextCursor: rows.length > take ? rows[take - 1].id : null };
  }

  async function detail({ companyId, id }) {
    if (!UUID.test(id ?? '')) fail('VALIDATION_ERROR', 'Operación inválida.', 400);
    const row = await prisma.posCommerceInbox.findFirst({ where: { id, companyId }, include: { resolutions: { orderBy: { createdAt: 'asc' } } } });
    if (!row) fail('NOT_FOUND', 'Operación no encontrada.', 404);
    const actors = [...new Set(row.resolutions.map((r) => r.actorId))];
    const names = actors.length ? await prisma.userProfile.findMany({ where: { id: { in: actors } }, select: { id: true, displayName: true } }) : [];
    const siblings = await prisma.posCommerceInbox.findMany({ where: { companyId, opId: row.opId, id: { not: row.id } }, select: { id: true, state: true, payloadHash: true, receivedAt: true } });
    const device = await prisma.offlineDevice.findFirst({ where: { id: row.deviceId, companyId }, select: { id: true, label: true, status: true, revocationKind: true, revokedAt: true, terminalId: true } });
    return { ...summaryOf(row), payload: row.payload, attachments: row.attachments, payloadHash: row.payloadHash, dependsOn: row.dependsOn, device, siblings,
      resolutions: row.resolutions.map((r) => ({ ...r, actorName: names.find((n) => n.id === r.actorId)?.displayName ?? null })) };
  }

  async function resolve({ companyId, actorId, id, action, note }) {
    const text = String(note ?? '').trim();
    if (!['RETRY', 'ACCEPT_REVIEWED', 'REJECT', 'NOTE'].includes(action)) fail('VALIDATION_ERROR', 'Acción inválida.', 400);
    if (text.length < 3 || text.length > 500) fail('VALIDATION_ERROR', 'Escribe el motivo de la decisión (3 a 500 caracteres).', 400);
    const row = await prisma.posCommerceInbox.findFirst({ where: { id, companyId } });
    if (!row) fail('NOT_FOUND', 'Operación no encontrada.', 404);
    const device = await prisma.offlineDevice.findFirst({ where: { id: row.deviceId, companyId } });
    const record = (toState) => prisma.$transaction(async (tx) => {
      const moved = toState === row.state ? { count: 1 } : await tx.posCommerceInbox.updateMany({ where: { id: row.id, state: row.state }, data: { state: toState, reasonCode: toState === 'RESOLVED' ? 'REJECTED_BY_REVIEW' : row.reasonCode, updatedAt: new Date() } });
      if (!moved.count) fail('RESOURCE_VERSION_CONFLICT', 'La operación cambió mientras la revisabas.');
      await tx.posCommerceResolution.create({ data: { companyId, inboxId: row.id, action, fromState: row.state, toState, note: text, actorId } });
      const current = await tx.posCommerceInbox.findUnique({ where: { id: row.id } });
      // State and signed result must agree in the same transaction, including explicit rejection.
      if (toState !== row.state) return tx.posCommerceInbox.update({ where: { id: row.id }, data: { ack: await importer.makeAck(device, current) } });
      return current;
    });
    if (action === 'NOTE') return summaryOf(await record(row.state));
    if (row.state !== 'RECONCILE' && !(action === 'RETRY' && row.state === 'WAITING_DEPENDENCY')) fail('INVALID_TRANSITION', 'Solo se resuelven operaciones en conciliación.');
    if (action === 'REJECT') {
      if (row.opType === 'CASH_SESSION_OPEN') fail('INVALID_TRANSITION', 'Una apertura de caja no se rechaza: concilia sus ventas y su cierre.');
      const done = summaryOf(await record('RESOLVED'));
      // Refunds waiting for a sale that is now rejected leave the wait (they go to reconciliation, never applied).
      await importer.drain(await prisma.offlineDevice.findFirst({ where: { id: row.deviceId, companyId } }));
      return done;
    }
    if (action === 'ACCEPT_REVIEWED' && !REVIEWABLE.includes(row.reasonCode)) fail('NOT_REVIEWABLE', 'Este motivo no admite aceptación manual: no se puede forzar la importación.');
    const result = await importer.ingestOne(device, { opId: row.opId, opType: TYPE_OF[row.opType], seq: row.seq, payload: row.payload, attachments: row.attachments },
      { channel: row.channel, recoveryId: row.recoveryId, reviewed: action === 'ACCEPT_REVIEWED', resolution: { action, fromState: row.state, note: text, actorId } });
    if (result.state === 'APPLIED') await importer.drain(device);
    return summaryOf(await prisma.posCommerceInbox.findUnique({ where: { id: row.id } }));
  }

  /** Per-terminal synchronization state for the ERP: what arrived, what waits, what needs a person. */
  async function terminals({ companyId }) {
    const devices = await prisma.offlineDevice.findMany({ where: { companyId, terminalId: { not: null } }, select: { id: true, label: true, status: true, revocationKind: true, revokedAt: true, terminalId: true, branchId: true, lastRenewedAt: true, capabilities: true } });
    const counts = await prisma.posCommerceInbox.groupBy({ by: ['deviceId', 'state'], where: { companyId }, _count: { _all: true }, _max: { receivedAt: true, seq: true } });
    const terms = await prisma.posTerminal.findMany({ where: { companyId, id: { in: devices.map((d) => d.terminalId) } }, select: { id: true, name: true, outletId: true } });
    return devices.map((d) => {
      const mine = counts.filter((x) => x.deviceId === d.id);
      const byState = Object.fromEntries(mine.map((x) => [x.state, x._count._all]));
      const last = mine.reduce((m, x) => (x._max.receivedAt && (!m || x._max.receivedAt > m) ? x._max.receivedAt : m), null);
      return { ...d, terminalName: terms.find((t) => t.id === d.terminalId)?.name ?? null, byState, lastReceivedAt: last, lastSeq: Math.max(0, ...mine.map((x) => x._max.seq ?? 0)),
        attention: (byState.RECONCILE ?? 0) + (byState.WAITING_DEPENDENCY ?? 0) + (byState.REJECTED_INTEGRITY ?? 0) + (byState.REJECTED_AUTH ?? 0) };
    });
  }

  /**
   * F02-E2: moves refund authority of an offline sale from its (revoked) terminal to the instance. Never automatic and
   * never because a grant expired: the device must be revoked, nothing of it may be pending, and either a recovery
   * package of it was imported after the revocation, or the device is lost/compromised and the reviewer accepts that
   * refunds it may have made offline will arrive as conflicts.
   */
  async function transferRefundAuthority({ companyId, actorId, orderId, note, acceptUnrecovered = false }) {
    const text = String(note ?? '').trim();
    if (!UUID.test(orderId ?? '')) fail('VALIDATION_ERROR', 'Venta inválida.', 400);
    if (text.length < 10 || text.length > 500) fail('VALIDATION_ERROR', 'Escribe el motivo de la transferencia (10 a 500 caracteres).', 400);
    const commands = createPosCommandService({ prisma });
    return prisma.$transaction(async (tx) => {
      await commands.lock(tx, `refund-order:${companyId}:${orderId}`);
      const order = await tx.posOrder.findFirst({ where: { id: orderId, companyId } });
      if (!order) fail('NOT_FOUND', 'Venta no encontrada.', 404);
      if (order.refundAuthority !== 'DEVICE') fail('INVALID_TRANSITION', 'La venta no tiene autoridad de devolución del dispositivo.');
      const device = await tx.offlineDevice.findFirst({ where: { id: order.deviceId, companyId } });
      if (!device || device.status === 'ACTIVE') fail('DEVICE_ACTIVE', 'El dispositivo sigue activo: la caja debe liberar la venta. Revócalo antes de transferir.');
      const pending = await tx.posCommerceInbox.count({ where: { companyId, deviceId: device.id, state: { in: ['RECEIVED', 'WAITING_DEPENDENCY', 'RECONCILE'] } } });
      if (pending) fail('RECONCILIATION_REQUIRED', `El dispositivo tiene ${pending} operación(es) sin resolver: concílialas antes de transferir.`);
      const recovered = await tx.posCommerceRecovery.findFirst({ where: { companyId, deviceId: device.id, status: 'IMPORTED', ...(device.revokedAt ? { updatedAt: { gte: device.revokedAt } } : {}) } });
      if (!recovered && !(acceptUnrecovered === true && ['LOST', 'COMPROMISED'].includes(device.revocationKind))) {
        fail('RECOVERY_REQUIRED', 'Importa primero la recuperación del dispositivo. Solo un equipo perdido o comprometido admite transferir sin ella, aceptando el riesgo.');
      }
      const after = await tx.posOrder.update({ where: { id: order.id }, data: { refundAuthority: 'CENTRAL', refundAuthorityAt: new Date(), refundAuthorityRef: `transfer:${actorId}`, version: { increment: 1 } } });
      await commands.audit(tx, { companyId, actorId, entityType: 'PosOrder', entityId: order.id, action: 'pos.refund.authority.transfer', before: { refundAuthority: order.refundAuthority },
        after: { refundAuthority: 'CENTRAL' }, metadata: { note: text, deviceId: device.id, recoveryId: recovered?.id ?? null, acceptUnrecovered: !recovered } });
      return { orderId: order.id, refundAuthority: after.refundAuthority, refundAuthorityAt: after.refundAuthorityAt, recoveryId: recovered?.id ?? null };
    });
  }

  return { list, detail, resolve, terminals, transferRefundAuthority };
}
