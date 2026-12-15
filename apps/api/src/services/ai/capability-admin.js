// Capability administration (MirAI 3.0): the catalog the panel shows and the policy edits it may make.
// The catalog is derived from the live registries (routes/chat/mirai-capability-matrix.js), never listed by hand. The effective state of
// each item comes from decide() (routes/chat/mirai-enterprise-catalog.js): the same function the runtime enforces. Lists are persisted in the
// existing AI settings (instance_config 'ai.settings' and ai_company_config.settings), with the same revision check and invalidation.
import { buildCapabilityMatrix } from "../../routes/chat/mirai-capability-matrix.js";
import { decide, readKey, PILOT_READ_MODULES, STAGED_READ_MODULES, tierOf } from "../../routes/chat/mirai-enterprise-catalog.js";
import { aiSettingsSchema } from "./ai-settings.js";
import { parseCompanySettings } from "./ai-effective.js";
import { settingsRevision } from "./ai-admin-diagnostics.js";

const stub = () => new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : stub()), apply: () => stub() });
let cached = null;

// Registry names without a Spanish label ("lms section delete") read as their description's first sentence.
const spanishTitle = (title, description) => (/^[a-z0-9_. -]+$/.test(title ?? "") && description ? String(description).split(/(?<=[.:])\s/)[0].replace(/[.:]$/, "").slice(0, 80) : title);
const SHOWN_WRITE = new Set(["certified", "integrated-staged", "restricted", "blocked", "existing-unverified", "unverified"]);

// Static (code-level) catalog: grouped by module. Reads are one switch per module (they share one executor and one privacy scan).
export function capabilityCatalog() {
  if (cached) return cached;
  const { summary, rows } = buildCapabilityMatrix({ prisma: stub() });
  const modules = new Map();
  const mod = (r) => modules.get(r.moduleKey) ?? (modules.set(r.moduleKey, { moduleKey: r.moduleKey, label: r.moduleLabel, items: [], registeredOnly: 0 }), modules.get(r.moduleKey));
  const readUnits = new Map();
  for (const r of rows) {
    const m = mod(r);
    if (r.kind === "read") {
      const eligible = PILOT_READ_MODULES.includes(r.moduleKey) || STAGED_READ_MODULES.includes(r.moduleKey);
      if (!eligible || !["integrated-read", "integrated-read-staged"].includes(r.status)) { m.registeredOnly++; continue; }
      if (r.moduleKey.startsWith("runly.documents.")) { readUnits.set(r.moduleKey, { id: readKey(r.moduleKey), capabilityId: readKey(r.moduleKey), title: r.title, description: r.description, kind: "read", operation: "read", entity: null, permissions: new Set(r.permissions), count: 1, documents: true, tier: "staged", configurable: true }); continue; }
      const u = readUnits.get(r.moduleKey) ?? { id: readKey(r.moduleKey), capabilityId: readKey(r.moduleKey), title: `Consultas de ${r.moduleLabel}`, description: "", kind: "read", operation: "read", entity: null, permissions: new Set(), count: 0, tier: PILOT_READ_MODULES.includes(r.moduleKey) ? "certified" : "staged", configurable: true };
      u.count++; r.permissions.forEach((p) => u.permissions.add(p)); readUnits.set(r.moduleKey, u);
      continue;
    }
    if (!SHOWN_WRITE.has(r.status)) { m.registeredOnly++; continue; }
    const tier = tierOf(r.policyKey);
    m.items.push({ id: r.policyKey, capabilityId: r.capabilityId, title: spanishTitle(r.title, r.description), description: r.description, kind: "write", operation: r.operation, entity: r.entity, permissions: r.permissions, tier, configurable: ["certified", "staged"].includes(tier), mcp: r.mcp });
  }
  for (const [moduleKey, u] of readUnits) {
    if (!u.documents) u.description = `${u.count} consultas de solo lectura sobre ${modules.get(moduleKey).label.toLowerCase()}.`;
    mod({ moduleKey }).items.unshift({ ...u, permissions: [...u.permissions] });
  }
  const list = [...modules.values()].filter((m) => m.items.length || m.registeredOnly).sort((a, b) => a.label.localeCompare(b.label, "es"));
  const configurable = new Map(list.flatMap((m) => m.items.filter((i) => i.configurable).map((i) => [i.id, i])));
  cached = { summary, modules: list, configurable };
  return cached;
}

