// F02-A / ADR-05 on the instance: per-terminal receipt series, leased ranges for devices, online emission from
// the same atomic counter, and the PERMANENT commercial identity registry. Additive: the legacy
// pos_receipt.receipt_number counter keeps working; a terminal only uses series once an admin creates one.
import { createHash } from 'node:crypto';
import { canGrantLease, validateLease } from '../../../../../packages/local-identity/src/commerce-contracts.js';
import { fail } from './pos-contracts.js';

const SERIES = /^[A-Z0-9]{1,8}(-[A-Z0-9]{1,8}){0,2}$/;
export const folioText = (code, n) => `${code}-${String(n).padStart(8, '0')}`;
/** Canonical JSON (sorted keys, no spaces): the same bytes the Rust runtime hashes. */
export function canonicalJson(v) {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
export const payloadHash = (v) => createHash('sha256').update(canonicalJson(v)).digest('hex');
const big = (v) => Number(v);

export function createPosFolioService({ prisma }) {
  const lock = (tx, key) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;

  async function createSeries({ companyId, outletId, terminalId, code, issuer = 'SERVER', maxNumber = 99999999 }) {
    if (!SERIES.test(code ?? '')) fail('VALIDATION_ERROR', 'Código de serie inválido.', 400);
    if (!['SERVER', 'DEVICE'].includes(issuer)) fail('VALIDATION_ERROR', 'Emisor inválido.', 400);
    return prisma.$transaction(async (tx) => {
      const terminal = await tx.posTerminal.findFirst({ where: { id: terminalId, companyId, outletId, enabled: true } });
      if (!terminal) fail('NOT_FOUND', 'Terminal no encontrada en la sucursal.', 404);
      await lock(tx, `series:${companyId}:${terminalId}`);
      // One emitting authority per terminal: a server series and a device series can never both be active.
      const prior = await tx.posReceiptSeries.findFirst({ where: { terminalId, status: 'ACTIVE' } });
      if (prior) fail('SERIES_EXISTS', 'La terminal ya tiene una serie activa.');
      const generation = (await tx.posReceiptSeries.count({ where: { terminalId, issuer } })) + 1;
      try { return await tx.posReceiptSeries.create({ data: { companyId, outletId, terminalId, code, issuer, generation, maxNumber } }); }
      catch (e) { if (e?.code === 'P2002') fail('SERIES_CODE_TAKEN', 'El código de serie ya existe en la empresa.'); throw e; }
    });
  }

  /** Online emission: one atomic UPDATE. A rolled-back caller transaction returns the number (no gap); concurrent callers serialize on the row. */
  async function allocateOnline(tx, { companyId, terminalId }) {
    if (!terminalId) return null;
    const rows = await tx.$queryRaw`
      UPDATE pos_receipt_series SET next_number = next_number + 1
      WHERE company_id = ${companyId}::uuid AND terminal_id = ${terminalId}::uuid AND issuer = 'SERVER' AND status = 'ACTIVE' AND next_number <= max_number
      RETURNING id, code, next_number - 1 AS number`;
    if (!rows.length) {
      const any = await tx.posReceiptSeries.findFirst({ where: { companyId, terminalId, issuer: 'SERVER', status: 'ACTIVE' } });
      if (any) fail('SERIES_EXHAUSTED', 'La serie de folios está agotada.');
      return null; // no series configured: legacy numbering only
    }
    const { id, code, number } = rows[0];
    return { seriesId: id, number: big(number), text: folioText(code, big(number)) };
  }

  /** Grants a device a range [from,to] from the series counter; `restoreEpoch` is what the device reported. */
  async function grantLease({ companyId, seriesId, deviceId, size = 500, restoreEpoch = 0, requestId = null, floor = 0 }) {
    if (!Number.isInteger(size) || size < 1 || size > 10000) fail('VALIDATION_ERROR', 'Tamaño de rango inválido.', 400);
    if (!Number.isSafeInteger(floor) || floor < 0) fail('VALIDATION_ERROR', 'Marca de folios inválida.', 400);
    return prisma.$transaction(async (tx) => {
      const series = await tx.posReceiptSeries.findFirst({ where: { id: seriesId, companyId } });
      if (!series) fail('NOT_FOUND', 'Serie no encontrada.', 404);
      if (series.status !== 'ACTIVE' || series.issuer !== 'DEVICE') fail('SERIES_NOT_LEASABLE', 'La serie no admite arrendamientos.');
      await lock(tx, `series:${series.companyId}:${series.terminalId}`);
      // A lost reply is retried with the same requestId: it returns the SAME range instead of burning a new one.
      if (requestId) {
        const again = await tx.posFolioLease.findFirst({ where: { seriesId, requestId } });
        if (again) { const sr = await tx.posReceiptSeries.findUniqueOrThrow({ where: { id: seriesId } }); return { leaseId: again.id, seriesId, series: sr.code, from: big(again.rangeFrom), to: big(again.rangeTo), epoch: again.epoch, outletId: sr.outletId, terminalId: sr.terminalId, replayed: true }; }
      }
      const fresh = await tx.posReceiptSeries.findUniqueOrThrow({ where: { id: seriesId } });
      // F03-D: never below what the device already holds (`floor` = its highest leased number): after the issuer's
      // database is restored from a backup, its counter may be behind ranges it granted later.
      const from = Math.max(big(fresh.nextNumber), floor + 1), to = Math.min(from + size - 1, big(fresh.maxNumber));
      if (from > to) fail('SERIES_EXHAUSTED', 'La serie de folios está agotada.');
      const epoch = Math.max(fresh.restoreEpoch, restoreEpoch);
      const candidate = { companyId, outletId: fresh.outletId, terminalId: fresh.terminalId, series: fresh.code, from, to, epoch };
      const existing = (await tx.posFolioLease.findMany({ where: { seriesId } })).map((l) => ({ companyId, outletId: fresh.outletId, series: fresh.code, from: big(l.rangeFrom), to: big(l.rangeTo) }));
      const ok = canGrantLease(existing, candidate); // pure ADR-05 contract first; the DB exclusion constraint is the backstop
      if (!ok.ok) fail('LEASE_OVERLAP', 'El rango se traslapa con uno existente.');
      await tx.posReceiptSeries.update({ where: { id: seriesId }, data: { nextNumber: to + 1, restoreEpoch: epoch } });
      const lease = await tx.posFolioLease.create({ data: { companyId, seriesId, deviceId: deviceId ?? null, epoch, rangeFrom: from, rangeTo: to, requestId } });
      return { leaseId: lease.id, seriesId, series: fresh.code, from, to, epoch, outletId: fresh.outletId, terminalId: fresh.terminalId };
    });
  }

  /** Revokes a series (clone, lost device, generation change). Its leases keep blocking their numbers forever. */
  async function revokeSeries({ companyId, seriesId }) {
    const r = await prisma.posReceiptSeries.updateMany({ where: { id: seriesId, companyId, status: 'ACTIVE' }, data: { status: 'REVOKED', revokedAt: new Date() } });
    if (!r.count) fail('NOT_FOUND', 'Serie activa no encontrada.', 404);
    await prisma.posFolioLease.updateMany({ where: { seriesId, status: 'ACTIVE' }, data: { status: 'REVOKED', revokedAt: new Date() } });
    return { revoked: true };
  }

  /**
   * Permanent identity registry. Verdicts: NEW, DUPLICATE (same id, same content: a retry, even months later),
   * IDENTITY_CONFLICT (same id, different content: grave integrity error, nothing is overwritten) and
   * FOLIO_CONFLICT (another document already holds this folio). Runs inside the caller's transaction.
   */
  async function registerIdentity(tx, { companyId, kind, id, opId, deviceId = null, terminalId = null, folioText: text = null, payload }) {
    const hash = payloadHash(payload);
    const inserted = await tx.$queryRaw`
      INSERT INTO pos_commercial_identity (company_id, kind, id, op_id, device_id, terminal_id, payload_hash, folio_text)
      VALUES (${companyId}::uuid, ${kind}, ${id}::uuid, ${opId}::uuid, ${deviceId}::uuid, ${terminalId}::uuid, ${hash}, ${text})
      ON CONFLICT DO NOTHING RETURNING id`;
    if (inserted.length) return { verdict: 'NEW', hash };
    const [row] = await tx.$queryRaw`SELECT payload_hash, id::text AS id, op_id::text AS op_id FROM pos_commercial_identity
      WHERE company_id = ${companyId}::uuid AND ((kind = ${kind} AND id = ${id}::uuid) OR op_id = ${opId}::uuid OR (kind = ${kind} AND folio_text = ${text})) LIMIT 1`;
    if (row?.id === id && row.op_id === opId) return row.payload_hash === hash ? { verdict: 'DUPLICATE', hash } : { verdict: 'IDENTITY_CONFLICT', hash };
    if (row?.id === id) return { verdict: row.payload_hash === hash ? 'DUPLICATE' : 'IDENTITY_CONFLICT', hash };
    return { verdict: row?.op_id === opId ? 'IDENTITY_CONFLICT' : 'FOLIO_CONFLICT', hash };
  }

  async function listSeries({ companyId, outletId }) {
    const rows = await prisma.posReceiptSeries.findMany({ where: { companyId, ...(outletId ? { outletId } : {}) }, include: { terminal: { select: { name: true, code: true } }, leases: { orderBy: { rangeFrom: 'asc' } } }, orderBy: { createdAt: 'asc' } });
    return rows.map((x) => ({ id: x.id, code: x.code, outletId: x.outletId, terminalId: x.terminalId, terminalName: x.terminal.name, generation: x.generation, issuer: x.issuer, status: x.status,
      nextNumber: big(x.nextNumber), maxNumber: big(x.maxNumber), restoreEpoch: x.restoreEpoch, createdAt: x.createdAt, revokedAt: x.revokedAt,
      leases: x.leases.map((l) => ({ id: l.id, from: big(l.rangeFrom), to: big(l.rangeTo), epoch: l.epoch, status: l.status, deviceId: l.deviceId, grantedAt: l.grantedAt })) }));
  }

  /** The device's own series descriptor, for the lease endpoint. */
  async function deviceSeries({ companyId, terminalId }) {
    return prisma.posReceiptSeries.findFirst({ where: { companyId, terminalId, issuer: 'DEVICE', status: 'ACTIVE' } });
  }

  /**
   * F03-D: after the issuer's database was restored from a backup, a device re-declares a lease the backup lost. Only
   * on its own ACTIVE device series, inside the series bounds, never overlapping another range; the counter moves past
   * it so nothing is granted twice. The caller allows this only while the issuer is in RECOVERY_REQUIRED.
   */
  async function reattestLease({ companyId, deviceId, terminalId, lease: l }) {
    const ok = /^[0-9a-f-]{36}$/i.test(l?.leaseId ?? '') && /^[0-9a-f-]{36}$/i.test(l?.seriesId ?? '') && Number.isSafeInteger(l.from) && Number.isSafeInteger(l.to) && l.from >= 1 && l.to >= l.from && l.to - l.from < 10000;
    if (!ok) return { leaseId: String(l?.leaseId ?? ''), state: 'REFUSED', code: 'VALIDATION_ERROR' };
    return prisma.$transaction(async (tx) => {
      const series = await tx.posReceiptSeries.findFirst({ where: { id: l.seriesId, companyId } });
      if (!series || series.terminalId !== terminalId || series.issuer !== 'DEVICE' || series.status !== 'ACTIVE' || l.to > big(series.maxNumber)) return { leaseId: l.leaseId, state: 'REFUSED', code: 'SERIES' };
      await lock(tx, `series:${series.companyId}:${series.terminalId}`);
      const known = await tx.posFolioLease.findUnique({ where: { id: l.leaseId } });
      if (known) return known.seriesId === series.id && big(known.rangeFrom) === l.from && big(known.rangeTo) === l.to ? { leaseId: l.leaseId, state: 'KNOWN' } : { leaseId: l.leaseId, state: 'CONFLICT', code: 'LEASE_ID_REUSED' };
      const existing = (await tx.posFolioLease.findMany({ where: { seriesId: series.id } })).map((x) => ({ companyId, outletId: series.outletId, series: series.code, from: big(x.rangeFrom), to: big(x.rangeTo) }));
      if (!canGrantLease(existing, { companyId, outletId: series.outletId, terminalId, series: series.code, from: l.from, to: l.to, epoch: series.restoreEpoch }).ok) return { leaseId: l.leaseId, state: 'REFUSED', code: 'LEASE_OVERLAP' };
      // F03-E: history must agree too: a folio of this range already held by a document of another terminal is a conflict.
      const [{ n }] = await tx.$queryRaw`SELECT count(*)::int AS n FROM pos_commercial_identity WHERE company_id = ${companyId}::uuid
        AND folio_text BETWEEN ${folioText(series.code, l.from)} AND ${folioText(series.code, l.to)} AND (terminal_id IS DISTINCT FROM ${terminalId}::uuid)`;
      if (n > 0) return { leaseId: l.leaseId, state: 'REFUSED', code: 'HISTORY_CONFLICT' };
      await tx.posFolioLease.create({ data: { id: l.leaseId, companyId, seriesId: series.id, deviceId, epoch: Math.max(series.restoreEpoch, Number(l.epoch) || 0), rangeFrom: l.from, rangeTo: l.to, requestId: null } });
      if (l.to + 1 > big(series.nextNumber)) await tx.posReceiptSeries.update({ where: { id: series.id }, data: { nextNumber: l.to + 1 } });
      // The signed grant is the authority: the same register may finish this exact range; nothing beyond it is created.
      return { leaseId: l.leaseId, state: 'REATTESTED', from: l.from, to: l.to };
    });
  }

  return { listSeries, deviceSeries, createSeries, allocateOnline, grantLease, reattestLease, revokeSeries, registerIdentity, validateLease };
}
