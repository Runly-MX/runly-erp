// Deterministic route plan (MirAI 2.0 Block D): for one task, the ordered targets the router may try (at most 3,
// fallback only along this list). No model is used to choose. Pure: everything comes in through `input`.
import { resolveProviders } from "./ai-providers.js";
import { TASK_PROFILES } from "./ai-task-profiles.js";
import { availabilityOf, findModel, pickModel, priceFor, zdrOk } from "./gateway/model-catalog.js";
import { gatewayEndpoint, gatewayRequestExtras } from "./gateway/gateway-variants.js";
import { DEFAULT_SETTINGS, privacyFor } from "./ai-settings.js";

const TIER_OF_PROFILE = { economy: "economy", balanced: "standard", advanced: "advanced", custom: "standard" };
export const MAX_TARGETS = 3;

function envOverride(profile, env) {
  const vars = Array.isArray(profile.envOverrideVar) ? profile.envOverrideVar : [profile.envOverrideVar];
  for (const v of vars) if (v && env[v]) return env[v];
  return null;
}

function groqTarget(profile, env, providers, model) {
  const baseUrl = profile.envBaseUrlOverrideVar && env[profile.envBaseUrlOverrideVar]
    ? String(env[profile.envBaseUrlOverrideVar]).replace(/\/$/, "") : providers.groq.baseUrl;
  return { provider: "groq", model, baseUrl, apiPath: providers.groq.apiPath, apiKey: providers.groq.apiKey, privacy: "external", paid: false };
}

// A target satisfies a data-class policy when it is at least as private as required.
export function privacyAllows(policy, targetPrivacy) {
  if (policy === "local") return targetPrivacy === "local";
  if (policy === "zdr") return targetPrivacy === "local" || targetPrivacy === "external-zdr";
  return true;
}