// Profiles are preselections over the same catalog (never another permission system). `allow` = keys that stay on.
export function capabilityProfiles(catalog = capabilityCatalog()) {
  const all = [...catalog.configurable.values()];
  const pick = (f) => all.filter(f).map((i) => i.id);
  return [
    { id: "off", label: "Desactivado", description: "MirAI no consulta ni modifica datos empresariales.", allow: [] },
    { id: "readonly", label: "Solo lectura", description: "Consultas de los módulos verificados, sin cambios.", allow: pick((i) => i.kind === "read") },
    { id: "basic", label: "Operativo básico", description: "Consultas y las acciones certificadas actualmente.", allow: pick((i) => i.tier === "certified") },
    { id: "extended", label: "Operativo ampliado", description: "Todo lo verificado en laboratorio, con confirmación humana en cada cambio.", allow: pick(() => true) },
  ];
}

const lists = (c) => ({ enabled: c?.enabled ?? [], disabled: c?.disabled ?? [] });
const wildcards = (l) => l.filter((k) => k.startsWith("module:"));

export function capabilityView({ runtime, env = process.env, companyId = null }) {
  const cat = capabilityCatalog();
  const instance = runtime.settings();
  const inst = lists(instance.capabilities);
  const row = companyId ? runtime.companyRow(companyId) : null;
  const own = lists(parseCompanySettings(row?.settings)?.capabilities);
  const ofState = (item) => {
    const base = decide(item.id, { env, companyId: null, runtime });
    if (!companyId) return { ...base, enabled: inst.enabled.includes(item.id), disabled: inst.disabled.includes(item.id) };
    const eff = decide(item.id, { env, companyId, runtime });
    return { ...eff, instanceAllows: base.available, enabled: inst.enabled.includes(item.id), disabled: own.disabled.includes(item.id) };
  };
  const modules = cat.modules.map((m) => ({ ...m, items: m.items.map((i) => ({ ...i, state: i.configurable ? ofState(i) : { available: false, blockedBy: i.tier, tier: i.tier, detail: i.tier === "restricted" ? "Operación masiva o de efecto amplio: requiere su propia certificación." : "Bloqueada de forma permanente (eliminación, aprobación, publicación o permisos)." } })) }));
  const items = modules.flatMap((m) => m.items);
  const available = items.filter((i) => i.state.available);
  const split = (k) => available.filter((i) => i.kind === k).length;
  return {
    scope: companyId ? "company" : "instance",
    revision: settingsRevision(instance, row),
    env: { writesMaster: String(env.MIRAI_UNIVERSAL_WRITES ?? "").toLowerCase() === "true", readsMaster: env.MIRAI_UNIVERSAL_READS === "true", writeList: String(env.MIRAI_WRITE_ACTIONS ?? "").split(",").map((s) => s.trim()).filter(Boolean), readModules: String(env.MIRAI_READ_MODULES ?? "").split(",").map((s) => s.trim()).filter(Boolean), contextProfile: env.MIRAI_CONTEXT_PROFILE ?? null },
    lists: companyId ? { disabled: own.disabled, wildcards: wildcards(own.disabled) } : { enabled: inst.enabled, disabled: inst.disabled, wildcards: wildcards(inst.disabled) },
    summary: { registered: cat.summary.universalCapabilities, registeredModification: cat.summary.universalModification, miraiWrites: cat.summary.miraiActions, listed: items.length,
      modulesWithAvailable: new Set(available.map((i) => modules.find((m) => m.items.includes(i)).moduleKey)).size, availableReads: split("read"), availableWrites: split("write") },
    profiles: capabilityProfiles(cat),
    modules,
  };
}

