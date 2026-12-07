// apps/api/src/services/ai/ai-router.js
//
// Deterministic AI task router (specs: 2026-09-26-unified-ai-provider-router-design.md; MirAI 2.0 Block D
// 2026-12-06-mirai-block-d-gateway-design.md). For a declared task it asks for a route plan (ai-route-plan.js:
// profile, capability, privacy, availability), then tries the targets in order:
// - Ollama: any failure falls back to the next target (as before Block D), with a circuit breaker.
// - Groq / Gateway: fallback only for failures that did not come from the request itself (rate, server, timeout,
//   network, credits, budget, model), never after cancellation, never outside the plan (the plan already applied
//   the privacy policy). At most MAX_TARGETS targets, each with its own bounded retries.
// - Gateway calls are paid: the operation reserves budget before the first one (budget.js) and every call is
//   checked against what is left of the reservation; costs are recorded (estimated, reported, uncertain).
// Without a runtime (tests, scripts) the behaviour is exactly the one before Block D.
import { chatComplete, AiClientError } from "./ai-client.js";
import { planRoute } from "./ai-route-plan.js";
import { currentAiRuntime, currentCompanyId } from "./ai-runtime.js";
import { estimateRequestTokens } from "./ai-usage.js";
import { BudgetError, createOperation } from "./budget.js";
import { usdToMicro } from "./gateway/money.js";
import { callCostMicro, maxCallCostMicro } from "./gateway/model-catalog.js";
import { effectiveProviderOf, reportedCostMicro } from "./gateway/gateway-variants.js";

const FALLBACK_FAILURES = new Set(["rate", "server", "timeout", "network", "credits", "budget", "model"]);
const UNAVAILABLE_TEXT = "No hay un proveedor de IA disponible para esta tarea en este momento.";
const COMPANY_DISABLED_TEXT = "La IA generativa está desactivada para esta empresa.";
const NO_COMPANY_TEXT = "No hay una empresa activa para esta operación.";
// The policies that decide whether and where data may leave the instance.
export const criticalOf = (cfg) => JSON.stringify([cfg?.source, cfg?.settings?.enabled, cfg?.settings?.privacy, cfg?.settings?.gateway?.zdr,
  cfg?.settings?.gateway?.vision, cfg?.settings?.ollama?.enabled, cfg?.settings?.groq?.enabled]);
const PRIVACY_TEXT = "La política de privacidad de esta instancia no permite enviar estos datos a ningún proveedor de IA disponible.";

// Legacy circuits (no runtime): per router instance, Ollama only, 3 failures -> 60 s.
function createLocalCircuits() {
  const map = new Map();
  return {
    open: (p) => Date.now() < (map.get(p)?.openUntil ?? 0),
    note(p, ok) {
      const c = map.get(p) ?? { streak: 0, openUntil: 0 };
      if (ok) c.streak = 0;
      else {
        c.streak += 1;
        if (c.streak === 3) { c.openUntil = Date.now() + 60_000; console.warn(`[ai-router] circuito local abierto tras 3 fallas; usando Groq por 60000ms.`); c.streak = 0; }
      }
      map.set(p, c);
    },
  };
}

