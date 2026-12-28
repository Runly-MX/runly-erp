import { z } from 'zod';
import { commerceDto, fail, json, parse } from './pos-contracts.js';
import { createPosCommandService } from './pos-command-service.js';

const KINDS = { SALE: 'mandatorySale', CANCELLATION: 'mandatoryCancellation', REFUND: 'mandatoryRefund' };
const uuid = z.string().uuid();
const printer = z.string().trim().min(1).max(120).nullable().optional();
export const printPolicySchema = z.object({ scope: z.enum(['COMPANY', 'OUTLET', 'TERMINAL']), outletId: uuid.optional(), terminalId: uuid.optional(),
  mandatorySale: z.boolean(), mandatoryCancellation: z.boolean(), mandatoryRefund: z.boolean(), copies: z.number().int().min(1).max(5).default(1),
  primaryPrinter: printer, fallbackPrinter: printer }).strict();
export const printExceptionSchema = z.object({ reason: z.string().trim().min(5).max(500) }).strict();
export const DEFAULT_PRINT_POLICY = Object.freeze({ mandatorySale: false, mandatoryCancellation: false, mandatoryRefund: false, copies: 1, primaryPrinter: null, fallbackPrinter: null });

const resolveRows = (rows, { outletId, terminalId }) => {
  const hit = rows.find((r) => r.scope === 'TERMINAL' && r.terminalId === terminalId) ?? rows.find((r) => r.scope === 'OUTLET' && r.outletId === outletId) ?? rows.find((r) => r.scope === 'COMPANY');
  return hit ? { ...DEFAULT_PRINT_POLICY, ...hit, source: hit.scope } : { ...DEFAULT_PRINT_POLICY, source: 'DEFAULT' };
};

/**
 * The effective policy of one terminal as it travels signed inside an offline grant (null when the company has no policy rows).
 * `version` is the newest `updatedAt` (ms) of the company's rows: saving any policy raises it, so a terminal that already holds
 * a newer one never takes an older grant's copy. shortcut: deleting rows lowers nothing, there is no delete route today.
 */
export function printPolicyClaim(rows, target) {
  if (!rows.length) return null;
  const p = resolveRows(rows, target);
  return { version: Math.max(...rows.map((r) => new Date(r.updatedAt).getTime())), mandatory: { SALE: p.mandatorySale, CANCELLATION: p.mandatoryCancellation, REFUND: p.mandatoryRefund },
    copies: p.copies, primaryPrinter: p.primaryPrinter ?? null, fallbackPrinter: p.fallbackPrinter ?? null };
}

/**
 * R08: mandatory printing. Precedence terminal > outlet > company > default (nothing mandatory). The obligation is derived from the
 * receipt, which is created in the same transaction as the commercial operation, so no print job has to exist for it to be tracked:
 * a receipt stays PENDING until `copies` jobs were handed to the printer (SUBMITTED, never claimed as physical output) or an
 * authorised, audited exception exists. A rule only asks for what comes after it was turned on (`mandatorySince`, per kind). A failed printer never touches the sale; it only keeps the obligation open.
 */
