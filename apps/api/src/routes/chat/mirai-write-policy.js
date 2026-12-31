// MI02-B/C: which existing MirAI actions the Home turn may propose, and a concurrency guard on updates.
// Writes stay behind MIRAI_UNIVERSAL_WRITES (separate from MIRAI_UNIVERSAL_READS). The existing proposal service still does
// the work (persisted proposal, user confirmation on a card, permission re-check, atomic claim, audit); nothing here executes.
// Only actions verified against real PostgreSQL are listed; deletes, bulk and configuration actions are never in the set.
import { STAGED_ACTIONS, decide, disabledBy } from './mirai-enterprise-catalog.js';

export const VERIFIED_HOME_ACTIONS = Object.freeze([
  'inventory.plan.create', 'inventory.item.update',
  'contacts.contact.create', 'contacts.contact.update',
  'projects.task.create', 'projects.task.update',
  'inventory.items.bulk_update',
  'purchases.invoice.relate_order',
]);

export const writesEnabled = (env = process.env) => String(env.MIRAI_UNIVERSAL_WRITES ?? '').toLowerCase() === 'true';

// Pilot: bulk is never in the default set; it runs only when MIRAI_WRITE_ACTIONS names it explicitly.
const BULK_ACTIONS = Object.freeze(['inventory.items.bulk_update']);
const DEFAULT_HOME_ACTIONS = Object.freeze(VERIFIED_HOME_ACTIONS.filter((k) => !BULK_ACTIONS.includes(k)));

// MIRAI_WRITE_ACTIONS may narrow the default set or opt into a verified bulk action or a lab-verified STAGED action
// (mirai-enterprise-catalog.js), never widen past those lists. Unset = the certified actions only.
export function allowedHomeActions(env = process.env) {
  if (!writesEnabled(env)) return new Set();
  const asked = String(env.MIRAI_WRITE_ACTIONS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return new Set(asked.length ? [...VERIFIED_HOME_ACTIONS, ...STAGED_ACTIONS].filter((k) => asked.includes(k)) : DEFAULT_HOME_ACTIONS);
}

// Home: the verified/staged set follows the effective policy (environment ceiling, instance grant, disabled lists); the one
// bulk action keeps its legacy rule (only when the environment names it explicitly) and is never reachable from the panel.
export const homeActionAllowed = (env, key, companyId = null) => {
  if (!writesEnabled(env) || disabledBy(key, companyId)) return false;
  if (BULK_ACTIONS.includes(key)) return allowedHomeActions(env).has(key);
  return [...VERIFIED_HOME_ACTIONS, ...STAGED_ACTIONS].includes(key) && decide(key, { env, companyId }).available;
};

const VERSION = {
  'inventory.item.update': (prisma, a, id) => prisma.invItem.findFirst({ where: { id, companyId: a.companyId }, select: { updatedAt: true } }),
  'contacts.contact.update': (prisma, a, id) => prisma.contact.findFirst({ where: { id, companyId: a.companyId }, select: { updatedAt: true } }),
  'projects.task.update': (prisma, a, id) => prisma.task.findFirst({ where: { id, project: { companyId: a.companyId } }, select: { updatedAt: true } }),
};
const STALE = 'El registro cambio despues de preparar la propuesta. Pidelo de nuevo para ver los valores actuales.';

// prepare() records the record's updatedAt inside the stored input; execute() refuses when it moved.
export function guardUpdates(capabilities, prisma) {
  for (const cap of capabilities) {
    cap.actions = (cap.actions ?? []).map((action) => {
      // Custom fields are MI02-D: the Home never proposes creating one (the MirAI chat keeps its current behavior).
      if (action.key === 'inventory.plan.create') {
        return { ...action, async prepare(args, actx) {
          if (actx.turn?.surface === 'home' && (args?.actions ?? []).some((a) => a?.kind === 'customField')) return { error: 'Los campos personalizados no se crean desde aqui todavia.' };
          return action.prepare(args, actx);
        } };
      }
      const read = VERSION[action.key];
      if (!read) return action;
      return {
        ...action,
        async prepare(args, actx) {
          const out = await action.prepare(args, actx);
          if (!out || out.error || !out.targetId) return out;
          const row = await read(prisma, actx, out.targetId);
          if (!row) return { error: 'No encontre ese registro.' };
          return { ...out, input: { ...out.input, __v: row.updatedAt.toISOString() } };
        },
        async execute(input, actx) {
          const { __v, ...rest } = input;
          const target = rest.itemId ?? rest.contactId ?? rest.taskId;
          const row = target ? await read(prisma, actx, target) : null;
          if (!row || (__v && row.updatedAt.toISOString() !== __v)) throw new Error(STALE);
          return action.execute(rest, actx);
        },
      };
    });
  }
  return capabilities;
}
