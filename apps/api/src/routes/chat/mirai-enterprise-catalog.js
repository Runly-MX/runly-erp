// MirAI 3.0 enterprise expansion: which write actions exist beyond the certified ones, and in what state.
// Declarations only (no execution). Same vocabulary for the matrix generator, the policy and the future admin panel.
//   certified   verified against real PostgreSQL in MI02 (the pilot actions)
//   staged      implemented AND verified in the enterprise lab, but OFF until an operator names the key in MIRAI_WRITE_ACTIONS
//   restricted  exists, needs its own certification before it can be staged (bulk, selection/receipt bound, external effects)
//   blocked     never reachable from MirAI (deletes, deactivations, money approval, publishing, permissions, configuration)
//   unverified  integrated or existing but not covered by a lab yet: cannot be enabled
import { currentAiRuntime } from "../../services/ai/ai-runtime.js";
import { parseCompanySettings } from "../../services/ai/ai-effective.js";

export const CERTIFIED_ACTIONS = Object.freeze([
  "inventory.plan.create", "inventory.item.update", "contacts.contact.create", "contacts.contact.update", "projects.task.create", "projects.task.update",
  "purchases.invoice.relate_order",
]);
export const RESTRICTED_ACTIONS = Object.freeze(["inventory.items.bulk_update"]);

// Introduced by the enterprise expansion: invisible and unusable on EVERY surface (panel included) until enabled.
export const NEW_ACTIONS = Object.freeze([
  "inventory.item.custom_field.set", "inventory.item.assign", "inventory.item.return", "inventory.item.comment", "inventory.item.file.attach",
  "purchases.order.create", "purchases.order.update", "purchases.order.line.add", "purchases.order.line.update", "fleet.vehicle.mileage.log", "fleet.maintenance.log",
  "projects.project.create", "projects.project.update", "projects.task.comment", "calendar.event.attendees.add", "files.file.rename", "files.folder.create",
]);
// Already usable in the MirAI panel before this work; verified in the enterprise lab so the Home may opt into them.
export const EXISTING_STAGED = Object.freeze([
  "calendar.event.create", "calendar.event.update", "notes.note.create", "notes.note.rename_move", "notes.note.append",
  "fleet.vehicle.create", "fleet.vehicle.update", "fleet.insurance.create", "fleet.insurance.update", "projects.time.log",
  "fleet.log.fuel", "fleet.log.trip_start", "fleet.log.trip_finish", "fleet.log.reading", // logbook: panel with confirmation; OFF in the Home until enabled
  "purchases.receipt.create", // lab-verified in the Purchases lab (partial + complete, no effect before confirm, duplicate refused); still OFF until enabled
]);
// Read modules beyond the published pilot (DEFAULT_READ_MODULES): verified in the enterprise lab, enabled only by naming them in MIRAI_READ_MODULES.
// Document intelligence families (read and analysis only; MirAI documents tool). One switch per family, OFF until the administrator enables it.
export const DOCUMENT_FAMILIES = Object.freeze(["runly.documents.read", "runly.documents.extract", "runly.documents.compare", "runly.documents.reconcile", "runly.documents.export"]);
export const STAGED_READ_MODULES = Object.freeze(["runly.calendar", "runly.notes", ...DOCUMENT_FAMILIES]);
export const STAGED_ACTIONS = Object.freeze([...NEW_ACTIONS, ...EXISTING_STAGED]);

// Implemented and verified against services and PostgreSQL, but NOT certified with a real model: held as "restricted" on every surface and
// every path (environment list, instance/company policy, quick profiles, grouped controls). Only an in-process call to liftHoldForLab
// (certification labs) can lift it; there is no configuration that does. Remove a key from here once its real-model journeys pass.
export const HELD_ACTIONS = Object.freeze(["purchases.order.line.add", "purchases.order.line.update", "purchases.receipt.create"]);
const lifted = new Set();
export function liftHoldForLab(keys = HELD_ACTIONS) { for (const k of keys) lifted.add(k); }
export const isHeld = (key) => HELD_ACTIONS.includes(key) && !lifted.has(key);

