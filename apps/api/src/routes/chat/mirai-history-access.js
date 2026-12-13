// apps/api/src/routes/chat/mirai-history-access.js
//
// What MirAI says in the direct chat and in the private panel is replayed to the model on later turns (and listed to
// the person). When an answer was built from data the person could read at that moment, it must not keep providing
// that data once the access is gone. Each assistant reply records WHAT it read (`sources`): ERP modules with a key that
// changes whenever the person's permissions change (conservative, like the Home) and other conversations by id.
// At read time the sources are checked against the CURRENT access; a reply with a source that fails is replaced by a
// neutral note, both for the model and for the reader. Replies with no sources (plain conversation) are untouched.
import { createHash } from "node:crypto";
import { DATA_CLASSES } from '../../services/ai/context-admission.js';

export const RESTRICTED_HISTORY_TEXT = "[Respuesta anterior omitida: usó información a la que ya no tienes acceso.]";

const keyOf = (scope, module) => createHash("sha256")
  .update(JSON.stringify([Boolean(scope.isAdmin), [...(scope.permissionSet ?? [])].sort(), module]))
  .digest("hex").slice(0, 16);

export function noteSource(ctx, kind, value) {
  if (!ctx || !value) return;
  (ctx.sources ??= new Set()).add(`${kind}:${value}`);
}

export function createMiraiHistoryAccess({ prisma, resolveScope }) {
  // -> [{ k: 'erp', m, key } | { k: 'conv', id }] for what the turn read; [] when nothing sensitive.
  async function stamp(ctx) {
    const found = new Set(ctx?.sources ?? []);
    for (const m of ctx?.activeModules?.keys?.() ?? []) found.add(`erp:${m}`);
    for (const m of ctx?.erpModules ?? []) found.add(`erp:${m}`);
    if (!found.size) return [];
    const scope = [...found].some((s) => s.startsWith("erp:")) ? await resolveScope(ctx).catch(() => null) : null;
    const out = [];
    for (const s of found) {
      const [k, ...rest] = s.split(":");
      const v = rest.join(":");
      if (k === "erp") out.push({ k, m: v, key: scope && !scope.error ? keyOf(scope, v) : null });
      else if (k === "conv") out.push({ k, id: v });
    }
    const dataClasses = DATA_CLASSES.filter(c => ctx?.operation?.dataClasses?.has(c));
    return out.slice(0, 24).map(s => dataClasses.length ? { ...s, dataClasses } : s);
  }

  async function stillAllowed(sources, ctx, cache) {
    let scope;
    for (const src of sources) {
      if (src.k === "erp") {
        scope ??= await resolveScope(ctx).catch(() => null);
        if (!scope || scope.error || !src.key || keyOf(scope, src.m) !== src.key) return false;
      } else if (src.k === "conv") {
        if (!cache.has(src.id)) {
          const [row] = await prisma.$queryRaw`
            SELECT 1 AS ok FROM chat_conversations c
            WHERE c.id = ${src.id}::uuid AND (c.company_id = ${ctx.companyId ?? null}::uuid OR c.company_id IS NULL) AND c.deleted_at IS NULL
              AND public.runly_chat_user_access(c.id, ${ctx.actorProfileId}::uuid)`.catch(() => []);
          cache.set(src.id, Boolean(row));
        }
        if (!cache.get(src.id)) return false;
      } else return false;
    }
    return true;
  }

  // rows: [{ sources, ...anything }]; returns the same rows with `restricted: true` on those that lost access.
  async function mark(rows, ctx) {
    const cache = new Map();
    const out = [];
    for (const r of rows) {
      const sources = Array.isArray(r.sources) ? r.sources : null;
      out.push(sources?.length && !(await stillAllowed(sources, ctx, cache)) ? { ...r, restricted: true } : r);
    }
    return out;
  }

  return { stamp, mark };
}
