// apps/api/src/routes/chat/mirai-capability-registry.js
//
// Module capabilities MirAI can use (spec 2026-09-30-mirai-global-capabilities
// §5): read tools, confirmable actions and page-context descriptions. A module
// is available when it is INSTALLED + enabled on the instance, NOT disabled for
// the active company (CompanyModule, absence = enabled — same rule as
// company-module-service.js), and the caller holds at least one of its
// tool/action permissions in the ACTIVE company.
import { hasScopedPermission } from "./mirai-scoped-context.js";
import { buildActionContext } from "./mirai-proposal-service.js";

export function createMiraiCapabilityRegistry({ prisma, resolveScopedErpContext, capabilities, actionVisible = null, refresh = null }) {
  const byModule = new Map(capabilities.map((c) => [c.moduleKey, c]));
  const actionModule = new Map(capabilities.flatMap((c) => (c.actions ?? []).map((a) => [a.key, c.moduleKey])));
  // No cache: a module disabled or uninstalled by an admin must stop being usable (tools and proposal confirmations) on the very
  // next call, in every API process. Two small indexed reads per turn.
  async function installedModuleKeys() {
    const rows = await prisma.runlyModule.findMany({
      where: { key: { in: [...byModule.keys()] }, status: "INSTALLED", enabled: true },
      select: { key: true },
    });
    return new Set(rows.map((r) => r.key));
  }

  async function disabledForCompany(companyId) {
    const rows = await prisma.companyModule.findMany({
      where: { companyId, enabled: false },
      select: { module: { select: { key: true } } },
    });
    return new Set(rows.map((r) => r.module?.key).filter(Boolean));
  }

  async function enabledModuleKeys(companyId) {
    const [installed, disabled] = await Promise.all([installedModuleKeys(), disabledForCompany(companyId)]);
    return new Set([...installed].filter((key) => !disabled.has(key)));
  }

  function allowedPart(cap, scope) {
    return {
      moduleKey: cap.moduleKey,
      label: cap.label,
      summary: cap.summary,
      tools: (cap.tools ?? []).filter((t) => hasScopedPermission(scope, t.permission)),
      actions: (cap.actions ?? []).filter((a) => hasScopedPermission(scope, a.permission) && (!actionVisible || actionVisible(a.key, scope.companyId))),
      describeContext: cap.describeContext ?? null,
    };
  }

  // -> { scope, modules } | { error }
  async function listModules(ctx) {
    if (refresh) await refresh(); // a policy changed by an administrator (any process) applies to this turn and to confirmations
    const scope = await resolveScopedErpContext(ctx);
    if (scope.error) return scope;
    const enabled = await enabledModuleKeys(scope.companyId);
    const modules = capabilities
      .filter((c) => enabled.has(c.moduleKey))
      .map((c) => allowedPart(c, scope))
      .filter((m) => m.tools.length || m.actions.length);
    return { scope, modules };
  }

  // -> { scope, module } | { error }
  async function getModule(ctx, moduleKey) {
    const out = await listModules(ctx);
    if (out.error) return out;
    const module = out.modules.find((m) => m.moduleKey === moduleKey);
    if (!module) {
      return { error: `Modulo no disponible. Disponibles: ${out.modules.map((m) => m.moduleKey).join(", ") || "ninguno"}.` };
    }
    return { scope: out.scope, module };
  }

  // Action lookup used by the proposal service (same contract as before).
  async function resolve(ctx, key) {
    const moduleKey = actionModule.get(key);
    if (!moduleKey) return { error: "Accion desconocida." };
    const out = await getModule(ctx, moduleKey);
    if (out.error) return { error: "No tienes permiso para esa accion o el modulo no esta activo." };
    const action = out.module.actions.find((a) => a.key === key);
    if (!action) return { error: "No tienes permiso para esa accion o el modulo no esta activo." };
    return { scope: out.scope, action };
  }

  // -> one Spanish line or null. Never throws.
  async function describeContext(ctx, pageContext) {
    if (!pageContext?.moduleKey) return null;
    try {
      const out = await getModule(ctx, pageContext.moduleKey);
      if (out.error) return null;
      if ((!pageContext.recordId && !pageContext.selection) || !out.module.describeContext) return `El usuario esta en el modulo ${out.module.label}.`;
      const line = await out.module.describeContext(pageContext, buildActionContext(prisma, out.scope, ctx));
      return line ?? `El usuario esta en el modulo ${out.module.label}.`;
    } catch {
      return null;
    }
  }

  return { listModules, getModule, resolve, describeContext };
}
