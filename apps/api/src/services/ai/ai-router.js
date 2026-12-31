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
import { estimateRequest, normalizeUsage } from "./ai-usage.js";
import { compactRequest } from './context-admission.js';
import { createOperationBudget } from './context-builder.js';
import { logAi } from './ai-log.js';
import { abortReason, AiStopError, providerStopReason, reasonOf, stopDiagnostic } from './ai-stop.js';
import { privacyAllows } from './ai-route-plan.js';
import { candidateCapabilities, contextPolicy, evaluateCandidate, recoveryDecision, requestRequirements, targetDiagnostic } from './adaptive-routing.js';
import { BudgetError, createOperation } from "./budget.js";
import { usdToMicro } from "./gateway/money.js";
import { callCostMicro, maxCallCostMicro } from "./gateway/model-catalog.js";
import { effectiveProviderOf, reportedCostMicro } from "./gateway/gateway-variants.js";

const UNAVAILABLE_TEXT = "No hay un proveedor de IA disponible para esta tarea en este momento.";
const COMPANY_DISABLED_TEXT = "La IA generativa está desactivada para esta empresa.";
const NO_COMPANY_TEXT = "No hay una empresa activa para esta operación.";
// The policies that decide whether and where data may leave the instance.
export const criticalOf = (cfg) => JSON.stringify([cfg?.source, cfg?.settings]);
const PRIVACY_TEXT = "La política de privacidad de esta instancia no permite enviar estos datos a ningún proveedor de IA disponible.";
const operationQueues = new WeakMap();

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
        if (c.streak === 3) { c.openUntil = Date.now() + 60_000; console.warn('[ai-router] circuito temporal abierto tras tres fallas de disponibilidad.'); c.streak = 0; }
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

  function runTask(args) {
    if (!args.operation) return runTaskInner(args);
    const previous = operationQueues.get(args.operation) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(() => runTaskInner(args));
    operationQueues.set(args.operation, next);
    return next.finally(() => { if (operationQueues.get(args.operation) === next) operationQueues.delete(args.operation); });
  }
  async function runTaskInner({
    task, model, messages, tools, toolChoice, temperature, maxTokens, jsonMode, useMaxCompletionTokens, reasoningEffort,
    timeoutMs, retryDelayMs, maxAttempts, respectRateLimit, validateResponse, signal, onDelta = null,
    operation = null, feature = null, companyId = null, requirements = {}, revalidate = null,
  }) {
    const compacted = compactRequest({ messages, tools });
    messages = compacted.messages; tools = compacted.tools;
    const estimatedInput = estimateRequest({ messages, tools, toolChoice, jsonMode }).estimatedInputTokens;
    // D-MT: the company comes from the operation, the caller, or the request's validated membership; an operation
    // keeps the configuration chosen at its first call (pin) for every later round.
    const r0 = rt();
    const opCompany = operation?.companyId ?? companyId ?? (r0 ? currentCompanyId() : null);
    if (operation?.companyId && companyId && operation.companyId !== companyId) throw new AiStopError('permission_denied', { task, origin: 'policy' });
    if (r0?.ensureFresh && await r0.ensureFresh() === false) throw new AiStopError('privacy_restricted', { task, origin: 'policy' });
    const fresh = r0 ? r0.configFor(opCompany) : null;
    // A running operation keeps its pinned configuration unless a critical policy changed since (switch-off, privacy).
    const cfg = r0 ? (operation?.pin && criticalOf(operation.pin) === criticalOf(fresh) ? operation.pin : fresh) : null;
    const cap = cfg?.settings?.advanced?.maxOutputTokens ?? null;
    const outputCap = cap ? Math.min(maxTokens ?? 1000, cap) : maxTokens;
    const measurement = estimateRequest({ messages, tools, toolChoice, jsonMode, maxTokens: outputCap ?? 1000 });
    const requested = requestRequirements({ tools, jsonMode, onDelta, measurement, requirements });
    const routePlan = plan(task, { explicitModel: model, contextTokens: estimatedInput, reservedOutputTokens: measurement.reservedOutputTokens,
      requirements: requested, ...(cfg ? { config: cfg } : {}) });
    const { targets, reason } = routePlan;
    if (!targets.length) {
      if (operation) operation.selection = { v: 2, mode: routePlan.selection ?? 'profile', override: routePlan.override ?? 'none',
        availability: routePlan.diagnostics ?? {}, targets: [], considered: [], outcome: reason };
      const text = reason === "privacy" ? PRIVACY_TEXT : reason === "company-disabled" ? COMPANY_DISABLED_TEXT : reason === "no-company" ? NO_COMPANY_TEXT : UNAVAILABLE_TEXT;
      throw new AiClientError(text, { status: 503, failure: reason === "privacy" ? "privacy" : reason === "company-disabled" || reason === "no-company" ? reason : "unavailable",
        stage: 'routing', origin: reason === 'privacy' ? 'policy' : 'configuration',
        stopReason: reason === 'disabled' || reason === 'company-disabled' ? 'configuration_error' : reason === 'no-company' ? 'permission_denied' : null });
    }
    const shared = { messages, tools, toolChoice, temperature, maxTokens: outputCap, jsonMode, useMaxCompletionTokens, reasoningEffort, timeoutMs, retryDelayMs, maxAttempts, respectRateLimit, fetchImpl, signal, onDelta };
    const ownOperation = !operation;
    const op = operation ?? createOperation({ feature: feature ?? task, companyId: opCompany, rounds: 1 });
    const policy = contextPolicy(cfg?.settings, env, { fallbackProfile: targets[0]?.paid ? 'standard' : null });
    if (task.startsWith('mirai_')) {
      op.tokenBudget ??= createOperationBudget(policy.profile, { operationInputLimit: policy.operationInputLimit });
      op.dataClasses ??= new Set();
      if (messages.some(m => Array.isArray(m.content) && m.content.some(p => p.type === 'image_url'))) op.dataClasses.add('images');
    }
    if (!op.tokenBudget) { policy.requestInputLimit = null; policy.operationInputLimit = null; }
    else if (!policy.adaptable || op.tokenBudget.profile == null) {
      policy.requestInputLimit = Math.min(policy.requestInputLimit, op.tokenBudget.inputLimit ?? Infinity);
    }
    // A shared operation keeps its own limit: a call routed to another provider must not shrink it.
    if (op.tokenBudget) policy.operationInputLimit = op.tokenBudget.limit;
    if (cfg) { op.pin ??= cfg; op.companyId ??= opCompany; }
    op.routing ??= { attempts: 0, contextRecoveries: 0, paidBlocked: false };
    const callStart = op.routing.attempts;
    const routing = cfg?.settings?.advanced?.routing;
    const callLimit = routing?.maxAttemptsPerCall ?? 3, operationLimit = routing?.maxAttemptsPerOperation ?? 24;
    op.selection = { v: 2, profile: cfg?.settings?.profile ?? 'legacy', targets: targets.map(t => t.provider),
      explicitOverride: routePlan.pin === true, override: routePlan.override ?? 'none', mode: routePlan.selection ?? 'profile',
      context: policy, requirements: requested, availability: routePlan.diagnostics ?? {}, considered: [], attempts: op.routing.attempts };
    const diagnostic = fields => { if (op.selection.considered.length < 24) op.selection.considered.push(fields); };
    let lastErr = null;
    let fallbackFrom = null;
    try {
      for (let i = 0; i < targets.length; i += 1) {
        const target = targets[i];
        const attemptsBeforeTarget = op.routing.attempts;
        const last = i === targets.length - 1;
        const entry = candidateCapabilities(target, cfg?.settings);
        const classesAllowed = config => [...(op.dataClasses ?? [])].every(c => privacyAllows(config?.settings?.privacy?.classes?.[c] ?? 'external', target.privacy));
        const extra = { task, round: (op.tokenBudget?.rounds ?? 0) + 1, candidate: entry,
          needs: requested.needs,
          requestInputLimit: policy.requestInputLimit,
          policyAllowed: classesAllowed(cfg), cancelled: signal?.aborted === true };
        const candidateDecision = evaluateCandidate({ target, settings: cfg?.settings, measurement, needs: requested.needs, policy,
          operationInputUsed: op.tokenBudget?.spent ?? 0, policyAllowed: classesAllowed(cfg), cancelled: signal?.aborted === true,
          task, recovery: Boolean(fallbackFrom), minOutputTokens: requested.minOutputTokens });
        const ledgerDecision = op.tokenBudget?.preview(measurement, extra);
        const decision = ledgerDecision && !ledgerDecision.admitted ? ledgerDecision : candidateDecision;
        let ticket = null;
        let previousFailure = { failure: 'network' };
        const originalFetch = fetchImpl ?? globalThis.fetch;
        const trackedFetch = async (...args) => {
          // Re-check critical policy before EVERY network attempt, including a delayed retry.
          if (r0?.ensureFresh && await r0.ensureFresh() === false) throw new AiStopError('privacy_restricted', { task, origin: 'policy' });
          const live = r0?.configFor(opCompany) ?? cfg;
          if (cfg && live?.settings?.enabled === false) throw new AiStopError('configuration_error', { origin: 'configuration', task });
          if (cfg && (criticalOf(cfg) !== criticalOf(live) || !classesAllowed(live))) throw new AiStopError('privacy_restricted', { origin: 'policy', task });
          if (r0 && currentCompanyId() && currentCompanyId() !== opCompany) throw new AiStopError('permission_denied', { origin: 'policy', task });
          if (signal?.aborted) throw new AiStopError(signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled', { task });
          const guard = revalidate ?? op.revalidate;
          if (guard) {
            let allowed = false;
            try { allowed = await guard(); } catch { /* Fail closed, never retain guard errors. */ }
            if (allowed !== true) throw new AiStopError('permission_denied', { origin: 'policy', task });
          }
          const livePlan = plan(task, { explicitModel: model, contextTokens: estimatedInput, reservedOutputTokens: measurement.reservedOutputTokens,
            requirements: requested, ...(live ? { config: live } : {}) });
          if (!livePlan.targets.some(t => t.provider === target.provider && t.model === target.model)) throw new AiStopError('configuration_error', { task, origin: 'configuration' });
          if (op.routing.attempts >= operationLimit || op.routing.attempts - callStart >= callLimit) throw new AiStopError('tool_round_limit', { task, origin: 'execution' });
          ticket?.finish({ error: previousFailure });
          ticket = op.tokenBudget?.begin(measurement, { ...extra, cancelled: signal?.aborted === true });
          ticket?.dispatch();
          op.routing.attempts++; op.selection.attempts = op.routing.attempts;
          previousFailure = { failure: 'network' };
          const response = await originalFetch(...args);
          previousFailure = response.ok ? { failure: 'network' } : { stop: stopDiagnostic(providerStopReason(response.status), { origin: 'provider', stage: 'transport' }) };
          return response;
        };
        const logFailure = (err, stopReason, extra) => logAi('ai.call.failed', { operationId: op.id, task, provider: target.provider, gateway: target.gateway, model: target.model,
          stage: err?.stop?.stage, stopReason, failure: err?.failure, status: err?.status, finishReason: err?.finishReason, attempt: op.routing.attempts,
          outputTokens: err?.usage?.completion_tokens ?? err?.usage?.output_tokens, inputTokens: err?.usage?.prompt_tokens ?? err?.usage?.input_tokens, ...extra });
        const attemptShared = { ...shared, fetchImpl: trackedFetch };
        try {
          if (!decision.admitted) throw new AiStopError(decision.stopReason, decision);
          if (target.paid && op.routing.paidBlocked) throw new AiClientError('Se alcanzó el presupuesto de IA configurado.', { status: 402, failure: 'budget', stopReason: 'monthly_budget' });
          diagnostic({ ...targetDiagnostic(target), capacityKnown: entry?.contextMax != null, decision: 'selected', mode: fallbackFrom ? 'recovery' : i ? 'capability' : op.selection.mode });
          const result = target.paid
            ? await runPaid(target, { task, shared: { ...attemptShared, maxAttempts: 1 }, op, estimatedInput, maxTokens: outputCap ?? 1000, cfg })
            : await runFree(target, { ...attemptShared, maxAttempts: last ? Math.max(1, Math.min(maxAttempts ?? 2, callLimit - (op.routing.attempts - callStart))) : 1 });
          // A reply with neither text nor tool calls is a failed call: the real cause (cut at the output cap, or unusable) is kept and the next target may answer.
          if (!result.streamed && !String(result.message?.content ?? '').trim() && !result.message?.tool_calls?.length) {
            const cut = result.payload?.choices?.[0]?.finish_reason === 'length';
            throw Object.assign(new AiClientError(cut ? 'La respuesta se cortó en el límite de salida antes de producir texto.' : 'El modelo respondió vacío.', { status: 502, failure: 'invalid' }),
              { usage: result.usage, route: result.route, finishReason: result.payload?.choices?.[0]?.finish_reason ?? null, stop: stopDiagnostic(cut ? 'output_limit' : 'invalid_response', { origin: 'provider', stage: 'chat', provider: target.provider, task }) });
          }
          ticket?.finish({ usage: result.usage, responseKind: result.message?.tool_calls?.length ? 'tool_calls' : 'answer' });
          op.stop = stopDiagnostic(result.payload?.choices?.[0]?.finish_reason === 'length' ? 'output_limit' : 'completed', { task, provider: target.provider, stage: 'chat', origin: 'provider' });
          if (target.provider === "ollama" && validateResponse && !validateResponse(result.message)) {
            throw Object.assign(new AiClientError("Ollama devolvio una respuesta invalida.", { status: 502, failure: "invalid", stopReason: 'provider_unavailable' }), result.streamed ? { partial: result.message?.content ?? "" } : {});
          }
          noteResult(target.paid ? `gateway:${target.gateway}` : target.provider, true, cfg);
          if (fallbackFrom) logAi('ai.call.recovered', { operationId: op.id, task, provider: target.provider, gateway: target.gateway, model: target.model, fallback: 'used', nextTarget: fallbackFrom, attempt: op.routing.attempts }, 'info');
          op.selection.selected = targetDiagnostic(target);
          op.selection.outcome = op.stop.stopReason;
          op.selection.mode = fallbackFrom ? 'recovery' : i ? 'capability' : op.selection.mode;
          return { ...result, stop: op.stop, admission: decision, compaction: compacted.report,
            ...(fallbackFrom ? { fallbackFrom } : {}), route: { ...(result.route ?? {}), ...(fallbackFrom ? { fallbackFrom } : {}) } };
        } catch (err) {
          ticket?.finish({ error: err, cancelled: signal?.aborted });
          op.stop = stopDiagnostic(signal?.aborted ? abortReason(signal) : reasonOf(err), { ...err?.stop, provider: target.provider, task,
            estimatedInputTokens: measurement.estimatedInputTokens, reservedOutputTokens: measurement.reservedOutputTokens,
            operationInputUsed: op.tokenBudget?.spent,
            operationInputRemaining: op.tokenBudget?.report().operationInputRemaining,
            partialResultsAvailable: err?.partial !== undefined || err?.stop?.partialResultsAvailable });
          err.stop = op.stop;
          diagnostic({ ...targetDiagnostic(target), decision: 'rejected', stopReason: op.stop.stopReason });
          op.selection.outcome = op.stop.stopReason;
          // A cancelled turn is not a provider failure: no circuit, no fallback.
          if (signal?.aborted) throw withRoute(err, fallbackFrom);
          // Text already reached the reader: another target would repeat it. Block E1.
          if (err?.partial !== undefined) throw withRoute(err, fallbackFrom);
          lastErr = err;
          const stopReason = reasonOf(err);
          if (['rate','provider_unavailable','timeout'].includes(stopReason)) noteResult(target.paid ? `gateway:${target.gateway}` : target.provider, false, cfg);
          if (stopReason === 'monthly_budget') op.routing.paidBlocked = true;
          const next = targets[i + 1];
          const recovery = recoveryDecision({ reason: stopReason, partial: err?.partial !== undefined, cancelled: signal?.aborted === true,
            fallback: !routePlan.pin && cfg?.settings?.advanced?.fallback !== false, contextRecoveries: op.routing.contextRecoveries,
            nextPaid: next?.paid === true, nextAvailable: Boolean(next), unknownHistory: op.unknownHistory === true,
            exposureChanges: Boolean(next && next.provider !== target.provider && next.privacy !== 'local') });
          // Preflight capability selection consumes no context recovery; a confirmed provider context error does.
          const preflight = err instanceof AiStopError && ['context_window','unsupported_capability','output_limit','privacy_restricted'].includes(stopReason) && decision.admitted === false
            && op.routing.contextRecoveries === 0;
          if (!next || !(recovery.allowed || preflight && !routePlan.pin && !op.unknownHistory)
            || op.routing.attempts >= operationLimit || op.routing.attempts - callStart >= callLimit) {
            diagnostic({ decision: 'recovery_denied', stopReason, reason: recovery.reason });
            logFailure(err, stopReason, { fallback: 'none', fallbackReason: !next ? 'no_next_target' : recovery.allowed || preflight ? 'attempt_limit' : recovery.reason });
            if (err instanceof BudgetError) break;
            throw withRoute(err, fallbackFrom);
          }
          if (stopReason === 'context_window' && !preflight) op.routing.contextRecoveries++;
          logFailure(err, stopReason, { fallback: 'next', nextTarget: next.paid ? `gateway:${next.gateway}` : next.provider });
          if (op.routing.attempts > attemptsBeforeTarget || err instanceof BudgetError) fallbackFrom = target.paid ? `gateway:${target.gateway}` : target.provider;
        }
      }
      if (lastErr instanceof BudgetError) throw new AiClientError(lastErr.message, { status: 402, failure: "budget", stopReason: reasonOf(lastErr) });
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
    if (op.reservedMicro - op.spentMicro < callMax) {
      const err = new BudgetError("Esta operación ya usó el presupuesto que reservó.", "exhausted");
      err.stop = stopDiagnostic('operation_budget', { origin: 'execution', task }); throw err;
    }
    const apiKey = await r.credentials.keyFor(target.gateway, r.credCompany(cfg));
    if (!apiKey) throw new AiClientError(UNAVAILABLE_TEXT, { status: 503, failure: "auth" });
    try {
      const result = await chatComplete({ ...target, ...shared, apiKey, dialect: "gateway", provider: "gateway" });
      const usage = normalizeUsage(result.usage);
      const estimated = callCostMicro(target.entry, target.gateway, { inputTokens: usage?.input ?? estimatedInput, outputTokens: usage?.output ?? maxTokens }, r.snapshot());
      const reported = reportedCostMicro(target.gateway, result.payload);
      const uncertain = callMax * BigInt(result.charged ?? 0);
      await r.budget.charge(op.spendId, { estimatedMicro: estimated, reportedMicro: reported, uncertainMicro: uncertain, inputTokens: usage?.input ?? null, outputTokens: usage?.output ?? null, generationId: result.payload?.id ?? null });
      op.spentMicro += (reported != null && reported > estimated ? reported : estimated) + uncertain;
      return {
        ...result, provider: "gateway",
        route: { gateway: target.gateway, effectiveProvider: effectiveProviderOf(target.gateway, result.payload), generationId: result.payload?.id ?? null, costEstimatedMicro: estimated, costReportedMicro: reported, spendId: op.spendId, charged: result.charged || undefined },
      };
    } catch (err) {
      const uncertain = callMax * BigInt(err?.charged ?? 0);
      // A refused first dispatch is not a provider call. Prior uncertain attempts still must be charged.
      if (!(err instanceof AiStopError && (err.attempts ?? 0) === 0 && !uncertain)) {
        await r.budget.charge(op.spendId, { estimatedMicro: 0n, reportedMicro: null, uncertainMicro: uncertain, failure: err?.failure ?? "error" }).catch(() => {});
      }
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