// Never integrable, whatever service exists (CLAUDE: no irreversible deletes, payments approval, permissions, critical configuration).
export const BLOCKED_PATTERN = /(\.delete$|\.deactivate$|\.remove$|\.disable$|approval\.decide|\.publish|rollback|unpublish|permission|\.role\.|set_enabled|automation\.|\.setup$|statement\.import|module_action_run|operation_plan_run|\.transaction\.|\.movement\.|\.budget\.)/;

export function tierOf(key) {
  if (isHeld(key)) return "restricted";
  if (CERTIFIED_ACTIONS.includes(key)) return "certified";
  if (RESTRICTED_ACTIONS.includes(key) || /bulk|records\.(create|update|append_lines|command)|documents\.(import|create_from_source)|inventory\.(attach|relate_purchase|comment|assign|return)$/.test(key)) return "restricted";
  if (BLOCKED_PATTERN.test(key)) return "blocked";
  if (STAGED_ACTIONS.includes(key)) return "staged";
  return "unverified";
}

const asked = (env) => String(env.MIRAI_WRITE_ACTIONS ?? "").split(",").map((s) => s.trim()).filter(Boolean);

// Administrative disable lists live in the same AI settings the instance/company panel already persists
// (instance_config['ai.settings'] and ai_company_config.settings): capabilities.disabled = action keys or "module:<moduleKey>".
export function disabledBy(key, companyId, runtime = currentAiRuntime()) {
  if (!runtime) return null;
  const hit = (list) => (list ?? []).some((k) => k === key || k === `module:${key.startsWith("read:") ? key.slice(5) : moduleOfKey(key)}`);
  if (hit(runtime.settings?.()?.capabilities?.disabled)) return "instance";
  const row = companyId ? runtime.companyRow?.(companyId) : null;
  if (row && hit(parseCompanySettings(row.settings)?.capabilities?.disabled)) return "company";
  return null;
}
const MODULE_PREFIX = { inventory: "runly.inventory", contacts: "runly.contacts", projects: "runly.projects", calendar: "runly.calendar", notes: "runly.notes", fleet: "runly.fleet", purchases: "runly.purchases", files: "runly.files" };
export const moduleOfKey = (key) => MODULE_PREFIX[String(key).split(".")[0]] ?? `runly.${String(key).split(".")[0]}`;


// ---- effective policy (server side; the panel only edits the lists) ------------------------------------------------------------
// Precedence, strongest first. Each layer can only narrow what the previous one allows:
//   1 executor/tier   certified or staged (restricted, blocked and unverified are never available)
//   2 infrastructure  MIRAI_UNIVERSAL_WRITES / MIRAI_UNIVERSAL_READS master switches; MIRAI_WRITE_ACTIONS / MIRAI_READ_MODULES, when
//                     set, are an explicit ceiling AND (legacy) the grant: what they name keeps working exactly as before, nothing else
//   3 instance        capabilities.enabled grants staged capabilities when no environment list exists; capabilities.disabled removes
//   4 company         its own capabilities.disabled only removes; a company can never grant
// Installed/enabled modules, user permissions, area scope and confirmation are enforced by the executors and the proposal flow.
export const PILOT_READ_MODULES = Object.freeze(["runly.inventory", "runly.purchases", "runly.fleet", "runly.projects", "runly.files", "runly.contacts"]);
const flag = (v) => String(v ?? "").toLowerCase() === "true";
const list = (v) => String(v ?? "").split(",").map((x) => x.trim()).filter(Boolean);
const instanceCaps = (runtime) => runtime?.settings?.()?.capabilities ?? { enabled: [], disabled: [] };
export const readKey = (moduleKey) => `read:${moduleKey}`;

