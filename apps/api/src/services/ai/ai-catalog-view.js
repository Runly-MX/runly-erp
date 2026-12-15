// The curated model catalog as the admin screens show it (no secrets). Shared by the instance and company routes.
import { CATALOG_VERSION, MODEL_CATALOG, OTHER_CHARGES, availabilityOf } from "./gateway/model-catalog.js";

const GATEWAYS = ["openrouter", "vercel"];

export const catalogView = (snapshot) => ({
  version: CATALOG_VERSION, otherCharges: OTHER_CHARGES,
  models: MODEL_CATALOG.map((e) => ({
    key: e.key, family: e.family, tier: e.tier, noZdr: e.noZdr, contextMax: e.contextMax, outputMax: e.outputMax,
    vision: e.vision, tools: e.tools, structured: e.structured, reasoning: e.reasoning, priceAt: e.priceAt,
    gateways: Object.fromEntries(GATEWAYS.map((g) => [g, { id: e.ids[g], inputUsdPerM: e.price[g].inputUsdPerM, outputUsdPerM: e.price[g].outputUsdPerM, availability: availabilityOf(e, g, snapshot?.variant === g ? snapshot : null) }])),
  })),
});
