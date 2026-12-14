// /ai/admin/capabilities and /ai/company/capabilities: the "Capacidades" section of the existing AI administration.
// Policy lives in the existing AI settings (capabilities.enabled/disabled); the runtime re-reads it on every turn and at confirm time.
import { capabilityView, nextInstanceSettings, nextCompanySettings, capabilityProfiles } from "../services/ai/capability-admin.js";
import { refreshAdministrativeRuntime } from "../services/ai/ai-admin-diagnostics.js";

export function registerAiCapabilities(app, { prisma, runtime, read, write, company = false }) {
  const path = company ? "/ai/company/capabilities" : "/ai/admin/capabilities";
  const view = async (c) => { await refreshAdministrativeRuntime(runtime); return capabilityView({ runtime, companyId: company ? c.get("companyId") : null }); };
  // Keys only (no prompts, no business data, no credentials).
  const audit = (c, change) => prisma.auditLog.create({ data: {
    ...(company ? { companyId: c.get("companyId") } : {}), actorId: c.get("userId") ?? null, moduleKey: "runly.chat",
    entityType: company ? "ai_company_capabilities" : "ai_capabilities", action: company ? "ai.company.capabilities.update" : "ai.capabilities.update", metadata: change,
  } }).catch(() => {});

  app.get(path, ...read, async (c) => c.json({ data: await view(c) }));

  app.put(path, ...write, async (c) => {
    const body = await c.req.json().catch(() => null);
    await refreshAdministrativeRuntime(runtime);
    const companyId = company ? c.get("companyId") : null;
    const row = company ? runtime.companyRow(companyId) : null;
    const planned = company ? nextCompanySettings(row, body) : nextInstanceSettings(runtime.settings(), body);
    if (planned.error) return c.json({ error: planned.error }, 400);
    try {
      if (company) await runtime.saveCompanyConfig(companyId, { mode: row?.mode ?? runtime.settings().companies.defaultMode, settings: planned.own, quotaUsd: row?.quota_usd ?? null }, c.get("userId") ?? null, body?.revision);
      else await runtime.saveSettings(planned.next, body?.revision);
    } catch (err) { return c.json({ error: err?.status === 409 ? err.message : "No se pudo guardar la política de capacidades." }, err?.status ?? 500); }
    await audit(c, { ...planned.change, profile: typeof body?.profile === "string" ? body.profile.slice(0, 24) : null });
    return c.json({ data: await view(c) });
  });
}
export { capabilityProfiles };
