// Company AI administration (MirAI 2.0 D-MT): the company's own mode (inherit / custom / disabled), keys, models,
// budget and usage. The company is ALWAYS the one the tenant middleware validated for the session (c.get("companyId"));
// no path or body field names a company here, so a request can only ever reach its own. The permission is
// core.ai.company.manage, unrelated to the instance permissions: it never reaches instance keys, other companies,
// or what the instance forbids (instance policy is applied by ai-effective.js on every operation, not only here).
import { Hono } from "hono";
import { administrativeSettingsSchema, DEFAULT_SETTINGS } from "../services/ai/ai-settings.js";
import { parseCompanySettings, clampCustom } from "../services/ai/ai-effective.js";
import { capabilityBrief } from "../services/ai/capability-admin.js";
import { catalogView } from "../services/ai/ai-catalog-view.js";
import { gatewayLabel, providerKeyStatus } from "../services/ai/gateway/gateway-variants.js";
import { CREDENTIAL_VARIANTS } from "../services/ai/ai-credentials.js";
import { microToUsd, usdToMicro } from "../services/ai/gateway/money.js";
import { createAiUsageReport } from "../services/ai/ai-usage-report.js";
import { effectiveDiagnostics, refreshAdministrativeRuntime } from '../services/ai/ai-admin-diagnostics.js';
import { registerAiDiagnostics } from './ai-diagnostic-routes.js';
import { registerAiCapabilities } from './ai-capability-routes.js';

const usd = (v) => (v == null ? null : microToUsd(v));

