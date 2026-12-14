// MirAI 3.0 enterprise expansion: which write actions exist beyond the six certified ones, and in what state.
// Declarations only (no execution). Same vocabulary for the matrix generator, the policy and the future admin panel.
//   certified   verified against real PostgreSQL in MI02 (the six pilot actions)
//   staged      implemented AND verified in the enterprise lab, but OFF until an operator names the key in MIRAI_WRITE_ACTIONS
//   restricted  exists, needs its own certification before it can be staged (bulk, selection/receipt bound, external effects)
//   blocked     never reachable from MirAI (deletes, deactivations, money approval, publishing, permissions, configuration)
//   unverified  integrated or existing but not covered by a lab yet: cannot be enabled
import { currentAiRuntime } from "../../services/ai/ai-runtime.js";
import { parseCompanySettings } from "../../services/ai/ai-effective.js";

export const CERTIFIED_ACTIONS = Object.freeze([
  "inventory.plan.create", "inventory.item.update", "contacts.contact.create", "contacts.contact.update", "projects.task.create", "projects.task.update",
]);
export const RESTRICTED_ACTIONS = Object.freeze(["inventory.items.bulk_update"]);

// Introduced by the enterprise expansion: invisible and unusable on EVERY surface (panel included) until enabled.
export const NEW_ACTIONS = Object.freeze([
  "inventory.item.custom_field.set", "inventory.item.assign", "inventory.item.return", "inventory.item.comment", "inventory.item.file.attach",
  "purchases.order.create", "purchases.order.update", "fleet.vehicle.mileage.log", "fleet.maintenance.log",
  "projects.project.create", "projects.project.update", "projects.task.comment", "calendar.event.attendees.add", "files.file.rename", "files.folder.create",
]);
// Already usable in the MirAI panel before this work; verified in the enterprise lab so the Home may opt into them.
export const EXISTING_STAGED = Object.freeze([
  "calendar.event.create", "calendar.event.update", "notes.note.create", "notes.note.rename_move", "notes.note.append",
  "fleet.vehicle.create", "fleet.vehicle.update", "fleet.insurance.create", "fleet.insurance.update", "projects.time.log",
]);
// Read modules beyond the published pilot (DEFAULT_READ_MODULES): verified in the enterprise lab, enabled only by naming them in MIRAI_READ_MODULES.
export const STAGED_READ_MODULES = Object.freeze(["runly.calendar", "runly.notes"]);
export const STAGED_ACTIONS = Object.freeze([...NEW_ACTIONS, ...EXISTING_STAGED]);

// Never integrable, whatever service exists (CLAUDE: no irreversible deletes, payments approval, permissions, critical configuration).
export const BLOCKED_PATTERN = /(\.delete$|\.deactivate$|\.remove$|\.disable$|approval\.decide|\.publish|rollback|unpublish|permission|\.role\.|set_enabled|automation\.|\.setup$|statement\.import|module_action_run|operation_plan_run|\.transaction\.|\.movement\.|\.budget\.)/;

export function tierOf(key) {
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
  const hit = (list) => (list ?? []).some((k) => k === key || k === `module:${moduleOfKey(key)}`);
  if (hit(runtime.settings?.()?.capabilities?.disabled)) return "instance";
  const row = companyId ? runtime.companyRow?.(companyId) : null;
  if (row && hit(parseCompanySettings(row.settings)?.capabilities?.disabled)) return "company";
  return null;
}
const MODULE_PREFIX = { inventory: "runly.inventory", contacts: "runly.contacts", projects: "runly.projects", calendar: "runly.calendar", notes: "runly.notes", fleet: "runly.fleet", purchases: "runly.purchases", files: "runly.files" };
export const moduleOfKey = (key) => MODULE_PREFIX[String(key).split(".")[0]] ?? `runly.${String(key).split(".")[0]}`;

// Visible to the MirAI panel and to confirmations: only NEW keys are gated here (older panel actions behave as before).
export function panelActionVisible(key, companyId, env = process.env) {
  if (disabledBy(key, companyId)) return false;
  if (!NEW_ACTIONS.includes(key)) return true;
  return String(env.MIRAI_UNIVERSAL_WRITES ?? "").toLowerCase() === "true" && asked(env).includes(key);
}

// One answer per action for diagnostics and the future admin screen. `can` is the caller's permission predicate (optional).
export function capabilityState(def, { env = process.env, companyId = null, can = null, surface = "home", contextProfile = env.MIRAI_CONTEXT_PROFILE } = {}) {
  const tier = tierOf(def.key), by = disabledBy(def.key, companyId);
  const writes = String(env.MIRAI_UNIVERSAL_WRITES ?? "").toLowerCase() === "true";
  const named = asked(env).includes(def.key);
  const enabled = writes && (CERTIFIED_ACTIONS.includes(def.key) ? (asked(env).length === 0 || named) : named);
  return {
    key: def.key, tier,
    implemented: true,
    certified: tier === "certified",
    restricted: tier === "restricted" || tier === "blocked",
    available: ["certified", "staged"].includes(tier) && enabled && !by,
    disabledByInstance: by === "instance",
    disabledByCompany: by === "company",
    unauthorized: typeof can === "function" ? !can(def.permission) : null,
    incompatible: surface === "home" && contextProfile !== undefined && contextProfile !== "standard" && tier === "restricted",
  };
}