// input: { task, env, settings, legacy, groqKey, gatewayKey(variant) -> bool, circuitOpen(provider) -> bool, snapshot,
//          explicitModel, contextTokens }
// legacy: no runtime configured (tests, scripts): Groq is always a candidate, exactly as before Block D.
export function planRoute({ task, env = {}, settings = DEFAULT_SETTINGS, legacy = false, gatewayKey = () => false, circuitOpen = () => false, snapshot = null, explicitModel = null, contextTokens = 0, groqKey, requirements = null, reservedOutputTokens = 0 }) {
  const profile = TASK_PROFILES[task];
  if (!profile) throw new Error(`Tarea de IA desconocida: ${task}`);
  if (!settings.enabled) return { targets: [], reason: "disabled" };
  const providers = resolveProviders(env);
  // groqKey: the Groq key of the scope in use (a company's own, or the instance's stored one). undefined = the env key.
  if (groqKey !== undefined) providers.groq.apiKey = groqKey;
  const policy = privacyFor(settings, profile.dataClass);
  const groqOn = settings.groq.enabled && (legacy || Boolean(providers.groq.apiKey));

  // An explicit operator model (env override or caller) forces Groq, as before Block D.
  const override = explicitModel || envOverride(profile, env);
  if (override) {
    const t = groqTarget(profile, env, providers, override);
    return groqOn && !circuitOpen('groq') && privacyAllows(policy, t.privacy)
      ? { targets: [t], reason: null, pin: true, override: explicitModel ? 'caller_pin' : 'legacy_env_pin', selection: 'pin' }
      : { targets: [], reason: groqOn && !privacyAllows(policy, t.privacy) ? 'privacy' : 'unavailable', pin: true, override: explicitModel ? 'caller_pin' : 'legacy_env_pin' };
  }

  const local = settings.ollama.enabled && providers.ollama.enabled && profile.localCapable && !circuitOpen("ollama")
    ? { provider: "ollama", model: profile.weight === "light" ? providers.ollama.modelLight : providers.ollama.modelHeavy, baseUrl: providers.ollama.baseUrl, apiPath: providers.ollama.apiPath, apiKey: null, privacy: "local", paid: false }
    : null;
  // groqModelVar picks the Groq model without forcing Groq (unlike envOverrideVar).
  const groq = groqOn && !circuitOpen('groq') ? groqTarget(profile, env, providers, (profile.groqModelVar && env[profile.groqModelVar]) || profile.groqDefaultModel) : null;

  let gateway = null;
  const variant = settings.gateway.variant;
  const custom = settings.profile === "custom" ? settings.advanced.tasks?.[task] : null;
  if (settings.gateway.enabled && variant && profile.gateway && (!profile.gatewaySwitch || settings.gateway[profile.gatewaySwitch] === true) && gatewayKey(variant) && !circuitOpen(`gateway:${variant}`)) {
    const allowed = settings.advanced.allowedModels ?? null;
    const named = custom?.model ? findModel(custom.model) : null;
    const entry = named && (!allowed || allowed.includes(named.key)) && named.ids[variant] && zdrOk(named, variant, settings.gateway.zdr)
      && !['unsupported','unavailable'].includes(availabilityOf(named, variant, snapshot))
      ? named
      : custom?.pinned && custom.model ? null : pickModel({ gateway: variant, tier: settings.advanced.routing?.adaptive && requirements?.advanced ? 'advanced' : TIER_OF_PROFILE[settings.profile],
        needs: { ...(requirements?.needs ?? profile.needs ?? {}), ...(requirements?.advanced && settings.advanced.routing?.adaptive ? { reasoning: true } : {}) },
        contextTokens: contextTokens + reservedOutputTokens, outputTokens: reservedOutputTokens, allowed, snapshot, zdr: settings.gateway.zdr });
    if (entry) {
      const ep = gatewayEndpoint(variant, env);
      gateway = {
        provider: "gateway", gateway: variant, model: entry.ids[variant], entry, baseUrl: ep.baseUrl, apiPath: ep.apiPath,
        apiKey: null, privacy: settings.gateway.zdr ? "external-zdr" : "external", paid: true,
        ...gatewayRequestExtras(variant, { zdr: settings.gateway.zdr, maxPrice: priceFor(entry, variant, snapshot) }),
      };
    }
  }

  // Legacy order of the base providers: local first when enabled, then Groq.
  const base = [local, groq].filter(Boolean);
  let ordered;
  if (custom && custom.provider !== "auto") {
    const first = { ollama: local, groq, gateway }[custom.provider];
    ordered = custom.pinned ? [first].filter(Boolean) : [first, ...base, gateway].filter(Boolean);
  } else if (requirements?.advanced && settings.advanced.routing?.adaptive) ordered = [gateway, ...base];
  else if (settings.profile === "advanced" && profile.weight === "heavy") ordered = [gateway, ...base];
  else if (settings.profile === "balanced" && profile.weight === "heavy" && profile.gatewayPreferred) ordered = [gateway, ...base];
  else ordered = [...base, gateway];

  const seen = new Set();
  let targets = ordered.filter((t) => t && !seen.has(t.provider) && seen.add(t.provider) && privacyAllows(policy, t.privacy));
  const blockedByPrivacy = ordered.filter(Boolean).length > 0 && targets.length === 0;
  if (!settings.advanced.fallback) targets = targets.slice(0, 1);
  return { targets: targets.slice(0, MAX_TARGETS), reason: targets.length ? null : blockedByPrivacy ? "privacy" : "unavailable",
    pin: !settings.advanced.fallback || custom?.pinned === true, override: custom?.pinned ? 'task_pin' : 'none', selection: requirements?.advanced && settings.advanced.routing?.adaptive ? 'anticipated' : custom ? 'task_preference' : 'profile',
    diagnostics: { local: local ? 'considered' : circuitOpen('ollama') ? 'circuit_open' : 'unavailable',
      groq: groq ? 'considered' : circuitOpen('groq') ? 'circuit_open' : 'unavailable',
      gateway: gateway ? 'considered' : circuitOpen(`gateway:${variant}`) ? 'circuit_open' : 'unavailable_or_incompatible' } };
}
