// Curated, versioned model catalog for the Gateway provider (MirAI 2.0 Block D).
// Every id, limit and price below was read from the public catalogs of both gateways on CATALOG_VERSION
// (GET https://openrouter.ai/api/v1/models and GET https://ai-gateway.vercel.sh/v1/models). Prices are USD per
// million tokens as published (input/output); cache-read prices are not used (estimates always charge full input).
// Capabilities are declared per entry, never inferred from the name. A capability is true only when both gateways
// list it for that model. The automatic router only uses entries of this list; a refreshed snapshot can mark an
// entry unavailable or raise its price, never add a model.
import { perMillionToPico, costMicro } from "./money.js";

export const CATALOG_VERSION = "2026-12-06";
export const GATEWAY_VARIANTS = ["openrouter", "vercel"];
export const TIERS = ["economy", "standard", "advanced"];

const m = (key, family, tier, ids, prices, caps) => ({
  key, family, tier, ids, contextMax: caps.context, outputMax: caps.output,
  text: true, vision: Boolean(caps.vision), tools: Boolean(caps.tools), structured: Boolean(caps.structured),
  reasoning: Boolean(caps.reasoning), streaming: true, priceAt: CATALOG_VERSION, status: "active",
  restrictions: caps.restrictions ?? [],
  noZdr: caps.noZdr ?? [], // gateways with no zero-data-retention endpoint for this model (OpenRouter /endpoints/zdr, read 2026-12-14)
  price: Object.fromEntries(Object.entries(prices).map(([g, [input, output]]) => [g, { inputUsdPerM: input, outputUsdPerM: output, input: perMillionToPico(input), output: perMillionToPico(output) }])),
});

export const MODEL_CATALOG = [
  m("gpt-5-nano", "gpt", "economy", { openrouter: "openai/gpt-5-nano", vercel: "openai/gpt-5-nano" },
    { openrouter: ["0.05", "0.40"], vercel: ["0.05", "0.40"] }, { context: 400000, output: 128000, vision: true, tools: true, structured: true, reasoning: true }),
  m("qwen4-35b-a3b", "qwen", "economy", { openrouter: "qwen/qwen4-35b-a3b", vercel: "alibaba/qwen4-35b-a3b" },
    { openrouter: ["0.06", "0.36"], vercel: ["0.06", "0.36"] }, { context: 1000000, output: 65536, vision: true, tools: true, reasoning: true }),
  m("deepseek-v4-flash", "deepseek", "economy", { openrouter: "deepseek/deepseek-v4-flash", vercel: "deepseek/deepseek-v4-flash" },
    { openrouter: ["0.09", "0.18"], vercel: ["0.13", "0.26"] }, { context: 1000000, output: 384000, tools: true, structured: true, reasoning: true }),
  m("gpt-oss-120b", "gpt-oss", "economy", { openrouter: "openai/gpt-oss-120b", vercel: "openai/gpt-oss-120b" },
    { openrouter: ["0.09", "0.36"], vercel: ["0.10", "0.50"] }, { context: 131072, output: 131072, tools: true, structured: true, reasoning: true }),
  m("gemini-2.5-flash-lite", "gemini", "economy", { openrouter: "google/gemini-2.5-flash-lite", vercel: "google/gemini-2.5-flash-lite" },
    { openrouter: ["0.10", "0.40"], vercel: ["0.10", "0.40"] }, { context: 1048576, output: 65535, vision: true, tools: true, structured: true, reasoning: true, noZdr: ["openrouter"] }),
  m("minimax-m3.1-flash", "minimax", "standard", { openrouter: "minimax/minimax-m3.1-flash", vercel: "minimax/minimax-m3.1-flash" },
    { openrouter: ["0.15", "0.60"], vercel: ["0.15", "0.60"] }, { context: 1000000, output: 524288, vision: true, tools: true, structured: true, reasoning: true }),
  m("gemini-3.1-flash-lite", "gemini", "standard", { openrouter: "google/gemini-3.1-flash-lite", vercel: "google/gemini-3.1-flash-lite" },
    { openrouter: ["0.25", "1.50"], vercel: ["0.25", "1.50"] }, { context: 1000000, output: 65000, vision: true, tools: true, structured: true, reasoning: true }),
  m("gpt-5-mini", "gpt", "standard", { openrouter: "openai/gpt-5-mini", vercel: "openai/gpt-5-mini" },
    { openrouter: ["0.25", "2.00"], vercel: ["0.25", "2.00"] }, { context: 400000, output: 128000, vision: true, tools: true, structured: true, reasoning: true }),
  m("gemini-3.6-flash", "gemini", "advanced", { openrouter: "google/gemini-3.6-flash", vercel: "google/gemini-3.6-flash" },
    { openrouter: ["0.75", "3.75"], vercel: ["0.75", "3.75"] }, { context: 1000000, output: 64000, vision: true, tools: true, structured: true, reasoning: true }),
];