export function createAiCompanyRouter({ prisma, authMiddleware, requirePermission, runtime }) {
  const app = new Hono();
  app.use('/ai/company/*',async(c,next)=>{c.header('Cache-Control','private, no-store');await next();});
  const guard = [authMiddleware, requirePermission("core.ai.company.manage")];
  const report = createAiUsageReport({ prisma, runtime });
  registerAiDiagnostics(app,{prisma,runtime,guard,company:true});
  registerAiCapabilities(app,{prisma,runtime,read:guard,write:guard,company:true});

  async function audit(c, action, metadata) {
    await prisma.auditLog.create({ data: { companyId: c.get("companyId"), actorId: c.get("userId") ?? null, moduleKey: "runly.chat", entityType: "ai_company_settings", action, metadata } }).catch(() => {});
  }

  async function view(companyId) {
    await refreshAdministrativeRuntime(runtime);
    const instance = runtime.settings();
    const row = runtime.companyRow(companyId);
    const cfg = runtime.configFor(companyId);
    const own = parseCompanySettings(row?.settings) ?? DEFAULT_SETTINGS;
    const snapshot = runtime.snapshot();
    let b = null;
    if (cfg.source === "custom") b = await runtime.budget.state({ kind: "company", companyId, limit: { limitMicro: own.budget.monthlyUsd ? usdToMicro(own.budget.monthlyUsd) : null, timeZone: own.budget.timeZone } });
    else if (cfg.quotaUsd) b = await runtime.budget.state({ kind: "quota", companyId, limit: { limitMicro: usdToMicro(cfg.quotaUsd), timeZone: instance.budget.timeZone } });
    const clamped = clampCustom(instance, own);
    const credentials = await runtime.credentials.describe({ companyId });
    return {
      companyId, mode: row?.mode ?? instance.companies.defaultMode, stored: Boolean(row),
      diagnostics: await effectiveDiagnostics({runtime,company:true,companyId,budgetState:b,prisma}),
      capabilities: capabilityBrief({ runtime, env: runtime.env, companyId }),
      effective: { source: cfg.source, reason: cfg.reason },
      policy: {
        instanceEnabled: instance.enabled, allowCustom: instance.companies.allowCustom, allowedGateways: instance.companies.allowedGateways, allowOllama: instance.companies.allowOllama && instance.ollama.enabled,
        canInherit: instance.companies.defaultMode === "inherit" || row?.mode === "inherit",
      },
      // What the shared configuration offers when inheriting (no budget amounts, no keys).
      inherited: { gatewayLabel: instance.gateway.enabled && instance.gateway.variant ? gatewayLabel(instance.gateway.variant) : null, profile: instance.profile, quotaUsd: row?.quota_usd ?? null },
      settings: own,
      locked: {
        zdr: instance.gateway.zdr, vision: !instance.gateway.vision, privacy: instance.privacy.classes, allowedModels: instance.advanced.allowedModels, maxOutputTokens: instance.advanced.maxOutputTokens,
        gateways: ["openrouter", "vercel"].filter((g) => !instance.companies.allowedGateways.includes(g)), effectiveOwn: { zdr: clamped.gateway.zdr, vision: clamped.gateway.vision, privacy: clamped.privacy.classes },
      },
      credentials,
      // Same shape as the instance view, so the shared admin components render both.
      status: { credentialStorage: runtime.credentials.storageEnabled, credentialStorageError: null, groq: { configured: credentials.groq.source === "stored", enabled: own.groq.enabled }, ollama: { configured: runtime.status().ollama.configured, enabled: own.ollama.enabled }, snapshot: runtime.status().snapshot },
      budget: b ? { period: b.period, limitUsd: usd(b.limitMicro), committedUsd: usd(b.committed), reservedUsd: usd(b.reserved), uncertainUsd: usd(b.uncertain), pendingUsd: usd(b.pending), reconciledUsd: usd(b.reconciled), availableUsd: usd(b.availableMicro), kind: cfg.source === "custom" ? "own" : "quota" } : null,
      catalog: catalogView(snapshot),
    };
  }

  app.get("/ai/company/settings", ...guard, async (c) => c.json({ data: await view(c.get("companyId")) }));

  app.put("/ai/company/settings", ...guard, async (c) => {
    const companyId = c.get("companyId");
    const body = await c.req.json().catch(() => null);
    const instance = runtime.settings();
    const row = runtime.companyRow(companyId);
    const mode = body?.mode;
    if (!["inherit", "custom", "disabled"].includes(mode)) return c.json({ error: "Modo no válido." }, 400);
    if (mode === "inherit" && !(instance.companies.defaultMode === "inherit" || row?.mode === "inherit")) return c.json({ error: "El administrador de la instancia no autorizó el uso de la configuración compartida para esta empresa." }, 403);
    let own = parseCompanySettings(row?.settings);
    if (mode === "custom") {
      if (!instance.companies.allowCustom) return c.json({ error: "El administrador de la instancia no permite configuración propia." }, 403);
      const parsed = administrativeSettingsSchema.safeParse(body?.settings);
      if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "Configuración no válida." }, 400);
      own = { ...parsed.data, capabilities: parseCompanySettings(row?.settings)?.capabilities ?? { enabled: [], disabled: [] } };
      const variant = own.gateway.variant;
      if (own.gateway.enabled) {
        if (!instance.companies.allowedGateways.includes(variant)) return c.json({ error: "Este proveedor no está autorizado por la instancia." }, 403);
        if (!(await runtime.credentials.keyFor(variant, companyId))) return c.json({ error: `Guarda la clave de ${gatewayLabel(variant)} de esta empresa antes de activarla.` }, 400);
      }
    }
    try { await runtime.saveCompanyConfig(companyId, { mode, settings: own, quotaUsd: row?.quota_usd ?? null }, c.get("userId") ?? null,body?.revision); }
    catch(err) { return c.json({error:err?.status===409?err.message:'No se pudo guardar la configuración.'},err?.status ?? 500); }
    await audit(c, "ai.company.settings.update", { mode, ...(mode === "custom" ? { gateway: own.gateway, profile: own.profile, budgetUsd: own.budget.monthlyUsd, privacy: own.privacy.classes } : {}) });
    return c.json({ data: await view(companyId) });
  });

  const variantOf = (c) => { const v = c.req.param("variant"); return CREDENTIAL_VARIANTS.includes(v) ? v : null; };

  app.put("/ai/company/credentials/:variant", ...guard, async (c) => {
    const variant = variantOf(c);
    if (!variant) return c.json({ error: "Proveedor desconocido." }, 404);
    const companyId = c.get("companyId");
    const body = await c.req.json().catch(() => null);
    try {
      const { fingerprint } = await runtime.credentials.save(variant, body?.key, { companyId, actorProfileId: c.get("userId") ?? null });
      await audit(c, "ai.company.credential.save", { variant, fingerprint });
      return c.json({ data: await view(companyId) });
    } catch (err) {
      return c.json({ error: err?.status ? err.message : "No se pudo guardar la clave." }, err?.status ?? 500);
    }
  });

  app.patch("/ai/company/credentials/:variant", ...guard, async (c) => {
    const variant = variantOf(c);
    if (!variant) return c.json({ error: "Proveedor desconocido." }, 404);
    const body = await c.req.json().catch(() => null);
    await runtime.credentials.setEnabled(variant, body?.enabled === true, { companyId: c.get("companyId") });
    await audit(c, "ai.company.credential.toggle", { variant, enabled: body?.enabled === true });
    return c.json({ data: await view(c.get("companyId")) });
  });

  app.delete("/ai/company/credentials/:variant", ...guard, async (c) => {
    const variant = variantOf(c);
    if (!variant) return c.json({ error: "Proveedor desconocido." }, 404);
    await runtime.credentials.remove(variant, { companyId: c.get("companyId") });
    await audit(c, "ai.company.credential.remove", { variant });
    return c.json({ data: await view(c.get("companyId")) });
  });

  // Connection test: only the key / model-list endpoint of the provider, with this company's key. No inference, no cost.
  app.post("/ai/company/test/:variant", ...guard, async (c) => {
    const variant = variantOf(c);
    if (!variant) return c.json({ error: "Proveedor desconocido." }, 404);
    const key = await runtime.credentials.keyFor(variant, c.get("companyId"));
    if (!key) return c.json({ data: { ok: false, reason: "missing" } });
    return c.json({ data: await providerKeyStatus(variant, key, { env: runtime.env, fetchImpl: runtime.fetchImpl }) });
  });

  app.get("/ai/company/usage", ...guard, async (c) => {
    const { from, to } = c.req.query();
    try {
      return c.json({ data: await report(from, to, { companyId: c.get("companyId") }) });
    } catch (err) {
      return c.json({ error: err?.status ? err.message : "No se pudo calcular el consumo." }, err?.status ?? 500);
    }
  });

  return app;
}
