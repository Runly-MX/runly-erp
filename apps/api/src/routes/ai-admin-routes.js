// Instance AI administration (MirAI 2.0 Block D): providers, Gateway variant and key, profile, budget, privacy,
// advanced routing, catalog refresh and usage. Instance-wide, so every route needs the instance permission AND the
// instance admin (platform owner, or the admin of a single-company instance). Keys are write-only: responses carry
// their source and fingerprint, never the key; errors never echo it.
import { Hono } from "hono";
import { administrativeSettingsSchema } from "../services/ai/ai-settings.js";
import { MODEL_CATALOG } from "../services/ai/gateway/model-catalog.js";
import { capabilityBrief } from "../services/ai/capability-admin.js";
import { catalogView } from "../services/ai/ai-catalog-view.js";
import { fetchGatewayCatalog, gatewayLabel, providerKeyStatus } from "../services/ai/gateway/gateway-variants.js";
import { microToUsd } from "../services/ai/gateway/money.js";
import { createAiUsageReport } from "../services/ai/ai-usage-report.js";
import { effectiveDiagnostics, settingsRevision, refreshAdministrativeRuntime } from '../services/ai/ai-admin-diagnostics.js';
import { registerAiDiagnostics } from './ai-diagnostic-routes.js';
import { registerAiCapabilities } from './ai-capability-routes.js';

const VARIANTS = ["openrouter", "vercel", "groq"];
const usd = (v) => (v == null ? null : microToUsd(v));

export function createAiAdminRouter({ prisma, authMiddleware, requirePermission, requireInstanceAdmin, runtime }) {
  const app = new Hono();
  app.use('/ai/admin/*',async(c,next)=>{c.header('Cache-Control','private, no-store');await next();});
  const read = [authMiddleware, requirePermission("core.instance.read"), requireInstanceAdmin];
  const write = [authMiddleware, requirePermission("core.instance.update"), requireInstanceAdmin];
  const report = createAiUsageReport({ prisma, runtime });
  registerAiDiagnostics(app,{prisma,runtime,guard:read});
  registerAiCapabilities(app,{prisma,runtime,read,write});

  async function audit(c, action, metadata) {
    await prisma.auditLog.create({ data: { actorId: c.get("userId") ?? null, moduleKey: "runly.chat", entityType: "ai_settings", action, metadata } }).catch(() => {});
  }

  async function view() {
    await refreshAdministrativeRuntime(runtime);
    const s = runtime.settings();
    const { stored, damaged, ...settings } = s;
    const snapshot = runtime.snapshot();
    const variant = settings.gateway.variant;
    const b = await runtime.budget.state().catch(() => null);
    return {
      settings, stored: Boolean(stored), damaged: Boolean(damaged),
      diagnostics: await effectiveDiagnostics({runtime,budgetState:b,prisma}),
      capabilities: capabilityBrief({ runtime, env: runtime.env }),
      status: runtime.status(),
      credentials: await runtime.credentials.describe(),
      catalog: catalogView(snapshot),
      budget: b ? { period: b.period, limitUsd: usd(b.limitMicro), committedUsd: usd(b.committed), reservedUsd: usd(b.reserved), uncertainUsd: usd(b.uncertain), pendingUsd: usd(b.pending), reconciledUsd: usd(b.reconciled), availableUsd: usd(b.availableMicro) } : null,
      variantLabel: variant ? gatewayLabel(variant) : null,
    };
  }

  app.get("/ai/admin/settings", ...read, async (c) => c.json({ data: await view() }));

  app.put("/ai/admin/settings", ...write, async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = administrativeSettingsSchema.safeParse(body?.settings ?? body);
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "Configuración no válida." }, 400);
    const next = { ...parsed.data, capabilities: runtime.settings().capabilities };
    if (next.gateway.enabled && !(await runtime.credentials.keyFor(next.gateway.variant))) {
      return c.json({ error: `Configura la clave de ${gatewayLabel(next.gateway.variant)} antes de activar el Gateway.` }, 400);
    }
    const before = runtime.settings();
    try { await runtime.saveSettings(next,body?.revision); }
    catch(err) { return c.json({error:err?.status===409?err.message:'No se pudo guardar la configuración.'},err?.status ?? 500); }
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
    return c.json({ data: await providerKeyStatus(variant, key, { env: runtime.env, fetchImpl: runtime.fetchImpl }) });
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

  // D-MT: companies as the instance administrator sees them (mode, quota, whether they bring their own keys, spend).
  // Never their keys or fingerprints, and never their settings: only what the instance needs to govern them.
  app.get("/ai/admin/companies", ...read, async (c) => {
    const companies = await prisma.$queryRawUnsafe(`
      SELECT c.id, c.name, k.mode, k.quota_usd,
        COALESCE((SELECT array_agg(variant ORDER BY variant) FROM ai_credential WHERE company_id = c.id AND enabled), '{}') AS own_keys
      FROM company c LEFT JOIN ai_company_config k ON k.company_id = c.id WHERE c.enabled ORDER BY c.name LIMIT 500`);
    return c.json({ data: companies.map((co) => {
      const cfg = runtime.configFor(co.id);
      return { id: co.id, name: co.name, mode: cfg.mode, source: cfg.source, reason: cfg.reason, quotaUsd: co.quota_usd ?? null, ownKeys: co.own_keys ?? [],revision:settingsRevision(runtime.settings(),runtime.companyRow(co.id)) };
    }) });
  });

  // Instance policy over one company: allow/deny generative AI and set the quota it may use of the shared budget.
  // It cannot read or write the company's own settings or keys.
  app.put("/ai/admin/companies/:companyId", ...write, async (c) => {
    const companyId = c.req.param("companyId");
    const body = await c.req.json().catch(() => null);
    const mode = body?.mode;
    const quotaUsd = body?.quotaUsd == null || body.quotaUsd === "" ? null : String(body.quotaUsd);
    if (!["inherit", "custom", "disabled"].includes(mode)) return c.json({ error: "Modo no válido." }, 400);
    if (quotaUsd != null && !/^\d{1,5}(\.\d{1,2})?$/.test(quotaUsd)) return c.json({ error: "Cuota no válida." }, 400);
    const [company] = await prisma.$queryRawUnsafe(`SELECT id FROM company WHERE id = $1::uuid AND enabled`, companyId).catch(() => []);
    if (!company) return c.json({ error: "Empresa no encontrada." }, 404);
    const row = runtime.companyRow(companyId);
    if (mode === "custom" && !row?.settings) return c.json({ error: "La empresa debe configurar su propia IA antes de usar el modo personalizado." }, 400);
    try { await runtime.saveCompanyConfig(companyId, { mode, settings: row?.settings ?? null, quotaUsd }, c.get("userId") ?? null,body?.revision); }
    catch(err){return c.json({error:err?.status===409?err.message:'No se pudo guardar la política.'},err?.status ?? 500);}
    await audit(c, "ai.company.policy", { companyId, mode, quotaUsd });
    return c.json({ data: { id: companyId, mode, quotaUsd } });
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
