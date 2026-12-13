// AI usage for the admin panel (MirAI 2.0 Block D). Money from ai_spend (paid Gateway operations, integer micro-USD);
// requests, tokens, latency, errors and fallbacks from chat_mirai_run (every MirAI run, any provider). D-MT: with
// `companyId` everything is that company's (a company administrator never sees another company's rows); without it
// the instance-wide view adds the per-company breakdown. Days are cut in
// the budget time zone. Unknown token totals stay null (no reported usage), never 0.
import { CHARGE_SQL } from "./budget.js";
import { microToUsd, usdToMicro } from "./gateway/money.js";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const usd = (v) => (v == null ? null : microToUsd(BigInt(v)));
const num = (v) => (v == null ? null : Number(v));

function rangeOf(from, to, timeZone, now = new Date()) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const start = from && DAY.test(from) ? from : `${today.slice(0, 7)}-01`;
  const end = to && DAY.test(to) ? to : today;
  if (end < start) throw Object.assign(new Error("El periodo no es válido."), { status: 400 });
  if ((Date.parse(end) - Date.parse(start)) / 86_400_000 > 366) throw Object.assign(new Error("El periodo máximo es de un año."), { status: 400 });
  return { start, end };
}

export function createAiUsageReport({ prisma, runtime }) {
  return async function report(from, to, { companyId = null } = {}) {
    const timeZone = runtime.settings().budget.timeZone;
    const { start, end } = rangeOf(from, to, timeZone);
    // [start 00:00, end+1 00:00) in the budget time zone.
    const window = `created_at >= ($1::date)::timestamp AT TIME ZONE $3 AND created_at < ($2::date + 1)::timestamp AT TIME ZONE $3${companyId ? " AND company_id = $4::uuid" : ""}`;
    const params = companyId ? [start, end, timeZone, companyId] : [start, end, timeZone];
    const q = (sql) => prisma.$queryRawUnsafe(sql, ...params);
    const [spendTotals] = await q(`
      SELECT count(*)::int AS operations, COALESCE(SUM(${CHARGE_SQL}), 0)::bigint AS charged,
        COALESCE(SUM(CASE WHEN status = 'settled' AND reported_calls = calls AND calls > 0 THEN reported_micro END), 0)::bigint AS reported,
        COALESCE(SUM(estimated_micro), 0)::bigint AS estimated, COALESCE(SUM(reconciled_micro), 0)::bigint AS reconciled,
        COALESCE(SUM(uncertain_micro), 0)::bigint AS uncertain, SUM(input_tokens)::bigint AS input_tokens, SUM(output_tokens)::bigint AS output_tokens,
        count(*) FILTER (WHERE failure IS NOT NULL)::int AS failures
      FROM ai_spend WHERE ${window}`);
    const group = (col) => q(`
      SELECT ${col} AS key, count(*)::int AS operations, COALESCE(SUM(${CHARGE_SQL}), 0)::bigint AS charged,
        SUM(input_tokens)::bigint AS input_tokens, SUM(output_tokens)::bigint AS output_tokens, count(*) FILTER (WHERE failure IS NOT NULL)::int AS failures
      FROM ai_spend WHERE ${window} GROUP BY 1 ORDER BY 3 DESC LIMIT 20`);
    const [byGateway, byModel, byFeature] = await Promise.all([group("COALESCE(gateway, provider)"), group("model"), group("feature")]);
    const [runs] = await q(`
      SELECT count(*)::int AS requests, SUM(input_tokens)::bigint AS input_tokens, SUM(output_tokens)::bigint AS output_tokens,
        SUM(reasoning_tokens)::bigint AS reasoning_tokens, SUM(cached_tokens)::bigint AS cached_tokens, SUM(estimated_input_tokens)::bigint AS estimated_input_tokens,
        count(*) FILTER (WHERE error IS NOT NULL AND NOT cancelled)::int AS errors, count(*) FILTER (WHERE cancelled)::int AS cancelled,
        count(*) FILTER (WHERE ai_calls::text LIKE '%fallbackFrom%')::int AS fallbacks,
        round(avg(latency_ms))::int AS latency_avg, round(percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms))::int AS latency_p95,
        COALESCE(SUM(retries), 0)::int AS retries
      FROM chat_mirai_run WHERE ${window}`);
    const byProvider = await q(`
      SELECT COALESCE(provider, 'desconocido') AS key, count(*)::int AS requests, SUM(input_tokens)::bigint AS input_tokens, SUM(output_tokens)::bigint AS output_tokens,
        count(*) FILTER (WHERE error IS NOT NULL AND NOT cancelled)::int AS errors, round(avg(latency_ms))::int AS latency_avg
      FROM chat_mirai_run WHERE ${window} GROUP BY 1 ORDER BY 2 DESC LIMIT 20`);
    const daily = await q(`
      WITH days AS (SELECT generate_series($1::date, $2::date, interval '1 day')::date AS day),
      s AS (SELECT (created_at AT TIME ZONE $3)::date AS day, SUM(${CHARGE_SQL})::bigint AS charged FROM ai_spend WHERE ${window} GROUP BY 1),
      r AS (SELECT (created_at AT TIME ZONE $3)::date AS day, count(*)::int AS requests FROM chat_mirai_run WHERE ${window} GROUP BY 1)
      SELECT to_char(days.day, 'YYYY-MM-DD') AS day, COALESCE(s.charged, 0)::bigint AS charged, COALESCE(r.requests, 0)::int AS requests
      FROM days LEFT JOIN s USING (day) LEFT JOIN r USING (day) ORDER BY 1`);
    const recent = await q(`
      SELECT id, created_at, company_id, feature, provider, gateway, model, status, credential_scope, config_source, credential_id,
        (${CHARGE_SQL})::bigint AS charged, (reconciled_micro IS NOT NULL) AS reconciled, (failure IS NOT NULL) AS failed
      FROM ai_spend WHERE ${window} ORDER BY created_at DESC LIMIT 50`);
    let byCompany = null;
    if (!companyId) {
      const rows = await q(`
        SELECT company_id, credential_scope, count(*)::int AS operations, COALESCE(SUM(${CHARGE_SQL}), 0)::bigint AS charged,
          COALESCE(SUM(uncertain_micro), 0)::bigint AS uncertain, count(*) FILTER (WHERE failure IS NOT NULL)::int AS failures
        FROM ai_spend WHERE ${window} GROUP BY 1, 2 ORDER BY 4 DESC LIMIT 100`);
      const ids = rows.map((r) => r.company_id).filter(Boolean);
      const names = new Map((ids.length ? await prisma.$queryRawUnsafe(`SELECT id, name FROM company WHERE id = ANY($1::uuid[])`, ids) : []).map((n) => [n.id, n.name]));
      byCompany = rows.map((r) => ({ companyId: r.company_id, name: names.get(r.company_id) ?? null, credentialScope: r.credential_scope, operations: r.operations, costUsd: usd(r.charged), uncertainUsd: usd(r.uncertain), failures: r.failures }));
    }
    // Instance view: the instance budget (company-key spend never touches it). Company view: its own budget, or its quota.
    let b;
    if (!companyId) b = await runtime.budget.state();
    else {
      const cfg = runtime.configFor(companyId);
      if (cfg.source === "custom") b = await runtime.budget.state({ kind: "company", companyId, limit: { limitMicro: cfg.settings.budget.monthlyUsd ? usdToMicro(cfg.settings.budget.monthlyUsd) : null, timeZone: cfg.settings.budget.timeZone } });
      else if (cfg.quotaUsd) b = await runtime.budget.state({ kind: "quota", companyId, limit: { limitMicro: usdToMicro(cfg.quotaUsd), timeZone } });
      else b = { period: null, limitMicro: null, committed: null, reserved: null, uncertain: null, pending: null, reconciled: null, availableMicro: null };
    }
    const groupOut = (rows) => rows.map((r) => ({ key: r.key, operations: r.operations, costUsd: usd(r.charged), inputTokens: num(r.input_tokens), outputTokens: num(r.output_tokens), failures: r.failures }));
    return {
      range: { from: start, to: end, timeZone }, scope: companyId ? "company" : "instance", byCompany,
      recent: recent.map((r) => ({ id: r.id, at: new Date(r.created_at).toISOString(), companyId: r.company_id, feature: r.feature, provider: r.provider, gateway: r.gateway, model: r.model, status: r.status, credentialScope: r.credential_scope, configSource: r.config_source, credentialId: r.credential_id, costUsd: usd(r.charged), reconciled: r.reconciled, failed: r.failed })),
      budget: { period: b.period, limitUsd: usd(b.limitMicro), committedUsd: usd(b.committed), reservedUsd: usd(b.reserved), uncertainUsd: usd(b.uncertain), pendingUsd: usd(b.pending), reconciledUsd: usd(b.reconciled), availableUsd: usd(b.availableMicro) },
      spend: {
        operations: spendTotals.operations, costUsd: usd(spendTotals.charged), reportedUsd: usd(spendTotals.reported), estimatedUsd: usd(spendTotals.estimated),
        reconciledUsd: usd(spendTotals.reconciled), uncertainUsd: usd(spendTotals.uncertain), inputTokens: num(spendTotals.input_tokens), outputTokens: num(spendTotals.output_tokens), failures: spendTotals.failures,
      },
      runs: {
        requests: runs.requests, inputTokens: num(runs.input_tokens), outputTokens: num(runs.output_tokens), reasoningTokens: num(runs.reasoning_tokens), cachedTokens: num(runs.cached_tokens),
        estimatedInputTokens: num(runs.estimated_input_tokens), errors: runs.errors, cancelled: runs.cancelled, fallbacks: runs.fallbacks, retries: runs.retries,
        latencyAvgMs: runs.latency_avg, latencyP95Ms: runs.latency_p95,
      },
      byGateway: groupOut(byGateway), byModel: groupOut(byModel), byFeature: groupOut(byFeature),
      byProvider: byProvider.map((r) => ({ key: r.key, requests: r.requests, inputTokens: num(r.input_tokens), outputTokens: num(r.output_tokens), errors: r.errors, latencyAvgMs: r.latency_avg })),
      daily: daily.map((d) => ({ day: d.day, costUsd: usd(d.charged), requests: d.requests })),
    };
  };
}
