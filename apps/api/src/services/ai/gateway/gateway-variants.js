// The two variants of the logical Gateway provider (MirAI 2.0 Block D). Endpoints are fixed official origins: no URL
// comes from the UI or the database. AI_GATEWAY_LOCAL_OVERRIDE_URL (operator env only) may point both variants to a
// loopback simulator for tests; anything that is not http://127.0.0.1 or http://localhost is ignored.
// Shared transport: ai-client.js (Chat Completions). Here only what differs per variant.
import { decimalToMicro, perTokenToPico } from "./money.js";

const OFFICIAL = {
  openrouter: { origin: "https://openrouter.ai", chat: "/api/v1/chat/completions", key: "/api/v1/key", generation: "/api/v1/generation", models: "/api/v1/models", label: "OpenRouter" },
  vercel: { origin: "https://ai-gateway.vercel.sh", chat: "/v1/chat/completions", key: "/v1/credits", generation: "/v1/generation", models: "/v1/models", label: "Vercel AI Gateway" },
};
const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?$/;

export const gatewayLabel = (variant) => OFFICIAL[variant]?.label ?? variant;

export function gatewayEndpoint(variant, env = {}) {
  const v = OFFICIAL[variant];
  if (!v) throw new Error(`Gateway desconocido: ${variant}`);
  const override = String(env.AI_GATEWAY_LOCAL_OVERRIDE_URL ?? "").replace(/\/$/, "");
  // Simulators keep one origin for both variants: the path prefix tells them apart.
  const origin = LOOPBACK.test(override) ? `${override}/${variant}` : v.origin;
  return { ...v, origin, baseUrl: origin, apiPath: v.chat };
}

// Extra request fields. zdr: require Zero Data Retention upstream. No require_parameters: OpenRouter would then drop
// providers that ignore one optional parameter (temperature), and every curated model supports tools anyway.
// maxPrice (pico-USD per token = micro-USD per million): OpenRouter never routes to an upstream dearer than the price
// the budget reserved with (ZDR endpoints of one model can cost several times the listed price).
export function gatewayRequestExtras(variant, { zdr = false, maxPrice = null } = {}) {
  if (variant === "openrouter") {
    const provider = {
      ...(zdr ? { zdr: true, data_collection: "deny" } : {}),
      ...(maxPrice ? { max_price: { prompt: Number(maxPrice.input) / 1e6, completion: Number(maxPrice.output) / 1e6 } } : {}),
    };
    return { extraBody: Object.keys(provider).length ? { provider } : {}, extraHeaders: { "X-Title": "Runly" } };
  }
  return { extraBody: zdr ? { providerOptions: { gateway: { zeroDataRetention: true } } } : {}, extraHeaders: {} };
}

// Cost the gateway reported in the completion itself (micro-USD), or null when it did not.
export function reportedCostMicro(variant, payload) {
  const raw = variant === "openrouter" ? payload?.usage?.cost : (payload?.usage?.cost ?? payload?.providerMetadata?.gateway?.cost);
  return raw == null ? null : decimalToMicro(raw);
}

export function effectiveProviderOf(variant, payload) {
  const p = variant === "openrouter" ? payload?.provider : payload?.providerMetadata?.gateway?.routing?.finalProvider;
  return typeof p === "string" ? p.slice(0, 60) : null;
}

async function getJson(url, key, fetchImpl, timeoutMs = 10_000) {
  const res = await fetchImpl(url, { method: "GET", redirect: "error", headers: key ? { Authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(timeoutMs) });
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

// Connection test with the inference key, no inference and no cost. -> { ok, reason?, limitUsd, remainingUsd, usedUsd, balanceUsd, reset }
export async function gatewayKeyStatus(variant, key, { env = {}, fetchImpl = globalThis.fetch } = {}) {
  const ep = gatewayEndpoint(variant, env);
  try {
    const { status, body } = await getJson(`${ep.origin}${ep.key}`, key, fetchImpl);
    if (status === 401 || status === 403) return { ok: false, reason: "auth" };
    if (status >= 400 || !body) return { ok: false, reason: status === 429 ? "rate" : "unavailable" };
    if (variant === "openrouter") {
      const d = body.data ?? {};
      return { ok: true, limitUsd: d.limit ?? null, remainingUsd: d.limit_remaining ?? null, usedUsd: d.usage_monthly ?? null, reset: d.limit_reset ?? null, freeTier: d.is_free_tier ?? null };
    }
    return { ok: true, balanceUsd: body.balance ?? null, usedUsd: body.total_used ?? null };
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

// Connection test for any credential variant. Only reads the key / model list endpoint: no inference, no cost.
export async function providerKeyStatus(variant, key, { env = {}, fetchImpl = globalThis.fetch } = {}) {
  if (variant !== "groq") return gatewayKeyStatus(variant, key, { env, fetchImpl });
  try {
    const base = (env.GROQ_BASE_URL || "https://api.groq.com").replace(/\/$/, "");
    const { status } = await getJson(`${base}/openai/v1/models`, key, fetchImpl);
    if (status === 401 || status === 403) return { ok: false, reason: "auth" };
    return status < 400 ? { ok: true } : { ok: false, reason: status === 429 ? "rate" : "unavailable" };
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

// Cost of a past generation (micro-USD) for reconciliation; null while the gateway has not ingested it.
export async function lookupGenerationCost(variant, key, id, { env = {}, fetchImpl = globalThis.fetch } = {}) {
  const ep = gatewayEndpoint(variant, env);
  const { status, body } = await getJson(`${ep.origin}${ep.generation}?id=${encodeURIComponent(id)}`, key, fetchImpl);
  if (status !== 200 || !body) return null;
  const d = body.data ?? body;
  return d.total_cost == null ? null : decimalToMicro(d.total_cost);
}

// Public catalog -> { [modelId]: { input, output, contextMax } } (pico-USD per token). Never sends the key.
export async function fetchGatewayCatalog(variant, { env = {}, fetchImpl = globalThis.fetch } = {}) {
  const ep = gatewayEndpoint(variant, env);
  const { status, body } = await getJson(`${ep.origin}${ep.models}`, null, fetchImpl, 30_000);
  if (status !== 200 || !Array.isArray(body?.data)) throw new Error(`Catálogo de ${ep.label} no disponible (${status}).`);
  const models = {};
  for (const m of body.data) {
    const p = m.pricing ?? {};
    const input = perTokenToPico(variant === "openrouter" ? p.prompt : p.input);
    const output = perTokenToPico(variant === "openrouter" ? p.completion : p.output);
    if (typeof m.id === "string" && input != null && output != null) models[m.id] = { input: String(input), output: String(output), contextMax: m.context_length ?? m.context_window ?? null };
  }
  return models;
}
