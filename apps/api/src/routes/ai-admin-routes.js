// Instance AI administration (MirAI 2.0 Block D): providers, Gateway variant and key, profile, budget, privacy,
// advanced routing, catalog refresh and usage. Instance-wide, so every route needs the instance permission AND the
// instance admin (platform owner, or the admin of a single-company instance). Keys are write-only: responses carry
// their source and fingerprint, never the key; errors never echo it.
import { Hono } from "hono";
import { aiSettingsSchema } from "../services/ai/ai-settings.js";
import { CATALOG_VERSION, MODEL_CATALOG, OTHER_CHARGES, availabilityOf } from "../services/ai/gateway/model-catalog.js";
import { fetchGatewayCatalog, gatewayKeyStatus, gatewayLabel } from "../services/ai/gateway/gateway-variants.js";
import { microToUsd } from "../services/ai/gateway/money.js";
import { createAiUsageReport } from "../services/ai/ai-usage-report.js";

const VARIANTS = ["openrouter", "vercel"];
const usd = (v) => (v == null ? null : microToUsd(v));

export function createAiAdminRouter({ prisma, authMiddleware, requirePermission, requireInstanceAdmin, runtime }) {
  const app = new Hono();
  const read = [authMiddleware, requirePermission("core.instance.read"), requireInstanceAdmin];
  const write = [authMiddleware, requirePermission("core.instance.update"), requireInstanceAdmin];
  const report = createAiUsageReport({ prisma, runtime });

  async function audit(c, action, metadata) {
    await prisma.auditLog.create({ data: { actorId: c.get("userId") ?? null, moduleKey: "runly.chat", entityType: "ai_settings", action, metadata } }).catch(() => {});
  }

  async function view() {
    const s = runtime.settings();
    const { stored, damaged, ...settings } = s;
    const snapshot = runtime.snapshot();
    const variant = settings.gateway.variant;
    const b = await runtime.budget.state().catch(() => null);
    return {
      settings, stored: Boolean(stored), damaged: Boolean(damaged),
      status: runtime.status(),
      credentials: await runtime.credentials.describe(),
      catalog: {
        version: CATALOG_VERSION, otherCharges: OTHER_CHARGES,
        models: MODEL_CATALOG.map((e) => ({
          key: e.key, family: e.family, tier: e.tier, contextMax: e.contextMax, outputMax: e.outputMax,
          vision: e.vision, tools: e.tools, structured: e.structured, reasoning: e.reasoning, priceAt: e.priceAt,
          gateways: Object.fromEntries(VARIANTS.map((g) => [g, { id: e.ids[g], inputUsdPerM: e.price[g].inputUsdPerM, outputUsdPerM: e.price[g].outputUsdPerM, availability: availabilityOf(e, g, snapshot?.variant === g ? snapshot : null) }])),
        })),
      },
      budget: b ? { period: b.period, limitUsd: usd(b.limitMicro), committedUsd: usd(b.committed), reservedUsd: usd(b.reserved), uncertainUsd: usd(b.uncertain), pendingUsd: usd(b.pending), reconciledUsd: usd(b.reconciled), availableUsd: usd(b.availableMicro) } : null,
      variantLabel: variant ? gatewayLabel(variant) : null,
    };
  }

  app.get("/ai/admin/settings", ...read, async (c) => c.json({ data: await view() }));

  app.put("/ai/admin/settings", ...write, async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = aiSettingsSchema.safeParse(body?.settings ?? body);
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "Configuración no válida." }, 400);
    const next = parsed.data;
    if (next.gateway.enabled && !(await runtime.credentials.keyFor(next.gateway.variant))) {
      return c.json({ error: `Configura la clave de ${gatewayLabel(next.gateway.variant)} antes de activar el Gateway.` }, 400);
    }
    const before = runtime.settings();
    await runtime.saveSettings(next);
    await audit(c, "ai.settings.update", { enabled: next.enabled, profile: next.profile, gateway: next.gateway, budgetUsd: next.budget.monthlyUsd, previousBudgetUsd: before.budget.monthlyUsd, privacy: next.privacy.classes });
    return c.json({ data: await view() });
  });

  app.put("/ai/admin/credentials/:variant", ...write, async (c) => {
    const variant = c.req.param("variant");
    if (!VARIANTS.includes(variant)) return c.json({ error: "Gateway desconocido." }, 404);
    const body = await c.req.json().catch(() => null);
    try {
      const { fingerprint } = await runtime.credentials.save(variant, body?.key, { actorProfileId: c.get("userId") ?? null });
      await runtime.reload();
      await audit(c, "ai.credential.save", { variant, fingerprint });
      return c.json({ data: await view() });
    } catch (err) {
      return c.json({ error: err?.status ? err.message : "No se pudo guardar la clave." }, err?.status ?? 500);
    }
  });

  app.delete("/ai/admin/credentials/:variant", ...write, async (c) => {
    const variant = c.req.param("variant");
    if (!VARIANTS.includes(variant)) return c.json({ error: "Gateway desconocido." }, 404);
    await runtime.credentials.remove(variant);
    await runtime.reload();
    await audit(c, "ai.credential.remove", { variant });
    return c.json({ data: await view() });
  });

  // Connection test: the key/balance endpoint of the gateway, with the inference key. No inference, no cost.
  app.post("/ai/admin/test/:variant", ...write, async (c) => {
    const variant = c.req.param("variant");
    if (!VARIANTS.includes(variant)) return c.json({ error: "Gateway desconocido." }, 404);
    const key = await runtime.credentials.keyFor(variant);
    if (!key) return c.json({ data: { ok: false, reason: "missing" } });
    return c.json({ data: await gatewayKeyStatus(variant, key, { env: runtime.env, fetchImpl: runtime.fetchImpl }) });
  });

  // Reads the public catalog of the selected gateway (no key). Only marks curated models; never adds one.
  app.post("/ai/admin/catalog/refresh", ...write, async (c) => {
    const variant = runtime.settings().gateway.variant;
    if (!variant) return c.json({ error: "Elige primero un Gateway." }, 400);
    try {
      const models = await fetchGatewayCatalog(variant, { env: runtime.env, fetchImpl: runtime.fetchImpl });
      const wanted = new Set(MODEL_CATALOG.map((e) => e.ids[variant]));
      const kept = Object.fromEntries(Object.entries(models).filter(([id]) => wanted.has(id)));
      await runtime.saveSnapshot({ variant, fetchedAt: new Date().toISOString(), models: kept, total: Object.keys(models).length });
      return c.json({ data: await view() });
    } catch {
      return c.json({ error: `No se pudo leer el catálogo de ${gatewayLabel(variant)}. Se conserva el anterior.` }, 502);
    }
  });

  app.get("/ai/admin/usage", ...read, async (c) => {
    const { from, to } = c.req.query();
    try {
      return c.json({ data: await report(from, to) });
    } catch (err) {
      return c.json({ error: err?.status ? err.message : "No se pudo calcular el consumo." }, err?.status ?? 500);
    }
  });

  return app;
}