// -> { available, blockedBy: null | tier | "infrastructure" | "instance-disabled" | "company-disabled" | "not-enabled", detail }
export function decide(key, { env = process.env, companyId = null, runtime = currentAiRuntime() } = {}) {
  const isRead = key.startsWith("read:"), moduleKey = isRead ? key.slice(5) : null;
  const envList = isRead ? list(env.MIRAI_READ_MODULES) : list(env.MIRAI_WRITE_ACTIONS);
  let tier;
  if (isRead) tier = PILOT_READ_MODULES.includes(moduleKey) ? "certified" : STAGED_READ_MODULES.includes(moduleKey) || envList.includes(moduleKey) ? "staged" : "unverified";
  else tier = tierOf(key);
  if (!["certified", "staged"].includes(tier)) return { available: false, blockedBy: tier, tier, detail: tier === "unverified" ? "Sin certificar." : "No se puede activar." };
  if (!flag(isRead ? env.MIRAI_UNIVERSAL_READS : env.MIRAI_UNIVERSAL_WRITES)) return { available: false, blockedBy: "infrastructure", tier, detail: isRead ? "MIRAI_UNIVERSAL_READS no está activo en el servidor." : "MIRAI_UNIVERSAL_WRITES no está activo en el servidor." };
  const inEnv = envList.includes(isRead ? moduleKey : key);
  if (envList.length && !inEnv) return { available: false, blockedBy: "infrastructure", tier, detail: `${isRead ? "MIRAI_READ_MODULES" : "MIRAI_WRITE_ACTIONS"} del servidor no la incluye.` };
  const by = disabledBy(key, companyId, runtime);
  if (by) return { available: false, blockedBy: `${by}-disabled`, tier, detail: by === "instance" ? "Desactivada por el administrador de la instancia." : "Desactivada por la empresa." };
  if (tier === "staged" && !envList.length && !instanceCaps(runtime).enabled.includes(key)) return { available: false, blockedBy: "not-enabled", tier, detail: "Aún no habilitada por el administrador." };
  return { available: true, blockedBy: null, tier, detail: envList.length ? "Habilitada por el servidor." : tier === "certified" ? "Disponible (certificada)." : "Habilitada por el administrador." };
}

// Visible to the MirAI panel and to confirmations: NEW keys follow the full policy; older panel actions only honour disabled lists.
export function panelActionVisible(key, companyId, env = process.env) {
  if (isHeld(key) || NEW_ACTIONS.includes(key)) return decide(key, { env, companyId }).available;
  return !disabledBy(key, companyId);
}

// Which read modules a turn may use for a company, among the pilot, staged and (legacy) environment-named modules.
export function allowedReadModules(companyId, env = process.env) {
  const candidates = new Set([...PILOT_READ_MODULES, ...STAGED_READ_MODULES, ...list(env.MIRAI_READ_MODULES)]);
  return new Set([...candidates].filter((m) => decide(readKey(m), { env, companyId }).available));
}

// Cross-process freshness: one cheap read (instance/company stamps) before a policy-dependent step.
export async function refreshPolicy(runtime = currentAiRuntime()) { try { await runtime?.ensureFresh?.(); } catch { /* the cached policy still applies */ } }

// One answer per action for diagnostics and the admin screen. `can` is the caller's permission predicate (optional).
export function capabilityState(def, { env = process.env, companyId = null, can = null, surface = "home", contextProfile = env.MIRAI_CONTEXT_PROFILE } = {}) {
  const d = decide(def.key, { env, companyId });
  return {
    key: def.key, tier: d.tier, implemented: true, certified: d.tier === "certified", restricted: ["restricted", "blocked"].includes(d.tier),
    available: d.available, blockedBy: d.blockedBy, disabledByInstance: d.blockedBy === "instance-disabled", disabledByCompany: d.blockedBy === "company-disabled",
    unauthorized: typeof can === "function" ? !can(def.permission) : null,
    incompatible: surface === "home" && contextProfile !== undefined && contextProfile !== "standard" && d.tier === "restricted",
  };
}
