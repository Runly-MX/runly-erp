// Monthly AI budget (MirAI 2.0 Block D). Paid calls (Gateway) reserve before they start, under a per-period advisory
// lock, so two operations can never take the same balance. A reservation covers every round of the operation; each
// call is checked against what is left of it. Costs are integers (micro-USD). Nothing here buys credits or raises a
// limit: a new period only starts a new sum. Uncertain amounts (a call that may have been billed without a known
// cost, an operation abandoned by a crash) stay counted until a reconciliation proves otherwise.
import { sumMicro } from "./gateway/money.js";
import { randomBytes } from 'node:crypto';

export class BudgetError extends Error {
  constructor(message, reason) {
    super(message);
    this.name = "BudgetError";
    this.reason = reason; // exhausted | quota | unbounded | no-budget | no-company
    this.status = 402;
  }
}

export const EXHAUSTED_TEXT = "MirAI alcanzó el presupuesto mensual de IA avanzada. Las funciones de Runly siguen disponibles.";
export const EXHAUSTED_COMPANY_TEXT = "MirAI alcanzó el presupuesto mensual de IA avanzada de esta empresa. Las funciones de Runly siguen disponibles.";
export const EXHAUSTED_QUOTA_TEXT = "MirAI alcanzó la cuota mensual de IA avanzada asignada a esta empresa. Las funciones de Runly siguen disponibles.";

// Charge of each row, see the migration 20270204000000_ai_gateway_budget.
export const CHARGE_SQL = `CASE status
  WHEN 'released' THEN 0
  WHEN 'settled' THEN COALESCE(reconciled_micro, CASE WHEN reported_calls = calls AND calls > 0 THEN reported_micro END, GREATEST(estimated_micro, COALESCE(reported_micro, 0))) + uncertain_micro
  ELSE GREATEST(reserved_micro, GREATEST(estimated_micro, COALESCE(reported_micro, 0)) + uncertain_micro) END`;

// YYYY-MM of `date` in the budget time zone.
export function periodOf(date = new Date(), timeZone = "America/Mexico_City") {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" }).formatToParts(date);
  return `${parts.find((p) => p.type === "year").value}-${parts.find((p) => p.type === "month").value}`;
}

const big = (v) => (v == null ? null : BigInt(v));

