// Pure routing contracts. Only trusted callers supply requirements; no prompt-word classifier or network discovery.
import { MODEL_CATALOG } from './gateway/model-catalog.js';
import { CONTEXT_PROFILES, resolveContextProfile } from './context-builder.js';
import { evaluateAdmission } from './context-admission.js';

// fallbackProfile (from the route: a paid gateway) applies only when nobody pinned a profile.
export function contextPolicy(settings, env = {}, { fallbackProfile = null } = {}) {
  const explicit = settings?.advanced?.contextProfile ?? (CONTEXT_PROFILES[env.MIRAI_CONTEXT_PROFILE] ? env.MIRAI_CONTEXT_PROFILE : null);
  const profile = explicit ?? fallbackProfile ?? resolveContextProfile(env);
  const limits = CONTEXT_PROFILES[profile];
  const routing = settings?.advanced?.routing;
  const adaptable = !explicit && routing?.adaptive === true && routing.contextMode === 'adaptive';
  return { profile, source: explicit ? 'explicit_profile' : fallbackProfile ? 'gateway_default' : adaptable ? 'authorized_preference' : 'default_strict', adaptable,
    preferredInput: limits.input, requestInputLimit: adaptable ? routing.adaptiveInputTokens : limits.input,
    // Every round may use the adapted request size, so the operation grows with it.
    operationInputLimit: adaptable ? Math.max(limits.operation, routing.adaptiveInputTokens * 3) : limits.operation, output: limits.output };
}

export function candidateCapabilities(target, settings) {
  if (target.entry) return target.entry;
  const configured = settings?.advanced?.modelCapabilities?.find(c => c.provider === target.provider && c.model === target.model);
  if (configured) return configured;
  // Exact catalog ID only; no family/name heuristics for custom models.
  return target.provider === 'groq' ? MODEL_CATALOG.find(m => Object.values(m.ids).includes(target.model)) ?? null : null;
}

export function requestRequirements({ tools, jsonMode, onDelta, measurement, requirements = {} }) {
  const needs = { tools: Boolean(tools?.length), structured: Boolean(jsonMode), vision: measurement.sections.images > 0,
    streaming: Boolean(onDelta), multimodal: requirements.multimodal === true, reasoning: requirements.advancedReasoning === true };
  return { needs, advanced: requirements.advancedReasoning === true || requirements.crossModulePlanning === true
    || Number.isSafeInteger(requirements.structuralComplexity) && requirements.structuralComplexity >= 3,
    minOutputTokens: Number.isSafeInteger(requirements.minOutputTokens) ? Math.max(0, requirements.minOutputTokens) : 0 };
}

export function evaluateCandidate({ target, settings, measurement, needs = {}, operationInputUsed = 0,
  policy, policyAllowed = true, cancelled = false, task, recovery = false, minOutputTokens = 0 }) {
  const candidate = candidateCapabilities(target, settings);
  const decision = evaluateAdmission({ ...measurement, requestInputLimit: policy.requestInputLimit,
    operationInputLimit: policy.operationInputLimit, operationInputUsed, candidate, needs, policyAllowed, cancelled, task });
  if (!decision.admitted) return decision;
  if (candidate?.contextMax == null && policy.adaptable && measurement.estimatedInputTokens > policy.preferredInput) {
    return { ...decision, admitted: false, stopReason: 'context_window', capabilityState: 'unknown' };
  }
  const unknown = Object.entries(needs).filter(([k,v]) => v && candidate?.[k] == null).map(([k]) => k);
  // Local legacy models may be probed once in their configured position. Unknown external custom capabilities
  // cannot authorize a transfer. Legacy image-only tasks keep their initial transport, never an unknown recovery.
  const legacyImage = !recovery && ['pfm_vision','mirai_vision'].includes(task) && !needs.tools;
  if (unknown.length && (recovery || target.provider !== 'ollama' && !legacyImage)) {
    return { ...decision, admitted: false, stopReason: 'unsupported_capability', capabilityState: 'unknown' };
  }
  if (measurement.reservedOutputTokens < minOutputTokens) return { ...decision, admitted: false, stopReason: 'output_limit' };
  return { ...decision, capabilityState: unknown.length || !candidate?.contextMax ? 'unknown' : 'compatible' };
}

// A stop reason is evidence, not permission. The next candidate must still pass admission and live guards.
export function recoveryDecision({ reason, partial = false, cancelled = false, fallback = true, contextRecoveries = 0,
  nextPaid = false, unknownHistory = false, exposureChanges = false, nextAvailable = true }) {
  if (cancelled || partial || !fallback) return { allowed: false, reason: cancelled ? 'cancelled' : partial ? 'partial_stream' : 'pinned' };
  if (!nextAvailable) return { allowed: false, reason: 'no_eligible_fallback' };
  if (unknownHistory && exposureChanges) return { allowed: false, reason: 'unknown_provenance' };
  if (reason === 'context_window') return { allowed: contextRecoveries < 1, reason: contextRecoveries < 1 ? 'context_window' : 'context_recovery_limit' };
  if (['unsupported_capability', 'rate', 'provider_unavailable', 'timeout', 'provider_credits', 'provider_budget', 'invalid_response', 'output_limit'].includes(reason)) return { allowed: true, reason };
  if (reason === 'monthly_budget') return { allowed: !nextPaid, reason: nextPaid ? 'monthly_budget' : 'free_alternative' };
  return { allowed: false, reason };
}

// Content-free, bounded diagnostic projection. Never serialize target objects (keys/endpoints/extra headers).
export function targetDiagnostic(target) { return { provider: target.provider, ...(target.gateway ? { gateway: target.gateway } : {}),
  paid: target.paid === true, capacityKnown: candidateCapabilities(target)?.contextMax != null }; }