// What keeps each capability from running, in the administrator's words and with the concrete step. One line per cause.
const CAUSES = {
  infrastructure: ["El servidor las mantiene apagadas", "Quien administra el servidor debe activar MIRAI_UNIVERSAL_WRITES / MIRAI_UNIVERSAL_READS (o ampliar MIRAI_WRITE_ACTIONS / MIRAI_READ_MODULES) y reiniciar la API."],
  "not-enabled": ["Implementadas, pendientes de habilitar", "En Capacidades, aplica el perfil «Operativo ampliado» y guarda. Cada cambio seguirá pidiendo confirmación."],
  "instance-disabled": ["Desactivadas por la instancia", "Quien administra la instancia puede reactivarlas en Capacidades."],
  "company-disabled": ["Desactivadas por la empresa", "Se reactivan en Capacidades de la empresa."],
};
const NEVER = "Restringidas, bloqueadas o sin certificar: no se pueden activar por seguridad.";

// Compact answer for the Summary: which profile the effective state matches and why the rest is off.
export function capabilityBrief({ runtime, env = process.env, companyId = null }) {
  const view = capabilityView({ runtime, env, companyId });
  const items = view.modules.flatMap((m) => m.items), cfg = items.filter((i) => i.configurable);
  const on = new Set(cfg.filter((i) => i.state.available).map((i) => i.id));
  const reachable = cfg.filter((i) => !["infrastructure", "instance-disabled"].includes(i.state.blockedBy) || i.state.available);
  const match = view.profiles.find((p) => reachable.every((i) => on.has(i.id) === p.allow.includes(i.id)));
  const causes = {};
  for (const i of cfg) if (!i.state.available && CAUSES[i.state.blockedBy]) causes[i.state.blockedBy] = (causes[i.state.blockedBy] ?? 0) + 1;
  const diagnosis = Object.entries(causes).map(([code, count]) => ({ code, count, title: CAUSES[code][0], action: CAUSES[code][1] }));
  return { profile: match?.id ?? "custom", profileLabel: match?.label ?? "Personalizado", active: on.size, configurable: cfg.length, neverActivatable: items.length - cfg.length, neverNote: NEVER, diagnosis };
}

const diff = (a, b) => ({ added: b.filter((k) => !a.includes(k)), removed: a.filter((k) => !b.includes(k)) });

// Validates a submitted list against the catalog: only configurable keys (restricted, blocked, unknown ones are refused).
export function checkKeys(keys, { allowModuleWildcards = false } = {}) {
  const cat = capabilityCatalog();
  if (!Array.isArray(keys) || keys.length > 500 || keys.some((k) => typeof k !== "string")) return { error: "Lista de capacidades no válida." };
  const bad = keys.filter((k) => !cat.configurable.has(k) && !(allowModuleWildcards && k.startsWith("module:")));
  return bad.length ? { error: `Capacidad no administrable: ${bad[0]}.` } : { keys: [...new Set(keys)] };
}

// -> { next (instance settings), change } | { error }
export function nextInstanceSettings(instance, body) {
  const enabled = checkKeys(body?.enabled ?? []), disabled = checkKeys(body?.disabled ?? []);
  if (enabled.error || disabled.error) return { error: enabled.error ?? disabled.error };
  const cat = capabilityCatalog();
  const grantable = enabled.keys.filter((k) => cat.configurable.get(k)?.tier === "staged" && !disabled.keys.includes(k));
  const prev = lists(instance.capabilities);
  const keepWild = wildcards(prev.disabled);
  const { stored, damaged, ...settings } = instance;
  const next = aiSettingsSchema.parse({ ...settings, capabilities: { enabled: grantable, disabled: [...disabled.keys, ...keepWild] } });
  return { next, change: { enabled: diff(prev.enabled, grantable), disabled: diff(prev.disabled, next.capabilities.disabled) } };
}

// -> { own (company settings), change } | { error }. A company only ever removes: it has no `enabled`.
export function nextCompanySettings(row, body) {
  const disabled = checkKeys(body?.disabled ?? []);
  if (disabled.error) return { error: disabled.error };
  const current = parseCompanySettings(row?.settings) ?? aiSettingsSchema.parse({});
  const prev = lists(current.capabilities);
  const own = aiSettingsSchema.parse({ ...current, capabilities: { enabled: [], disabled: [...disabled.keys, ...wildcards(prev.disabled)] } });
  return { own, change: { disabled: diff(prev.disabled, own.capabilities.disabled) } };
}