export function createPosPrintPolicyService({ prisma }) {
  const commands = createPosCommandService({ prisma });

  const resolveFrom = resolveRows;
  const resolve = async (db, companyId, target) => resolveFrom(await db.posPrintPolicy.findMany({ where: { companyId } }), target);

  async function list(companyId) {
    return commerceDto({ data: (await prisma.posPrintPolicy.findMany({ where: { companyId }, orderBy: [{ scope: 'asc' }, { updatedAt: 'desc' }] })).map(json) });
  }

  async function save(ctx, input, key) {
    const data = parse(printPolicySchema, input);
    return commands.run({ ...ctx, operation: 'print.policy.save', key, input: data, serialize: json, execute: async (tx) => {
      if (data.scope !== 'COMPANY' && !(data.terminalId ?? data.outletId)) fail('VALIDATION_ERROR', 'Indica la sucursal o la caja de la política.', 400);
      let outletId = null, terminalId = null;
      if (data.scope === 'TERMINAL') {
        const terminal = await tx.posTerminal.findFirst({ where: { id: data.terminalId, companyId: ctx.companyId } });
        if (!terminal) fail('NOT_FOUND', 'Caja no encontrada.', 404);
        terminalId = terminal.id; outletId = terminal.outletId;
      } else if (data.scope === 'OUTLET') {
        if (!await tx.posOutlet.findFirst({ where: { id: data.outletId, companyId: ctx.companyId } })) fail('NOT_FOUND', 'Sucursal no encontrada.', 404);
        outletId = data.outletId;
      }
      const where = { companyId: ctx.companyId, scope: data.scope, ...(data.scope === 'OUTLET' ? { outletId } : {}), ...(data.scope === 'TERMINAL' ? { terminalId } : {}) };
      const before = await tx.posPrintPolicy.findFirst({ where });
      // A kind that was already mandatory here keeps its date (also when a more specific rule takes over), so editing a rule never drops what is owed.
      const prior = await resolve(tx, ctx.companyId, { outletId, terminalId });
      const since = {};
      for (const [kind, k] of Object.entries(KINDS)) {
        const date = prior[k] ? prior.mandatorySince?.[kind] : new Date().toISOString();
        if (data[k] && date) since[kind] = date;
      }
      const fields = { mandatorySale: data.mandatorySale, mandatoryCancellation: data.mandatoryCancellation, mandatoryRefund: data.mandatoryRefund, copies: data.copies,
        primaryPrinter: data.primaryPrinter ?? null, fallbackPrinter: data.fallbackPrinter ?? null, mandatorySince: since, updatedById: ctx.actorId, updatedAt: new Date() };
      const row = before ? await tx.posPrintPolicy.update({ where: { id: before.id }, data: fields })
        : await tx.posPrintPolicy.create({ data: { companyId: ctx.companyId, scope: data.scope, outletId, terminalId, ...fields } });
      await commands.audit(tx, { ...ctx, entityType: 'PosPrintPolicy', entityId: row.id, action: 'pos.print.policy.save', before, after: row });
      return json(row);
    } });
  }

  /** Receipts of the open register that must still be printed, with the honest state of each. */
  async function obligations(companyId, { outletId, terminalId }) {
    const terminal = await prisma.posTerminal.findFirst({ where: { id: terminalId, companyId, outletId } });
    if (!terminal) fail('NOT_FOUND', 'Caja no encontrada.', 404);
    const policy = await resolve(prisma, companyId, { outletId, terminalId });
    const session = await prisma.posSession.findFirst({ where: { companyId, terminalId, status: 'OPEN' } });
    const mandatoryKinds = Object.entries(KINDS).filter(([, k]) => policy[k]).map(([kind]) => kind);
    if (!session || !mandatoryKinds.length) return commerceDto({ policy: json(policy), pending: [] });
    const from = (kind) => new Date(Math.max(new Date(session.openedAt), new Date(policy.mandatorySince?.[kind] ?? 0)));
    // Sales of this register, plus refunds and cancellations compensated from its open session.
    const receipts = await prisma.$queryRaw`
      SELECT r.id::text AS id, r.kind, r.folio_text AS "folioText", r.receipt_number AS "receiptNumber", r.created_at AS "createdAt", r.order_id::text AS "orderId"
      FROM pos_receipt r JOIN pos_order o ON o.id = r.order_id AND o.company_id = r.company_id
      WHERE r.company_id = ${companyId}::uuid AND r.kind = ANY(${mandatoryKinds}) AND r.created_at >= CASE r.kind WHEN 'SALE' THEN ${from('SALE')}::timestamp WHEN 'CANCELLATION' THEN ${from('CANCELLATION')}::timestamp ELSE ${from('REFUND')}::timestamp END
        AND ((r.kind = 'SALE' AND o.terminal_id = ${terminalId}::uuid)
          OR (r.kind IN ('REFUND','CANCELLATION') AND EXISTS (SELECT 1 FROM pos_refund f WHERE f.order_id = o.id AND f.session_id = ${session.id}::uuid)))
      ORDER BY r.created_at ASC LIMIT 200`;
    const ids = receipts.map((r) => r.id);
    const [jobs, exceptions] = await Promise.all([
      prisma.posPrintJob.findMany({ where: { companyId, receiptId: { in: ids } }, orderBy: { createdAt: 'asc' }, select: { receiptId: true, status: true, errorCode: true, createdAt: true } }),
      prisma.posPrintException.findMany({ where: { companyId, receiptId: { in: ids } }, select: { receiptId: true } }),
    ]);
    const excepted = new Set(exceptions.map((e) => e.receiptId));
    const pending = [];
    for (const r of receipts) {
      if (excepted.has(r.id)) continue;
      const mine = jobs.filter((j) => j.receiptId === r.id);
      const submitted = mine.filter((j) => j.status === 'SUBMITTED').length;
      if (submitted >= policy.copies) continue;
      const last = mine.at(-1);
      // PENDING: no job yet. QUEUED: a job without a reported result (the outcome is unknown, never reprinted automatically). FAILED: the last result was a failure.
      pending.push({ receiptId: r.id, orderId: r.orderId, kind: r.kind, folioText: r.folioText, receiptNumber: r.receiptNumber, createdAt: r.createdAt,
        state: !last ? 'PENDING' : last.status === 'FAILED' ? 'FAILED' : last.status === 'QUEUED' ? 'QUEUED' : 'PENDING', errorCode: last?.errorCode ?? null,
        submitted, required: policy.copies });
    }
    return commerceDto({ policy: json(policy), pending });
  }

  async function createException(ctx, receiptId, input, key) {
    const data = parse(printExceptionSchema, input);
    return commands.run({ ...ctx, operation: 'print.exception.create', key, input: { receiptId, ...data }, serialize: json, execute: async (tx) => {
      const receipt = await tx.posReceipt.findFirst({ where: { id: receiptId, companyId: ctx.companyId } });
      if (!receipt) fail('NOT_FOUND', 'Comprobante no encontrado.', 404);
      const order = await tx.posOrder.findFirst({ where: { id: receipt.orderId, companyId: ctx.companyId } });
      const policy = await resolve(tx, ctx.companyId, { outletId: order.outletId, terminalId: order.terminalId });
      if (!KINDS[receipt.kind] || !policy[KINDS[receipt.kind]]) fail('INVALID_TRANSITION', 'La impresión de este comprobante no es obligatoria.');
      const existing = await tx.posPrintException.findUnique({ where: { receiptId } });
      if (existing) return json(existing);
      const row = await tx.posPrintException.create({ data: { companyId: ctx.companyId, receiptId, reason: data.reason, createdById: ctx.actorId } });
      await commands.audit(tx, { ...ctx, entityType: 'PosPrintException', entityId: row.id, action: 'pos.print.exception', after: row, metadata: { receiptId, kind: receipt.kind, folioText: receipt.folioText } });
      return json(row);
    } });
  }
  return { resolve, list, save, obligations, createException };
}