export function createAiBudget({ prisma, getBudget = () => null, now = () => new Date() }) {
  // getBudget() -> { limitMicro: bigint, timeZone } or null (no budget: paid calls are refused).
  function config() {
    const b = getBudget();
    return b && b.limitMicro != null && BigInt(b.limitMicro) > 0n ? { limitMicro: BigInt(b.limitMicro), timeZone: b.timeZone || "America/Mexico_City" } : null;
  }

  // Which rows a budget counts (D-MT). Instance budget: every row paid with instance credentials (so rows of
  // companies with their own keys never touch it). Company quota: the rows of that company paid with instance
  // credentials. Company budget: the rows paid with that company's own credentials. One row, one charge: the same
  // row feeds the instance budget and the quota, never a second one.
  const FILTER = {
    instance: { sql: `credential_scope = 'instance'`, params: () => [] },
    quota: { sql: `credential_scope = 'instance' AND company_id = $2::uuid`, params: (companyId) => [companyId] },
    company: { sql: `credential_scope = 'company' AND company_id = $2::uuid`, params: (companyId) => [companyId] },
  };

  async function totals(db, period, kind = "instance", companyId = null) {
    const f = FILTER[kind];
    const [row] = await db.$queryRawUnsafe(`
      SELECT
        COALESCE(SUM(${CHARGE_SQL}), 0)::bigint AS committed,
        COALESCE(SUM(CASE WHEN status = 'reserved' THEN GREATEST(reserved_micro, GREATEST(estimated_micro, COALESCE(reported_micro, 0)) + uncertain_micro) ELSE 0 END), 0)::bigint AS reserved,
        COALESCE(SUM(CASE WHEN status = 'uncertain' THEN GREATEST(reserved_micro, GREATEST(estimated_micro, COALESCE(reported_micro, 0)) + uncertain_micro) WHEN status = 'settled' THEN uncertain_micro ELSE 0 END), 0)::bigint AS uncertain,
        COALESCE(SUM(CASE WHEN status = 'settled' AND reconciled_micro IS NULL THEN GREATEST(estimated_micro, COALESCE(reported_micro, 0)) ELSE 0 END), 0)::bigint AS pending,
        COALESCE(SUM(CASE WHEN status = 'settled' THEN COALESCE(reconciled_micro, 0) ELSE 0 END), 0)::bigint AS reconciled
      FROM ai_spend WHERE period = $1 AND ${f.sql}`, period, ...f.params(companyId));
    return { committed: big(row.committed), reserved: big(row.reserved), uncertain: big(row.uncertain), pending: big(row.pending), reconciled: big(row.reconciled) };
  }

  const stateOf = (period, limitMicro, t) => ({ period, limitMicro, ...t, availableMicro: limitMicro != null ? (limitMicro > t.committed ? limitMicro - t.committed : 0n) : null });

  // Instance budget (default) or, with `companyId` + `kind`, a company's quota / own budget. limit: { limitMicro, timeZone }.
  async function state({ kind = "instance", companyId = null, limit = null } = {}) {
    const cfg = kind === "instance" ? config() : (limit && BigInt(limit.limitMicro ?? 0) > 0n ? { limitMicro: BigInt(limit.limitMicro), timeZone: limit.timeZone || "America/Mexico_City" } : null);
    const period = periodOf(now(), cfg?.timeZone ?? config()?.timeZone);
    return stateOf(period, cfg?.limitMicro ?? null, await totals(prisma, period, kind, companyId));
  }

  // Atomic: lock, sum, insert. -> spend id. Throws BudgetError when it does not fit.
  //  scope 'instance': fits the instance budget AND, when the company has a quota, the quota (same lock: every
  //                    instance-scope reservation takes the instance lock first, so both limits hold under concurrency).
  //  scope 'company':  fits the company's own budget (`limit`), under that company's lock.
  async function reserve({ amountMicro, companyId = null, feature, task, provider, gateway = null, model, scope = "instance", configSource = "instance", credentialId = null, limit = null, quotaMicro = null }) {
    const own = scope === "company";
    const cfg = own ? (limit && BigInt(limit.limitMicro ?? 0) > 0n ? { limitMicro: BigInt(limit.limitMicro), timeZone: limit.timeZone || "America/Mexico_City" } : null) : config();
    if (!cfg) throw new BudgetError(own ? "La IA avanzada de esta empresa necesita un presupuesto mensual configurado." : "La IA avanzada necesita un presupuesto mensual configurado.", "no-budget");
    if (own && !companyId) throw new BudgetError("No hay una empresa válida para esta operación.", "no-company");
    const amount = BigInt(amountMicro ?? -1);
    if (amount <= 0n) throw new BudgetError("No se pudo acotar el costo de esta operación.", "unbounded");
    const period = periodOf(now(), cfg.timeZone);
    return prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtext($1))) l`, own ? `ai_budget:${period}:${companyId}` : `ai_budget:${period}`);
      const { committed } = await totals(tx, period, own ? "company" : "instance", companyId);
      if (committed + amount > cfg.limitMicro) throw new BudgetError(own ? EXHAUSTED_COMPANY_TEXT : EXHAUSTED_TEXT, "exhausted");
      if (!own && companyId && quotaMicro != null) {
        const q = await totals(tx, period, "quota", companyId);
        if (q.committed + amount > BigInt(quotaMicro)) throw new BudgetError(EXHAUSTED_QUOTA_TEXT, "quota");
      }
      const [row] = await tx.$queryRawUnsafe(`
        INSERT INTO ai_spend (period, company_id, feature, task, provider, gateway, model, reserved_micro, credential_scope, config_source, credential_id)
        VALUES ($1, $2::uuid, $3, $4, $5, $6, $7, $8::bigint, $9, $10, $11::uuid) RETURNING id`,
      period, companyId, String(feature).slice(0, 40), String(task).slice(0, 40), provider, gateway, String(model).slice(0, 120), amount.toString(), scope, configSource, credentialId);
      return row.id;
    });
  }

  // One call of the operation: estimated (catalog price x tokens), reported (gateway) or unknown, plus the worst case
  // of attempts that may have been billed without a cost.
  async function charge(id, { estimatedMicro = null, reportedMicro = null, uncertainMicro = 0n, inputTokens = null, outputTokens = null, generationId = null, failure = null }) {
    const reported = reportedMicro != null;
    await prisma.$executeRawUnsafe(`
      UPDATE ai_spend SET
        calls = calls + 1, reported_calls = reported_calls + $3::int,
        estimated_micro = estimated_micro + $2::bigint,
        reported_micro = CASE WHEN $3::int = 1 THEN COALESCE(reported_micro, 0) + $4::bigint ELSE reported_micro END,
        uncertain_micro = uncertain_micro + $5::bigint,
        input_tokens = CASE WHEN $6::bigint IS NULL THEN input_tokens ELSE COALESCE(input_tokens, 0) + $6::bigint END,
        output_tokens = CASE WHEN $7::bigint IS NULL THEN output_tokens ELSE COALESCE(output_tokens, 0) + $7::bigint END,
        generation_ids = CASE WHEN $8::text IS NULL THEN generation_ids ELSE array_append(generation_ids, $8::text) END,
        failure = COALESCE($9, failure), updated_at = now()
      WHERE id = $1::uuid`,
    id, String(estimatedMicro ?? 0n), reported ? 1 : 0, String(reportedMicro ?? 0n), String(uncertainMicro ?? 0n),
    inputTokens == null ? null : String(inputTokens), outputTokens == null ? null : String(outputTokens), generationId ? String(generationId).slice(0, 120) : null, failure);
  }

  // End of the operation. Nothing sent at all -> released (0); otherwise settled.
  async function settle(id) {
    await prisma.$executeRawUnsafe(`
      UPDATE ai_spend SET status = CASE WHEN calls = 0 AND uncertain_micro = 0 THEN 'released' ELSE 'settled' END,
        settled_at = now(), updated_at = now()
      WHERE id = $1::uuid AND status = 'reserved'`, id);
  }

  // Crash recovery: an operation still reserved after `minutes` keeps its reserved amount as uncertain.
  async function sweep({ minutes = 15 } = {}) {
    return prisma.$executeRawUnsafe(`
      UPDATE ai_spend SET status = 'uncertain', failure = COALESCE(failure, 'abandoned'), updated_at = now()
      WHERE status = 'reserved' AND updated_at < now() - make_interval(mins => $1::int)`, minutes);
  }

  // Settled rows whose generations can be priced by the gateway (at most 3 attempts each).
  async function toReconcile(limit = 50) {
    return prisma.$queryRawUnsafe(`
      SELECT id, gateway, generation_ids, company_id, credential_scope FROM ai_spend
      WHERE status = 'settled' AND reconciled_micro IS NULL AND reconcile_attempts < 3 AND gateway IS NOT NULL
        AND cardinality(generation_ids) > 0 AND uncertain_micro = 0
      ORDER BY settled_at LIMIT $1::int`, limit);
  }
  async function reconciled(id, costs) {
    const known = costs.every((c) => c != null);
    await prisma.$executeRawUnsafe(`
      UPDATE ai_spend SET reconcile_attempts = reconcile_attempts + 1,
        reconciled_micro = CASE WHEN $2::bigint IS NULL THEN reconciled_micro ELSE $2::bigint END, updated_at = now()
      WHERE id = $1::uuid`, id, known ? sumMicro(costs).toString() : null);
  }

  return { state, reserve, charge, settle, sweep, toReconcile, reconciled, config };
}

// In-memory view of one operation (a MirAI turn or a single call). The router reserves lazily at the first paid
// call for `rounds` worst-case calls, then checks every call against what is left.
// inputTokens: the operation's whole input budget across rounds (Context Builder), when known; the reservation is
// then that input plus `rounds` full outputs instead of `rounds` times the first call.
export function createOperation({ feature = "other", companyId = null, rounds = 1, inputTokens = null } = {}) {
  // pin: the effective configuration chosen at the first call, reused by every later round (never re-resolved mid-operation).
  return { id: `ai-${randomBytes(12).toString('hex')}`, feature, companyId, rounds: Math.max(1, rounds), inputTokens, spendId: null, reservedMicro: 0n, spentMicro: 0n, pin: null };
}