export function createAiRouter({ env = process.env, fetchImpl, runtime = null } = {}) {
  const local = createLocalCircuits();
  const rt = () => runtime ?? currentAiRuntime();

  function plan(task, opts) {
    const r = rt();
    if (r) return r.plan(task, opts);
    return planRoute({ task, env, legacy: true, circuitOpen: local.open, ...opts });
  }
  const noteResult = (provider, ok, cfg = null) => (rt() ? rt().noteResult(provider, ok, cfg) : local.note(provider, ok));

  async function runTask({
    task, model, messages, tools, toolChoice, temperature, maxTokens, jsonMode, useMaxCompletionTokens, reasoningEffort,
    timeoutMs, retryDelayMs, maxAttempts, respectRateLimit, validateResponse, signal, onDelta = null,
    operation = null, feature = null, companyId = null,
  }) {
    const estimatedInput = estimateRequestTokens(messages, tools);
    // D-MT: the company comes from the operation, the caller, or the request's validated membership; an operation
    // keeps the configuration chosen at its first call (pin) for every later round.
    const r0 = rt();
    const opCompany = operation?.companyId ?? companyId ?? (r0 ? currentCompanyId() : null);
    if (r0?.ensureFresh) await r0.ensureFresh();
    const fresh = r0 ? r0.configFor(opCompany) : null;
    // A running operation keeps its pinned configuration unless a critical policy changed since (switch-off, privacy).
    const cfg = r0 ? (operation?.pin && criticalOf(operation.pin) === criticalOf(fresh) ? operation.pin : fresh) : null;
    const { targets, reason } = plan(task, { explicitModel: model, contextTokens: estimatedInput, ...(cfg ? { config: cfg } : {}) });
    if (!targets.length) {
      const text = reason === "privacy" ? PRIVACY_TEXT : reason === "company-disabled" ? COMPANY_DISABLED_TEXT : reason === "no-company" ? NO_COMPANY_TEXT : UNAVAILABLE_TEXT;
      throw new AiClientError(text, { status: 503, failure: reason === "privacy" ? "privacy" : reason === "company-disabled" || reason === "no-company" ? reason : "unavailable" });
    }
    const cap = cfg?.settings?.advanced?.maxOutputTokens ?? null;
    const outputCap = cap ? Math.min(maxTokens ?? 1000, cap) : maxTokens;
    const shared = { messages, tools, toolChoice, temperature, maxTokens: outputCap, jsonMode, useMaxCompletionTokens, reasoningEffort, timeoutMs, retryDelayMs, maxAttempts, respectRateLimit, fetchImpl, signal, onDelta };
    const ownOperation = !operation;
    const op = operation ?? createOperation({ feature: feature ?? task, companyId: opCompany, rounds: 1 });
    if (cfg) { op.pin ??= cfg; op.companyId ??= opCompany; }
    let lastErr = null;
    let fallbackFrom = null;
    try {
      for (let i = 0; i < targets.length; i += 1) {
        const target = targets[i];
        const last = i === targets.length - 1;
        try {
          const result = target.paid
            ? await runPaid(target, { task, shared: { ...shared, maxAttempts: last ? maxAttempts : 1 }, op, estimatedInput, maxTokens: outputCap ?? 1000, cfg })
            : await runFree(target, shared);
          if (target.provider === "ollama" && validateResponse && !validateResponse(result.message)) {
            throw Object.assign(new AiClientError("Ollama devolvio una respuesta invalida.", { status: 502, failure: "invalid" }), result.streamed ? { partial: result.message?.content ?? "" } : {});
          }
          noteResult(target.paid ? `gateway:${target.gateway}` : target.provider, true, cfg);
          return { ...result, ...(fallbackFrom ? { fallbackFrom } : {}), route: { ...(result.route ?? {}), ...(fallbackFrom ? { fallbackFrom } : {}) } };
        } catch (err) {
          // A cancelled turn is not a provider failure: no circuit, no fallback.
          if (signal?.aborted) throw withRoute(err, fallbackFrom);
          // Text already reached the reader: another target would repeat it. Block E1.
          if (err?.partial !== undefined) { noteResult(target.paid ? `gateway:${target.gateway}` : target.provider, false, cfg); throw withRoute(err, fallbackFrom); }
          lastErr = err;
          const failure = err instanceof BudgetError ? "budget" : err?.failure;
          if (target.provider === "ollama") {
            console.warn(`[ai-router] intento local fallido para "${task}": ${err?.message ?? err}`);
            noteResult("ollama", false, cfg);
          } else if (!(err instanceof BudgetError)) {
            noteResult(target.paid ? `gateway:${target.gateway}` : target.provider, false, cfg);
            if (!FALLBACK_FAILURES.has(failure)) throw withRoute(err, fallbackFrom);
          }
          fallbackFrom = target.paid ? `gateway:${target.gateway}` : target.provider;
        }
      }
      if (lastErr instanceof BudgetError) throw new AiClientError(lastErr.message, { status: 402, failure: "budget" });
      throw withRoute(lastErr, fallbackFrom);
    } finally {
      if (ownOperation && op.spendId) await rt()?.budget.settle(op.spendId).catch(() => {});
    }
  }

  async function runFree(target, shared) {
    const result = await chatComplete({ ...target, ...shared });
    return { ...result, route: { charged: result.charged || undefined } };
  }

  // Paid call: reserve (once per operation), check the call against the reservation, call, record its cost.
  async function runPaid(target, { task, shared, op, estimatedInput, maxTokens, cfg }) {
    const r = rt();
    if (!r) throw new AiClientError(UNAVAILABLE_TEXT, { status: 503, failure: "unavailable" });
    const callMax = maxCallCostMicro(target.entry, target.gateway, { inputTokens: estimatedInput, maxOutputTokens: maxTokens }, r.snapshot());
    if (callMax == null) throw new BudgetError("No se pudo acotar el costo de esta operación.", "unbounded");
    if (!op.spendId) {
      const opMax = op.inputTokens ? maxCallCostMicro(target.entry, target.gateway, { inputTokens: op.inputTokens, maxOutputTokens: maxTokens * op.rounds }, r.snapshot()) : null;
      const amount = opMax != null && opMax > callMax ? opMax : callMax * BigInt(op.rounds);
      const own = cfg.source === "custom";
      op.spendId = await r.budget.reserve({
        amountMicro: amount, companyId: op.companyId, feature: op.feature, task, provider: "gateway", gateway: target.gateway, model: target.model,
        scope: own ? "company" : "instance", configSource: cfg.source, credentialId: r.credentials.refOf(target.gateway, r.credCompany(cfg)),
        limit: own ? { limitMicro: cfg.settings.budget.monthlyUsd ? usdToMicro(cfg.settings.budget.monthlyUsd) : null, timeZone: cfg.settings.budget.timeZone } : null,
        quotaMicro: !own && cfg.quotaUsd ? usdToMicro(cfg.quotaUsd) : null,
      });
      op.reservedMicro = amount;
    }
    if (op.reservedMicro - op.spentMicro < callMax) throw new BudgetError("Esta operación ya usó el presupuesto que reservó.", "exhausted");
    const apiKey = await r.credentials.keyFor(target.gateway, r.credCompany(cfg));
    if (!apiKey) throw new AiClientError(UNAVAILABLE_TEXT, { status: 503, failure: "auth" });
    try {
      const result = await chatComplete({ ...target, ...shared, apiKey, dialect: "gateway", provider: "gateway" });
      const usage = result.usage ?? {};
      const estimated = callCostMicro(target.entry, target.gateway, { inputTokens: usage.prompt_tokens ?? estimatedInput, outputTokens: usage.completion_tokens ?? maxTokens }, r.snapshot());
      const reported = reportedCostMicro(target.gateway, result.payload);
      const uncertain = callMax * BigInt(result.charged ?? 0);
      await r.budget.charge(op.spendId, { estimatedMicro: estimated, reportedMicro: reported, uncertainMicro: uncertain, inputTokens: usage.prompt_tokens ?? null, outputTokens: usage.completion_tokens ?? null, generationId: result.payload?.id ?? null });
      op.spentMicro += (reported != null && reported > estimated ? reported : estimated) + uncertain;
      return {
        ...result, provider: "gateway",
        route: { gateway: target.gateway, effectiveProvider: effectiveProviderOf(target.gateway, result.payload), generationId: result.payload?.id ?? null, costEstimatedMicro: estimated, costReportedMicro: reported, spendId: op.spendId, charged: result.charged || undefined },
      };
    } catch (err) {
      const uncertain = callMax * BigInt(err?.charged ?? 0);
      await r.budget.charge(op.spendId, { estimatedMicro: 0n, reportedMicro: null, uncertainMicro: uncertain, failure: err?.failure ?? "error" }).catch(() => {});
      op.spentMicro += uncertain;
      err.route = { gateway: target.gateway, spendId: op.spendId, failure: err?.failure ?? null, charged: err?.charged || undefined };
      throw err;
    }
  }

  return { runTask, plan };
}

function withRoute(err, fallbackFrom) {
  if (err && fallbackFrom) err.route = { ...(err.route ?? {}), fallbackFrom };
  return err;
}
