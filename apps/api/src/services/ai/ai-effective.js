// Effective AI configuration of one company (MirAI 2.0 D-MT). Pure: instance settings + the company's row -> what
// the router may use. Rules:
//   disabled  no generative AI at all (the instance switch off also disables every company).
//   inherit   the instance settings as they are (shared credentials, instance budget, optional company quota).
//   custom    the company's own settings and credentials, clamped by the instance: privacy only gets stricter, models
//             are intersected, ZDR/vision cannot be relaxed, only the gateways the instance allows, Ollama only if
//             the instance allows it. The instance's env keys and stored keys are never used in this mode.
// A company without a row follows instance.companies.defaultMode (inherit = the behaviour before D-MT).
import { aiSettingsSchema, DATA_CLASSES } from "./ai-settings.js";

const RANK = { external: 0, zdr: 1, local: 2 };
const stricter = (a, b) => ((RANK[a ?? "external"] ?? 0) >= (RANK[b ?? "external"] ?? 0) ? (a ?? "external") : b);

export function parseCompanySettings(raw) {
  let value = raw;
  if (typeof raw === "string") { try { value = JSON.parse(raw); } catch { value = null; } }
  const parsed = aiSettingsSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : null;
}

export function clampCustom(instance, own) {
  const classes = {};
  for (const c of DATA_CLASSES) {
    const level = stricter(instance.privacy.classes[c], own.privacy.classes[c]);
    if (level !== "external") classes[c] = level;
  }
  const allowedInst = instance.advanced.allowedModels, allowedOwn = own.advanced.allowedModels;
  const allowedModels = allowedInst && allowedOwn ? allowedOwn.filter((m) => allowedInst.includes(m)) : (allowedInst ?? allowedOwn);
  const caps = [instance.advanced.maxOutputTokens, own.advanced.maxOutputTokens].filter((n) => n != null);
  const variant = own.gateway.variant && instance.companies.allowedGateways.includes(own.gateway.variant) ? own.gateway.variant : null;
  return {
    ...own,
    enabled: instance.enabled && own.enabled,
    ollama: { enabled: own.ollama.enabled && instance.ollama.enabled && instance.companies.allowOllama },
    gateway: { ...own.gateway, enabled: own.gateway.enabled && Boolean(variant), variant, zdr: instance.gateway.zdr || own.gateway.zdr, vision: instance.gateway.vision && own.gateway.vision },
    privacy: { classes },
    capabilities: { enabled: instance.capabilities.enabled, disabled: [...new Set([...instance.capabilities.disabled, ...own.capabilities.disabled])] },
    advanced: { ...own.advanced, allowedModels, maxOutputTokens: caps.length ? Math.min(...caps) : null,
      contextProfile: instance.advanced.contextProfile ?? own.advanced.contextProfile,
      routing: { ...own.advanced.routing,
        adaptive: instance.advanced.routing.adaptive && own.advanced.routing.adaptive,
        contextMode: instance.advanced.routing.contextMode === 'adaptive' ? own.advanced.routing.contextMode : 'strict',
        adaptiveInputTokens: Math.min(instance.advanced.routing.adaptiveInputTokens, own.advanced.routing.adaptiveInputTokens),
        maxAttemptsPerCall: Math.min(instance.advanced.routing.maxAttemptsPerCall, own.advanced.routing.maxAttemptsPerCall),
        maxAttemptsPerOperation: Math.min(instance.advanced.routing.maxAttemptsPerOperation, own.advanced.routing.maxAttemptsPerOperation),
      } },
    companies: instance.companies,
  };
}

// row: { mode, settings, quota_usd } | undefined
export function resolveCompanyConfig(instance, row) {
  const mode = row?.mode ?? instance.companies.defaultMode;
  if (!instance.enabled) return { mode, source: "disabled", reason: "disabled", settings: { ...instance, enabled: false }, quotaUsd: null };
  if (mode === "disabled") return { mode, source: "disabled", reason: "company-disabled", settings: { ...instance, enabled: false }, quotaUsd: null };
  if (mode === "custom") {
    const own = parseCompanySettings(row?.settings);
    if (!own || !instance.companies.allowCustom) return { mode, source: "disabled", reason: "company-disabled", settings: { ...instance, enabled: false }, quotaUsd: null };
    return { mode, source: "custom", reason: null, settings: clampCustom(instance, own), quotaUsd: null };
  }
  return { mode: "inherit", source: "inherit", reason: null, settings: instance, quotaUsd: row?.quota_usd ?? null };
}