// Charges outside token prices that the router does not add (documented for the admin).
export const OTHER_CHARGES = {
  openrouter: "Sin cargos adicionales por solicitud en el uso con créditos; los modelos de pago se cobran por token.",
  vercel: "Retención cero de datos por solicitud sin costo; la opción de retención cero para todo el equipo cuesta 0.10 USD por cada 1,000 solicitudes y requiere plan de pago o créditos comprados.",
};

// With zero data retention required, a model without a retention-free endpoint on that gateway cannot be called (the gateway answers 404).
export const zdrOk = (entry, gateway, zdr) => !zdr || !entry?.noZdr?.includes(gateway);

export const findModel = (key) => MODEL_CATALOG.find((e) => e.key === key) ?? null;

// The price the router charges itself with: the curated one, or the refreshed live one when higher.
// A snapshot only describes the gateway it was read from.
const snapshotFor = (snapshot, gateway) => (snapshot?.models && (!snapshot.variant || snapshot.variant === gateway) ? snapshot : null);

export function priceFor(entry, gateway, snapshot = null) {
  const base = entry?.price?.[gateway];
  if (!base || !entry.ids?.[gateway]) return null;
  const live = snapshotFor(snapshot, gateway)?.models[entry.ids[gateway]];
  if (!live) return { input: base.input, output: base.output };
  const max = (a, b) => (b != null && BigInt(b) > a ? BigInt(b) : a);
  return { input: max(base.input, live.input), output: max(base.output, live.output) };
}

export function availabilityOf(entry, gateway, snapshot = null) {
  if (!entry?.ids?.[gateway] || entry.status !== "active") return "unsupported";
  const snap = snapshotFor(snapshot, gateway);
  if (!snap) return "unverified";
  const live = snap.models[entry.ids[gateway]];
  if (!live) return "unavailable";
  const base = entry.price[gateway];
  return BigInt(live.input ?? 0) > base.input || BigInt(live.output ?? 0) > base.output ? "price-changed" : "available";
}

// Worst-case cost of one call: all input tokens plus the whole output cap (reasoning counts inside max_tokens).
export function maxCallCostMicro(entry, gateway, { inputTokens, maxOutputTokens }, snapshot = null) {
  const price = priceFor(entry, gateway, snapshot);
  if (!price) return null;
  return costMicro(inputTokens, price.input) + costMicro(maxOutputTokens, price.output);
}

export function callCostMicro(entry, gateway, { inputTokens, outputTokens }, snapshot = null) {
  const price = priceFor(entry, gateway, snapshot);
  if (!price || inputTokens == null || outputTokens == null) return null;
  return costMicro(inputTokens, price.input) + costMicro(outputTokens, price.output);
}

// Cheapest entry of the tier or below that has every needed capability on this gateway and fits the context.
export function pickModel({ gateway, tier = "economy", needs = {}, contextTokens = 0, outputTokens = 0, allowed = null, snapshot = null, zdr = false }) {
  const ceiling = TIERS.indexOf(tier);
  const ok = MODEL_CATALOG.filter((e) => TIERS.indexOf(e.tier) <= ceiling
    && (!allowed || allowed.includes(e.key))
    && Object.entries(needs).every(([k,v]) => !v || e[k] === true)
    && e.contextMax >= contextTokens && e.outputMax >= outputTokens && zdrOk(e, gateway, zdr)
    && !["unsupported", "unavailable"].includes(availabilityOf(e, gateway, snapshot)));
  // Highest tier first within the ceiling (quality), then cheapest output, then cheapest input.
  ok.sort((a, b) => TIERS.indexOf(b.tier) - TIERS.indexOf(a.tier)
    || Number(priceFor(a, gateway, snapshot).output - priceFor(b, gateway, snapshot).output)
    || Number(priceFor(a, gateway, snapshot).input - priceFor(b, gateway, snapshot).input));
  return ok[0] ?? null;
}
